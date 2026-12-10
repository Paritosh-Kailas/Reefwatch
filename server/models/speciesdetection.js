const mongoose = require('mongoose');

const boundingBoxSchema = new mongoose.Schema(
  {
    xMin: Number,
    yMin: Number,
    xMax: Number,
    yMax: Number,
  },
  { _id: false }
);

const analysisResultsSchema = new mongoose.Schema(
  {
    coralBleaching: {
      label: { type: String, required: true },
      confidence: { type: Number, required: true, min: 0, max: 1 },
      modelUsed: { type: String, required: true },
    },
    plastic: {
      modelUsed: { type: String, required: true },
      detections: [
        {
          label: { type: String, required: true },
          confidence: { type: Number, required: true, min: 0, max: 1 },
          boundingBox: {
            type: boundingBoxSchema,
            required: true,
          },
        },
      ],
    },
  },
  { _id: false }
);

const speciesDetectionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    imageUrl: {
      type: String,
      required: [true, 'Image URL is required'],
    },
    cloudinaryPublicId: {
      type: String,
      default: '',
    },
    metadata: {
      depthMeters: Number,
      waterTempCelsius: Number,
      location: {
        type: new mongoose.Schema(
          {
            type: {
              type: String,
              enum: ['Point'],
              default: 'Point',
            },
            coordinates: {
              type: [Number], // [longitude, latitude]
              required: true,
            },
          },
          { _id: false }
        ),
        default: undefined,
      },
      scannedAt: {
        type: Date,
        default: Date.now,
      },
    },
    detections: [
      {
        speciesId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'Species',
        },
        label: {
          type: String,
          required: true,
        },
        confidence: {
          type: Number,
          required: true,
          min: 0,
          max: 1,
        },
        boundingBox: {
          type: new mongoose.Schema(
            {
              xMin: Number,
              yMin: Number,
              xMax: Number,
              yMax: Number,
            },
            { _id: false }
          ),
          default: undefined,
        },
      },
    ],
    analysisResults: {
      type: analysisResultsSchema,
      default: undefined,
    },
    modelUsed: {
      type: String,
      default: 'marine-species-yolo-v8',
    },
    rawModelOutput: {
      type: mongoose.Schema.Types.Mixed,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

speciesDetectionSchema.index({ 'metadata.location': '2dsphere' });
speciesDetectionSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('SpeciesDetection', speciesDetectionSchema);
