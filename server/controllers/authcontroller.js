const crypto = require('crypto');
const { z } = require('zod');
const User = require('../models/user');
const PasswordResetToken = require('../models/PasswordResetToken');
const generateToken = require('../utils/generatetoken');
const { sendMail } = require('../lib/mailer');
const ApiError = require('../utils/apierror');

const GENERIC_FORGOT_MESSAGE =
  'If an account exists for that email, a reset link has been sent.';
const RESET_TTL_MS = 30 * 60 * 1000; // 30 minutes
const RATE_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 5;

const rateBuckets = new Map();

function checkRateLimit(key) {
  const now = Date.now();
  const prev = (rateBuckets.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (prev.length >= RATE_LIMIT_MAX) return false;
  prev.push(now);
  rateBuckets.set(key, prev);
  return true;
}

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

const forgotSchema = z.object({
  email: z.string().trim().email('Please provide a valid email address'),
});

const resetSchema = z.object({
  token: z.string().trim().regex(/^[a-f0-9]{64}$/i, 'Invalid or malformed reset token'),
  password: z
    .string()
    .min(8, 'Password must contain at least 8 characters')
    .max(128, 'Password is too long'),
});

/** Return only public user fields; never expose password hashes. */
const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
});

/** POST /api/auth/register */
const register = async (req, res, next) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const organization = typeof req.body.organization === 'string' ? req.body.organization.trim() : '';

    if (!name || !email || !password) {
      return next(new ApiError(400, 'Name, email and password are required'));
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return next(new ApiError(400, 'Please provide a valid email address'));
    }
    if (password.length < 8) {
      return next(new ApiError(400, 'Password must contain at least 8 characters'));
    }
    if (name.length > 60 || organization.length > 100) {
      return next(new ApiError(400, 'Name or organization is too long'));
    }

    const existing = await User.findOne({ email });
    if (existing) return next(new ApiError(409, 'Email already registered'));

    const user = await User.create({ name, email, password, organization, role: 'researcher' });
    const token = generateToken(user._id, user.tokenVersion || 0);

    res.status(201).json({ success: true, token, user: publicUser(user) });
  } catch (err) {
    if (err.code === 11000) return next(new ApiError(409, 'Email already registered'));
    if (err.name === 'ValidationError') return next(new ApiError(400, err.message));
    next(err);
  }
};

/** POST /api/auth/login */
const login = async (req, res, next) => {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      return next(new ApiError(400, 'Email and password are required'));
    }

    const user = await User.findOne({ email }).select('+password');
    if (!user || !(await user.comparePassword(password))) {
      return next(new ApiError(401, 'Invalid email or password'));
    }

    const token = generateToken(user._id, user.tokenVersion || 0);
    res.json({ success: true, token, user: publicUser(user) });
  } catch (err) {
    next(err);
  }
};

/** GET /api/auth/me */
const getMe = async (req, res, next) => {
  try {
    res.json({ success: true, user: publicUser(req.user) });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/forgot-password
 * Always returns the same generic success message to prevent user enumeration.
 */
const forgotPassword = async (req, res, next) => {
  try {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      return next(new ApiError(400, parsed.error.issues[0]?.message || 'Valid email is required'));
    }

    const email = parsed.data.email.toLowerCase();
    const clientIp = req.ip || req.headers['x-forwarded-for'] || 'unknown';

    if (!checkRateLimit(`forgot:ip:${clientIp}`) || !checkRateLimit(`forgot:email:${email}`)) {
      return next(new ApiError(429, 'Too many password reset requests. Please wait an hour and try again.'));
    }

    const user = await User.findOne({ email }).select('+password');
    if (!user) {
      return res.json({ success: true, message: GENERIC_FORGOT_MESSAGE });
    }

    const frontendUrl = (process.env.FRONTEND_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '');

    // Google-only account (no password set)
    if (user.authProvider === 'google' && !user.password) {
      const html = `
        <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;background:#061a22;color:#e2e8f0;border-radius:12px">
          <h2 style="color:#5eead4;margin-top:0">Reefwatch Sign-In</h2>
          <p>Hi ${user.name},</p>
          <p>We received a password reset request for your email, but your Reefwatch account was created with <strong>Google Sign-In</strong> and does not have a password.</p>
          <p>Please continue signing in using Google on <a href="${frontendUrl}/login" style="color:#2dd4bf">${frontendUrl}/login</a>.</p>
          <p style="font-size:12px;color:#94a3b8">If you did not request this, you can safely ignore this email.</p>
        </div>`;
      const text = `Hi ${user.name},\n\nYour Reefwatch account uses Google Sign-In and has no password. Sign in with Google at ${frontendUrl}/login.\n\nIf you did not request this, you can ignore this email.`;
      await sendMail({ to: user.email, subject: 'Reefwatch — Sign in with Google', html, text });
      return res.json({ success: true, message: GENERIC_FORGOT_MESSAGE });
    }

    // Invalidate any earlier unused tokens for this user
    await PasswordResetToken.deleteMany({ userId: user._id, usedAt: null });

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + RESET_TTL_MS);

    await PasswordResetToken.create({
      userId: user._id,
      tokenHash,
      expiresAt,
      usedAt: null,
    });

    const resetUrl = `${frontendUrl}/reset-password?token=${rawToken}`;
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;background:#061a22;color:#e2e8f0;border-radius:12px">
        <h2 style="color:#5eead4;margin-top:0">Reset your Reefwatch password</h2>
        <p>Hi ${user.name},</p>
        <p>Click the button below to choose a new password for your Reefwatch account. This link expires in <strong>30 minutes</strong>.</p>
        <p style="margin:24px 0">
          <a href="${resetUrl}" style="display:inline-block;padding:12px 24px;background:#14b8a6;color:#042128;font-weight:700;text-decoration:none;border-radius:999px">Reset Password</a>
        </p>
        <p style="font-size:12px;color:#94a3b8;word-break:break-all">Or copy this link: ${resetUrl}</p>
        <p style="font-size:12px;color:#94a3b8">If you did not request a password reset, you can safely ignore this email.</p>
      </div>`;
    const text = `Hi ${user.name},\n\nReset your Reefwatch password using the link below (expires in 30 minutes):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`;

    await sendMail({ to: user.email, subject: 'Reset your Reefwatch password', html, text });
    return res.json({ success: true, message: GENERIC_FORGOT_MESSAGE });
  } catch (err) {
    return next(err);
  }
};

/**
 * POST /api/auth/reset-password
 * Body: { token, password }
 */
const resetPassword = async (req, res, next) => {
  try {
    const clientIp = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    if (!checkRateLimit(`reset:ip:${clientIp}`)) {
      return next(new ApiError(429, 'Too many reset attempts. Please try again later.'));
    }

    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      return next(new ApiError(400, parsed.error.issues[0]?.message || 'Invalid reset request'));
    }

    const { token, password } = parsed.data;
    const tokenHash = sha256Hex(token);

    const record = await PasswordResetToken.findOne({
      tokenHash,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    });

    if (!record) {
      return next(new ApiError(400, 'This password reset link is invalid or has expired.'));
    }

    const user = await User.findById(record.userId).select('+password');
    if (!user) {
      return next(new ApiError(404, 'Account not found.'));
    }

    user.password = password;
    user.authProvider = 'local';
    user.tokenVersion = (user.tokenVersion || 0) + 1; // invalidates all existing JWT sessions
    await user.save();

    record.usedAt = new Date();
    await record.save();

    // Send confirmation email (best-effort; do not fail reset if confirmation mail errors)
    const frontendUrl = (process.env.FRONTEND_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '');
    sendMail({
      to: user.email,
      subject: 'Your Reefwatch password was changed',
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;background:#061a22;color:#e2e8f0;border-radius:12px"><h2 style="color:#5eead4;margin-top:0">Password changed</h2><p>Hi ${user.name},</p><p>Your Reefwatch password was just changed and all active sessions have been signed out.</p><p>If this was not you, contact support immediately or reset your password at <a href="${frontendUrl}/forgot-password" style="color:#2dd4bf">${frontendUrl}/forgot-password</a>.</p></div>`,
      text: `Hi ${user.name},\n\nYour Reefwatch password was just changed and all active sessions were signed out.\nIf this was not you, request a new reset at ${frontendUrl}/forgot-password.`,
    }).catch(() => {});

    return res.json({
      success: true,
      message: 'Your password has been updated. Please sign in with your new password.',
    });
  } catch (err) {
    return next(err);
  }
};

module.exports = {
  register,
  login,
  getMe,
  forgotPassword,
  resetPassword,
  _resetRateLimitsForTests: () => rateBuckets.clear(),
};
