const CoralAnalysis = require('../models/coralanalysis');

const analyzeCoralImage = async () => {
  throw new Error('Coral image AI inference is not configured yet (set HF_MODEL_URL and HF_API_TOKEN).');
};

module.exports = { analyzeCoralImage, CoralAnalysis };
