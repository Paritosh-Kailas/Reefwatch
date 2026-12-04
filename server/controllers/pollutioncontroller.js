/**
 * Pollution Controller
 * Live-fetched archived observations from NOAA NCEI Marine Microplastics
 * (Accession 0306475 / ArcGIS Marine_Microplastics_WGS84 FeatureServer).
 * Pages through the full dataset, caches in memory with TTL + scheduled refresh,
 * and serves zoom/bbox-aggregated GeoJSON + hotspots.
 */
const https = require('https');

const NOAA_LAYER_URL =
  'https://services2.arcgis.com/C8EMgrsFcRFL6LrL/ArcGIS/rest/services/Marine_Microplastics_WGS84/FeatureServer/0/query';

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 min fresh
const STALE_TTL_MS = 60 * 60 * 1000; // 60 min stale-while-revalidate
const PAGE_SIZE = 2000;
const CONCURRENT_PAGES = 4;

const datasetCache = {
  records: null, // normalized array of all NOAA records
  fetchedAt: 0,
  refreshing: null,
};

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Reefwatch/1.0 (ocean-conservation)' }, timeout: 25000 },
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
            const parsed = JSON.parse(body);
            if (parsed.error) return reject(new Error(parsed.error.message || 'NOAA ArcGIS error'));
            resolve(parsed);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('NOAA ArcGIS request timed out')));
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
  if (!Number.isFinite(num) || num <= 0) return 14;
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

async function fetchEntireNoaaDataset() {
  const countParams = new URLSearchParams({
    where: 'Latitude__degree_ IS NOT NULL AND Longitude_degree_ IS NOT NULL',
    returnCountOnly: 'true',
    f: 'json',
  });
  const countRes = await fetchJson(`${NOAA_LAYER_URL}?${countParams.toString()}`);
  const totalCount = Number(countRes?.count) || 0;
  if (totalCount === 0) throw new Error('NOAA NCEI returned 0 microplastics records');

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
    'NCEI_Accession_No__Link',
    'Date_m_d_yyyy',
  ].join(',');

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const allRecords = [];

  for (let startPage = 0; startPage < totalPages; startPage += CONCURRENT_PAGES) {
    const batchPromises = [];
    for (let p = startPage; p < Math.min(totalPages, startPage + CONCURRENT_PAGES); p += 1) {
      const params = new URLSearchParams({
        where: 'Latitude__degree_ IS NOT NULL AND Longitude_degree_ IS NOT NULL',
        outFields,
        orderByFields: 'OBJECTID ASC',
        resultOffset: String(p * PAGE_SIZE),
        resultRecordCount: String(PAGE_SIZE),
        outSR: '4326',
        f: 'geojson',
      });
      batchPromises.push(fetchJson(`${NOAA_LAYER_URL}?${params.toString()}`));
    }

    const pages = await Promise.all(batchPromises);
    for (const payload of pages) {
      if (!Array.isArray(payload?.features)) continue;
      for (const f of payload.features) {
        const props = f.properties || {};
        const coords = f.geometry?.coordinates;
        const lng = Number(coords?.[0] ?? props.Longitude_degree_);
        const lat = Number(coords?.[1] ?? props.Latitude__degree_);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;

        const score = classToScore(props.Concentration_class_text, props.Microplastics_measurement);
        const locationParts = [
          props.Beach_Location,
          props.Country,
          props.Location_Regions,
          props.Location_Oceans,
        ].filter(Boolean);

        allRecords.push({
          id: `ncei-${props.OBJECTID}`,
          lat,
          lng,
          name: locationParts[0] || props.Location_Oceans || 'Ocean Observation',
          location: locationParts.join(', ') || 'Global Ocean',
          score,
          pollutionSeverity: classToSeverity(score),
          concentrationClass: props.Concentration_class_text || 'Unknown',
          measurement: props.Microplastics_measurement,
          unit: props.Unit || null,
          medium: props.Medium || null,
          method: props.Sampling_Method || null,
          sampleDate: formatDate(props.Date_m_d_yyyy),
          shortReference: props.Short_Reference || null,
          doi: props.DOI || null,
          accessionLink:
            props.NCEI_Accession_No__Link || 'https://www.ncei.noaa.gov/products/microplastics',
        });
      }
    }
  }

  return allRecords;
}

async function ensureDataset(forceRefresh = false) {
  const age = Date.now() - datasetCache.fetchedAt;
  if (!forceRefresh && datasetCache.records) {
    if (age < CACHE_TTL_MS) {
      return { records: datasetCache.records, fetchedAt: datasetCache.fetchedAt, cached: true, stale: false };
    }
    if (age < STALE_TTL_MS) {
      if (!datasetCache.refreshing) {
        datasetCache.refreshing = fetchEntireNoaaDataset()
          .then((recs) => {
            datasetCache.records = recs;
            datasetCache.fetchedAt = Date.now();
          })
          .catch((err) => console.warn('[PollutionController] Background refresh failed:', err.message))
          .finally(() => {
            datasetCache.refreshing = null;
          });
      }
      return { records: datasetCache.records, fetchedAt: datasetCache.fetchedAt, cached: true, stale: true };
    }
  }

  if (!datasetCache.refreshing) {
    datasetCache.refreshing = fetchEntireNoaaDataset()
      .then((recs) => {
        datasetCache.records = recs;
        datasetCache.fetchedAt = Date.now();
        return recs;
      })
      .finally(() => {
        datasetCache.refreshing = null;
      });
  }

  const records = await datasetCache.refreshing;
  return { records, fetchedAt: datasetCache.fetchedAt, cached: false, stale: false };
}

// Scheduled background refresh every 15 minutes (unref so it never blocks process exit)
const refreshInterval = setInterval(() => {
  if (datasetCache.records) {
    ensureDataset(true).catch(() => {});
  }
}, CACHE_TTL_MS);
if (refreshInterval.unref) refreshInterval.unref();

function aggregateForZoom(records, zoom) {
  // Grid resolution scales with zoom so clusters are crisp and browser stays fast
  const stepDeg = zoom <= 2 ? 2.0 : zoom <= 4 ? 1.0 : zoom <= 6 ? 0.35 : 0.1;
  const buckets = new Map();

  for (const r of records) {
    const keyLat = Math.round(r.lat / stepDeg) * stepDeg;
    const keyLng = Math.round(r.lng / stepDeg) * stepDeg;
    const key = `${keyLat.toFixed(2)}|${keyLng.toFixed(2)}`;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        id: r.id,
        lat: r.lat,
        lng: r.lng,
        name: r.name,
        location: r.location,
        score: r.score,
        maxScore: r.score,
        count: 1,
        scans: 0,
        pollutionSeverity: r.pollutionSeverity,
        concentrationClass: r.concentrationClass,
        measurement: r.measurement,
        unit: r.unit,
        medium: r.medium,
        method: r.method,
        latestDate: r.sampleDate,
        shortReference: r.shortReference,
        doi: r.doi,
        accessionLink: r.accessionLink,
      });
    } else {
      existing.count += 1;
      if (r.score > existing.maxScore) {
        existing.maxScore = r.score;
        existing.score = r.score;
        existing.pollutionSeverity = r.pollutionSeverity;
        existing.concentrationClass = r.concentrationClass;
        existing.measurement = r.measurement;
        existing.unit = r.unit;
      }
      if (r.sampleDate && (!existing.latestDate || r.sampleDate > existing.latestDate)) {
        existing.latestDate = r.sampleDate;
      }
    }
  }

  return Array.from(buckets.values());
}

/**
 * GET /api/pollution/map
 * Query params:
 *   reefBelt=true|false
 *   minScore=0..100
 *   zoom=1..18
 *   bbox=w,s,e,n (optional)
 *   refresh=true (bypasses cache)
 */
const getPollutionMap = async (req, res) => {
  try {
    const reefBeltOnly = req.query.reefBelt === 'true';
    const forceRefresh = req.query.refresh === 'true';
    const zoom = Math.max(1, Math.min(18, Number(req.query.zoom) || 2));
    const minScore = Math.max(0, Number(req.query.minScore) || 0);

    let bbox = null;
    if (req.query.bbox) {
      const parts = String(req.query.bbox).split(',').map(Number);
      if (parts.length === 4 && parts.every(Number.isFinite)) {
        bbox = parts; // [w, s, e, n]
      }
    }

    const { records, fetchedAt, cached, stale } = await ensureDataset(forceRefresh);

    const filtered = records.filter((r) => {
      if (reefBeltOnly && (r.lat < -32 || r.lat > 32)) return false;
      if (r.score < minScore) return false;
      if (bbox && (r.lng < bbox[0] || r.lng > bbox[2] || r.lat < bbox[1] || r.lat > bbox[3])) {
        return false;
      }
      return true;
    });

    const hotspots = aggregateForZoom(filtered, zoom);
    const avgScore = hotspots.length
      ? Math.round(hotspots.reduce((sum, h) => sum + h.score, 0) / hotspots.length)
      : 0;

    res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=900');
    return res.json({
      success: true,
      source: 'noaa-ncei-arcgis',
      isArchivedSource: true,
      sourceNote:
        'Archived field observations fetched from NOAA NCEI Marine Microplastics (Accession 0306475, not live sensors).',
      fetchedAt: new Date(fetchedAt).toISOString(),
      cached,
      stale,
      datasetTotalRecords: records.length,
      totalReadings: filtered.length,
      hotspotCount: hotspots.length,
      avgScore,
      hotspots,
      geojson: {
        type: 'FeatureCollection',
        features: hotspots.map((h) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [h.lng, h.lat] },
          properties: h,
        })),
      },
    });
  } catch (error) {
    console.error('[PollutionController] getPollutionMap error:', error.message);
    return res.status(502).json({
      success: false,
      message: `Unable to fetch NOAA NCEI microplastics data: ${error.message}`,
    });
  }
};

/** GET /api/pollution/stats */
const getGlobalStats = async (req, res) => {
  try {
    const { records, fetchedAt } = await ensureDataset(false);
    const totalReadings = records.length;
    const critical = records.filter((r) => r.pollutionSeverity === 'Critical').length;
    const pristine = records.filter((r) => r.pollutionSeverity === 'Pristine').length;
    const avgScore = totalReadings
      ? Math.round(records.reduce((s, r) => s + r.score, 0) / totalReadings)
      : 0;
    return res.json({
      success: true,
      source: 'noaa-ncei-arcgis',
      fetchedAt: new Date(fetchedAt).toISOString(),
      data: { totalReadings, critical, pristine, avgScore },
    });
  } catch (error) {
    return res.status(502).json({ success: false, message: error.message });
  }
};

/** POST /api/pollution/import — forces full NOAA dataset refresh */
const importDataset = async (req, res) => {
  try {
    const { records, fetchedAt } = await ensureDataset(true);
    return res.json({
      success: true,
      message: 'Refreshed full NOAA NCEI Marine Microplastics dataset',
      totalReadings: records.length,
      fetchedAt: new Date(fetchedAt).toISOString(),
    });
  } catch (error) {
    return res.status(502).json({ success: false, message: error.message });
  }
};

module.exports = { getPollutionMap, getGlobalStats, importDataset };
