const express = require('express');
const multer = require('multer');
const { protect, restrictTo } = require('../middleware/authmiddleware');
const {
  listObservations,
  createObservation,
  moderateObservation,
  deleteObservation,
} = require('../controllers/communityCoralController');
const ApiError = require('../utils/apierror');

const router = express.Router();

// Memory storage works on serverless/Render without relying on local disk
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (req, file, cb) => {
    const ok = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(file.mimetype);
    if (ok) return cb(null, true);
    return cb(new ApiError(400, 'Only JPG, PNG, WebP, or HEIC images up to 10 MB are allowed'));
  },
});

router.get('/', listObservations);
router.post('/', protect, upload.single('image'), createObservation);
router.patch('/:id/moderate', protect, restrictTo('admin'), moderateObservation);
router.delete('/:id', protect, deleteObservation);

module.exports = router;
