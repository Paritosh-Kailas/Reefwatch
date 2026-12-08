/**
 * Community Coral Observations Controller (MongoDB-backed)
 * Stores geotagged coral observations directly in MongoDB (CommunityCoral model).
 * Images are EXIF-stripped server-side and stored either in Cloudinary (if configured)
 * or directly as a Buffer in MongoDB served via GET /api/community-corals/:id/image.
 */
const mongoose = require('mongoose');
const CommunityCoral = require('../models/CommunityCoral');
const cloudinary = require('../config/cloudinary');
const ApiError = require('../utils/apierror');

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const VALID_HEALTH = new Set(['healthy', 'bleached', 'diseased', 'dead']);

// Simple per-user sliding window rate limiter: max 5 uploads per 15 minutes
const uploadTimestamps = new Map();
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

function checkRateLimit(userId) {
  const now = Date.now();
  const prev = (uploadTimestamps.get(userId) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (prev.length >= RATE_LIMIT_MAX) return false;
  prev.push(now);
  uploadTimestamps.set(userId, prev);
  return true;
}

function isDbReady() {
  return mongoose.connection.readyState === 1;
}

function isCloudinaryConfigured() {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  return (
    Boolean(CLOUDINARY_CLOUD_NAME && CLOUDINARY_API_KEY && CLOUDINARY_API_SECRET) &&
    !CLOUDINARY_CLOUD_NAME.startsWith('your_')
  );
}

/**
 * Strip JPEG APP1 (EXIF/XMP) and APP13 (IPTC) metadata segments from a Buffer
 * so private GPS/camera metadata is never stored publicly.
 */
function stripExifFromBuffer(buffer, mimeType) {
  if (!mimeType.includes('jpeg') && !mimeType.includes('jpg')) return buffer;
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return buffer;

  const chunks = [buffer.subarray(0, 2)];
  let offset = 2;

  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const segmentLength = buffer.readUInt16BE(offset + 2);
    if (segmentLength < 2 || offset + 2 + segmentLength > buffer.length) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    if (marker !== 0xe1 && marker !== 0xed) {
      chunks.push(buffer.subarray(offset, offset + 2 + segmentLength));
    }
    offset += 2 + segmentLength;
  }

  return Buffer.concat(chunks);
}

function uploadBufferToCloudinary(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: 'reefwatch/community-corals', resource_type: 'image' },
      (err, result) => {
        if (err) return reject(err);
        return resolve({ url: result.secure_url, publicId: result.public_id });
      }
    );
    stream.end(buffer);
  });
}

function serializeObservation(doc, req) {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const imageUrl = doc.imageUrl || `${baseUrl}/api/community-corals/${doc._id}/image`;
  return {
    id: String(doc._id),
    user_id: String(doc.userId),
    uploader_name: doc.uploaderName,
    image_url: imageUrl,
    lat: doc.lat,
    lng: doc.lng,
    species_name: doc.speciesName,
    species_aphia_id: doc.speciesAphiaId,
    observation_date: doc.observationDate,
    depth_m: doc.depthM,
    health: doc.health,
    notes: doc.notes,
    status: doc.status,
    created_at: doc.createdAt,
  };
}

/**
 * GET /api/community-corals
 */
const listObservations = async (req, res, next) => {
  try {
    if (!isDbReady()) {
      return res.json({
        success: true,
        configured: false,
        data: [],
        notice: 'MongoDB is not connected; community coral observations unavailable.',
      });
    }

    const filter = {};
    const includePending = req.query.includePending === 'true' && req.user?.role === 'admin';
    if (!includePending) {
      filter.status = 'approved';
    }
    if (req.query.species) {
      filter.speciesName = { $regex: String(req.query.species), $options: 'i' };
    }

    const docs = await CommunityCoral.find(filter)
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();

    return res.json({
      success: true,
      configured: true,
      count: docs.length,
      data: docs.map((d) => serializeObservation(d, req)),
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * GET /api/community-corals/:id/image
 */
const getObservationImage = async (req, res, next) => {
  try {
    if (!isDbReady()) return next(new ApiError(503, 'Database not connected'));
    const doc = await CommunityCoral.findById(req.params.id).select('+imageData imageContentType imageUrl');
    if (!doc) return next(new ApiError(404, 'Observation not found'));
    if (doc.imageUrl) return res.redirect(doc.imageUrl);
    if (!doc.imageData) return next(new ApiError(404, 'Image not found'));

    res.set('Content-Type', doc.imageContentType || 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    return res.send(doc.imageData);
  } catch (err) {
    return next(err);
  }
};

/**
 * POST /api/community-corals
 */
const createObservation = async (req, res, next) => {
  try {
    if (!isDbReady()) {
      return next(new ApiError(503, 'MongoDB is not connected. Set MONGO_URI on the server to save uploads.'));
    }

    const userId = String(req.user._id);
    if (!checkRateLimit(userId)) {
      return next(new ApiError(429, 'Upload rate limit reached (max 5 photos per 15 minutes).'));
    }

    const file = req.file;
    if (!file) {
      return next(new ApiError(400, 'Please attach a coral image (JPG, PNG, WebP, or HEIC, max 10 MB).'));
    }
    if (!ALLOWED_MIME_TYPES.has(file.mimetype.toLowerCase())) {
      return next(new ApiError(400, 'Unsupported image type. Allowed: JPG, PNG, WebP, HEIC.'));
    }

    const lat = Number(req.body.lat);
    const lng = Number(req.body.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return next(new ApiError(422, 'Valid latitude (-90..90) and longitude (-180..180) are required.'));
    }

    const health = String(req.body.health || 'healthy').toLowerCase();
    if (!VALID_HEALTH.has(health)) {
      return next(new ApiError(422, 'Health must be healthy, bleached, diseased, or dead.'));
    }

    const depthM = req.body.depthM ? Number(req.body.depthM) : null;
    if (depthM !== null && (!Number.isFinite(depthM) || depthM < 0 || depthM > 500)) {
      return next(new ApiError(422, 'Depth must be between 0 and 500 metres.'));
    }

    const cleanBuffer = stripExifFromBuffer(file.buffer, file.mimetype.toLowerCase());
    let imageUrl = '';
    let cloudinaryPublicId = '';
    let imageData = cleanBuffer;

    if (isCloudinaryConfigured()) {
      const uploaded = await uploadBufferToCloudinary(cleanBuffer);
      imageUrl = uploaded.url;
      cloudinaryPublicId = uploaded.publicId;
      imageData = undefined;
    }

    const initialStatus =
      process.env.AUTO_APPROVE_CORAL_UPLOADS === 'true' || req.user.role === 'admin'
        ? 'approved'
        : 'pending';

    const doc = await CommunityCoral.create({
      userId: req.user._id,
      uploaderName: req.user.name || 'Community Diver',
      imageUrl,
      imageData,
      imageContentType: file.mimetype,
      cloudinaryPublicId,
      lat,
      lng,
      speciesName: req.body.speciesName ? String(req.body.speciesName).trim().slice(0, 120) : null,
      speciesAphiaId: req.body.speciesAphiaId ? Number(req.body.speciesAphiaId) : null,
      observationDate: req.body.observationDate || new Date().toISOString().slice(0, 10),
      depthM,
      health,
      notes: req.body.notes ? String(req.body.notes).trim().slice(0, 600) : null,
      status: initialStatus,
    });

    return res.status(201).json({
      success: true,
      message:
        initialStatus === 'approved'
          ? 'Coral observation published to the global map!'
          : 'Coral observation saved in MongoDB for moderation review.',
      data: serializeObservation(doc, req),
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * PATCH /api/community-corals/:id/moderate (admin only)
 */
const moderateObservation = async (req, res, next) => {
  try {
    if (!isDbReady()) return next(new ApiError(503, 'Database not connected'));
    const nextStatus = req.body.status === 'pending' ? 'pending' : 'approved';
    const doc = await CommunityCoral.findByIdAndUpdate(
      req.params.id,
      { status: nextStatus },
      { new: true }
    );
    if (!doc) return next(new ApiError(404, 'Observation not found'));
    return res.json({ success: true, data: serializeObservation(doc, req) });
  } catch (err) {
    return next(err);
  }
};

/**
 * DELETE /api/community-corals/:id (owner or admin)
 */
const deleteObservation = async (req, res, next) => {
  try {
    if (!isDbReady()) return next(new ApiError(503, 'Database not connected'));
    const existing = await CommunityCoral.findById(req.params.id);
    if (!existing) return next(new ApiError(404, 'Observation not found'));

    if (String(existing.userId) !== String(req.user._id) && req.user.role !== 'admin') {
      return next(new ApiError(403, 'You can only delete your own uploads'));
    }

    if (existing.cloudinaryPublicId && isCloudinaryConfigured()) {
      await cloudinary.uploader.destroy(existing.cloudinaryPublicId).catch(() => {});
    }

    await existing.deleteOne();
    return res.json({ success: true, message: 'Observation deleted' });
  } catch (err) {
    return next(err);
  }
};

module.exports = {
  listObservations,
  getObservationImage,
  createObservation,
  moderateObservation,
  deleteObservation,
};
