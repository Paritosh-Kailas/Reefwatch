/**
 * Coral Species Catalog Controller
 * Proxies and caches public REST APIs:
 *  - WoRMS (marinespecies.org/rest) — Scleractinia (AphiaID 1363) taxonomy & children
 *  - OBIS (api.obis.org/v3) — geolocated occurrence records
 *  - GBIF (api.gbif.org/v1) — vernacular names, media images, threat status
 */
const https = require('https');

const WORMS_BASE = 'https://www.marinespecies.org/rest';
const OBIS_BASE = 'https://api.obis.org/v3';
const GBIF_BASE = 'https://api.gbif.org/v1';

const SCLERACTINIA_APHIA_ID = 1363;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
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
        if (res.statusCode === 204) {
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
            if (apiCache.size > 200) {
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

// Curated seed of well-known stony corals (Scleractinia) for instant initial catalog browse
// Enriched dynamically with WoRMS/GBIF data when queried
const SEED_SPECIES_NAMES = [
  'Acropora cervicornis',
  'Acropora palmata',
  'Acropora millepora',
  'Porites lobata',
  'Porites astreoides',
  'Montastraea cavernosa',
  'Orbicella annularis',
  'Diploria labyrinthiformis',
  'Pseudodiploria strigosa',
  'Pocillopora damicornis',
  'Stylophora pistillata',
  'Seriatopora hystrix',
  'Fungia fungites',
  'Turbinaria mesenterina',
  'Goniopora lobata',
  'Euphyllia glabrescens',
  'Favia fragum',
  'Meandrina meandrites',
  'Agaricia agaricites',
  'Siderastrea siderea',
  'Dendrogyra cylindrus',
  'Madracis decactis',
  'Tubastraea coccinea',
  'Lophelia pertusa',
];

async function enrichSpeciesSummary(scientificName) {
  const [wormsArr, gbifSearch] = await Promise.all([
    fetchJson(`${WORMS_BASE}/AphiaRecordsByName/${encodeURIComponent(scientificName)}?like=false&marine_only=true`).catch(() => null),
    fetchJson(`${GBIF_BASE}/species/search?q=${encodeURIComponent(scientificName)}&rank=SPECIES&limit=3`).catch(() => null),
  ]);

  const worms = Array.isArray(wormsArr) ? wormsArr.find((r) => r.status === 'accepted') || wormsArr[0] : null;
  const gbif = gbifSearch?.results?.find((r) => r.canonicalName?.toLowerCase() === scientificName.toLowerCase()) || gbifSearch?.results?.[0];

  let imageUrl = null;
  if (gbif?.key) {
    const media = await fetchJson(`${GBIF_BASE}/species/${gbif.key}/media?limit=3`).catch(() => null);
    const img = media?.results?.find((m) => m.type === 'StillImage' && m.identifier);
    if (img) imageUrl = img.identifier;
  }

  const vernacular = gbif?.vernacularNames?.find((v) => v.language === 'eng')?.vernacularName ||
    gbif?.vernacularNames?.[0]?.vernacularName ||
    null;

  return {
    aphiaId: worms?.AphiaID || null,
    gbifKey: gbif?.key || null,
    scientificName: worms?.scientificname || gbif?.canonicalName || scientificName,
    commonName: vernacular,
    authority: worms?.authority || gbif?.authorship || null,
    rank: worms?.rank || gbif?.rank || 'Species',
    family: worms?.family || gbif?.family || null,
    genus: worms?.genus || gbif?.genus || scientificName.split(' ')[0],
    order: worms?.order || 'Scleractinia',
    conservationStatus: gbif?.threatStatuses?.[0] || null,
    imageUrl,
    wormsUrl: worms?.url || (worms?.AphiaID ? `https://www.marinespecies.org/aphia.php?p=taxdetails&id=${worms.AphiaID}` : null),
  };
}

/**
 * GET /api/species/catalog?page=1&limit=12&family=...&genus=...
 */
const listCatalog = async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 12));
    const familyFilter = String(req.query.family || '').trim().toLowerCase();
    const genusFilter = String(req.query.genus || '').trim().toLowerCase();

    // Also fetch WoRMS Scleractinia families for filter dropdown
    const children = await fetchJson(
      `${WORMS_BASE}/AphiaChildrenByAphiaID/${SCLERACTINIA_APHIA_ID}?marine_only=true&offset=1`
    ).catch(() => []);
    const families = Array.isArray(children)
      ? children.filter((c) => c.rank === 'Family').map((c) => c.scientificname).sort()
      : [];

    // Filter seed list by genus first if provided, otherwise paginate then enrich
    let candidates = [...SEED_SPECIES_NAMES];
    if (genusFilter) {
      candidates = candidates.filter((n) => n.toLowerCase().startsWith(genusFilter));
    }

    const enrichedAll = await Promise.all(candidates.map(enrichSpeciesSummary));
    const filtered = enrichedAll.filter((s) => {
      if (familyFilter && String(s.family || '').toLowerCase() !== familyFilter) return false;
      if (genusFilter && String(s.genus || '').toLowerCase() !== genusFilter) return false;
      return true;
    });

    const total = filtered.length;
    const start = (page - 1) * limit;
    const items = filtered.slice(start, start + limit);

    res.set('Cache-Control', 'public, max-age=1800, stale-while-revalidate=3600');
    return res.json({
      success: true,
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      families,
      results: items,
    });
  } catch (err) {
    console.error('[SpeciesCatalog] listCatalog error:', err.message);
    return res.status(502).json({ success: false, message: 'Failed to load coral species catalog' });
  }
};

/**
 * GET /api/species/catalog/search?q=staghorn&limit=10
 * Searches both scientific names and common/vernacular names via WoRMS + GBIF.
 */
const searchCatalog = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 10));
    if (q.length < 2) {
      return res.json({ success: true, results: [] });
    }

    const [wormsSci, wormsVern, gbifRes] = await Promise.all([
      fetchJson(`${WORMS_BASE}/AphiaRecordsByName/${encodeURIComponent(q)}?like=true&marine_only=true`).catch(() => []),
      fetchJson(`${WORMS_BASE}/AphiaRecordsByVernacular/${encodeURIComponent(q)}?like=true`).catch(() => []),
      fetchJson(`${GBIF_BASE}/species/search?q=${encodeURIComponent(q)}&limit=${limit}`).catch(() => ({ results: [] })),
    ]);

    const seen = new Map();
    const addWorms = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const r of arr) {
        if (!r?.scientificname) continue;
        // Prefer Anthozoa / Scleractinia corals when available
        if (r.class && r.class !== 'Anthozoa' && r.order !== 'Scleractinia') continue;
        if (!seen.has(r.scientificname)) {
          seen.set(r.scientificname, {
            aphiaId: r.AphiaID,
            scientificName: r.scientificname,
            commonName: null,
            rank: r.rank,
            family: r.family,
            genus: r.genus,
            order: r.order,
            wormsUrl: r.url,
          });
        }
      }
    };

    addWorms(wormsSci);
    addWorms(wormsVern);

    if (Array.isArray(gbifRes?.results)) {
      for (const g of gbifRes.results) {
        if (!g?.canonicalName) continue;
        if (g.order && g.order !== 'Scleractinia' && g.class !== 'Anthozoa') continue;
        const vernacular = g.vernacularNames?.find((v) => v.language === 'eng')?.vernacularName || null;
        if (!seen.has(g.canonicalName)) {
          seen.set(g.canonicalName, {
            aphiaId: null,
            gbifKey: g.key,
            scientificName: g.canonicalName,
            commonName: vernacular,
            rank: g.rank,
            family: g.family,
            genus: g.genus,
            order: g.order,
          });
        } else if (vernacular && !seen.get(g.canonicalName).commonName) {
          seen.get(g.canonicalName).commonName = vernacular;
        }
      }
    }

    const results = Array.from(seen.values()).slice(0, limit);
    res.set('Cache-Control', 'public, max-age=900');
    return res.json({ success: true, count: results.length, results });
  } catch (err) {
    console.error('[SpeciesCatalog] searchCatalog error:', err.message);
    return res.status(502).json({ success: false, message: 'Species search failed' });
  }
};

/**
 * GET /api/species/catalog/:aphiaId?name=...
 * Returns full taxonomy, GBIF images/vernaculars, and OBIS distribution occurrences.
 */
const getSpeciesDetail = async (req, res) => {
  try {
    const aphiaId = Number(req.params.aphiaId);
    const nameHint = String(req.query.name || '').trim();

    let worms = null;
    let taxonomy = null;
    if (Number.isFinite(aphiaId) && aphiaId > 0) {
      [worms, taxonomy] = await Promise.all([
        fetchJson(`${WORMS_BASE}/AphiaRecordByAphiaID/${aphiaId}`).catch(() => null),
        fetchJson(`${WORMS_BASE}/AphiaClassificationByAphiaID/${aphiaId}`).catch(() => null),
      ]);
    }

    const scientificName = worms?.scientificname || nameHint;
    if (!scientificName) {
      return res.status(404).json({ success: false, message: 'Species not found' });
    }

    const [obis, gbifSearch] = await Promise.all([
      fetchJson(`${OBIS_BASE}/occurrence?scientificname=${encodeURIComponent(scientificName)}&size=120`).catch(() => null),
      fetchJson(`${GBIF_BASE}/species/search?q=${encodeURIComponent(scientificName)}&limit=2`).catch(() => null),
    ]);

    const gbif = gbifSearch?.results?.[0] || null;
    let images = [];
    if (gbif?.key) {
      const media = await fetchJson(`${GBIF_BASE}/species/${gbif.key}/media?limit=6`).catch(() => null);
      images = (media?.results || [])
        .filter((m) => m.type === 'StillImage' && m.identifier)
        .map((m) => ({ url: m.identifier, rightsHolder: m.rightsHolder || null, license: m.license || null }));
    }

    const occurrences = (obis?.results || [])
      .filter((o) => Number.isFinite(o.decimalLatitude) && Number.isFinite(o.decimalLongitude))
      .map((o) => ({
        lat: o.decimalLatitude,
        lng: o.decimalLongitude,
        country: o.country || null,
        year: o.date_year || o.year || null,
      }));

    // Flatten WoRMS linked-list taxonomy tree
    const taxonomyChain = [];
    let cursor = taxonomy;
    while (cursor) {
      taxonomyChain.push({ rank: cursor.rank, name: cursor.scientificname, aphiaId: cursor.AphiaID });
      cursor = cursor.child;
    }

    res.set('Cache-Control', 'public, max-age=1800');
    return res.json({
      success: true,
      data: {
        aphiaId: worms?.AphiaID || aphiaId || null,
        gbifKey: gbif?.key || null,
        scientificName,
        authority: worms?.authority || gbif?.authorship || null,
        commonNames: (gbif?.vernacularNames || []).slice(0, 6).map((v) => v.vernacularName),
        conservationStatus: gbif?.threatStatuses?.[0] || null,
        description: gbif?.descriptions?.[0]?.description || null,
        taxonomy: taxonomyChain,
        images,
        occurrencesTotal: obis?.total || occurrences.length,
        occurrences,
        sources: {
          worms: worms?.url || (aphiaId ? `https://www.marinespecies.org/aphia.php?p=taxdetails&id=${aphiaId}` : null),
          obis: `https://obis.org/taxon/${worms?.AphiaID || aphiaId || ''}`,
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
