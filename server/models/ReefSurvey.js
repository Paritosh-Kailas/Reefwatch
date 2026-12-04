const mongoose = require('mongoose');

const reefSurveySchema = new mongoose.Schema(
  {
    externalKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    siteName: {
      type: String,
      required: true,
      trim: true,
    },
    countryRegion: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }, // [longitude, latitude]
    },
    surveyDate: {
      type: Date,
      required: true,
      index: true,
    },
    method: {
      type: String,
      trim: true,
      default: 'Quadrat / Transect',
    },
    coralCoverPct: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    algaePct: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    sandRubblePct: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    otherPct: {
      type: Number,
      min: 0,
      max: 100,
      default: null,
    },
    densityClass: {
      type: String,
      enum: ['Dense', 'Moderate', 'Sparse'],
      required: true,
      index: true,
    },
    source: {
      type: String,
      required: true,
      trim: true,
    },
    sourceUrl: {
      type: String,
      required: true,
      trim: true,
    },
    citation: {
      type: String,
      required: true,
      trim: true,
    },
    verified: {
      type: Boolean,
      default: true,
      index: true,
    },
    importedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

reefSurveySchema.index({ location: '2dsphere' });
reefSurveySchema.index({ verified: 1, surveyDate: -1 });

module.exports = mongoose.model('ReefSurvey', reefSurveySchema, 'reef_surveys');
