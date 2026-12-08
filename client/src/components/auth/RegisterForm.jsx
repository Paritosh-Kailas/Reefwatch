import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';

export default function RegisterForm() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [fields, setFields] = useState({
    name: '',
    email: '',
    organization: '',
    password: '',
    confirmPassword: '',
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const update = (event) => {
    setFields((current) => ({ ...current, [event.target.name]: event.target.value }));
    setError('');
  };

  const submit = async (event) => {
    event.preventDefault();
    if (fields.password.length < 8) {
      setError('Your password must contain at least 8 characters.');
      return;
    }
    if (fields.password !== fields.confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await register({
        name: fields.name.trim(),
        email: fields.email.trim(),
        organization: fields.organization.trim(),
        password: fields.password,
      });
      navigate('/dashboard', { replace: true });
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to create your account. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {[
        ['name', 'Full name', 'text', 'Your name'],
        ['email', 'Email address', 'email', 'you@example.com'],
        ['organization', 'Organization (optional)', 'text', 'University, lab or organization'],
      ].map(([name, label, type, placeholder]) => (
        <div key={name}>
          <label htmlFor={`register-${name}`} className="mb-2 block text-sm font-medium text-teal-100">{label}</label>
          <input id={`register-${name}`} name={name} type={type} value={fields[name]} onChange={update} placeholder={placeholder} className="auth-input" />
        </div>
      ))}
      <div>
        <label htmlFor="register-password" className="mb-2 block text-sm font-medium text-teal-100">Password</label>
        <div className="relative">
          <input id="register-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={8} required value={fields.password} onChange={update} placeholder="At least 8 characters" className="auth-input pr-20" />
          <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute inset-y-0 right-3 text-xs text-slate-400 hover:text-teal-200">
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>
      <div>
        <label htmlFor="register-confirm-password" className="mb-2 block text-sm font-medium text-teal-100">Confirm password</label>
        <input id="register-confirm-password" name="confirmPassword" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required value={fields.confirmPassword} onChange={update} placeholder="Enter your password again" className="auth-input" />
      </div>
      {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
      <button type="submit" disabled={submitting || !fields.name.trim() || !fields.email.trim() || !fields.password || !fields.confirmPassword} className="w-full rounded-xl bg-teal-500 px-4 py-3 font-semibold text-[#042128] transition hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-50">
        {submitting ? 'Creating account...' : 'Create account'}
      </button>
      <p className="text-center text-sm text-slate-400">Already registered? <Link to="/login" className="font-medium text-teal-300 hover:underline">Sign in</Link></p>
    </form>
  );
}
