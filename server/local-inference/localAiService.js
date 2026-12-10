const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');
const ApiError = require('../utils/apierror');

const STARTUP_TIMEOUT_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;
const MODEL_IDS = {
  coralBleaching: 'NMFS-OSI/noaa-esd-coral-bleaching-vit-classifier-v1',
  plastic: 'TopKek/detr-resnet-50_plastic_in_river',
};
const PLASTIC_LABELS = new Set([
  'PLASTIC_BAG',
  'PLASTIC_BOTTLE',
  'OTHER_PLASTIC_WASTE',
]);

let workerProcess;
let workerReady;
let nextRequestId = 1;
const pendingRequests = new Map();

const normalizeAnalysisResults = (result) => {
  const coralBleaching = result?.coralBleaching;
  const plastic = result?.plastic;
  if (
    !coralBleaching ||
    !['CORAL', 'CORAL_BL'].includes(coralBleaching.label) ||
    !Number.isFinite(coralBleaching.confidence) ||
    coralBleaching.confidence < 0 ||
    coralBleaching.confidence > 1 ||
    coralBleaching.modelUsed !== MODEL_IDS.coralBleaching ||
    !plastic ||
    plastic.modelUsed !== MODEL_IDS.plastic ||
    !Array.isArray(plastic.detections)
  ) {
    throw new ApiError(502, 'Local CPU models returned an invalid analysis result');
  }

  const detections = plastic.detections
    .filter((detection) => detection?.label !== 'NOT_PLASTIC_WASTE')
    .map((detection) => {
      const box = detection?.boundingBox;
      if (
        !PLASTIC_LABELS.has(detection.label) ||
        !Number.isFinite(detection.confidence) ||
        detection.confidence < 0 ||
        detection.confidence > 1 ||
        !box ||
        !['xMin', 'yMin', 'xMax', 'yMax'].every((key) => Number.isFinite(box[key])) ||
        box.xMin < 0 ||
        box.yMin < 0 ||
        box.xMin > box.xMax ||
        box.yMin > box.yMax
      ) {
        throw new ApiError(502, 'Local CPU models returned an invalid plastic detection');
      }

      return {
        label: detection.label,
        confidence: detection.confidence,
        boundingBox: {
          xMin: box.xMin,
          yMin: box.yMin,
          xMax: box.xMax,
          yMax: box.yMax,
        },
      };
    });

  return {
    coralBleaching: {
      label: coralBleaching.label,
      confidence: coralBleaching.confidence,
      modelUsed: coralBleaching.modelUsed,
    },
    plastic: {
      modelUsed: plastic.modelUsed,
      detections,
    },
  };
};

const failPendingRequests = (message) => {
  for (const [id, request] of pendingRequests) {
    clearTimeout(request.timeout);
    request.reject(new ApiError(503, message));
    pendingRequests.delete(id);
  }
};

const resolvePythonExecutable = () => {
  const configuredPython = process.env.LOCAL_AI_PYTHON;
  if (!configuredPython) return process.platform === 'win32' ? 'python' : 'python3';
  if (path.isAbsolute(configuredPython) || !/[\\/]/.test(configuredPython)) {
    return configuredPython;
  }
  return path.resolve(__dirname, '..', configuredPython);
};

const ensureWorker = () => {
  if (workerProcess && workerReady) return workerReady;

  const executable = resolvePythonExecutable();
  const scriptPath = path.join(__dirname, 'worker.py');
  let child;
  try {
    child = spawn(executable, ['-u', scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        HF_HUB_DISABLE_PROGRESS_BARS: '1',
        TOKENIZERS_PARALLELISM: 'false',
      },
    });
  } catch {
    throw new ApiError(503, 'Unable to start local CPU inference. Check LOCAL_AI_PYTHON and the Python installation.');
  }

  workerProcess = child;
  let resolveReady;
  let rejectReady;
  let startupSettled = false;
  let startupTimeout;
  workerReady = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  workerReady.catch(() => {
    if (workerProcess === child) {
      workerProcess = undefined;
      workerReady = undefined;
    }
  });

  const finishStartup = (error) => {
    if (startupSettled) return;
    startupSettled = true;
    clearTimeout(startupTimeout);
    if (error) rejectReady(error);
    else resolveReady();
  };

  const output = readline.createInterface({ input: child.stdout });
  output.on('line', (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      console.error('[LocalAI] Worker emitted an invalid protocol message.');
      return;
    }

    if (message.type === 'ready') {
      finishStartup();
      return;
    }
    if (message.type === 'startup_error') {
      finishStartup(new ApiError(503, 'Local CPU models failed to load. Check the Python worker logs and model dependencies.'));
      return;
    }
    if (message.id === undefined) return;

    const request = pendingRequests.get(String(message.id));
    if (!request) return;
    clearTimeout(request.timeout);
    pendingRequests.delete(String(message.id));

    if (!message.ok) {
      request.reject(new ApiError(502, 'Local CPU inference failed. Check the Python worker logs.'));
      return;
    }

    try {
      request.resolve(normalizeAnalysisResults(message.result));
    } catch (error) {
      request.reject(error);
    }
  });

  child.stderr.on('data', (chunk) => {
    const message = chunk.toString().trim();
    if (message) console.error(`[LocalAI] ${message}`);
  });

  child.on('error', () => {
    finishStartup(new ApiError(503, 'Unable to start local CPU inference. Check LOCAL_AI_PYTHON and the Python installation.'));
    failPendingRequests('Local CPU inference process stopped unexpectedly');
    if (workerProcess === child) {
      workerProcess = undefined;
      workerReady = undefined;
    }
  });

  child.on('exit', () => {
    finishStartup(new ApiError(503, 'Local CPU inference process stopped before models were ready'));
    failPendingRequests('Local CPU inference process stopped unexpectedly');
    if (workerProcess === child) {
      workerProcess = undefined;
      workerReady = undefined;
    }
  });

  startupTimeout = setTimeout(() => {
    finishStartup(new ApiError(504, 'Local CPU models did not finish loading within 10 minutes'));
    child.kill();
  }, STARTUP_TIMEOUT_MS);

  return workerReady;
};

const analyzeImage = async (imageBuffer) => {
  if (process.env.LOCAL_AI_ENABLED !== 'true') return undefined;
  if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    throw new ApiError(400, 'An image file is required for local CPU analysis');
  }

  await ensureWorker();
  const child = workerProcess;
  if (!child || !child.stdin.writable) {
    throw new ApiError(503, 'Local CPU inference is not available');
  }

  const id = String(nextRequestId);
  nextRequestId += 1;

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new ApiError(504, 'Local CPU inference timed out; try a smaller image or fewer simultaneous scans'));
    }, REQUEST_TIMEOUT_MS);
    pendingRequests.set(id, { resolve, reject, timeout });

    child.stdin.write(
      `${JSON.stringify({ id, imageBase64: imageBuffer.toString('base64') })}\n`,
      (error) => {
        if (!error) return;
        const request = pendingRequests.get(id);
        if (!request) return;
        clearTimeout(request.timeout);
        pendingRequests.delete(id);
        request.reject(new ApiError(503, 'Unable to send the image to local CPU inference'));
      }
    );
  });
};

const stopWorker = () => {
  const child = workerProcess;
  if (!child) return;
  workerProcess = undefined;
  workerReady = undefined;
  failPendingRequests('Local CPU inference worker is stopping');
  if (!child.killed) child.kill();
};

process.once('exit', stopWorker);

module.exports = { analyzeImage, normalizeAnalysisResults, stopWorker };
