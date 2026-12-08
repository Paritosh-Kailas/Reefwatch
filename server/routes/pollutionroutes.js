const express = require('express');
const { getPollutionHotspots } = require('../controllers/pollutioncontroller');

const router = express.Router();

router.get('/map', getPollutionHotspots);

module.exports = router;
