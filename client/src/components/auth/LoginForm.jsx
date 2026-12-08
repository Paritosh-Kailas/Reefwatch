import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';

export default function LoginForm() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = location.state?.from?.pathname || '/dashboard';
  const [fields, setFields] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const update = (event) => {
    setFields((current) => ({ ...current, [event.target.name]: event.target.value }));
    setError('');
  };

  const submit = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await login(fields.email.trim(), fields.password);
      navigate(redirectTo, { replace: true });
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div>
        <label htmlFor="login-email" className="mb-2 block text-sm font-medium text-teal-100">Email address</label>
        <input id="login-email" name="email" type="email" autoComplete="email" required value={fields.email} onChange={update} placeholder="you@example.com" className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-4 py-3 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-teal-400 focus:ring-2 focus:ring-teal-500/20" />
      </div>
      <div>
        <label htmlFor="login-password" className="mb-2 block text-sm font-medium text-teal-100">Password</label>
        <div className="relative">
          <input id="login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={fields.password} onChange={update} placeholder="Enter your password" className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-4 py-3 pr-16 text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-teal-400 focus:ring-2 focus:ring-teal-500/20" />
          <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute inset-y-0 right-3 text-xs text-slate-400 hover:text-teal-200">
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>
      {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
      <button type="submit" disabled={submitting || !fields.email.trim() || !fields.password} className="w-full rounded-xl bg-teal-500 px-4 py-3 font-semibold text-[#042128] transition hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-50">
        {submitting ? 'Signing in...' : 'Sign in'}
      </button>
      <p className="text-center text-sm text-slate-400">New to Reefwatch? <Link to="/register" className="font-medium text-teal-300 hover:underline">Create an account</Link></p>
    </form>
  );
}
