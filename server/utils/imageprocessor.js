const cloudinary = require('../config/cloudinary');
const ApiError = require('./apierror');

/**
 * Upload a file buffer or local path to Cloudinary
 * @param {string} filePath - temp file path from multer
 * @param {string} folder - cloudinary folder name
 * @returns {Promise<{url: string, publicId: string}>}
 */
const uploadToCloudinary = async (filePath, folder = 'reefwatch') => {
  const result = await cloudinary.uploader.upload(filePath, {
    folder,
    resource_type: 'image',
  });
  return { url: result.secure_url, publicId: result.public_id };
};

const uploadBufferToCloudinary = (buffer, folder = 'reefwatch/scans') =>
  new Promise((resolve, reject) => {
    if (
      !process.env.CLOUDINARY_CLOUD_NAME ||
      !process.env.CLOUDINARY_API_KEY ||
      !process.env.CLOUDINARY_API_SECRET
    ) {
      reject(new ApiError(503, 'Cloudinary image storage is not configured'));
      return;
    }

    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: 'image' },
      (error, result) => {
        if (error) {
          reject(new ApiError(502, `Cloudinary image upload failed: ${error.message}`));
          return;
        }
        if (!result || !result.secure_url || !result.public_id) {
          reject(new Error('Cloudinary returned an incomplete image upload result'));
          return;
        }
        resolve({ url: result.secure_url, publicId: result.public_id });
      }
    );

    stream.end(buffer);
  });

/**
 * Delete an image from Cloudinary by public ID
 * @param {string} publicId
 */
const deleteFromCloudinary = async (publicId) => {
  await cloudinary.uploader.destroy(publicId);
};

module.exports = { uploadToCloudinary, uploadBufferToCloudinary, deleteFromCloudinary };
