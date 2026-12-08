const express = require('express');
const { getAllSpecies, getSpeciesById, createSpecies, updateSpecies, deleteSpecies } = require('../controllers/speciescontroller');
const { listCatalog, searchCatalog, getSpeciesDetail } = require('../controllers/speciesCatalogController');
const { protect, restrictTo } = require('../middleware/authmiddleware');

const router = express.Router();

// Public live proxy catalog routes (WoRMS + OBIS + GBIF) — must come before /:id
router.get('/catalog', listCatalog);
router.get('/catalog/search', searchCatalog);
router.get('/catalog/:aphiaId', getSpeciesDetail);

router.get('/', getAllSpecies);
router.get('/:id', getSpeciesById);
router.post('/', protect, createSpecies);
router.put('/:id', protect, updateSpecies);
router.delete('/:id', protect, restrictTo('admin'), deleteSpecies);

module.exports = router;
