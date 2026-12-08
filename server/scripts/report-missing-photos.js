/**
 * Reports which synced coral species currently have or lack open-licensed photos.
 * Usage: node scripts/report-missing-photos.js [--limit=50]
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Species = require('../models/species');
const SpeciesMedia = require('../models/SpeciesMedia');
const { getSpeciesMedia } = require('../services/speciesMediaService');

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI is required to run report-missing-photos.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const checkLimit = limitArg ? Number(limitArg.split('=')[1]) : 50;

  const speciesList = await Species.find().limit(checkLimit).lean();
  let withPhotos = 0;
  const missing = [];

  for (const sp of speciesList) {
    const sci = sp.scientificName || sp.name;
    let media = await SpeciesMedia.findOne({ scientificName: sci }).lean();
    if (!media) {
      media = await getSpeciesMedia({
        scientificName: sci,
        aphiaId: sp.aphiaId || null,
        gbifKey: sp.gbifKey || null,
      });
    }
    if (media?.photos?.length > 0) {
      withPhotos += 1;
    } else {
      missing.push(sci);
    }
  }

  console.log(`\nChecked ${speciesList.length} species:`);
  console.log(`  With licensed photos : ${withPhotos}`);
  console.log(`  Missing photos       : ${missing.length}`);
  if (missing.length) {
    console.log('\nSpecies without licensed photos:');
    missing.forEach((m) => console.log(`  - ${m}`));
  }

  await mongoose.connection.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
