const mongoose = require('mongoose');

const reportSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Report title is required'],
      trim: true,
    },
    regionLabel: {
      type: String,
      required: true,
      trim: true,
    },
    bbox: {
      west: { type: Number, required: true },
      south: { type: Number, required: true },
      east: { type: Number, required: true },
      north: { type: Number, required: true },
    },
    dateRange: {
      startDate: { type: String, default: null },
      endDate: { type: String, default: null },
    },
    sections: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    narrative: {
      type: String,
      default: '',
    },
    generatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

reportSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('Report', reportSchema, 'reports');
