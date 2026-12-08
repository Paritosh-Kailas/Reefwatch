const express = require('express');
const {
  getAllReports,
  getReportById,
  createReport,
  downloadReportPdf,
  deleteReport,
} = require('../controllers/reportcontroller');
const { protect } = require('../middleware/authmiddleware');

const router = express.Router();

router.use(protect);

router.get('/', getAllReports);
router.post('/generate', createReport);
router.get('/:id/pdf', downloadReportPdf);
router.get('/:id', getReportById);
router.delete('/:id', deleteReport);

module.exports = router;
