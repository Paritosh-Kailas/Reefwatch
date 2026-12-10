const SpeciesDetection = require('../models/speciesdetection');
const { detectSpecies } = require('../services/speciesDetectionService');
const ApiError = require('../utils/apierror');

const optionalNumber = (value, fieldName) => {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new ApiError(400, `${fieldName} must be a number`);
  }
  return parsed;
};

/** GET /api/detections */
const getAllDetections = async (req, res, next) => {
  try {
    const data = await SpeciesDetection.find()
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    res.json({ success: true, count: data.length, data });
  } catch (err) {
    next(err);
  }
};

/** GET /api/detections/map */
const getDetectionMap = async (req, res, next) => {
  try {
    const data = await SpeciesDetection.find({
      'metadata.location.type': 'Point',
      'metadata.location.coordinates.0': { $exists: true },
      'metadata.location.coordinates.1': { $exists: true },
    })
      .select('imageUrl detections analysisResults modelUsed metadata.location metadata.depthMeters createdAt')
      .sort({ createdAt: -1 })
      .limit(5000)
      .lean();

    const points = data
      .map((scan) => {
        const [lng, lat] = scan.metadata?.location?.coordinates || [];
        return { ...scan, lng, lat };
      })
      .filter(
        (scan) =>
          Number.isFinite(scan.lat) &&
          Number.isFinite(scan.lng) &&
          scan.lat >= -90 &&
          scan.lat <= 90 &&
          scan.lng >= -180 &&
          scan.lng <= 180
      );

    res.json({ success: true, count: points.length, data: points });
  } catch (err) {
    next(err);
  }
};

/** GET /api/detections/:id */
const getDetectionById = async (req, res, next) => {
  try {
    const doc = await SpeciesDetection.findById(req.params.id).lean();
    if (!doc) return next(new ApiError(404, 'Detection record not found'));
    res.json({ success: true, data: doc });
  } catch (err) {
    next(err);
  }
};

/** POST /api/detections */
const createDetection = async (req, res, next) => {
  try {
    if (!req.file) {
      return next(new ApiError(400, 'Upload an image using the "image" form field'));
    }
    if (!req.user?._id) {
      return next(new ApiError(401, 'Not authorized'));
    }

    const latitude = optionalNumber(req.body.latitude, 'latitude');
    const longitude = optionalNumber(req.body.longitude, 'longitude');
    if ((latitude === undefined) !== (longitude === undefined)) {
      return next(new ApiError(400, 'Provide both latitude and longitude'));
    }
    if (
      latitude !== undefined &&
      (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180)
    ) {
      return next(new ApiError(400, 'Coordinates are outside valid latitude/longitude ranges'));
    }

    const depthMeters = optionalNumber(req.body.depthMeters, 'depthMeters');
    const waterTempCelsius = optionalNumber(req.body.waterTempCelsius, 'waterTempCelsius');
    if (depthMeters !== undefined && depthMeters < 0) {
      return next(new ApiError(400, 'depthMeters cannot be negative'));
    }
    const metadata = {};

    if (latitude !== undefined) {
      metadata.location = { type: 'Point', coordinates: [longitude, latitude] };
    }
    if (depthMeters !== undefined) metadata.depthMeters = depthMeters;
    if (waterTempCelsius !== undefined) metadata.waterTempCelsius = waterTempCelsius;

    const doc = await detectSpecies({
      imageBuffer: req.file.buffer,
      mimeType: req.file.mimetype,
      userId: req.user._id,
      metadata,
    });
    res.status(201).json({ success: true, data: doc });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getAllDetections,
  getDetectionMap,
  getDetectionById,
  createDetection,
};
