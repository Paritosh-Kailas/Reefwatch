const mongoose = require('mongoose');

const communityCoralSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    uploaderName: {
      type: String,
      trim: true,
      default: 'Community Diver',
    },
    imageUrl: {
      type: String,
      default: '',
    },
    // Optional direct MongoDB binary storage when Cloudinary is not configured
    imageData: {
      type: Buffer,
      select: false,
    },
    imageContentType: {
      type: String,
      default: 'image/jpeg',
    },
    cloudinaryPublicId: {
      type: String,
      default: '',
    },
    lat: {
      type: Number,
      required: true,
      min: -90,
      max: 90,
    },
    lng: {
      type: Number,
      required: true,
      min: -180,
      max: 180,
    },
    speciesName: {
      type: String,
      trim: true,
      default: null,
      index: true,
    },
    speciesAphiaId: {
      type: Number,
      default: null,
    },
    observationDate: {
      type: String,
      default: () => new Date().toISOString().slice(0, 10),
    },
    depthM: {
      type: Number,
      min: 0,
      max: 500,
      default: null,
    },
    health: {
      type: String,
      enum: ['healthy', 'bleached', 'diseased', 'dead'],
      default: 'healthy',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 600,
      default: null,
    },
    status: {
      type: String,
      enum: ['pending', 'approved'],
      default: 'pending',
      index: true,
    },
  },
  { timestamps: true }
);

communityCoralSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('CommunityCoral', communityCoralSchema);
