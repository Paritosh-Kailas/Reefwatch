const mongoose = require('mongoose');

const photoSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    thumbnailUrl: { type: String, default: '' },
    attribution: { type: String, default: 'Unknown photographer' },
    license: { type: String, required: true },
    source: { type: String, required: true }, // 'iNaturalist' | 'GBIF' | 'Wikipedia / Wikimedia Commons'
    sourceUrl: { type: String, default: '' },
  },
  { _id: false }
);

const speciesMediaSchema = new mongoose.Schema({
  scientificName: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  aphiaId: { type: Number, default: null },
  gbifKey: { type: Number, default: null },
  photos: { type: [photoSchema], default: [] },
  description: { type: String, default: null },
  descriptionSource: {
    name: { type: String, default: null },
    url: { type: String, default: null },
  },
  fetchedAt: {
    type: Date,
    default: Date.now,
    expires: 60 * 60 * 24 * 30, // 30-day TTL
  },
});

module.exports = mongoose.model('SpeciesMedia', speciesMediaSchema, 'species_media');
