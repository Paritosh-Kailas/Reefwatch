/**
 * Density Controller
 * Serves verified ReefSurvey records from MongoDB (ingested from NOAA NCEI NCRMP
 * and/or uploaded by admins) with search, density filter, sorting, pagination, and CSV upload.
 */
const mongoose = require('mongoose');
const { Readable } = require('stream');
const csvParser = require('csv-parser');
const { z } = require('zod');
const ReefSurvey = require('../models/ReefSurvey');
const { classifyCoralDensity, getDensityThresholds } = require('../utils/densityClassification');
const { ingestNcrmpSurveys } = require('../scripts/ingest-reef-surveys');
const ApiError = require('../utils/apierror');

const ALLOWED_SORT_FIELDS = {
  siteName: 'siteName',
  countryRegion: 'countryRegion',
  coralCoverPct: 'coralCoverPct',
  algaePct: 'algaePct',
  surveyDate: 'surveyDate',
  densityClass: 'densityClass',
};

/**
 * GET /api/density/map
 * Query params: search, densityClass, sortBy, sortDir, page, limit
 */
const getMapData = async (req, res, next) => {
  try {
    const thresholds = getDensityThresholds();
    if (mongoose.connection.readyState !== 1) {
      return res.json({
        success: true,
        count: 0,
        total: 0,
        page: 1,
        totalPages: 1,
        thresholds,
        sources: [],
        lastIngestedAt: null,
        data: [],
      });
    }

    const search = String(req.query.search || '').trim();
    const densityClass = String(req.query.densityClass || '').trim();
    const sortBy = ALLOWED_SORT_FIELDS[req.query.sortBy] || 'surveyDate';
    const sortDir = req.query.sortDir === 'asc' ? 1 : -1;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));

    const filter = { verified: true };
    if (densityClass && ['Dense', 'Moderate', 'Sparse'].includes(densityClass)) {
      filter.densityClass = densityClass;
    }
    if (search) {
      const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ siteName: re }, { countryRegion: re }, { source: re }];
    }

    const [total, docs, latestDoc, distinctSources] = await Promise.all([
      ReefSurvey.countDocuments(filter),
      ReefSurvey.find(filter)
        .sort({ [sortBy]: sortDir, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ReefSurvey.findOne({ verified: true }).sort({ importedAt: -1 }).select('importedAt').lean(),
      ReefSurvey.aggregate([
        { $match: { verified: true } },
        { $group: { _id: '$source', sourceUrl: { $first: '$sourceUrl' }, citation: { $first: '$citation' } } },
      ]),
    ]);

    const data = docs.map((d) => ({
      id: String(d._id),
      name: d.siteName,
      location: d.countryRegion,
      lat: d.location?.coordinates?.[1] ?? null,
      lng: d.location?.coordinates?.[0] ?? null,
      surveyDate: d.surveyDate ? new Date(d.surveyDate).toISOString().slice(0, 10) : null,
      method: d.method || null,
      coralCoverage: d.coralCoverPct,
      algaeCoverage: d.algaePct,
      sandOrRubble: d.sandRubblePct,
      otherCoverage: d.otherPct,
      densityClass: d.densityClass,
      source: d.source,
      sourceUrl: d.sourceUrl,
      citation: d.citation,
    }));

    return res.json({
      success: true,
      count: data.length,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      thresholds,
      sources: distinctSources.map((s) => ({
        name: s._id,
        url: s.sourceUrl,
        citation: s.citation,
      })),
      lastIngestedAt: latestDoc?.importedAt || null,
      data,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/density/stats
 */
const getGlobalStats = async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json({
        success: true,
        data: { totalReefs: 0, avgCoralCoverage: 0, denseReefs: 0, moderateReefs: 0, sparseReefs: 0 },
      });
    }

    const [agg] = await ReefSurvey.aggregate([
      { $match: { verified: true } },
      {
        $group: {
          _id: null,
          totalReefs: { $sum: 1 },
          avgCoralCoverage: { $avg: '$coralCoverPct' },
          denseReefs: { $sum: { $cond: [{ $eq: ['$densityClass', 'Dense'] }, 1, 0] } },
          moderateReefs: { $sum: { $cond: [{ $eq: ['$densityClass', 'Moderate'] }, 1, 0] } },
          sparseReefs: { $sum: { $cond: [{ $eq: ['$densityClass', 'Sparse'] }, 1, 0] } },
        },
      },
    ]);

    return res.json({
      success: true,
      data: agg
        ? {
            totalReefs: agg.totalReefs,
            avgCoralCoverage: Number((agg.avgCoralCoverage || 0).toFixed(1)),
            denseReefs: agg.denseReefs,
            moderateReefs: agg.moderateReefs,
            sparseReefs: agg.sparseReefs,
          }
        : { totalReefs: 0, avgCoralCoverage: 0, denseReefs: 0, moderateReefs: 0, sparseReefs: 0 },
    });
  } catch (error) {
    return next(error);
  }
};

const csvRowSchema = z.object({
  siteName: z.string().trim().min(1),
  countryRegion: z.string().trim().min(1),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  surveyDate: z.string().trim().min(4),
  method: z.string().trim().optional().default('Transect'),
  coralCoverPct: z.coerce.number().min(0).max(100),
  algaePct: z.union([z.literal(''), z.coerce.number().min(0).max(100)]).optional(),
  sandRubblePct: z.union([z.literal(''), z.coerce.number().min(0).max(100)]).optional(),
  otherPct: z.union([z.literal(''), z.coerce.number().min(0).max(100)]).optional(),
  source: z.string().trim().min(1),
  sourceUrl: z.string().trim().url(),
  citation: z.string().trim().min(1),
});

/**
 * POST /api/density/upload (admin only)
 * Uploads a CSV of reef benthic surveys with schema validation and a verified flag.
 */
const uploadSurveyCsv = async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return next(new ApiError(503, 'MongoDB is not connected.'));
    }
    if (!req.file) {
      return next(new ApiError(400, 'Please upload a CSV file.'));
    }

    const verified = req.body.verified === 'true';
    const rawRows = await new Promise((resolve, reject) => {
      const list = [];
      Readable.from(req.file.buffer)
        .pipe(csvParser())
        .on('data', (row) => list.push(row))
        .on('end', () => resolve(list))
        .on('error', reject);
    });

    if (!rawRows.length) {
      return next(new ApiError(400, 'CSV file is empty.'));
    }

    const ops = [];
    const errors = [];
    rawRows.forEach((row, idx) => {
      const parsed = csvRowSchema.safeParse(row);
      if (!parsed.success) {
        errors.push(`Row ${idx + 2}: ${parsed.error.issues[0]?.message || 'Invalid schema'}`);
        return;
      }
      const d = parsed.data;
      const dateObj = new Date(d.surveyDate);
      if (Number.isNaN(dateObj.getTime())) {
        errors.push(`Row ${idx + 2}: Invalid surveyDate`);
        return;
      }
      const externalKey = `admin-csv-${d.siteName}-${dateObj.toISOString().slice(0, 10)}-${d.lat.toFixed(3)}-${d.lng.toFixed(3)}`;
      ops.push({
        updateOne: {
          filter: { externalKey },
          update: {
            $set: {
              externalKey,
              siteName: d.siteName,
              countryRegion: d.countryRegion,
              location: { type: 'Point', coordinates: [d.lng, d.lat] },
              surveyDate: dateObj,
              method: d.method,
              coralCoverPct: d.coralCoverPct,
              algaePct: d.algaePct === '' || d.algaePct == null ? null : Number(d.algaePct),
              sandRubblePct:
                d.sandRubblePct === '' || d.sandRubblePct == null ? null : Number(d.sandRubblePct),
              otherPct: d.otherPct === '' || d.otherPct == null ? null : Number(d.otherPct),
              densityClass: classifyCoralDensity(d.coralCoverPct),
              source: d.source,
              sourceUrl: d.sourceUrl,
              citation: d.citation,
              verified,
              importedAt: new Date(),
            },
          },
          upsert: true,
        },
      });
    });

    if (errors.length && !ops.length) {
      return next(new ApiError(422, errors.slice(0, 5).join('; ')));
    }

    if (ops.length) {
      await ReefSurvey.bulkWrite(ops, { ordered: false });
    }

    return res.status(201).json({
      success: true,
      imported: ops.length,
      rejected: errors.length,
      errors: errors.slice(0, 10),
      verified,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * POST /api/density/ingest (admin only)
 * Triggers on-demand ingestion from NOAA NCEI NCRMP ERDDAP.
 */
const triggerNcrmpIngest = async (req, res, next) => {
  try {
    const count = await ingestNcrmpSurveys();
    return res.json({ success: true, imported: count });
  } catch (err) {
    return next(err);
  }
};

module.exports = {
  getMapData,
  getGlobalStats,
  uploadSurveyCsv,
  triggerNcrmpIngest,
};
