import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { resetPassword } from '../api/authApi';

function passwordStrength(pw) {
  if (!pw) return { label: 'Minimum 8 characters', color: 'text-slate-400' };
  if (pw.length < 8) return { label: 'Too short (min 8 characters)', color: 'text-rose-400' };
  const score =
    (pw.length >= 12 ? 1 : 0) +
    (/[A-Z]/.test(pw) ? 1 : 0) +
    (/[0-9]/.test(pw) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(pw) ? 1 : 0);
  if (score >= 3) return { label: 'Strong password', color: 'text-emerald-400' };
  if (score >= 1) return { label: 'Fair password — add numbers or symbols to strengthen', color: 'text-amber-300' };
  return { label: 'Weak — consider mixing uppercase, numbers, or symbols', color: 'text-amber-300' };
}

export default function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [expiredOrInvalid, setExpiredOrInvalid] = useState(!/^[a-f0-9]{64}$/i.test(token));

  // Enforce Referrer-Policy: no-referrer on this page so the token is never leaked in Referer headers
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  const strength = passwordStrength(password);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await resetPassword(token, password);
      navigate('/login?reset=success', { replace: true });
    } catch (err) {
      const msg = err.response?.data?.message || 'Unable to reset password.';
      setError(msg);
      if (err.response?.status === 400 && /expired|invalid/i.test(msg)) {
        setExpiredOrInvalid(true);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-[calc(100vh-56px)] items-center justify-center bg-[#061a22] px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <Link to="/" className="inline-flex flex-col items-center gap-1">
            <span className="text-5xl" aria-hidden="true">🪸</span>
            <span className="font-serif text-2xl font-bold tracking-tight text-teal-200">
              Reefwatch
            </span>
          </Link>
          <p className="mt-2 text-sm text-slate-400">Choose a new password</p>
        </div>

        <div className="rounded-2xl border border-teal-900/40 bg-[#071f26] p-8 shadow-2xl shadow-teal-950/50">
          <h1 className="mb-4 font-serif text-xl font-bold text-teal-100">Set new password</h1>

          {expiredOrInvalid ? (
            <div className="space-y-4">
              <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
                {error || 'This password reset link is invalid or has expired.'}
              </p>
              <Link
                to="/forgot-password"
                className="block w-full rounded-xl bg-teal-500 py-2.5 text-center text-sm font-semibold text-[#042128] hover:bg-teal-400"
              >
                Request a new link
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {error && (
                <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">
                  {error}
                </p>
              )}

              <div>
                <label htmlFor="new-password" className="mb-1.5 block text-sm font-medium text-slate-300">
                  New password
                </label>
                <div className="relative">
                  <input
                    id="new-password"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 8 characters"
                    className="w-full rounded-xl border border-teal-900/50 bg-[#061a22] px-4 py-2.5 pr-16 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-teal-200"
                  >
                    {showPass ? 'Hide' : 'Show'}
                  </button>
                </div>
                <p className={`mt-1 text-xs ${strength.color}`}>{strength.label}</p>
              </div>

              <div>
                <label htmlFor="confirm-new-password" className="mb-1.5 block text-sm font-medium text-slate-300">
                  Confirm new password
                </label>
                <div className="relative">
                  <input
                    id="confirm-new-password"
                    type={showConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="Repeat password"
                    className="w-full rounded-xl border border-teal-900/50 bg-[#061a22] px-4 py-2.5 pr-16 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-teal-200"
                  >
                    {showConfirm ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-teal-500 py-2.5 text-sm font-semibold text-[#042128] transition hover:bg-teal-400 disabled:opacity-50"
              >
                {submitting ? 'Updating password…' : 'Update password'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
