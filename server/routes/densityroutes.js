const express = require('express');
const multer = require('multer');
const {
  getMapData,
  getGlobalStats,
  uploadSurveyCsv,
  triggerNcrmpIngest,
} = require('../controllers/densitycontroller');
const { protect, restrictTo } = require('../middleware/authmiddleware');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.get('/map', getMapData);
router.get('/stats', getGlobalStats);
router.post('/upload', protect, restrictTo('admin'), upload.single('file'), uploadSurveyCsv);
router.post('/ingest', protect, restrictTo('admin'), triggerNcrmpIngest);

module.exports = router;
