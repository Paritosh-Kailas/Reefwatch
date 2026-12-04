/**
 * Pollution Controller
 * Live-fetched archived observations from NOAA NCEI Marine Microplastics
 * (Accession 0306475 / ArcGIS Marine_Microplastics_WGS84 FeatureServer),
 * with 10-minute in-memory stale-while-revalidate caching and CSV fallback.
 */
const https = require('https');
const parseMicroplastics = require('../utils/parseMicroplastics');

const NOAA_FEATURE_URL =
  'https://services2.arcgis.com/C8EMgrsFcRFL6LrL/ArcGIS/rest/services/Marine_Microplastics_WGS84/FeatureServer/0/query';

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes fresh
const STALE_TTL_MS = 30 * 60 * 1000; // 30 minutes stale-while-revalidate
const PAGE_SIZE = 2000;
const MAX_PAGES = 2; // up to 4,000 records per fetch to stay fast & responsive

const cache = {
  all: { data: null, fetchedAt: 0, refreshing: null },
  reefBelt: { data: null, fetchedAt: 0, refreshing: null },
};

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Reefwatch/1.0 (ocean-conservation)' }, timeout: 15000 },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} from NOAA ArcGIS`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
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
    req.on('timeout', () => {
      req.destroy(new Error('Request to NOAA ArcGIS timed out'));
    });
    req.on('error', reject);
  });
}

function classToScore(classText, measurement) {
  const normalized = String(classText || '').trim().toLowerCase();
  if (normalized === 'very high') return 92;
  if (normalized === 'high') return 76;
  if (normalized === 'medium' || normalized === 'moderate') return 54;
  if (normalized === 'low') return 30;
  if (normalized === 'very low') return 14;
  const num = Number(measurement);
  if (!Number.isFinite(num) || num <= 0) return 15;
  if (num > 10) return 85;
  if (num > 1) return 60;
  return 30;
}

function classToSeverity(score) {
  if (score >= 75) return 'Critical';
  if (score >= 50) return 'Moderate';
  if (score >= 20) return 'Low';
  return 'Pristine';
}

function formatDate(msOrStr) {
  if (!msOrStr) return null;
  const d = new Date(msOrStr);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

async function fetchFromNoaaArcGIS(reefBeltOnly) {
  const where = reefBeltOnly
    ? 'Latitude__degree_ >= -32 AND Latitude__degree_ <= 32'
    : 'Latitude__degree_ IS NOT NULL AND Longitude_degree_ IS NOT NULL';

  const outFields = [
    'OBJECTID',
    'Latitude__degree_',
    'Longitude_degree_',
    'Location_Oceans',
    'Location_Regions',
    'Country',
    'Beach_Location',
    'Medium',
    'Sampling_Method',
    'Microplastics_measurement',
    'Unit',
    'Concentration_class_text',
    'Concentration_class_range',
    'Short_Reference',
    'DOI',
    'NCEI_Accession_No',
    'NCEI_Accession_No__Link',
    'Date_m_d_yyyy',
  ].join(',');

  const rawFeatures = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({
      where,
      outFields,
      orderByFields: 'OBJECTID DESC',
      resultOffset: String(page * PAGE_SIZE),
      resultRecordCount: String(PAGE_SIZE),
      outSR: '4326',
      f: 'geojson',
    });
    const payload = await fetchJson(`${NOAA_FEATURE_URL}?${params.toString()}`);
    if (!payload || !Array.isArray(payload.features)) {
      throw new Error('Unexpected NOAA ArcGIS GeoJSON payload');
    }
    rawFeatures.push(...payload.features);
    if (!payload.properties?.exceededTransferLimit || payload.features.length < PAGE_SIZE) {
      break;
    }
  }

  // Aggregate nearby coordinates (0.25° grid + unit + medium) to keep map clean & preserve unit integrity
  const buckets = new Map();
  const normalizedFeatures = [];

  for (const f of rawFeatures) {
    const p = f.properties || {};
    const coords = f.geometry?.coordinates;
    const lng = Number(coords?.[0] ?? p.Longitude_degree_);
    const lat = Number(coords?.[1] ?? p.Latitude__degree_);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const score = classToScore(p.Concentration_class_text, p.Microplastics_measurement);
    const severity = classToSeverity(score);
    const sampleDate = formatDate(p.Date_m_d_yyyy);
    const locationParts = [p.Beach_Location, p.Country, p.Location_Regions, p.Location_Oceans].filter(Boolean);
    const labelName = locationParts[0] || p.Location_Oceans || 'Ocean Observation';

    normalizedFeatures.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: {
        id: `ncei-${p.OBJECTID}`,
        name: labelName,
        location: locationParts.join(', ') || 'Global Ocean',
        score,
        pollutionSeverity: severity,
        concentrationClass: p.Concentration_class_text || 'Unknown',
        concentrationRange: p.Concentration_class_range || null,
        measurement: p.Microplastics_measurement,
        unit: p.Unit || null,
        medium: p.Medium || null,
        method: p.Sampling_Method || null,
        sampleDate,
        shortReference: p.Short_Reference || null,
        doi: p.DOI || null,
        accessionLink: p.NCEI_Accession_No__Link || 'https://www.ncei.noaa.gov/products/microplastics',
      },
    });

    const key = `${Math.round(lat * 4) / 4}|${Math.round(lng * 4) / 4}|${p.Medium || ''}|${p.Unit || ''}`;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        id: `ncei-${p.OBJECTID}`,
        lat,
        lng,
        name: labelName,
        location: locationParts.join(', ') || 'Global Ocean',
        score,
        maxScore: score,
        count: 1,
        scans: 0,
        pollutionSeverity: severity,
        concentrationClass: p.Concentration_class_text || 'Unknown',
        unit: p.Unit || null,
        medium: p.Medium || null,
        method: p.Sampling_Method || null,
        latestDate: sampleDate,
        shortReference: p.Short_Reference || null,
        doi: p.DOI || null,
        accessionLink: p.NCEI_Accession_No__Link || null,
      });
    } else {
      existing.count += 1;
      if (score > existing.maxScore) {
        existing.maxScore = score;
        existing.score = score;
        existing.pollutionSeverity = severity;
        existing.concentrationClass = p.Concentration_class_text || existing.concentrationClass;
      }
      if (sampleDate && (!existing.latestDate || sampleDate > existing.latestDate)) {
        existing.latestDate = sampleDate;
      }
    }
  }

  const hotspots = Array.from(buckets.values());
  const totalReadings = normalizedFeatures.length;

  return {
    success: true,
    source: 'noaa-ncei-arcgis',
    isArchivedSource: true,
    sourceNote: 'Archived field observations fetched from NOAA NCEI Marine Microplastics (Accession 0306475).',
    fetchedAt: new Date().toISOString(),
    totalReadings,
    hotspots,
    geojson: {
      type: 'FeatureCollection',
      features: normalizedFeatures,
    },
  };
}

async function fallbackFromCsv(reefBeltOnly) {
  const rows = await parseMicroplastics();
  const filtered = reefBeltOnly ? rows.filter((r) => r.lat >= -32 && r.lat <= 32) : rows;
  const hotspots = filtered.map((spot, idx) => {
    const score = classToScore(null, spot.score);
    return {
      id: spot.id || `csv-${idx}`,
      lat: spot.lat,
      lng: spot.lng,
      name: `NOAA Sample #${idx + 1}`,
      location: 'NOAA NCEI CSV Snapshot',
      score,
      count: 1,
      scans: 0,
      pollutionSeverity: classToSeverity(score),
    };
  });

  return {
    success: true,
    source: 'noaa-ncei-csv-fallback',
    isArchivedSource: true,
    sourceNote: 'Bundled NOAA NCEI CSV snapshot (live ArcGIS service unavailable).',
    fetchedAt: new Date().toISOString(),
    totalReadings: hotspots.length,
    hotspots,
    geojson: {
      type: 'FeatureCollection',
      features: hotspots.map((h) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [h.lng, h.lat] },
        properties: { id: h.id, name: h.name, score: h.score, pollutionSeverity: h.pollutionSeverity },
      })),
    },
  };
}

async function refreshBucket(bucketKey, reefBeltOnly) {
  const entry = cache[bucketKey];
  if (entry.refreshing) return entry.refreshing;

  entry.refreshing = (async () => {
    try {
      const fresh = await fetchFromNoaaArcGIS(reefBeltOnly);
      entry.data = fresh;
      entry.fetchedAt = Date.now();
      return fresh;
    } catch (err) {
      console.warn('[PollutionController] NOAA ArcGIS fetch failed, using CSV fallback:', err.message);
      const fallback = await fallbackFromCsv(reefBeltOnly);
      entry.data = fallback;
      entry.fetchedAt = Date.now();
      return fallback;
    } finally {
      entry.refreshing = null;
    }
  })();

  return entry.refreshing;
}

/**
 * GET /api/pollution/map
 * Query params:
 *   reefBelt=true|false
 *   refresh=true (bypasses cache)
 */
const getPollutionMap = async (req, res) => {
  try {
    const reefBeltOnly = req.query.reefBelt === 'true';
    const forceRefresh = req.query.refresh === 'true';
    const bucketKey = reefBeltOnly ? 'reefBelt' : 'all';
    const entry = cache[bucketKey];
    const age = Date.now() - entry.fetchedAt;

    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');

    if (!forceRefresh && entry.data) {
      if (age < CACHE_TTL_MS) {
        return res.json({ ...entry.data, cached: true });
      }
      if (age < STALE_TTL_MS) {
        // Stale-while-revalidate: serve immediately, refresh in background
        refreshBucket(bucketKey, reefBeltOnly).catch(() => {});
        return res.json({ ...entry.data, cached: true, stale: true });
      }
    }

    const fresh = await refreshBucket(bucketKey, reefBeltOnly);
    return res.json({ ...fresh, cached: false });
  } catch (error) {
    console.error('[PollutionController] getPollutionMap error:', error.message);
    return res.status(500).json({ success: false, message: 'Failed to load NOAA microplastics data' });
  }
};

/** GET /api/pollution/stats */
const getGlobalStats = async (req, res) => {
  try {
    const data = cache.all.data || (await refreshBucket('all', false));
    const hotspots = data.hotspots || [];
    const total = hotspots.length;
    const critical = hotspots.filter((r) => r.pollutionSeverity === 'Critical').length;
    const pristine = hotspots.filter((r) => r.pollutionSeverity === 'Pristine').length;
    const avgScore = total ? Math.round(hotspots.reduce((s, r) => s + r.score, 0) / total) : 0;
    res.json({
      success: true,
      source: data.source,
      fetchedAt: data.fetchedAt,
      data: { totalHotspots: total, totalReadings: data.totalReadings, critical, pristine, avgScore },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error fetching pollution stats' });
  }
};

/** POST /api/pollution/import — forces cache refresh */
const importDataset = async (req, res) => {
  try {
    const data = await refreshBucket('all', false);
    res.json({ success: true, message: 'Cache refreshed from NOAA NCEI', totalReadings: data.totalReadings });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = { getPollutionMap, getGlobalStats, importDataset };
