/**
 * Coral Species Catalog Controller
 * Full Scleractinia search & detail proxy using MongoDB (`Species` + `SpeciesMedia`),
 * WoRMS REST API, OBIS v3 API, GBIF v1 API, iNaturalist, and Wikipedia REST API.
 */
const https = require('https');
const mongoose = require('mongoose');
const Species = require('../models/species');
const { getSpeciesMedia } = require('../services/speciesMediaService');

const WORMS_BASE = 'https://www.marinespecies.org/rest';
const OBIS_BASE = 'https://api.obis.org/v3';
const GBIF_BASE = 'https://api.gbif.org/v1';

const SCLERACTINIA_APHIA_ID = 1363;
const GBIF_SCLERACTINIA_KEY = 714;
const CACHE_TTL_MS = 30 * 60 * 1000;
const apiCache = new Map();

function fetchJson(url) {
  const cached = apiCache.get(url);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return Promise.resolve(cached.data);
  }

  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'Reefwatch/1.0 (https://reefwatch-self.vercel.app)',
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
          return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          body += c;
        });
        res.on('end', () => {
          try {
            const parsed = body ? JSON.parse(body) : null;
            if (apiCache.size > 300) {
              apiCache.delete(apiCache.keys().next().value);
            }
            apiCache.set(url, { ts: Date.now(), data: parsed });
            resolve(parsed);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`Timeout fetching ${url}`)));
    req.on('error', reject);
  });
}

async function getWormsFamilies() {
  const children = await fetchJson(
    `${WORMS_BASE}/AphiaChildrenByAphiaID/${SCLERACTINIA_APHIA_ID}?marine_only=true&offset=1`
  ).catch(() => []);
  return Array.isArray(children)
    ? children.filter((c) => c.rank === 'Family').map((c) => c.scientificname).sort()
    : [];
}

/**
 * GET /api/species/catalog
 * Returns real total count of Scleractinia species + family filter options.
 * If family or genus filter is specified, returns paginated matching species.
 */
const listCatalog = async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const familyFilter = String(req.query.family || '').trim();
    const genusFilter = String(req.query.genus || '').trim();

    const dbReady = mongoose.connection.readyState === 1;
    let dbCount = 0;
    let dbFamilies = [];
    if (dbReady) {
      dbCount = await Species.countDocuments({ order: 'Scleractinia' }).catch(() => 0);
      if (dbCount > 0) {
        dbFamilies = await Species.distinct('family', { order: 'Scleractinia' }).catch(() => []);
      }
    }

    const families = dbFamilies.length
      ? dbFamilies.filter((f) => f && f !== 'Unknown').sort()
      : await getWormsFamilies();

    let totalCatalogCount = dbCount;
    if (totalCatalogCount === 0) {
      const gbifCountRes = await fetchJson(
        `${GBIF_BASE}/species/search?highertaxonKey=${GBIF_SCLERACTINIA_KEY}&rank=SPECIES&status=ACCEPTED&limit=1`
      ).catch(() => null);
      totalCatalogCount = Number(gbifCountRes?.count) || 0;
    }

    // If no filter is active, return metadata only (search-first landing)
    if (!familyFilter && !genusFilter) {
      res.set('Cache-Control', 'public, max-age=1800, stale-while-revalidate=3600');
      return res.json({
        success: true,
        totalCatalogCount,
        families,
        results: [],
      });
    }

    // Query MongoDB if synced; otherwise query GBIF Scleractinia
    if (dbCount > 0) {
      const query = { order: 'Scleractinia' };
      if (familyFilter) query.family = new RegExp(`^${familyFilter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      if (genusFilter) query.genus = new RegExp(`^${genusFilter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');

      const [total, docs] = await Promise.all([
        Species.countDocuments(query),
        Species.find(query)
          .select('scientificName commonName family genus aphiaId gbifKey')
          .sort({ scientificName: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
      ]);

      return res.json({
        success: true,
        source: 'mongodb',
        totalCatalogCount,
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        families,
        results: docs,
      });
    }

    // Live GBIF fallback when MongoDB species sync has not been run yet
    const qParts = [familyFilter, genusFilter].filter(Boolean).join(' ');
    const offset = (page - 1) * limit;
    const gbifRes = await fetchJson(
      `${GBIF_BASE}/species/search?highertaxonKey=${GBIF_SCLERACTINIA_KEY}&rank=SPECIES&status=ACCEPTED&q=${encodeURIComponent(qParts)}&limit=${limit}&offset=${offset}`
    ).catch(() => ({ count: 0, results: [] }));

    const results = (gbifRes?.results || [])
      .filter((r) => {
        if (familyFilter && String(r.family || '').toLowerCase() !== familyFilter.toLowerCase()) return false;
        if (genusFilter && !String(r.genus || '').toLowerCase().startsWith(genusFilter.toLowerCase())) return false;
        return true;
      })
      .map((r) => ({
        scientificName: r.canonicalName || r.scientificName,
        commonName: r.vernacularNames?.find((v) => v.language === 'eng')?.vernacularName || '',
        family: r.family || 'Unknown',
        genus: r.genus || '',
        gbifKey: r.key || r.nubKey || null,
        aphiaId: null,
      }));

    return res.json({
      success: true,
      source: 'gbif-live',
      totalCatalogCount,
      page,
      limit,
      total: Number(gbifRes?.count) || results.length,
      totalPages: Math.max(1, Math.ceil((Number(gbifRes?.count) || results.length) / limit)),
      families,
      results,
    });
  } catch (err) {
    console.error('[SpeciesCatalog] listCatalog error:', err.message);
    return res.status(502).json({ success: false, message: 'Failed to load coral species catalog' });
  }
};

/**
 * GET /api/species/catalog/search?q=staghorn&family=...&genus=...&page=1&limit=20
 * Searches scientific AND common names across synced MongoDB Scleractinia (or GBIF + WoRMS live).
 */
const searchCatalog = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const familyFilter = String(req.query.family || '').trim();
    const genusFilter = String(req.query.genus || '').trim();
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

    if (q.length < 2 && !familyFilter && !genusFilter) {
      return res.json({ success: true, total: 0, page: 1, totalPages: 1, results: [] });
    }

    const dbReady = mongoose.connection.readyState === 1;
    const dbCount = dbReady ? await Species.countDocuments({ order: 'Scleractinia' }).catch(() => 0) : 0;

    if (dbCount > 0) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const filter = { order: 'Scleractinia' };
      if (q.length >= 2) {
        const re = new RegExp(escaped, 'i');
        filter.$or = [{ scientificName: re }, { commonName: re }, { commonNames: re }];
      }
      if (familyFilter) {
        filter.family = new RegExp(`^${familyFilter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      }
      if (genusFilter) {
        filter.genus = new RegExp(`^${genusFilter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
      }

      const [total, docs] = await Promise.all([
        Species.countDocuments(filter),
        Species.find(filter)
          .select('scientificName commonName family genus aphiaId gbifKey')
          .sort({ scientificName: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
      ]);

      return res.json({
        success: true,
        source: 'mongodb',
        total,
        page,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        results: docs,
      });
    }

    // Live GBIF suggest/search + WoRMS vernacular fallback when MongoDB isn't synced yet
    const [gbifSuggest, gbifSearch, wormsVern] = await Promise.all([
      fetchJson(`${GBIF_BASE}/species/suggest?q=${encodeURIComponent(q)}&limit=15`).catch(() => []),
      fetchJson(
        `${GBIF_BASE}/species/search?highertaxonKey=${GBIF_SCLERACTINIA_KEY}&rank=SPECIES&status=ACCEPTED&q=${encodeURIComponent(q)}&limit=${limit}&offset=${(page - 1) * limit}`
      ).catch(() => ({ results: [], count: 0 })),
      fetchJson(`${WORMS_BASE}/AphiaRecordsByVernacular/${encodeURIComponent(q)}?like=true`).catch(() => []),
    ]);

    const seen = new Map();
    const addItem = (item) => {
      if (!item?.scientificName) return;
      if (familyFilter && String(item.family || '').toLowerCase() !== familyFilter.toLowerCase()) return;
      if (genusFilter && !String(item.genus || '').toLowerCase().startsWith(genusFilter.toLowerCase())) return;
      const key = item.scientificName.toLowerCase();
      if (!seen.has(key)) seen.set(key, item);
      else if (item.commonName && !seen.get(key).commonName) seen.get(key).commonName = item.commonName;
    };

    for (const s of Array.isArray(gbifSuggest) ? gbifSuggest : []) {
      if (s.orderKey !== GBIF_SCLERACTINIA_KEY && s.order !== 'Scleractinia') continue;
      if (s.rank !== 'SPECIES') continue;
      addItem({
        scientificName: s.canonicalName || s.scientificName,
        commonName: '',
        family: s.family || '',
        genus: s.genus || '',
        gbifKey: s.key || s.nubKey || null,
        aphiaId: null,
      });
    }

    for (const r of gbifSearch?.results || []) {
      const eng = r.vernacularNames?.find((v) => v.language === 'eng')?.vernacularName || '';
      addItem({
        scientificName: r.canonicalName || r.scientificName,
        commonName: eng,
        family: r.family || '',
        genus: r.genus || '',
        gbifKey: r.key || r.nubKey || null,
        aphiaId: null,
      });
    }

    for (const w of Array.isArray(wormsVern) ? wormsVern : []) {
      if (w.order !== 'Scleractinia' || w.rank !== 'Species') continue;
      addItem({
        scientificName: w.scientificname,
        commonName: q,
        family: w.family || '',
        genus: w.genus || '',
        aphiaId: w.AphiaID || null,
        gbifKey: null,
      });
    }

    const list = Array.from(seen.values());
    return res.json({
      success: true,
      source: 'gbif-worms-live',
      total: Number(gbifSearch?.count) || list.length,
      page,
      totalPages: Math.max(1, Math.ceil((Number(gbifSearch?.count) || list.length) / limit)),
      results: list.slice(0, limit),
    });
  } catch (err) {
    console.error('[SpeciesCatalog] searchCatalog error:', err.message);
    return res.status(502).json({ success: false, message: 'Species search failed' });
  }
};

/**
 * GET /api/species/catalog/:aphiaId?name=...
 * Returns WoRMS taxonomy, OBIS occurrences, and licensed photos + real description.
 */
const getSpeciesDetail = async (req, res) => {
  try {
    const aphiaIdParam = Number(req.params.aphiaId);
    const nameHint = String(req.query.name || '').trim();

    let worms = null;
    let taxonomy = null;
    if (Number.isFinite(aphiaIdParam) && aphiaIdParam > 0) {
      [worms, taxonomy] = await Promise.all([
        fetchJson(`${WORMS_BASE}/AphiaRecordByAphiaID/${aphiaIdParam}`).catch(() => null),
        fetchJson(`${WORMS_BASE}/AphiaClassificationByAphiaID/${aphiaIdParam}`).catch(() => null),
      ]);
    } else if (nameHint) {
      const arr = await fetchJson(
        `${WORMS_BASE}/AphiaRecordsByName/${encodeURIComponent(nameHint)}?like=false&marine_only=true`
      ).catch(() => null);
      worms = Array.isArray(arr) ? arr.find((r) => r.status === 'accepted') || arr[0] : null;
      if (worms?.AphiaID) {
        taxonomy = await fetchJson(`${WORMS_BASE}/AphiaClassificationByAphiaID/${worms.AphiaID}`).catch(() => null);
      }
    }

    const scientificName = worms?.scientificname || nameHint;
    if (!scientificName) {
      return res.status(404).json({ success: false, message: 'Species not found' });
    }

    const [obis, gbifSearch] = await Promise.all([
      fetchJson(`${OBIS_BASE}/occurrence?scientificname=${encodeURIComponent(scientificName)}&size=120`).catch(() => null),
      fetchJson(
        `${GBIF_BASE}/species/search?highertaxonKey=${GBIF_SCLERACTINIA_KEY}&q=${encodeURIComponent(scientificName)}&limit=2`
      ).catch(() => null),
    ]);

    const gbif =
      gbifSearch?.results?.find((r) => r.canonicalName?.toLowerCase() === scientificName.toLowerCase()) ||
      gbifSearch?.results?.[0] ||
      null;

    // Fetch licensed photos & real description (cached 30 days in MongoDB species_media)
    const media = await getSpeciesMedia({
      scientificName,
      aphiaId: worms?.AphiaID || null,
      gbifKey: gbif?.key || null,
    });

    const occurrences = (obis?.results || [])
      .filter((o) => Number.isFinite(o.decimalLatitude) && Number.isFinite(o.decimalLongitude))
      .map((o) => ({
        lat: o.decimalLatitude,
        lng: o.decimalLongitude,
        country: o.country || null,
        year: o.date_year || o.year || null,
      }));

    const taxonomyChain = [];
    let cursor = taxonomy;
    while (cursor) {
      taxonomyChain.push({ rank: cursor.rank, name: cursor.scientificname, aphiaId: cursor.AphiaID });
      cursor = cursor.child;
    }

    const effectiveAphiaId = worms?.AphiaID || (aphiaIdParam > 0 ? aphiaIdParam : null);

    res.set('Cache-Control', 'public, max-age=1800');
    return res.json({
      success: true,
      data: {
        aphiaId: effectiveAphiaId,
        gbifKey: gbif?.key || null,
        scientificName,
        authority: worms?.authority || gbif?.authorship || null,
        commonNames: (gbif?.vernacularNames || [])
          .filter((v) => v.language === 'eng' || !v.language)
          .slice(0, 6)
          .map((v) => v.vernacularName),
        conservationStatus: gbif?.threatStatuses?.[0] || null,
        description: media?.description || null,
        descriptionSource: media?.descriptionSource || null,
        taxonomy: taxonomyChain,
        images: media?.photos || [],
        occurrencesTotal: obis?.total || occurrences.length,
        occurrences,
        sources: {
          worms:
            worms?.url ||
            (effectiveAphiaId ? `https://www.marinespecies.org/aphia.php?p=taxdetails&id=${effectiveAphiaId}` : null),
          obis: effectiveAphiaId ? `https://obis.org/taxon/${effectiveAphiaId}` : null,
          gbif: gbif?.key ? `https://www.gbif.org/species/${gbif.key}` : null,
        },
      },
    });
  } catch (err) {
    console.error('[SpeciesCatalog] getSpeciesDetail error:', err.message);
    return res.status(502).json({ success: false, message: 'Failed to fetch species details' });
  }
};

module.exports = { listCatalog, searchCatalog, getSpeciesDetail };
