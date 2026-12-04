const mongoose = require('mongoose');

const speciesSchema = new mongoose.Schema(
  {
    scientificName: {
      type: String,
      required: [true, 'Scientific name is required'],
      unique: true,
      trim: true,
    },
    commonName: {
      type: String,
      trim: true,
      default: '',
    },
    commonNames: {
      type: [String],
      default: [],
    },
    family: {
      type: String,
      trim: true,
      default: 'Unknown',
      index: true,
    },
    genus: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    order: {
      type: String,
      trim: true,
      default: 'Scleractinia',
    },
    aphiaId: {
      type: Number,
      default: null,
      index: true,
    },
    gbifKey: {
      type: Number,
      default: null,
      index: true,
    },
    category: {
      type: String,
      enum: ['Coral', 'Fish', 'Invertebrate', 'Algae', 'Reptile', 'Mammal'],
      required: true,
    },
    iucnStatus: {
      type: String,
      enum: ['LC', 'NT', 'VU', 'EN', 'CR', 'EW', 'EX', 'DD'],
      default: 'DD',
    },
    morphology: {
      type: String,
      enum: ['Branching', 'Massive', 'Encrusting', 'Foliose', 'Plate', 'Solitary', 'N/A'],
      default: 'N/A',
    },
    depthRangeMeters: {
      min: { type: Number, default: 0 },
      max: { type: Number, default: 50 },
    },
    description: {
      type: String,
      trim: true,
    },
    referenceImages: [
      {
        url: { type: String, required: true },
        caption: String,
      },
    ],
  },
  {
    timestamps: true,
  }
);

speciesSchema.index({ scientificName: 'text', commonName: 'text', commonNames: 'text', family: 'text', genus: 'text' });

module.exports = mongoose.model('Species', speciesSchema);
