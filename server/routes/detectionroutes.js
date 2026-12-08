const express = require('express');
const {
  getAllDetections,
  getDetectionMap,
  getDetectionById,
  createDetection,
} = require('../controllers/detectioncontroller');
const { protect } = require('../middleware/authmiddleware');
const { memoryUpload } = require('../middleware/uploadmiddleware');

const router = express.Router();

router.get('/map', getDetectionMap);
router.get('/', getAllDetections);
router.get('/:id', getDetectionById);
router.post('/', protect, memoryUpload.single('image'), createDetection);

module.exports = router;
