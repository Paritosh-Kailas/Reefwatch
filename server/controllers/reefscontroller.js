/**
 * Coral Reefs Controller
 * Proxies UNEP-WCMC / WRI / TNC / WorldFish Global Distribution of Coral Reefs
 * polygon features by map viewport bounding box and zoom level.
 */
const https = require('https');

const REEF_ENDPOINTS = [
  'https://services1.arcgis.com/AXaYBvnJsB5Q7sDF/ArcGIS/rest/services/Coral_Reefs_of_the_World/FeatureServer/0/query',
  'https://services1.arcgis.com/XBhYkoXKJCRHbe7M/ArcGIS/rest/services/Global_Coral_Reef_Distribution/FeatureServer/0/query',
];

const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const bboxCache = new Map();

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Reefwatch/1.0' }, timeout: 8000 },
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
            if (parsed.error) return reject(new Error(parsed.error.message || 'ArcGIS error'));
            resolve(parsed);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Reef service timeout')));
    req.on('error', reject);
  });
}

function getSimplification(zoom) {
  if (zoom <= 3) return { maxAllowableOffset: 0.25, geometryPrecision: 2 };
  if (zoom <= 5) return { maxAllowableOffset: 0.08, geometryPrecision: 3 };
  if (zoom <= 7) return { maxAllowableOffset: 0.02, geometryPrecision: 4 };
  if (zoom <= 10) return { maxAllowableOffset: 0.004, geometryPrecision: 5 };
  return { maxAllowableOffset: 0.0005, geometryPrecision: 6 };
}

/**
 * GET /api/reefs?bbox=west,south,east,north&zoom=4
 */
const getReefsByBbox = async (req, res) => {
  try {
    const zoom = Math.max(1, Math.min(18, Math.round(Number(req.query.zoom) || 3)));
    if (zoom < 3) {
      return res.json({
        type: 'FeatureCollection',
        features: [],
        notice: 'Zoom in to level 3 or higher to load coral reef polygons.',
      });
    }

    const parts = String(req.query.bbox || '').split(',').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
      return res.status(400).json({ success: false, message: 'Invalid bbox parameter (expected west,south,east,north)' });
    }

    // Clamp & quantize bbox to 1-decimal grid so nearby pans hit cache
    const [w, s, e, n] = [
      Math.max(-180, Math.floor(parts[0] * 10) / 10),
      Math.max(-85, Math.floor(parts[1] * 10) / 10),
      Math.min(180, Math.ceil(parts[2] * 10) / 10),
      Math.min(85, Math.ceil(parts[3] * 10) / 10),
    ];

    const cacheKey = `${w},${s},${e},${n}|z${zoom}`;
    const cached = bboxCache.get(cacheKey);
    res.set('Cache-Control', 'public, max-age=900, stale-while-revalidate=1800');

    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return res.json(cached.data);
    }

    const params = new URLSearchParams({
      where: '1=1',
      geometry: `${w},${s},${e},${n}`,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      outSR: '4326',
      resultRecordCount: zoom <= 4 ? '150' : '300',
      f: 'geojson',
    });

    let geojson = null;
    let lastErr = null;
    for (const endpoint of REEF_ENDPOINTS) {
      try {
        geojson = await fetchJson(`${endpoint}?${params.toString()}`);
        if (geojson && Array.isArray(geojson.features)) break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!geojson) {
      return res.status(502).json({
        success: false,
        message: `Coral reef geometry service unavailable: ${lastErr?.message || 'unknown error'}`,
      });
    }

    const response = {
      type: 'FeatureCollection',
      attribution: 'UNEP-WCMC, WorldFish Centre, WRI, TNC (2021)',
      features: geojson.features,
    };

    if (bboxCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = bboxCache.keys().next().value;
      bboxCache.delete(oldestKey);
    }
    bboxCache.set(cacheKey, { ts: Date.now(), data: response });

    return res.json(response);
  } catch (error) {
    console.error('[ReefsController] Error:', error.message);
    return res.status(500).json({ success: false, message: 'Failed to load coral reef polygons' });
  }
};

module.exports = { getReefsByBbox };
