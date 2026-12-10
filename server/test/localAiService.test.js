const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAnalysisResults } = require('../local-inference/localAiService');

const validResult = {
  coralBleaching: {
    label: 'CORAL_BL',
    confidence: 0.88,
    modelUsed: 'NMFS-OSI/noaa-esd-coral-bleaching-vit-classifier-v1',
  },
  plastic: {
    modelUsed: 'TopKek/detr-resnet-50_plastic_in_river',
    detections: [
      {
        label: 'PLASTIC_BOTTLE',
        confidence: 0.81,
        boundingBox: { xMin: 5, yMin: 6, xMax: 20, yMax: 30 },
      },
      {
        label: 'NOT_PLASTIC_WASTE',
        confidence: 0.78,
        boundingBox: { xMin: 1, yMin: 2, xMax: 3, yMax: 4 },
      },
    ],
  },
};

test('local analysis keeps plastic classes and omits the non-plastic model class', () => {
  const result = normalizeAnalysisResults(validResult);

  assert.equal(result.coralBleaching.label, 'CORAL_BL');
  assert.equal(result.plastic.detections.length, 1);
  assert.equal(result.plastic.detections[0].label, 'PLASTIC_BOTTLE');
  assert.deepEqual(result.plastic.detections[0].boundingBox, {
    xMin: 5,
    yMin: 6,
    xMax: 20,
    yMax: 30,
  });
});

test('local analysis rejects malformed model labels, scores, and boxes', () => {
  const malformedResult = {
    ...validResult,
    plastic: {
      ...validResult.plastic,
      detections: validResult.plastic.detections.map((detection) => ({
        ...detection,
        boundingBox: { ...detection.boundingBox },
      })),
    },
  };
  malformedResult.plastic.detections[0].boundingBox.xMax = 2;

  assert.throws(
    () => normalizeAnalysisResults(malformedResult),
    (error) => error.statusCode === 502
  );
});
