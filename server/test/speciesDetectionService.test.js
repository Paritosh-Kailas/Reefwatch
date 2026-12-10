const { after, test } = require('node:test');
const assert = require('node:assert/strict');

const originalToken = process.env.HF_API_TOKEN;
const originalModel = process.env.HF_MODEL_ID;
const originalEndpoint = process.env.HF_ENDPOINT_URL;
const originalLocalAiEnabled = process.env.LOCAL_AI_ENABLED;
process.env.HF_API_TOKEN = 'test-token';
process.env.HF_MODEL_ID = 'test-marine-classifier';
delete process.env.LOCAL_AI_ENABLED;

const SpeciesDetection = require('../models/speciesdetection');
const Species = require('../models/species');
const imageProcessor = require('../utils/imageprocessor');
const originalFindOne = Species.findOne;
const originalCreate = SpeciesDetection.create;
const originalUpload = imageProcessor.uploadBufferToCloudinary;
const originalDelete = imageProcessor.deleteFromCloudinary;
let savedDetection;

Species.findOne = (query) => ({
  select() {
    return this;
  },
  async lean() {
    const name = query.$or[0].commonName;
    return name.test('Clownfish') ? { _id: 'catalog-species-id' } : null;
  },
});
SpeciesDetection.create = async (document) => {
  savedDetection = document;
  return document;
};
imageProcessor.uploadBufferToCloudinary = async () => ({
  url: 'https://images.example.test/scan.jpg',
  publicId: 'reefwatch/scans/test',
});

const { classifyImage } = require('../services/huggingFaceService');
const { detectSpecies } = require('../services/speciesDetectionService');
const { getDetectionMap } = require('../controllers/detectioncontroller');
const originalFind = SpeciesDetection.find;

after(() => {
  SpeciesDetection.find = originalFind;
  Species.findOne = originalFindOne;
  SpeciesDetection.create = originalCreate;
  imageProcessor.uploadBufferToCloudinary = originalUpload;
  imageProcessor.deleteFromCloudinary = originalDelete;
  if (originalToken === undefined) delete process.env.HF_API_TOKEN;
  else process.env.HF_API_TOKEN = originalToken;
  if (originalModel === undefined) delete process.env.HF_MODEL_ID;
  else process.env.HF_MODEL_ID = originalModel;
  if (originalEndpoint === undefined) delete process.env.HF_ENDPOINT_URL;
  else process.env.HF_ENDPOINT_URL = originalEndpoint;
  if (originalLocalAiEnabled === undefined) delete process.env.LOCAL_AI_ENABLED;
  else process.env.LOCAL_AI_ENABLED = originalLocalAiEnabled;
});

test('classification results are normalized and persistence links catalog matches', async () => {
  const imageBuffer = Buffer.from('fake image bytes');
  const modelOutput = [
    { label: 'Low confidence', score: 0.1 },
    { label: 'Clownfish', score: 0.92 },
    { label: 'Other fish', score: 0.7 },
    { label: 'Coral', score: 0.6 },
    { label: 'Algae', score: 0.5 },
    { label: 'Extra label', score: 0.4 },
  ];
  let inferenceArguments;
  const predictions = await classifyImage(imageBuffer, {
    spaceUrl: '',
    inferenceClient: {
      async imageClassification(args) {
        inferenceArguments = args;
        return modelOutput;
      },
    },
  });
  assert.equal(predictions.length, 5);
  assert.equal(predictions[0].label, 'Clownfish');
  assert.equal(inferenceArguments.model, 'test-marine-classifier');
  assert.equal(inferenceArguments.data, imageBuffer);

  const record = await detectSpecies({
    imageBuffer,
    userId: 'user-id',
    metadata: { location: { type: 'Point', coordinates: [10, 20] } },
    classifier: async () => predictions,
    analyzer: async () => ({
      coralBleaching: {
        label: 'CORAL_BL',
        confidence: 0.88,
        modelUsed: 'NMFS-OSI/noaa-esd-coral-bleaching-vit-classifier-v1',
      },
      plastic: {
        modelUsed: 'TopKek/detr-resnet-50_plastic_in_river',
        detections: [{
          label: 'PLASTIC_BOTTLE',
          confidence: 0.81,
          boundingBox: { xMin: 5, yMin: 6, xMax: 20, yMax: 30 },
        }],
      },
    }),
  });

  assert.equal(record, savedDetection);
  assert.equal(record.userId, 'user-id');
  assert.equal(record.imageUrl, 'https://images.example.test/scan.jpg');
  assert.equal(record.detections[0].speciesId, 'catalog-species-id');
  assert.equal(record.detections[0].confidence, 0.92);
  assert.equal(record.detections[0].boundingBox, undefined);
  assert.deepEqual(record.metadata.location.coordinates, [10, 20]);
  assert.equal(record.analysisResults.coralBleaching.label, 'CORAL_BL');
  assert.equal(record.analysisResults.plastic.detections[0].label, 'PLASTIC_BOTTLE');
});

test('classification fails explicitly when the Hugging Face token is missing', async () => {
  const token = process.env.HF_API_TOKEN;
  delete process.env.HF_API_TOKEN;

  await assert.rejects(
    classifyImage(Buffer.from('fake image bytes')),
    (error) => error.statusCode === 503 && /HF_API_TOKEN/.test(error.message)
  );

  process.env.HF_API_TOKEN = token;
});

test('classification calls a configured dedicated inference endpoint', async () => {
  process.env.HF_ENDPOINT_URL = 'https://reefwatch-coral.example.endpoints.huggingface.cloud';
  let inferenceArguments;

  await classifyImage(Buffer.from('fake image bytes'), {
    inferenceClient: {
      async imageClassification(args) {
        inferenceArguments = args;
        return [{ label: 'Brain coral', score: 0.9 }];
      },
    },
  });

  assert.equal(inferenceArguments.endpointUrl, process.env.HF_ENDPOINT_URL);
  assert.equal(inferenceArguments.model, undefined);
  delete process.env.HF_ENDPOINT_URL;
});

test('classification explains when a model has no hosted inference provider', async () => {
  await assert.rejects(
    classifyImage(Buffer.from('fake image bytes'), {
      spaceUrl: '',
      inferenceClient: {
        async imageClassification() {
          throw new Error('No Inference Provider available for model');
        },
      },
    }),
    (error) =>
      error.statusCode === 503 &&
      /deploy it as a Hugging Face Inference Endpoint/i.test(error.message) &&
      /HF_ENDPOINT_URL/.test(error.message)
  );
});

test('classification uploads to the Coral Identifier Space and parses its result table', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    const bodies = [
      '["/tmp/gradio/reefwatch-scan.jpg"]',
      '{"event_id":"event-123"}',
      'event: complete\ndata: ["# Coral result",{"headers":["Rank","Species","Genus","Confidence"],"data":[[1,"Acropora tenuis","Acropora","95.00%"],[2,"Favia favus","Favia","3.00%"]]},null]\n\n',
    ];
    return {
      ok: true,
      status: 200,
      async text() {
        return bodies[requests.length - 1];
      },
    };
  };

  const predictions = await classifyImage(Buffer.from('fake image bytes'), {
    fetchImpl,
    spaceUrl: 'https://coral-space.example',
    mimeType: 'image/png',
  });

  assert.deepEqual(predictions, [
    { label: 'Acropora tenuis', score: 0.95 },
    { label: 'Favia favus', score: 0.03 },
  ]);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].url, 'https://coral-space.example/gradio_api/upload');
  assert.equal(requests[1].url, 'https://coral-space.example/gradio_api/call/v2/predict');
  assert.equal(requests[2].url, 'https://coral-space.example/gradio_api/call/predict/event-123');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer test-token');
  assert.equal(requests[1].options.headers.Authorization, 'Bearer test-token');
  assert.equal(requests[2].options.headers.Authorization, 'Bearer test-token');
  const uploadedFile = requests[0].options.body.get('files');
  assert.equal(uploadedFile.name, 'reefwatch-scan.png');
  assert.equal(uploadedFile.type, 'image/png');
  assert.match(requests[1].options.body, /reefwatch-scan\.png/);
  assert.match(requests[1].options.body, /image\/png/);
});

test('classification records validate without detection bounding boxes or coordinates', () => {
  const record = new SpeciesDetection({
    userId: new SpeciesDetection.base.Types.ObjectId(),
    imageUrl: 'https://images.example.test/scan.jpg',
    detections: [{ label: 'Clownfish', confidence: 0.92 }],
  });

  assert.equal(record.validateSync(), undefined);
  assert.equal(record.metadata.location, undefined);
});

test('classification records validate local bleaching and plastic analysis results', () => {
  const record = new SpeciesDetection({
    userId: new SpeciesDetection.base.Types.ObjectId(),
    imageUrl: 'https://images.example.test/scan.jpg',
    detections: [{ label: 'Clownfish', confidence: 0.92 }],
    analysisResults: {
      coralBleaching: {
        label: 'CORAL_BL',
        confidence: 0.88,
        modelUsed: 'NMFS-OSI/noaa-esd-coral-bleaching-vit-classifier-v1',
      },
      plastic: {
        modelUsed: 'TopKek/detr-resnet-50_plastic_in_river',
        detections: [{
          label: 'PLASTIC_BOTTLE',
          confidence: 0.81,
          boundingBox: { xMin: 5, yMin: 6, xMax: 20, yMax: 30 },
        }],
      },
    },
  });

  assert.equal(record.validateSync(), undefined);
  assert.equal(record.analysisResults.plastic.detections[0].boundingBox.xMax, 20);
});

test('detection rejects an empty image before calling the classifier', async () => {
  await assert.rejects(
    detectSpecies({
      imageBuffer: Buffer.alloc(0),
      userId: 'user-id',
      metadata: {},
      classifier: async () => {
        throw new Error('classifier should not run');
      },
    }),
    (error) => error.statusCode === 400
  );
});

test('detection removes an uploaded image when database persistence fails', async () => {
  SpeciesDetection.create = async () => {
    throw new Error('database unavailable');
  };
  let deletedPublicId;

  await assert.rejects(
    detectSpecies({
      imageBuffer: Buffer.from('fake image bytes'),
      userId: 'user-id',
      metadata: {},
      classifier: async () => [{ label: 'Clownfish', score: 0.92 }],
      uploader: async () => ({
        url: 'https://images.example.test/scan.jpg',
        publicId: 'reefwatch/scans/orphan',
      }),
      deleter: async (publicId) => {
        deletedPublicId = publicId;
      },
    }),
    /database unavailable/
  );

  assert.equal(deletedPublicId, 'reefwatch/scans/orphan');
  SpeciesDetection.create = async (document) => {
    savedDetection = document;
    return document;
  };
});

test('map feed emits valid geolocated scans as latitude/longitude points', async () => {
  const analysisResults = {
    coralBleaching: {
      label: 'CORAL_BL',
      confidence: 0.88,
      modelUsed: 'NMFS-OSI/noaa-esd-coral-bleaching-vit-classifier-v1',
    },
    plastic: { modelUsed: 'TopKek/detr-resnet-50_plastic_in_river', detections: [] },
  };
  let selectedFields;
  SpeciesDetection.find = () => ({
    select(fields) {
      selectedFields = fields;
      return this;
    },
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    async lean() {
      return [
        {
          _id: 'scan-1',
          metadata: { location: { type: 'Point', coordinates: [12, 34] } },
          analysisResults,
        },
        {
          _id: 'scan-2',
          metadata: { location: { type: 'Point', coordinates: [181, 91] } },
        },
      ];
    },
  });

  let response;
  await getDetectionMap({}, { json: (body) => { response = body; } }, (error) => {
    throw error;
  });

  assert.equal(response.count, 1);
  assert.equal(response.data[0]._id, 'scan-1');
  assert.equal(response.data[0].lat, 34);
  assert.equal(response.data[0].lng, 12);
  assert.equal(response.data[0].analysisResults.coralBleaching.label, 'CORAL_BL');
  assert.match(selectedFields, /\banalysisResults\b/);
});
