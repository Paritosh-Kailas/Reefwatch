/**
 * Species Media Service
 * Fetches open-licensed coral photos & real descriptions in priority order:
 *  1) iNaturalist (/v1/taxa)
 *  2) GBIF (/v1/species/{key}/media and /v1/occurrence/search?mediaType=StillImage)
 *  3) Wikipedia REST (/api/rest_v1/page/summary/{title})
 * Caches results in MongoDB (species_media collection, 30-day TTL).
 */
const https = require('https');
const mongoose = require('mongoose');
const SpeciesMedia = require('../models/SpeciesMedia');

const memCache = new Map();
const MAX_PHOTOS = 6;

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'Reefwatch/1.0 (https://reefwatch-self.vercel.app; ocean conservation)',
          Accept: 'application/json',
        },
        timeout: 10000,
      },
      (res) => {
        if (res.statusCode === 204 || res.statusCode === 404) {
          res.resume();
          return resolve(null);
        }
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
            resolve(body ? JSON.parse(body) : null);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', reject);
  });
}

/**
 * Normalize & validate open license strings.
 * Only CC0, CC-BY, CC-BY-SA, CC-BY-NC, CC-BY-NC-SA, and Public Domain are permitted.
 */
function normalizeOpenLicense(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toLowerCase();
  if (s.includes('all-rights') || s.includes('copyright') || s === 'c' || s === 'arr') {
    return null;
  }
  if (s.includes('cc0') || s.includes('publicdomain/zero') || s === 'pd' || s.includes('public domain')) {
    return 'CC0';
  }
  if (s.includes('by-nc-sa') || s.includes('cc-by-nc-sa')) return 'CC-BY-NC-SA';
  if (s.includes('by-nc') || s.includes('cc-by-nc')) return 'CC-BY-NC';
  if (s.includes('by-sa') || s.includes('cc-by-sa')) return 'CC-BY-SA';
  if (s.includes('by/') || s === 'cc-by' || s.includes('cc by') || s.includes('licenses/by')) {
    return 'CC-BY';
  }
  return null;
}

async function fetchFromINaturalist(scientificName) {
  const data = await fetchJson(
    `https://api.inaturalist.org/v1/taxa?q=${encodeURIComponent(scientificName)}&rank=species`
  ).catch(() => null);

  const taxon =
    data?.results?.find((t) => t.name?.toLowerCase() === scientificName.toLowerCase()) ||
    data?.results?.[0];
  if (!taxon) return [];

  const photos = [];
  const candidates = [];
  if (taxon.default_photo) candidates.push(taxon.default_photo);
  if (Array.isArray(taxon.taxon_photos)) {
    for (const tp of taxon.taxon_photos) {
      if (tp?.photo) candidates.push(tp.photo);
    }
  }

  const seenUrls = new Set();
  for (const p of candidates) {
    const lic = normalizeOpenLicense(p.license_code);
    const url = p.medium_url || p.url;
    if (!lic || !url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    photos.push({
      url,
      thumbnailUrl: p.square_url || url,
      attribution: p.attribution || 'iNaturalist contributor',
      license: lic,
      source: 'iNaturalist',
      sourceUrl: `https://www.inaturalist.org/taxa/${taxon.id}`,
    });
    if (photos.length >= MAX_PHOTOS) break;
  }
  return photos;
}

async function fetchFromGbif(gbifKey) {
  if (!gbifKey) return [];
  const [speciesMedia, occMedia] = await Promise.all([
    fetchJson(`https://api.gbif.org/v1/species/${gbifKey}/media?limit=10`).catch(() => null),
    fetchJson(
      `https://api.gbif.org/v1/occurrence/search?taxonKey=${gbifKey}&mediaType=StillImage&limit=10`
    ).catch(() => null),
  ]);

  const photos = [];
  const seenUrls = new Set();

  const tryAdd = (m, occKey) => {
    if (!m || (m.type && m.type !== 'StillImage')) return;
    const lic = normalizeOpenLicense(m.license);
    const url = m.identifier;
    if (!lic || !url || seenUrls.has(url)) return;
    seenUrls.add(url);
    photos.push({
      url,
      thumbnailUrl: url,
      attribution: m.rightsHolder || m.creator || 'GBIF contributor',
      license: lic,
      source: 'GBIF',
      sourceUrl: occKey
        ? `https://www.gbif.org/occurrence/${occKey}`
        : `https://www.gbif.org/species/${gbifKey}`,
    });
  };

  for (const m of speciesMedia?.results || []) {
    tryAdd(m, null);
    if (photos.length >= MAX_PHOTOS) return photos;
  }

  for (const occ of occMedia?.results || []) {
    for (const m of occ.media || []) {
      tryAdd(m, occ.key);
      if (photos.length >= MAX_PHOTOS) return photos;
    }
  }

  return photos;
}

async function fetchFromWikipedia(scientificName) {
  const title = scientificName.trim().replace(/\s+/g, '_');
  const data = await fetchJson(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`
  ).catch(() => null);

  if (!data || data.type === 'disambiguation') {
    return { photos: [], description: null, descriptionSource: null };
  }

  const photos = [];
  const imgUrl = data.originalimage?.source || data.thumbnail?.source;
  if (imgUrl) {
    photos.push({
      url: imgUrl,
      thumbnailUrl: data.thumbnail?.source || imgUrl,
      attribution: 'Wikimedia Commons / Wikipedia contributor',
      license: 'CC-BY-SA',
      source: 'Wikipedia / Wikimedia Commons',
      sourceUrl: data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
    });
  }

  return {
    photos,
    description: data.extract || null,
    descriptionSource: data.extract
      ? {
          name: 'Wikipedia',
          url: data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
        }
      : null,
  };
}

/**
 * Get licensed photos & real description for a coral species.
 * Checks MongoDB species_media cache first (30-day TTL).
 */
async function getSpeciesMedia({ scientificName, aphiaId = null, gbifKey = null }) {
  const key = scientificName.trim();
  if (!key) return { photos: [], description: null, descriptionSource: null };

  const dbConnected = mongoose.connection.readyState === 1;
  if (dbConnected) {
    const cached = await SpeciesMedia.findOne({ scientificName: key }).lean().catch(() => null);
    if (cached) return cached;
  } else if (memCache.has(key)) {
    return memCache.get(key);
  }

  // Fetch in order: iNaturalist -> GBIF -> Wikipedia
  const [inatPhotos, gbifPhotos, wiki] = await Promise.all([
    fetchFromINaturalist(key),
    fetchFromGbif(gbifKey),
    fetchFromWikipedia(key),
  ]);

  const combined = [];
  const seen = new Set();
  for (const p of [...inatPhotos, ...gbifPhotos, ...wiki.photos]) {
    if (!seen.has(p.url)) {
      seen.add(p.url);
      combined.push(p);
      if (combined.length >= MAX_PHOTOS) break;
    }
  }

  const record = {
    scientificName: key,
    aphiaId,
    gbifKey,
    photos: combined,
    description: wiki.description,
    descriptionSource: wiki.descriptionSource,
    fetchedAt: new Date(),
  };

  if (dbConnected) {
    await SpeciesMedia.findOneAndUpdate(
      { scientificName: key },
      record,
      { upsert: true, new: true }
    ).catch(() => {});
  } else {
    memCache.set(key, record);
  }

  return record;
}

module.exports = { getSpeciesMedia, normalizeOpenLicense };
