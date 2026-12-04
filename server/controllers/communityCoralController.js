/**
 * Community Coral Observations Controller
 * Stores geotagged coral photos in Supabase Storage + Postgres (with RLS),
 * strips EXIF metadata server-side, validates MIME/size, and rate-limits per user.
 */
const crypto = require('crypto');
const { supabase, CORAL_BUCKET } = require('../config/supabase');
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
  if (prev.length >= RATE_LIMIT_MAX) {
    return false;
  }
  prev.push(now);
  uploadTimestamps.set(userId, prev);
  return true;
}

/**
 * Strip JPEG APP1 (EXIF/XMP) and APP13 (IPTC) metadata segments from a Buffer
 * so private GPS/camera metadata is never stored publicly.
 */
function stripExifFromBuffer(buffer, mimeType) {
  if (!mimeType.includes('jpeg') && !mimeType.includes('jpg')) {
    return buffer;
  }
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return buffer;
  }

  const chunks = [buffer.subarray(0, 2)]; // SOI
  let offset = 2;

  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const marker = buffer[offset + 1];
    // SOS (Start of Scan) or EOI -> copy remainder verbatim
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const segmentLength = buffer.readUInt16BE(offset + 2);
    if (segmentLength < 2 || offset + 2 + segmentLength > buffer.length) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    // Skip APP1 (0xE1 - EXIF/XMP) and APP13 (0xED - IPTC)
    if (marker !== 0xe1 && marker !== 0xed) {
      chunks.push(buffer.subarray(offset, offset + 2 + segmentLength));
    }
    offset += 2 + segmentLength;
  }

  return Buffer.concat(chunks);
}

/**
 * GET /api/community-corals
 * Query params: species (optional), includePending (admin only)
 */
const listObservations = async (req, res, next) => {
  try {
    if (!supabase) {
      return res.json({
        success: true,
        configured: false,
        data: [],
        notice: 'Supabase storage is not configured yet.',
      });
    }

    let query = supabase
      .from('coral_observations')
      .select('id, user_id, uploader_name, image_url, lat, lng, species_name, species_aphia_id, observation_date, depth_m, health, notes, status, created_at')
      .order('created_at', { ascending: false })
      .limit(500);

    const includePending = req.query.includePending === 'true' && req.user?.role === 'admin';
    if (!includePending) {
      query = query.eq('status', 'approved');
    }
    if (req.query.species) {
      query = query.ilike('species_name', `%${req.query.species}%`);
    }

    const { data, error } = await query;
    if (error) throw new ApiError(502, `Supabase query failed: ${error.message}`);

    return res.json({
      success: true,
      configured: true,
      count: data?.length || 0,
      data: data || [],
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * POST /api/community-corals
 * Multipart form-data: image, lat, lng, speciesName, speciesAphiaId, observationDate, depthM, health, notes
 */
const createObservation = async (req, res, next) => {
  try {
    if (!supabase) {
      return next(new ApiError(503, 'Community photo storage (Supabase) is not configured on the server yet.'));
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
    const ext = (file.originalname.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    const objectPath = `${userId}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;

    const { error: uploadErr } = await supabase.storage
      .from(CORAL_BUCKET)
      .upload(objectPath, cleanBuffer, {
        contentType: file.mimetype,
        upsert: false,
      });

    if (uploadErr) {
      return next(new ApiError(502, `Image upload failed: ${uploadErr.message}`));
    }

    const { data: pub } = supabase.storage.from(CORAL_BUCKET).getPublicUrl(objectPath);
    const initialStatus =
      process.env.AUTO_APPROVE_CORAL_UPLOADS === 'true' || req.user.role === 'admin'
        ? 'approved'
        : 'pending';

    const row = {
      user_id: userId,
      uploader_name: req.user.name || 'Community Diver',
      image_url: pub.publicUrl,
      image_path: objectPath,
      lat,
      lng,
      species_name: req.body.speciesName ? String(req.body.speciesName).trim().slice(0, 120) : null,
      species_aphia_id: req.body.speciesAphiaId ? Number(req.body.speciesAphiaId) : null,
      observation_date: req.body.observationDate || new Date().toISOString().slice(0, 10),
      depth_m: depthM,
      health,
      notes: req.body.notes ? String(req.body.notes).trim().slice(0, 600) : null,
      status: initialStatus,
    };

    const { data: inserted, error: dbErr } = await supabase
      .from('coral_observations')
      .insert(row)
      .select()
      .single();

    if (dbErr) {
      await supabase.storage.from(CORAL_BUCKET).remove([objectPath]).catch(() => {});
      return next(new ApiError(502, `Database insert failed: ${dbErr.message}`));
    }

    return res.status(201).json({
      success: true,
      message:
        initialStatus === 'approved'
          ? 'Coral observation published to the global map!'
          : 'Coral observation submitted for moderation review.',
      data: inserted,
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
    if (!supabase) return next(new ApiError(503, 'Supabase not configured'));
    const nextStatus = req.body.status === 'pending' ? 'pending' : 'approved';
    const { data, error } = await supabase
      .from('coral_observations')
      .update({ status: nextStatus })
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) return next(new ApiError(404, `Observation not found: ${error.message}`));
    return res.json({ success: true, data });
  } catch (err) {
    return next(err);
  }
};

/**
 * DELETE /api/community-corals/:id (owner or admin)
 */
const deleteObservation = async (req, res, next) => {
  try {
    if (!supabase) return next(new ApiError(503, 'Supabase not configured'));
    const { data: existing, error: fetchErr } = await supabase
      .from('coral_observations')
      .select('id, user_id, image_path')
      .eq('id', req.params.id)
      .single();

    if (fetchErr || !existing) {
      return next(new ApiError(404, 'Observation not found'));
    }
    if (existing.user_id !== String(req.user._id) && req.user.role !== 'admin') {
      return next(new ApiError(403, 'You can only delete your own uploads'));
    }

    await supabase.storage.from(CORAL_BUCKET).remove([existing.image_path]).catch(() => {});
    const { error: delErr } = await supabase
      .from('coral_observations')
      .delete()
      .eq('id', req.params.id);
    if (delErr) return next(new ApiError(502, delErr.message));

    return res.json({ success: true, message: 'Observation deleted' });
  } catch (err) {
    return next(err);
  }
};

module.exports = {
  listObservations,
  createObservation,
  moderateObservation,
  deleteObservation,
};
