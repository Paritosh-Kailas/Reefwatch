const SpeciesDetection = require('../models/speciesdetection');
const Species = require('../models/species');
const { HF_MODEL_ID } = require('../config/hfconfig');
const ApiError = require('../utils/apierror');
const { classifyImage } = require('./huggingFaceService');
const {
  uploadBufferToCloudinary,
  deleteFromCloudinary,
} = require('../utils/imageprocessor');
const { analyzeImage } = require('../local-inference/localAiService');

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const findSpeciesId = async (label) => {
  const exactLabel = new RegExp(`^${escapeRegex(label)}$`, 'i');
  const species = await Species.findOne({
    $or: [{ commonName: exactLabel }, { scientificName: exactLabel }],
  })
    .select('_id')
    .lean();

  return species?._id;
};

const detectSpecies = async ({
  imageBuffer,
  mimeType = 'image/jpeg',
  userId,
  metadata,
  classifier = classifyImage,
  analyzer = analyzeImage,
  uploader = uploadBufferToCloudinary,
  deleter = deleteFromCloudinary,
}) => {
  if (!imageBuffer || imageBuffer.length === 0) {
    throw new ApiError(400, 'An image file is required');
  }

  const [predictions, analysisResults] = await Promise.all([
    classifier(imageBuffer, { mimeType }),
    analyzer(imageBuffer),
  ]);
  const detections = await Promise.all(
    predictions.map(async ({ label, score }) => {
      const speciesId = await findSpeciesId(label);
      return {
        ...(speciesId ? { speciesId } : {}),
        label,
        confidence: score,
      };
    })
  );

  const image = await uploader(imageBuffer);

  try {
    return await SpeciesDetection.create({
      userId,
      imageUrl: image.url,
      cloudinaryPublicId: image.publicId,
      metadata,
      detections,
      ...(analysisResults ? { analysisResults } : {}),
      modelUsed: HF_MODEL_ID || process.env.HF_ENDPOINT_URL,
      rawModelOutput: predictions,
    });
  } catch (error) {
    try {
      await deleter(image.publicId);
    } catch (cleanupError) {
      console.error('[SpeciesDetection] Failed to remove orphaned image:', cleanupError.message);
    }
    throw error;
  }
};

module.exports = { detectSpecies };
