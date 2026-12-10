const express = require('express');
const { getPollutionMap } = require('../controllers/pollutioncontroller');

const router = express.Router();

router.get('/map', getPollutionMap);

module.exports = router;
