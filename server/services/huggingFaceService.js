const { hfClient, HF_MODEL_ID } = require('../config/hfconfig');
const ApiError = require('../utils/apierror');

const DEFAULT_HF_SPACE_URL = 'https://mahmoudsami-coral-identifier.hf.space';
const HF_SPACE_URL = (process.env.HF_SPACE_URL || DEFAULT_HF_SPACE_URL).replace(/\/+$/, '');
const SPACE_REQUEST_TIMEOUT_MS = 180_000;

const requestSpace = async (spaceUrl, path, options, fetchImpl) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SPACE_REQUEST_TIMEOUT_MS);
  let response;
  let body;

  try {
    response = await fetchImpl(`${spaceUrl}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${process.env.HF_API_TOKEN}`,
        ...options.headers,
      },
      signal: controller.signal,
    });
    body = await response.text();
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new ApiError(504, 'The Hugging Face Coral Identifier Space timed out. It may be busy or starting up; try again shortly.');
    }
    throw new ApiError(502, 'Unable to reach the Hugging Face Coral Identifier Space');
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new ApiError(503, 'Hugging Face rejected access to the Coral Identifier Space. Check the HF_API_TOKEN permissions and Space availability.');
    }
    if (response.status === 429 || response.status === 503) {
      throw new ApiError(503, 'The Hugging Face Coral Identifier Space is busy, unavailable, or out of inference quota. Try again later.');
    }
    throw new ApiError(502, `The Hugging Face Coral Identifier Space returned HTTP ${response.status}`);
  }

  return body;
};

const parseSpacePredictions = (outputs) => {
  const table = outputs?.[1];
  const rows = Array.isArray(table) ? table : table?.data;
  if (!Array.isArray(rows)) {
    throw new ApiError(502, 'The Coral Identifier Space returned an unexpected predictions table');
  }

  const predictions = rows
    .map((row) => {
      if (!Array.isArray(row) || typeof row[1] !== 'string') return null;
      const confidenceValue = row[row.length - 1];
      const confidenceText = String(confidenceValue);
      const confidence = Number.parseFloat(confidenceText.replace('%', '')) /
        (confidenceText.includes('%') ? 100 : 1);
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;
      return { label: row[1].trim(), score: confidence };
    })
    .filter((prediction) => prediction && prediction.label);

  if (predictions.length === 0) {
    const message = typeof outputs?.[0] === 'string' && /prediction error/i.test(outputs[0])
      ? 'The Coral Identifier Space could not process this image'
      : 'The Coral Identifier Space returned no usable predictions';
    throw new ApiError(502, message);
  }

  return predictions;
};

const classifyWithSpace = async (imageBuffer, fetchImpl, spaceUrl, mimeType) => {
  const extensionByMimeType = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  };
  const imageExtension = extensionByMimeType[mimeType] || 'jpg';
  const form = new FormData();
  form.append(
    'files',
    new Blob([imageBuffer], { type: mimeType }),
    `reefwatch-scan.${imageExtension}`
  );

  let uploadResponse;
  try {
    uploadResponse = JSON.parse(await requestSpace(spaceUrl, '/gradio_api/upload', {
      method: 'POST',
      body: form,
    }, fetchImpl));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, 'The Coral Identifier Space returned an invalid image-upload response');
  }
  const uploadedPath = Array.isArray(uploadResponse) ? uploadResponse[0] : uploadResponse?.path;
  if (typeof uploadedPath !== 'string' || !uploadedPath) {
    throw new ApiError(502, 'The Coral Identifier Space did not return an uploaded image path');
  }

  let callResponse;
  try {
    callResponse = JSON.parse(await requestSpace(spaceUrl, '/gradio_api/call/v2/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: {
          path: uploadedPath,
          orig_name: `reefwatch-scan.${imageExtension}`,
          mime_type: mimeType,
          meta: { _type: 'gradio.FileData' },
        },
      }),
    }, fetchImpl));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, 'The Coral Identifier Space rejected the prediction request');
  }
  if (typeof callResponse.event_id !== 'string' || !callResponse.event_id) {
    throw new ApiError(502, 'The Coral Identifier Space did not return a prediction request ID');
  }

  const eventStream = await requestSpace(
    spaceUrl,
    `/gradio_api/call/predict/${encodeURIComponent(callResponse.event_id)}`,
    { headers: { Accept: 'text/event-stream' } },
    fetchImpl
  );
  const events = eventStream.split(/\r?\n\r?\n/).map((block) => {
    const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n');
    return { event, data };
  });
  const failedEvent = events.find((item) => item.event === 'error');
  if (failedEvent) {
    throw new ApiError(502, 'The Coral Identifier Space failed while classifying the image');
  }
  const completedEvent = [...events].reverse().find((item) => item.event === 'complete');
  if (!completedEvent?.data) {
    throw new ApiError(502, 'The Coral Identifier Space returned an incomplete prediction response');
  }

  try {
    return parseSpacePredictions(JSON.parse(completedEvent.data));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, 'The Coral Identifier Space returned an invalid prediction response');
  }
};

/**
 * Run coral image classification via a dedicated endpoint, the Coral Identifier
 * Space, or a configured Hugging Face Inference Provider model.
 * @param {Buffer} imageBuffer
 * @returns {Promise<Array<{label: string, score: number}>>}
 */
const classifyImage = async (
  imageBuffer,
  {
    inferenceClient = hfClient,
    fetchImpl = globalThis.fetch,
    spaceUrl = HF_SPACE_URL,
    mimeType = 'image/jpeg',
  } = {}
) => {
  if (!process.env.HF_API_TOKEN) {
    throw new ApiError(503, 'Hugging Face is not configured: HF_API_TOKEN is missing');
  }
  const endpointUrl = process.env.HF_ENDPOINT_URL;
  if (endpointUrl) {
    try {
      const result = await inferenceClient.imageClassification({
        endpointUrl,
        data: imageBuffer,
      });
      return normalizePredictions(result);
    } catch (error) {
      throw new ApiError(502, `Hugging Face endpoint classification failed: ${error.message}`);
    }
  }

  if (spaceUrl) {
    return normalizePredictions(
      await classifyWithSpace(imageBuffer, fetchImpl, spaceUrl, mimeType)
    );
  }

  if (!HF_MODEL_ID) {
    throw new ApiError(503, 'Configure HF_MODEL_ID or HF_ENDPOINT_URL for Hugging Face inference');
  }

  let result;
  try {
    result = await inferenceClient.imageClassification({
      model: HF_MODEL_ID,
      data: imageBuffer,
    });
  } catch (error) {
    if (/no inference provider available/i.test(error.message || '')) {
      throw new ApiError(
        503,
        'This model is not hosted by a Hugging Face Inference Provider. Deploy it as a Hugging Face Inference Endpoint and set HF_ENDPOINT_URL in server/.env, or configure a model supported by an Inference Provider.'
      );
    }
    throw new ApiError(502, `Hugging Face image classification failed: ${error.message}`);
  }

  return normalizePredictions(result);
};

const normalizePredictions = (result) => {
  if (!Array.isArray(result)) {
    throw new ApiError(502, 'Hugging Face returned an unsupported image-classification response');
  }
  const predictions = result
    .filter((item) =>
      item &&
      typeof item.label === 'string' &&
      Number.isFinite(Number(item.score)) &&
      Number(item.score) >= 0 &&
      Number(item.score) <= 1
    )
    .map((item) => ({ label: item.label.trim(), score: Number(item.score) }))
    .filter((item) => item.label)
    .sort((left, right) => right.score - left.score)
    .slice(0, 5);

  if (predictions.length === 0) {
    throw new ApiError(502, 'Hugging Face returned no usable image-classification predictions');
  }

  return predictions;
};

module.exports = { classifyImage };
