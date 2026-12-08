const express = require('express');
const { getReefsByBbox } = require('../controllers/reefscontroller');

const router = express.Router();

router.get('/', getReefsByBbox);

module.exports = router;
