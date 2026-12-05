import React, { useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError, setFirebaseIdToken, setSessionToken } from '../services/api';
import { auth, googleAuthProvider } from '../lib/firebase';
import { User } from '../domain/types';
import { SafeImage } from '../components/SafeImage';

type AuthMode = 'login' | 'register' | 'otp' | 'forgot' | 'admin-claim';

export function AuthPage() {
  const { language, t, navigate, setUser } = useApp();
  const [mode, setMode] = useState<AuthMode>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sandboxCodeHint, setSandboxCodeHint] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [adminSetupEmail, setAdminSetupEmail] = useState<string | null>(null);
  const [adminSetupPassword, setAdminSetupPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ needsClaim: boolean; adminEmail: string | null }>('/api/v1/auth/admin-setup-status')
      .then((res) => {
        if (active && res.needsClaim && res.adminEmail) {
          setAdminSetupEmail(res.adminEmail);
        }
      })
      .catch(() => {
        // Ignore if offline
      });
    return () => {
      active = false;
    };
  }, []);

  const params = new URLSearchParams(window.location.search);
  const rawRedirect = params.get('redirect');
  const safeRedirect =
    rawRedirect &&
    rawRedirect.startsWith('/') &&
    !rawRedirect.startsWith('//') &&
    rawRedirect !== '/login' &&
    rawRedirect !== '/register'
      ? rawRedirect
      : null;

  const handleSuccessAuth = (loggedInUser: User, sessionToken?: string) => {
    if (sessionToken) {
      setSessionToken(sessionToken);
    }
    setUser(loggedInUser);
    const caps = loggedInUser.capabilities ?? [];
    const isStaff =
      loggedInUser.role === 'admin' ||
      loggedInUser.role === 'scholar' ||
      loggedInUser.role === 'volunteer_coordinator' ||
      loggedInUser.role === 'blood_coordinator' ||
      caps.includes('super_admin') ||
      caps.includes('volunteer_coordinator') ||
      caps.includes('blood_coordinator');

    if (isStaff) {
      const staffTarget = safeRedirect && safeRedirect !== '/dashboard' ? safeRedirect : '/admin';
      navigate(staffTarget);
      return;
    }

    const memberTarget = safeRedirect && !safeRedirect.startsWith('/admin') ? safeRedirect : '/';
    navigate(memberTarget);
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfo(null);
    setGoogleLoading(true);
    try {
      const credential = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await credential.user.getIdToken();
      setFirebaseIdToken(idToken);
      const res = await apiRequest<{ user: User; sessionToken?: string }>('/api/v1/auth/google', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ preferredLanguage: language }),
      });
      handleSuccessAuth(res.user, res.sessionToken);
    } catch (err) {
      const firebaseCode = (err as { code?: string })?.code;
      if (
        firebaseCode === 'auth/popup-closed-by-user' ||
        firebaseCode === 'auth/cancelled-popup-request'
      ) {
        return;
      }
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(
          language === 'bn'
            ? 'গুগল সাইন-ইন সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'
            : 'Unable to complete Google sign-in. Please try again.',
        );
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User; sessionToken?: string }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      handleSuccessAuth(res.user, res.sessionToken);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User; sessionToken?: string }>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, phone, password, preferredLanguage: language }),
      });
      handleSuccessAuth(res.user, res.sessionToken);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Account creation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async () => {
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ sandboxCodeHint: string }>('/api/v1/auth/otp/send', {
        method: 'POST',
        body: JSON.stringify({ phone }),
      });
      setOtpSent(true);
      setSandboxCodeHint(res.sandboxCodeHint);
      setInfo('Verification code sent (valid for 5 minutes).');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User; sessionToken?: string }>('/api/v1/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ phone, code: otpCode }),
      });
      handleSuccessAuth(res.user, res.sessionToken);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestReset = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ sandboxCodeHint: string }>('/api/v1/auth/password/reset-request', {
        method: 'POST',
        body: JSON.stringify({ contact: identifier }),
      });
      setOtpSent(true);
      setSandboxCodeHint(res.sandboxCodeHint);
      setInfo('Recovery code sent (valid for 5 minutes).');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send recovery code.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiRequest('/api/v1/auth/password/reset-confirm', {
        method: 'POST',
        body: JSON.stringify({ contact: identifier, code: otpCode, newPassword }),
      });
      setMode('login');
      setOtpSent(false);
      setSandboxCodeHint(null);
      setInfo('Password updated. You may now sign in.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reset password.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminClaimSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User }>('/api/v1/auth/admin-claim', {
        method: 'POST',
        body: JSON.stringify({ password: adminSetupPassword }),
      });
      setAdminSetupEmail(null);
      handleSuccessAuth(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not initialize administrator password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
      {/* Left Narrative Panel */}
      <div className="lg:col-span-5 bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8 flex flex-col justify-between space-y-6">
        <div className="space-y-4">
          <p className="text-xs font-semibold tracking-wider uppercase text-[#2F5241]">
            {t.auth.kicker}
          </p>
          <h1 className="text-3xl font-bold text-[#1D2B24] leading-tight">{t.auth.leftTitle}</h1>
          <p className="text-sm text-[#4D5D54] leading-relaxed">{t.auth.leftDesc}</p>
        </div>

        <div className="relative rounded-2xl overflow-hidden border border-[#D4DFD7]">
          <SafeImage
            src="/src/assets/images/auth_community_hope_1794931513059.jpg"
            alt="Community members smiling in warm courtyard light"
            className="w-full h-56 object-cover"
          />
          <div className="bg-white/95 px-4 py-3 text-xs font-semibold text-[#1D2B24] border-t border-[#E6E2D8]">
            {t.auth.leftCaption}
          </div>
        </div>

        <div className="text-xs text-[#55645C]">
          <p className="font-semibold text-[#1D2B24]">{t.auth.trustedBy}</p>
          <p className="mt-1">{t.auth.trustedMeta}</p>
        </div>
      </div>

      {/* Right Auth Form Card */}
      <div className="lg:col-span-7 bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 flex flex-col justify-center">
        <div className="max-w-md w-full mx-auto space-y-6">
          <div>
            <h2 className="text-2xl font-bold text-[#1D2B24]">
              {mode === 'login' && t.auth.signInTitle}
              {mode === 'register' && t.auth.registerTitle}
              {mode === 'otp' && t.auth.otpTitle}
              {mode === 'forgot' && t.auth.forgotTitle}
              {mode === 'admin-claim' && 'Initialize Administrator Account'}
            </h2>
            <p className="text-sm text-[#5C6B62] mt-1">
              {mode === 'login' && t.auth.signInSubtitle}
              {mode === 'register' && t.auth.registerSubtitle}
              {mode === 'otp' && t.auth.otpSubtitle}
              {mode === 'forgot' && t.auth.forgotSubtitle}
              {mode === 'admin-claim' && `Set the initial password for ${adminSetupEmail || 'the primary administrator'}.`}
            </p>
          </div>

          {adminSetupEmail && mode === 'login' && (
            <div className="p-3.5 rounded-xl bg-[#FAF8F4] border border-[#D8D1C2] text-xs text-[#1D2B24] flex items-center justify-between gap-3">
              <span>First-run setup pending for administrator ({adminSetupEmail}).</span>
              <button
                type="button"
                onClick={() => {
                  setMode('admin-claim');
                  setError(null);
                  setInfo(null);
                }}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-[#2F5241] text-white font-semibold hover:bg-[#244032] cursor-pointer"
              >
                Set Password
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm"
            >
              {error}
            </div>
          )}

          {info && (
            <div
              role="status"
              className="p-3.5 rounded-xl bg-[#EAF0EC] border border-[#C6D8CC] text-[#1D2B24] text-sm"
            >
              <p>{info}</p>
              {sandboxCodeHint && (
                <p className="mt-1 font-mono font-semibold">
                  Verification code: {sandboxCodeHint}
                </p>
              )}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-identifier" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  {t.auth.emailOrPhoneLabel}
                </label>
                <input
                  id="login-identifier"
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-password" className="block text-xs font-semibold text-[#3C4B42]">
                    {t.auth.passwordLabel}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                      setInfo(null);
                      setOtpSent(false);
                    }}
                    className="text-xs font-medium text-[#2F5241] hover:underline cursor-pointer"
                  >
                    {t.auth.forgotLink}
                  </button>
                </div>
                <input
                  id="login-password"
                  type="password"
                  required
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {loading ? t.common.loading : t.auth.signInButton}
              </button>

              <div className="flex items-center gap-3 py-1">
                <div className="flex-1 h-px bg-[#E6E2D8]" />
                <span className="text-xs text-[#6B7971]">{t.auth.orLabel}</span>
                <div className="flex-1 h-px bg-[#E6E2D8]" />
              </div>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading || googleLoading}
                className="w-full py-3 px-4 rounded-xl border border-[#D8D1C2] bg-white text-sm font-semibold text-[#1D2B24] hover:bg-[#FAF8F4] disabled:opacity-60 transition-colors cursor-pointer flex items-center justify-center gap-2.5"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                <span>
                  {googleLoading
                    ? t.common.loading
                    : language === 'bn'
                      ? 'গুগল দিয়ে চালিয়ে যান'
                      : 'Continue with Google'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('otp');
                  setError(null);
                  setInfo(null);
                  setOtpSent(false);
                }}
                className="w-full py-3 rounded-xl border border-[#D8D1C2] bg-white text-sm font-semibold text-[#1D2B24] hover:bg-[#FAF8F4] transition-colors cursor-pointer"
              >
                {t.auth.continueOtpButton}
              </button>

              <div className="pt-2 text-center space-y-2">
                <p className="text-xs text-[#5C6B62]">{t.auth.newUserPrompt}</p>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                    setInfo(null);
                  }}
                  className="w-full py-3 rounded-xl border border-[#D8D1C2] bg-white text-sm font-semibold text-[#1D2B24] hover:bg-[#FAF8F4] transition-colors cursor-pointer"
                >
                  {t.auth.createAccountButton}
                </button>
              </div>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-4">
              <div>
                <label htmlFor="reg-name" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  {t.auth.nameLabel}
                </label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>
              <div>
                <label htmlFor="reg-email" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  {t.auth.emailLabel}
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>
              <div>
                <label htmlFor="reg-phone" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  {t.auth.phoneLabel}
                </label>
                <input
                  id="reg-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+8801700000000"
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>
              <div>
                <label htmlFor="reg-password" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  {t.auth.passwordLabel}
                </label>
                <input
                  id="reg-password"
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>
              <button
                type="submit"
                disabled={loading || googleLoading}
                className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
              >
                {loading ? t.common.loading : t.auth.registerButton}
              </button>

              <div className="flex items-center gap-3 py-1">
                <div className="flex-1 h-px bg-[#E6E2D8]" />
                <span className="text-xs text-[#6B7971]">{t.auth.orLabel}</span>
                <div className="flex-1 h-px bg-[#E6E2D8]" />
              </div>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={loading || googleLoading}
                className="w-full py-3 px-4 rounded-xl border border-[#D8D1C2] bg-white text-sm font-semibold text-[#1D2B24] hover:bg-[#FAF8F4] disabled:opacity-60 transition-colors cursor-pointer flex items-center justify-center gap-2.5"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                <span>
                  {googleLoading
                    ? t.common.loading
                    : language === 'bn'
                      ? 'গুগল দিয়ে চালিয়ে যান'
                      : 'Continue with Google'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full py-2.5 text-sm font-medium text-[#2F5241] hover:underline cursor-pointer"
              >
                {t.auth.backToSignIn}
              </button>
            </form>
          )}

          {mode === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <label htmlFor="otp-phone" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  {t.auth.phoneLabel}
                </label>
                <input
                  id="otp-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+8801700000000"
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>

              {!otpSent ? (
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
                >
                  {t.auth.sendOtpButton}
                </button>
              ) : (
                <>
                  <div>
                    <label htmlFor="otp-code" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                      {t.auth.otpCodeLabel}
                    </label>
                    <input
                      id="otp-code"
                      type="text"
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="123456"
                      className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
                  >
                    {t.auth.verifyOtpButton}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full py-2.5 text-sm font-medium text-[#2F5241] hover:underline cursor-pointer"
              >
                {t.auth.backToSignIn}
              </button>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleConfirmReset} className="space-y-4">
              <div>
                <label htmlFor="reset-contact" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  {t.auth.emailOrPhoneLabel}
                </label>
                <input
                  id="reset-contact"
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>

              {!otpSent ? (
                <button
                  type="button"
                  onClick={handleRequestReset}
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
                >
                  {t.auth.requestResetButton}
                </button>
              ) : (
                <>
                  <div>
                    <label htmlFor="reset-code" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                      {t.auth.otpCodeLabel}
                    </label>
                    <input
                      id="reset-code"
                      type="text"
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                    />
                  </div>
                  <div>
                    <label htmlFor="reset-new-pw" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                      New password
                    </label>
                    <input
                      id="reset-new-pw"
                      type="password"
                      required
                      minLength={8}
                      maxLength={128}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
                  >
                    Save new password
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full py-2.5 text-sm font-medium text-[#2F5241] hover:underline cursor-pointer"
              >
                {t.auth.backToSignIn}
              </button>
            </form>
          )}

          {mode === 'admin-claim' && (
            <form onSubmit={handleAdminClaimSubmit} className="space-y-4">
              <div>
                <label htmlFor="admin-claim-pw" className="block text-xs font-semibold text-[#3C4B42] mb-1.5">
                  Administrator Password (min 8 characters)
                </label>
                <input
                  id="admin-claim-pw"
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={adminSetupPassword}
                  onChange={(e) => setAdminSetupPassword(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl border border-[#DDD8CC] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-60 cursor-pointer"
              >
                {loading ? t.common.loading : 'Complete Administrator Setup'}
              </button>
              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full py-2.5 text-sm font-medium text-[#2F5241] hover:underline cursor-pointer"
              >
                {t.auth.backToSignIn}
              </button>
            </form>
          )}

          <p className="text-[11px] text-[#6B7971] text-center">{t.auth.termsNotice}</p>
        </div>
      </div>
    </div>
  );
}
