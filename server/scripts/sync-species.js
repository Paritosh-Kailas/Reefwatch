/**
 * Syncs the full list of accepted Scleractinia (stony coral) species from GBIF
 * (higherTaxonKey=714, rank=SPECIES, status=ACCEPTED) into MongoDB `species`.
 * Run: node scripts/sync-species.js
 */
require('dotenv').config();
const https = require('https');
const mongoose = require('mongoose');
const Species = require('../models/species');

const GBIF_SCLERACTINIA_KEY = 714;
const PAGE_SIZE = 1000;

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Reefwatch/1.0', Accept: 'application/json' }, timeout: 20000 },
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
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('GBIF request timeout')));
    req.on('error', reject);
  });
}

async function syncScleractiniaSpecies() {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is required to sync species into MongoDB.');
  }

  const shouldClose = mongoose.connection.readyState === 0;
  if (shouldClose) {
    await mongoose.connect(process.env.MONGO_URI);
  }

  let offset = 0;
  let totalSynced = 0;
  let endOfRecords = false;

  while (!endOfRecords) {
    const url = `https://api.gbif.org/v1/species/search?highertaxonKey=${GBIF_SCLERACTINIA_KEY}&rank=SPECIES&status=ACCEPTED&limit=${PAGE_SIZE}&offset=${offset}`;
    const page = await fetchJson(url);
    const results = page?.results || [];
    if (!results.length) break;

    const ops = [];
    for (const r of results) {
      const sci = r.canonicalName || r.scientificName;
      if (!sci) continue;
      const engName =
        r.vernacularNames?.find((v) => v.language === 'eng')?.vernacularName ||
        r.vernacularNames?.[0]?.vernacularName ||
        '';
      const allVernaculars = (r.vernacularNames || [])
        .map((v) => v.vernacularName)
        .filter(Boolean)
        .slice(0, 8);

      ops.push({
        updateOne: {
          filter: { scientificName: sci },
          update: {
            $set: {
              scientificName: sci,
              commonName: engName,
              commonNames: allVernaculars,
              family: r.family || 'Unknown',
              genus: r.genus || sci.split(' ')[0] || '',
              order: r.order || 'Scleractinia',
              category: 'Coral',
              gbifKey: r.key || r.nubKey || null,
            },
          },
          upsert: true,
        },
      });
    }

    if (ops.length) {
      await Species.bulkWrite(ops, { ordered: false });
      totalSynced += ops.length;
    }

    endOfRecords = Boolean(page.endOfRecords) || results.length < PAGE_SIZE;
    offset += PAGE_SIZE;
    console.log(`[sync-species] Synced ${totalSynced} Scleractinia species...`);
  }

  if (shouldClose) {
    await mongoose.connection.close();
  }
  return totalSynced;
}

if (require.main === module) {
  syncScleractiniaSpecies()
    .then((count) => {
      console.log(`[sync-species] Completed. Total synced: ${count}`);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[sync-species] Failed:', err.message);
      process.exit(1);
    });
}

module.exports = { syncScleractiniaSpecies };
