/**
 * Repeatable idempotent ingestion script for real NOAA NCRMP benthic cover surveys.
 * Source: NOAA NCEI ERDDAP - NCCOS_Benthic_Surveys_BioticQuadMeans_Caribbean_Gulf_of_Mexico
 * License: US Government Public Domain (No access or use constraints)
 *
 * Category Mapping (cover_group -> Reefwatch fields):
 *   - 'HARD CORALS', 'HYDROCORALS' -> coralCoverPct (summed per station/date)
 *   - 'ALGAE'                      -> algaePct
 *   - 'GORGONIANS', 'SPONGES', 'SEAGRASSES', 'OTHER INVERTEBRATES' -> otherPct
 *   - sandRubblePct -> null (this biotic-only dataset does not measure abiotic sand/rubble)
 *
 * Usage: node scripts/ingest-reef-surveys.js
 */
require('dotenv').config();
const https = require('https');
const mongoose = require('mongoose');
const ReefSurvey = require('../models/ReefSurvey');
const { classifyCoralDensity } = require('../utils/densityClassification');

const ERDDAP_BASE =
  'https://www.ncei.noaa.gov/erddap/tabledap/NCCOS_Benthic_Surveys_BioticQuadMeans_Caribbean_Gulf_of_Mexico.json';

const REGION_NAMES = {
  STX: 'St. Croix, USVI',
  STT: 'St. Thomas, USVI',
  STJ: 'St. John, USVI',
  PR: 'Puerto Rico',
  FLA: 'Florida Keys, USA',
  DRY: 'Dry Tortugas, USA',
  FGB: 'Flower Garden Banks, USA',
};

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Reefwatch/1.0', Accept: 'application/json' }, timeout: 30000 },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new Error(`ERDDAP HTTP ${res.statusCode}`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('ERDDAP timeout')));
    req.on('error', reject);
  });
}

async function ingestNcrmpYear(year) {
  const start = `${year}-01-01T00:00:00Z`;
  const end = `${year}-12-31T23:59:59Z`;
  const fields =
    'latitude,longitude,region,study_area,survey_id,station_code,date,hab_method,cover_group,tot_biotic_cover,accession_url';
  const url = `${ERDDAP_BASE}?${fields}&time%3E=${encodeURIComponent(start)}&time%3C=${encodeURIComponent(end)}`;

  const payload = await fetchJson(url);
  const rows = payload?.table?.rows || [];
  if (!rows.length) return 0;

  // Group quadrat species rows into one survey record per (survey_id, station_code, date)
  const stations = new Map();
  for (const r of rows) {
    const [lat, lng, region, studyArea, surveyId, stationCode, dateStr, habMethod, coverGroup, coverPct, accessionUrl] = r;
    const latNum = Number(lat);
    const lngNum = Number(lng);
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) continue;

    const dateIso = String(dateStr || '').slice(0, 10);
    const key = `ncei-ncrmp-${surveyId}-${stationCode}-${dateIso}`;
    let st = stations.get(key);
    if (!st) {
      st = {
        externalKey: key,
        siteName: `${studyArea || 'Site'} · Station ${stationCode || surveyId}`,
        countryRegion: REGION_NAMES[region] || region || 'Caribbean / Gulf of Mexico',
        lat: latNum,
        lng: lngNum,
        surveyDate: new Date(dateIso || `${year}-01-01`),
        method: habMethod || 'QUAD',
        coral: 0,
        algae: 0,
        other: 0,
        sourceUrl:
          accessionUrl ||
          'https://www.ncei.noaa.gov/erddap/tabledap/NCCOS_Benthic_Surveys_BioticQuadMeans_Caribbean_Gulf_of_Mexico.html',
      };
      stations.set(key, st);
    }

    const val = Number(coverPct) || 0;
    const grp = String(coverGroup || '').trim().toUpperCase();
    if (grp === 'HARD CORALS' || grp === 'HYDROCORALS') {
      st.coral += val;
    } else if (grp === 'ALGAE') {
      st.algae += val;
    } else if (grp) {
      st.other += val;
    }
  }

  const now = new Date();
  const ops = [];
  for (const st of stations.values()) {
    const coralCoverPct = Number(Math.min(100, st.coral).toFixed(2));
    const algaePct = Number(Math.min(100, st.algae).toFixed(2));
    const otherPct = Number(Math.min(100, st.other).toFixed(2));
    ops.push({
      updateOne: {
        filter: { externalKey: st.externalKey },
        update: {
          $set: {
            externalKey: st.externalKey,
            siteName: st.siteName,
            countryRegion: st.countryRegion,
            location: { type: 'Point', coordinates: [st.lng, st.lat] },
            surveyDate: st.surveyDate,
            method: st.method,
            coralCoverPct,
            algaePct,
            sandRubblePct: null, // biotic-only ERDDAP dataset lacks abiotic sand/rubble
            otherPct,
            densityClass: classifyCoralDensity(coralCoverPct),
            source: 'NOAA NCCOS NCRMP Benthic Surveys',
            sourceUrl: st.sourceUrl,
            citation: 'NOAA NCEI Accession 0206670 (Public Domain)',
            verified: true,
            importedAt: now,
          },
        },
        upsert: true,
      },
    });
  }

  if (ops.length) {
    await ReefSurvey.bulkWrite(ops, { ordered: false });
  }
  return ops.length;
}

async function ingestNcrmpSurveys(years = [2010, 2011, 2012]) {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is required to ingest reef surveys.');
  }
  const shouldClose = mongoose.connection.readyState === 0;
  if (shouldClose) await mongoose.connect(process.env.MONGO_URI);

  let total = 0;
  for (const year of years) {
    try {
      const count = await ingestNcrmpYear(year);
      total += count;
      console.log(`[ingest-reef-surveys] Year ${year}: upserted ${count} stations`);
    } catch (err) {
      console.warn(`[ingest-reef-surveys] Year ${year} skipped: ${err.message}`);
    }
  }

  if (shouldClose) await mongoose.connection.close();
  return total;
}

if (require.main === module) {
  ingestNcrmpSurveys()
    .then((count) => {
      console.log(`[ingest-reef-surveys] Done. Total stations upserted: ${count}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[ingest-reef-surveys] Failed:', err.message);
      process.exit(1);
    });
}

module.exports = { ingestNcrmpSurveys, ingestNcrmpYear };
