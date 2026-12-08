const { z } = require('zod');
const PDFDocument = require('pdfkit');
const Report = require('../models/report');
const { generateResearchReport } = require('../services/reportGeneratorService');
const ApiError = require('../utils/apierror');

const generateSchema = z.object({
  title: z.string().trim().max(140).optional(),
  regionLabel: z.string().trim().min(1, 'Region name is required').max(120),
  bbox: z.object({
    west: z.coerce.number().min(-180).max(180),
    south: z.coerce.number().min(-90).max(90),
    east: z.coerce.number().min(-180).max(180),
    north: z.coerce.number().min(-90).max(90),
  }),
  dateRange: z
    .object({
      startDate: z.string().nullable().optional(),
      endDate: z.string().nullable().optional(),
    })
    .optional(),
});

/** GET /api/reports — list owner's saved reports */
const getAllReports = async (req, res, next) => {
  try {
    const data = await Report.find({ userId: req.user._id }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, count: data.length, data });
  } catch (err) {
    next(err);
  }
};

/** GET /api/reports/:id — owner only */
const getReportById = async (req, res, next) => {
  try {
    const doc = await Report.findById(req.params.id).lean();
    if (!doc) return next(new ApiError(404, 'Report not found'));
    if (String(doc.userId) !== String(req.user._id)) {
      return next(new ApiError(403, 'You do not have access to this report'));
    }
    res.json({ success: true, data: doc });
  } catch (err) {
    next(err);
  }
};

/** POST /api/reports/generate — compute real report and save to MongoDB */
const createReport = async (req, res, next) => {
  try {
    const parsed = generateSchema.safeParse(req.body);
    if (!parsed.success) {
      return next(new ApiError(422, parsed.error.issues[0]?.message || 'Invalid report parameters'));
    }

    const generated = await generateResearchReport(parsed.data);
    const doc = await Report.create({
      userId: req.user._id,
      ...generated,
      generatedAt: new Date(),
    });

    res.status(201).json({ success: true, data: doc });
  } catch (err) {
    next(err);
  }
};

/** GET /api/reports/:id/pdf — lightweight PDF export via pdfkit (owner only) */
const downloadReportPdf = async (req, res, next) => {
  try {
    const docData = await Report.findById(req.params.id).lean();
    if (!docData) return next(new ApiError(404, 'Report not found'));
    if (String(docData.userId) !== String(req.user._id)) {
      return next(new ApiError(403, 'You do not have access to this report'));
    }

    const pdf = new PDFDocument({ margin: 48, size: 'A4' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="reefwatch-report-${String(docData._id).slice(-6)}.pdf"`
    );
    pdf.pipe(res);

    const s = docData.sections || {};
    pdf.fontSize(20).fillColor('#0f766e').text(docData.title || 'Reefwatch Research Report');
    pdf.moveDown(0.3);
    pdf.fontSize(10).fillColor('#475569').text(
      `Region: ${docData.regionLabel} | Generated: ${new Date(docData.generatedAt || docData.createdAt).toUTCString()}`
    );
    pdf.moveDown();

    pdf.fontSize(12).fillColor('#0f172a').text('Executive Summary', { underline: true });
    pdf.moveDown(0.3);
    pdf.fontSize(10).fillColor('#334155').text(docData.narrative || 'No narrative available.');
    pdf.moveDown();

    if (s.microplastics) {
      pdf.fontSize(12).fillColor('#0f172a').text('1. Marine Microplastics (NOAA NCEI)', { underline: true });
      pdf.fontSize(10).fillColor('#334155').text(
        `Observations: ${s.microplastics.count} | Avg Class Score: ${s.microplastics.avgScore}/100 | Max Score: ${s.microplastics.maxScore}/100`
      );
      if (s.microplastics.nearReefsCount != null) {
        pdf.text(`Observations within 50 km of reef surveys: ${s.microplastics.nearReefsCount}`);
      }
      pdf.moveDown();
    }

    if (s.reefStatus) {
      pdf.fontSize(12).fillColor('#0f172a').text('2. Reef Benthic Status', { underline: true });
      pdf.fontSize(10).fillColor('#334155').text(
        `Verified Surveys: ${s.reefStatus.surveyCount} | Avg Coral Cover: ${s.reefStatus.avgCoralPct ?? '-'}% | Avg Algae: ${s.reefStatus.avgAlgaePct ?? '-'}%`
      );
      pdf.moveDown();
    }

    if (s.communityObservations) {
      const h = s.communityObservations.byHealth || {};
      pdf.fontSize(12).fillColor('#0f172a').text('3. Community Coral Observations', { underline: true });
      pdf.fontSize(10).fillColor('#334155').text(
        `Total Approved: ${s.communityObservations.total} (Healthy: ${h.healthy || 0}, Bleached: ${h.bleached || 0}, Diseased: ${h.diseased || 0}, Dead: ${h.dead || 0})`
      );
      pdf.moveDown();
    }

    if (s.species?.topSpecies?.length) {
      pdf.fontSize(12).fillColor('#0f172a').text('4. Top Recorded Scleractinia Species (OBIS)', { underline: true });
      s.species.topSpecies.slice(0, 8).forEach((sp, i) => {
        pdf.fontSize(10).fillColor('#334155').text(`${i + 1}. ${sp.scientificName} (${sp.occurrences} sampled records)`);
      });
      pdf.moveDown();
    }

    if (s.thermalStress) {
      pdf.fontSize(12).fillColor('#0f172a').text('5. Satellite Thermal Stress (NOAA Coral Reef Watch)', { underline: true });
      pdf.fontSize(10).fillColor('#334155').text(
        `SST: ${s.thermalStress.seaSurfaceTempC ?? '-'} C | Degree Heating Weeks: ${s.thermalStress.degreeHeatingWeeks ?? '-'} | Alert Level: ${s.thermalStress.bleachingAlertLevel ?? '-'}`
      );
      pdf.moveDown();
    }

    pdf.fontSize(12).fillColor('#0f172a').text('Data Sources & Limitations', { underline: true });
    (s.methodsAndSources || []).forEach((m) => {
      pdf.fontSize(9).fillColor('#334155').text(`• ${m.name} (${m.accession}) — ${m.url}`);
    });
    pdf.moveDown(0.4);
    (s.limitations || []).forEach((lim) => {
      pdf.fontSize(9).fillColor('#64748b').text(`- ${lim}`);
    });

    pdf.end();
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/reports/:id — owner only */
const deleteReport = async (req, res, next) => {
  try {
    const doc = await Report.findById(req.params.id);
    if (!doc) return next(new ApiError(404, 'Report not found'));
    if (String(doc.userId) !== String(req.user._id)) {
      return next(new ApiError(403, 'You do not have permission to delete this report'));
    }
    await doc.deleteOne();
    res.json({ success: true, message: 'Report deleted' });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getAllReports,
  getReportById,
  createReport,
  downloadReportPdf,
  deleteReport,
};
