const https = require('https');
const { HF_API_TOKEN, HF_MODEL_URL } = require('../config/hfconfig');

/**
 * Run image classification via Hugging Face Inference API using native HTTPS.
 * @param {Buffer} imageBuffer
 * @returns {Promise<object>}
 */
const classifyImage = (imageBuffer) => {
  if (!HF_API_TOKEN || !HF_MODEL_URL) {
    return Promise.reject(new Error('HF_API_TOKEN and HF_MODEL_URL are not configured.'));
  }
  const parsed = new URL(HF_MODEL_URL);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: 443,
        path: parsed.pathname + parsed.search,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${HF_API_TOKEN}`,
          'Content-Type': 'application/octet-stream',
          'Content-Length': imageBuffer.length,
        },
        timeout: 20000,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              return resolve(JSON.parse(data));
            } catch (e) {
              return reject(e);
            }
          }
          return reject(new Error(`HF API HTTP ${res.statusCode}`));
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('HF API timeout')));
    req.on('error', reject);
    req.write(imageBuffer);
    req.end();
  });
};

module.exports = { classifyImage };
