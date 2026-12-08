/**
 * Research Report Generator Service
 * Computes every section strictly from real datasets & APIs:
 *  - NOAA NCEI Marine Microplastics (ArcGIS FeatureServer)
 *  - Verified ReefSurvey records in MongoDB
 *  - Approved CommunityCoral observations in MongoDB
 *  - OBIS v3 Scleractinia occurrences
 *  - NOAA Coral Reef Watch ERDDAP (NOAA_DHW)
 */
const https = require('https');
const mongoose = require('mongoose');
const ReefSurvey = require('../models/ReefSurvey');
const CommunityCoral = require('../models/CommunityCoral');

const NOAA_MP_QUERY =
  'https://services2.arcgis.com/C8EMgrsFcRFL6LrL/ArcGIS/rest/services/Marine_Microplastics_WGS84/FeatureServer/0/query';

function fetchJson(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Reefwatch/1.0', Accept: 'application/json' }, timeout: timeoutMs },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            if (parsed?.error) return reject(new Error(parsed.error.message || 'API error'));
            resolve(parsed);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
  });
}

function classToScore(classText, measurement) {
  const n = String(classText || '').trim().toLowerCase();
  if (n === 'very high') return 92;
  if (n === 'high') return 76;
  if (n === 'medium' || n === 'moderate') return 54;
  if (n === 'low') return 30;
  if (n === 'very low') return 14;
  const num = Number(measurement);
  if (!Number.isFinite(num) || num <= 0) return 14;
  return num > 10 ? 85 : num > 1 ? 60 : 30;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function computeMicroplastics(bbox, reefCoords) {
  const params = new URLSearchParams({
    where: 'Latitude__degree_ IS NOT NULL AND Longitude_degree_ IS NOT NULL',
    geometry: `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outSR: '4326',
    outFields:
      'OBJECTID,Latitude__degree_,Longitude_degree_,Location_Oceans,Country,Beach_Location,Medium,Microplastics_measurement,Unit,Concentration_class_text,Date_m_d_yyyy,Short_Reference',
    resultRecordCount: '2000',
    f: 'geojson',
  });

  const geojson = await fetchJson(`${NOAA_MP_QUERY}?${params.toString()}`, 20000);
  const features = geojson?.features || [];
  const points = features
    .map((f) => {
      const p = f.properties || {};
      const lat = Number(f.geometry?.coordinates?.[1] ?? p.Latitude__degree_);
      const lng = Number(f.geometry?.coordinates?.[0] ?? p.Longitude_degree_);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      const score = classToScore(p.Concentration_class_text, p.Microplastics_measurement);
      return {
        name: p.Beach_Location || p.Country || p.Location_Oceans || `Observation #${p.OBJECTID}`,
        lat,
        lng,
        score,
        concentrationClass: p.Concentration_class_text || 'Unknown',
        measurement: p.Microplastics_measurement,
        unit: p.Unit || null,
        medium: p.Medium || null,
        date: p.Date_m_d_yyyy ? new Date(p.Date_m_d_yyyy).toISOString().slice(0, 10) : null,
      };
    })
    .filter(Boolean);

  const count = points.length;
  const avgScore = count ? Math.round(points.reduce((s, p) => s + p.score, 0) / count) : 0;
  const maxScore = count ? Math.max(...points.map((p) => p.score)) : 0;
  const topAffected = [...points].sort((a, b) => b.score - a.score).slice(0, 5);

  let nearReefsCount = null;
  if (reefCoords.length > 0) {
    nearReefsCount = points.filter((p) =>
      reefCoords.some(
        (r) =>
          Math.abs(r.lat - p.lat) < 0.6 &&
          Math.abs(r.lng - p.lng) < 0.6 &&
          haversineKm(r.lat, r.lng, p.lat, p.lng) <= 50
      )
    ).length;
  }

  return { count, avgScore, maxScore, nearReefsCount, topAffected };
}

async function computeReefStatus(bbox, dateRange) {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Database not connected');
  }

  const filter = {
    verified: true,
    location: {
      $geoWithin: {
        $box: [
          [bbox.west, bbox.south],
          [bbox.east, bbox.north],
        ],
      },
    },
  };

  if (dateRange?.startDate || dateRange?.endDate) {
    filter.surveyDate = {};
    if (dateRange.startDate) filter.surveyDate.$gte = new Date(dateRange.startDate);
    if (dateRange.endDate) filter.surveyDate.$lte = new Date(dateRange.endDate);
  }

  const surveys = await ReefSurvey.find(filter).lean();
  const count = surveys.length;
  const avg = (vals) => {
    const valid = vals.filter((v) => v != null && Number.isFinite(Number(v)));
    return valid.length ? Number((valid.reduce((s, v) => s + Number(v), 0) / valid.length).toFixed(1)) : null;
  };

  const byYear = new Map();
  for (const s of surveys) {
    const yr = s.surveyDate ? new Date(s.surveyDate).getUTCFullYear() : null;
    if (!yr) continue;
    if (!byYear.has(yr)) byYear.set(yr, []);
    byYear.get(yr).push(s.coralCoverPct);
  }

  const yearlyTrend = [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, vals]) => ({
      year,
      surveys: vals.length,
      avgCoralPct: avg(vals),
    }));

  const reefCoords = surveys
    .map((s) => ({ lat: s.location?.coordinates?.[1], lng: s.location?.coordinates?.[0] }))
    .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));

  return {
    surveyCount: count,
    avgCoralPct: avg(surveys.map((s) => s.coralCoverPct)),
    avgAlgaePct: avg(surveys.map((s) => s.algaePct)),
    avgSandRubblePct: avg(surveys.map((s) => s.sandRubblePct)),
    yearlyTrend,
    reefCoords,
  };
}

async function computeCommunityObservations(bbox) {
  if (mongoose.connection.readyState !== 1) {
    throw new Error('Database not connected');
  }

  const docs = await CommunityCoral.find({
    status: 'approved',
    lat: { $gte: bbox.south, $lte: bbox.north },
    lng: { $gte: bbox.west, $lte: bbox.east },
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  const byHealth = { healthy: 0, bleached: 0, diseased: 0, dead: 0 };
  for (const d of docs) {
    if (byHealth[d.health] !== undefined) byHealth[d.health] += 1;
  }

  const samples = docs.slice(0, 6).map((d) => ({
    id: String(d._id),
    speciesName: d.speciesName || 'Unidentified coral',
    health: d.health,
    uploaderName: d.uploaderName || 'Community Diver',
    date: d.observationDate,
    imageUrl: d.imageUrl || `/api/community-corals/${d._id}/image`,
  }));

  return { total: docs.length, byHealth, samples };
}

async function computeTopSpecies(bbox) {
  const wkt = `POLYGON((${bbox.west} ${bbox.south},${bbox.east} ${bbox.south},${bbox.east} ${bbox.north},${bbox.west} ${bbox.north},${bbox.west} ${bbox.south}))`;
  const url = `https://api.obis.org/v3/occurrence?taxonid=1363&geometry=${encodeURIComponent(wkt)}&size=200`;
  const data = await fetchJson(url, 15000);
  const counts = new Map();
  for (const occ of data?.results || []) {
    const name = occ.scientificName;
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const topSpecies = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([scientificName, occurrences]) => ({ scientificName, occurrences }));

  return { totalOccurrencesSampled: data?.results?.length || 0, topSpecies };
}

async function computeThermalStress(bbox) {
  const midLat = ((bbox.south + bbox.north) / 2).toFixed(3);
  const midLng = ((bbox.west + bbox.east) / 2).toFixed(3);
  const url = `https://coastwatch.pfeg.noaa.gov/erddap/griddap/NOAA_DHW.json?CRW_DHW[(last)][(${midLat})][(${midLng})],CRW_BAA[(last)][(${midLat})][(${midLng})],CRW_SST[(last)][(${midLat})][(${midLng})]`;
  const data = await fetchJson(url, 12000);
  const rows = data?.table?.rows || [];
  if (!rows.length) return null;
  const [timeStr, , , dhw, baa, sst] = rows[0];
  return {
    sampledAt: { lat: Number(midLat), lng: Number(midLng), time: timeStr },
    degreeHeatingWeeks: dhw != null ? Number(Number(dhw).toFixed(2)) : null,
    bleachingAlertLevel: baa != null ? Number(baa) : null,
    seaSurfaceTempC: sst != null ? Number(Number(sst).toFixed(2)) : null,
  };
}

async function generateResearchReport({ title, regionLabel, bbox, dateRange }) {
  const accessDate = new Date().toISOString().slice(0, 10);
  const unavailableSections = [];

  // Run reef status first so we have reefCoords for the <=50km microplastics check
  let reefStatus = null;
  try {
    reefStatus = await computeReefStatus(bbox, dateRange);
  } catch (err) {
    unavailableSections.push({ section: 'Reef Status (Density Surveys)', reason: err.message });
  }

  const [mpRes, commRes, spRes, crwRes] = await Promise.allSettled([
    computeMicroplastics(bbox, reefStatus?.reefCoords || []),
    computeCommunityObservations(bbox),
    computeTopSpecies(bbox),
    computeThermalStress(bbox),
  ]);

  const microplastics = mpRes.status === 'fulfilled' ? mpRes.value : null;
  if (mpRes.status === 'rejected') {
    unavailableSections.push({ section: 'Microplastics (NOAA NCEI)', reason: mpRes.reason?.message });
  }

  const communityObservations = commRes.status === 'fulfilled' ? commRes.value : null;
  if (commRes.status === 'rejected') {
    unavailableSections.push({ section: 'Community Coral Photos', reason: commRes.reason?.message });
  }

  const species = spRes.status === 'fulfilled' ? spRes.value : null;
  if (spRes.status === 'rejected') {
    unavailableSections.push({ section: 'Coral Species Occurrences (OBIS)', reason: spRes.reason?.message });
  }

  const thermalStress = crwRes.status === 'fulfilled' ? crwRes.value : null;
  if (crwRes.status === 'rejected') {
    unavailableSections.push({ section: 'Thermal Stress (NOAA Coral Reef Watch)', reason: crwRes.reason?.message });
  }

  const reefSummary = reefStatus
    ? {
        surveyCount: reefStatus.surveyCount,
        avgCoralPct: reefStatus.avgCoralPct,
        avgAlgaePct: reefStatus.avgAlgaePct,
        avgSandRubblePct: reefStatus.avgSandRubblePct,
        yearlyTrend: reefStatus.yearlyTrend,
      }
    : null;

  // Deterministic summary grounded strictly in computed numbers
  const sentences = [`Region: ${regionLabel} (bbox ${bbox.west}, ${bbox.south} to ${bbox.east}, ${bbox.north}).`];
  if (microplastics) {
    sentences.push(
      `NOAA NCEI recorded ${microplastics.count} microplastics observations in this region (average class score ${microplastics.avgScore}/100, maximum ${microplastics.maxScore}/100${
        microplastics.nearReefsCount != null
          ? `, with ${microplastics.nearReefsCount} within 50 km of recorded reef survey stations`
          : ''
      }).`
    );
  }
  if (reefSummary) {
    sentences.push(
      reefSummary.surveyCount > 0
        ? `${reefSummary.surveyCount} verified reef benthic surveys were found (mean hard coral cover ${
            reefSummary.avgCoralPct ?? '-'
          }%, algae ${reefSummary.avgAlgaePct ?? '-'}%).`
        : 'No verified benthic reef-density surveys exist in this bounding box yet.'
    );
  }
  if (communityObservations) {
    sentences.push(
      `${communityObservations.total} approved community coral photos are recorded in this region (${communityObservations.byHealth.healthy} healthy, ${communityObservations.byHealth.bleached} bleached, ${communityObservations.byHealth.diseased} diseased, ${communityObservations.byHealth.dead} dead).`
    );
  }
  if (species) {
    sentences.push(
      `OBIS returned ${species.totalOccurrencesSampled} sampled Scleractinia occurrences across ${species.topSpecies.length} top species.`
    );
  }
  if (thermalStress) {
    sentences.push(
      `NOAA Coral Reef Watch at region midpoint (${thermalStress.sampledAt.lat}, ${thermalStress.sampledAt.lng}): SST ${thermalStress.seaSurfaceTempC ?? '-'} °C, DHW ${thermalStress.degreeHeatingWeeks ?? '-'}.`
    );
  }

  const methodsAndSources = [
    {
      name: 'NOAA NCEI Marine Microplastics Harmonized Database',
      accession: 'NCEI Accession 0306475',
      url: 'https://www.ncei.noaa.gov/products/microplastics',
      accessDate,
    },
    {
      name: 'NOAA NCCOS NCRMP Benthic Cover Surveys',
      accession: 'NCEI Accession 0206670',
      url: 'https://www.ncei.noaa.gov/erddap/tabledap/NCCOS_Benthic_Surveys_BioticQuadMeans_Caribbean_Gulf_of_Mexico.html',
      accessDate,
    },
    {
      name: 'OBIS Ocean Biodiversity Information System (Order Scleractinia, AphiaID 1363)',
      accession: 'OBIS v3 Occurrence API',
      url: 'https://api.obis.org/v3/',
      accessDate,
    },
    {
      name: 'NOAA Coral Reef Watch 5km Satellite Thermal Stress (NOAA_DHW)',
      accession: 'CoastWatch ERDDAP NOAA_DHW',
      url: 'https://coastwatch.pfeg.noaa.gov/erddap/info/NOAA_DHW/index.html',
      accessDate,
    },
  ];

  const limitations = [
    'NOAA NCEI microplastics observations are archived field samples collected across multiple decades, not real-time continuous sensors.',
    'Different sampling methods and measurement units (e.g. pieces/m3 vs pieces/kg) are normalized to visual concentration classes and should not be averaged as raw physical units.',
    'Coral Reef Watch satellite metrics represent the geographic midpoint of the selected bounding box on the latest available grid timestamp.',
  ];

  return {
    title: title || `Reefwatch Research Report — ${regionLabel}`,
    regionLabel,
    bbox,
    dateRange: dateRange || { startDate: null, endDate: null },
    narrative: sentences.join(' '),
    sections: {
      microplastics,
      reefStatus: reefSummary,
      communityObservations,
      species,
      thermalStress,
      methodsAndSources,
      limitations,
      unavailableSections,
    },
  };
}

module.exports = { generateResearchReport };
