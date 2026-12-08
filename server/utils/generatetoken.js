const jwt = require('jsonwebtoken');

/**
 * Generate a signed JWT for the given user id and tokenVersion
 * @param {string} userId - MongoDB ObjectId as string
 * @param {number} tokenVersion - Incremented on password reset to revoke old sessions
 * @returns {string} signed JWT
 */
const generateToken = (userId, tokenVersion = 0) => {
  return jwt.sign({ id: userId, tokenVersion }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
};

module.exports = generateToken;
