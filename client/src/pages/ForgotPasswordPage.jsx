import { useState } from 'react';
import { Link } from 'react-router-dom';
import { forgotPassword } from '../api/authApi';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [sentMessage, setSentMessage] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSentMessage('');
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Please enter a valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await forgotPassword(trimmed);
      setSentMessage(
        data?.message || 'If an account exists for that email, a reset link has been sent.'
      );
    } catch (err) {
      setError(
        err.response?.data?.message || 'Unable to process request right now. Please try again later.'
      );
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
          <p className="mt-2 text-sm text-slate-400">Reset your account password</p>
        </div>

        <div className="rounded-2xl border border-teal-900/40 bg-[#071f26] p-8 shadow-2xl shadow-teal-950/50">
          <h1 className="mb-2 font-serif text-xl font-bold text-teal-100">Forgot password</h1>
          <p className="mb-6 text-xs text-slate-400">
            Enter your email address and we will send you a link to set a new password.
          </p>

          {sentMessage ? (
            <div className="space-y-4">
              <div role="status" className="rounded-xl border border-teal-500/30 bg-teal-500/10 p-4 text-sm text-teal-100">
                {sentMessage}
              </div>
              <Link
                to="/login"
                className="block w-full rounded-xl border border-teal-700/60 py-2.5 text-center text-sm font-medium text-teal-200 hover:bg-teal-900/30"
              >
                ← Back to sign in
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
                <label htmlFor="forgot-email" className="mb-1.5 block text-sm font-medium text-slate-300">
                  Email address
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-teal-900/50 bg-[#061a22] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-600 outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-teal-500 py-2.5 text-sm font-semibold text-[#042128] transition hover:bg-teal-400 disabled:opacity-50"
              >
                {submitting ? 'Sending link…' : 'Send reset link'}
              </button>

              <p className="text-center text-xs text-slate-400">
                <Link to="/login" className="text-teal-300 hover:underline">
                  ← Back to sign in
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
