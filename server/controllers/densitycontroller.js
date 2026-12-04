/**
 * Density Controller
 * Queries verified DensityAnalysis records from MongoDB.
 */
const mongoose = require('mongoose');
const DensityAnalysis = require('../models/densityanalysis');

/**
 * GET /api/density/map
 */
const getMapData = async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json({ success: true, count: 0, data: [] });
    }

    const docs = await DensityAnalysis.find().sort({ createdAt: -1 }).limit(500).lean();
    const data = docs.map((d) => ({
      id: String(d._id),
      name: d.siteName || 'Reef Survey',
      location: d.region || 'Recorded Survey',
      lat: d.location?.coordinates?.[1] ?? null,
      lng: d.location?.coordinates?.[0] ?? null,
      coralCoverage: d.coralCoveragePercent ?? 0,
      algaeCoverage: d.algaeCoveragePercent ?? 0,
      sandOrRubble: d.sandOrRubblePercent ?? 0,
      densityClass: d.densityClassification || 'Moderate',
    }));

    return res.json({ success: true, count: data.length, data });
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

    const docs = await DensityAnalysis.find()
      .select('coralCoveragePercent densityClassification')
      .lean();
    const totalReefs = docs.length;
    const avgCoralCoverage = totalReefs
      ? Math.round(docs.reduce((s, d) => s + (d.coralCoveragePercent || 0), 0) / totalReefs)
      : 0;
    const denseReefs = docs.filter((d) => d.densityClassification === 'Dense').length;
    const sparseReefs = docs.filter((d) => d.densityClassification === 'Sparse').length;

    return res.json({
      success: true,
      data: {
        totalReefs,
        avgCoralCoverage,
        denseReefs,
        moderateReefs: totalReefs - denseReefs - sparseReefs,
        sparseReefs,
      },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = { getMapData, getGlobalStats };
