import React, { useEffect, useRef, useState } from 'react';
import {
  Car,
  GraduationCap,
  ArrowRight,
  ArrowLeft,
  Lock,
  Mail,
  User as UserIcon,
  Phone,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  ShieldCheck,
  RefreshCw,
  Clock,
  MessageSquare,
} from 'lucide-react';
import { User } from '../types.ts';
import { LocationSearchInput, SelectedLocation } from './LocationSearchInput.tsx';
import {
  validatePakistaniPhone,
  formatPakistaniPhoneInput,
} from '../utils/phoneValidation.ts';
import { ThemeToggle } from '../utils/theme.tsx';

interface WelcomeAuthProps {
  onAuthSuccess: (token: string, user: User) => void;
}

interface SmsOtpSessionState {
  phone: string;
  role: 'student' | 'driver';
  cooldownRemaining: number;
  expiresAtMs: number;
}

interface VerifiedPhoneProof {
  phone: string;
  role: 'student' | 'driver';
  token: string;
}

function formatSecondsCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const WelcomeAuth: React.FC<WelcomeAuthProps> = ({ onAuthSuccess }) => {
  const [selectedRole, setSelectedRole] = useState<'student' | 'driver' | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // Form submission & feedback states
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Inline SMS OTP states (shared cleanly across Student & Driver registration)
  const [smsSending, setSmsSending] = useState(false);
  const [smsVerifying, setSmsVerifying] = useState(false);
  const [smsOtpSession, setSmsOtpSession] = useState<SmsOtpSessionState | null>(null);
  const [smsOtpDigits, setSmsOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [smsExpiryRemaining, setSmsExpiryRemaining] = useState<number>(300);
  const [smsError, setSmsError] = useState<string | null>(null);
  const [smsSuccess, setSmsSuccess] = useState<string | null>(null);
  const [verifiedPhoneProof, setVerifiedPhoneProof] = useState<VerifiedPhoneProof | null>(null);
  const smsOtpInputRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Initial Form Templates
  const initialStudentForm = {
    fullName: '',
    email: '',
    password: '',
    phone: '+92 ',
    studentIdNumber: '',
    gender: 'female',
    homeAddress: '',
    pickupArea: '',
    latitude: 0,
    longitude: 0,
  };

  const initialDriverForm = {
    fullName: '',
    email: '',
    password: '',
    phone: '+92 ',
    licenseNumber: '',
    vehicleColor: '',
    vehicleCapacity: 14,
  };

  // Student Form State
  const [studentForm, setStudentForm] = useState(initialStudentForm);

  // Driver Form State
  const [driverForm, setDriverForm] = useState(initialDriverForm);

  // Clean up any legacy email verification query params / sessionStorage keys on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.removeItem('rove_pending_verify_ref');
      const url = new URL(window.location.href);
      if (url.searchParams.has('verify')) {
        url.searchParams.delete('verify');
        window.history.replaceState(null, '', url.toString());
      }
    } catch {
      // Ignore storage/history restrictions
    }
  }, []);

  const resetSmsVerificationState = () => {
    setSmsOtpSession(null);
    setSmsOtpDigits(['', '', '', '', '', '']);
    setSmsExpiryRemaining(300);
    setSmsError(null);
    setSmsSuccess(null);
    setVerifiedPhoneProof(null);
  };

  // 1-second timer for Resend OTP cooldown & 5-minute SMS OTP expiration countdown
  useEffect(() => {
    if (!smsOtpSession) return;

    const updateRemaining = () => {
      const secsToExpiry = Math.max(
        0,
        Math.ceil((smsOtpSession.expiresAtMs - Date.now()) / 1000)
      );
      setSmsExpiryRemaining(secsToExpiry);
      setSmsOtpSession((prev) =>
        prev
          ? {
              ...prev,
              cooldownRemaining: Math.max(0, prev.cooldownRemaining - 1),
            }
          : null
      );
    };

    setSmsExpiryRemaining(
      Math.max(0, Math.ceil((smsOtpSession.expiresAtMs - Date.now()) / 1000))
    );

    const interval = setInterval(updateRemaining, 1000);
    return () => clearInterval(interval);
  }, [Boolean(smsOtpSession), smsOtpSession?.expiresAtMs]);

  const activeRegPhoneRaw =
    selectedRole === 'student' ? studentForm.phone : driverForm.phone;
  const activeRegPhoneCheck = validatePakistaniPhone(activeRegPhoneRaw);
  const isCurrentPhoneSmsVerified = Boolean(
    selectedRole &&
      activeRegPhoneCheck.isValid &&
      verifiedPhoneProof &&
      verifiedPhoneProof.role === selectedRole &&
      verifiedPhoneProof.phone === activeRegPhoneCheck.formatted
  );

  // Send or Resend 6-Digit SMS OTP to entered Pakistani mobile number
  const handleSendSmsOtp = async () => {
    if (selectedRole !== 'student' && selectedRole !== 'driver') return;
    if (smsSending) return;

    setErrorMsg(null);
    setSmsError(null);
    setSmsSuccess(null);

    const phoneCheck = validatePakistaniPhone(activeRegPhoneRaw);
    if (!phoneCheck.isValid) {
      setSmsError(
        phoneCheck.error ||
          'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.'
      );
      return;
    }

    if (
      smsOtpSession &&
      smsOtpSession.phone === phoneCheck.formatted &&
      smsOtpSession.role === selectedRole &&
      smsOtpSession.cooldownRemaining > 0
    ) {
      return;
    }

    setSmsSending(true);
    try {
      const res = await fetch('/api/auth/sms/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phoneCheck.formatted,
          role: selectedRole,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (res.status === 429 && typeof data.retryAfterSeconds === 'number') {
          setSmsOtpSession((prev) =>
            prev
              ? {
                  ...prev,
                  cooldownRemaining: data.retryAfterSeconds,
                }
              : {
                  phone: phoneCheck.formatted,
                  role: selectedRole,
                  cooldownRemaining: data.retryAfterSeconds,
                  expiresAtMs: Date.now() + 300 * 1000,
                }
          );
        }
        setSmsError(
          data.error || 'Unable to send SMS verification code. Please check your number and try again.'
        );
        return;
      }

      const expiresInSec = typeof data.expiresInSeconds === 'number' ? data.expiresInSeconds : 300;
      const cooldownSec = typeof data.cooldownSeconds === 'number' ? data.cooldownSeconds : 30;
      const normalizedPhone = data.phone || phoneCheck.formatted;

      setVerifiedPhoneProof(null);
      setSmsOtpDigits(['', '', '', '', '', '']);
      setSmsExpiryRemaining(expiresInSec);
      setSmsOtpSession({
        phone: normalizedPhone,
        role: selectedRole,
        cooldownRemaining: cooldownSec,
        expiresAtMs: Date.now() + expiresInSec * 1000,
      });
      setSmsSuccess(
        data.message || `We’ve sent a 6-digit verification code via SMS to ${normalizedPhone}.`
      );

      setTimeout(() => {
        smsOtpInputRefs.current[0]?.focus();
      }, 60);
    } catch {
      setSmsError('Unable to connect to server. Please check your network connection.');
    } finally {
      setSmsSending(false);
    }
  };

  // Handle OTP input digit change
  const handleOtpDigitChange = (index: number, rawValue: string) => {
    const cleanDigits = rawValue.replace(/\D/g, '');
    if (smsError) setSmsError(null);
    if (errorMsg) setErrorMsg(null);

    if (!cleanDigits) {
      const updated = [...smsOtpDigits];
      updated[index] = '';
      setSmsOtpDigits(updated);
      return;
    }

    if (cleanDigits.length > 1) {
      const updated = [...smsOtpDigits];
      let cursor = index;
      for (const ch of cleanDigits) {
        if (cursor >= 6) break;
        updated[cursor] = ch;
        cursor++;
      }
      setSmsOtpDigits(updated);
      const focusTarget = Math.min(5, cursor);
      smsOtpInputRefs.current[focusTarget]?.focus();
      return;
    }

    const updated = [...smsOtpDigits];
    updated[index] = cleanDigits;
    setSmsOtpDigits(updated);

    if (index < 5) {
      smsOtpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (smsOtpDigits[index]) {
        const updated = [...smsOtpDigits];
        updated[index] = '';
        setSmsOtpDigits(updated);
      } else if (index > 0) {
        const updated = [...smsOtpDigits];
        updated[index - 1] = '';
        setSmsOtpDigits(updated);
        smsOtpInputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      smsOtpInputRefs.current[index - 1]?.focus();
      e.preventDefault();
    } else if (e.key === 'ArrowRight' && index < 5) {
      smsOtpInputRefs.current[index + 1]?.focus();
      e.preventDefault();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    if (smsError) setSmsError(null);
    if (errorMsg) setErrorMsg(null);
    const updated = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      updated[i] = pasted[i];
    }
    setSmsOtpDigits(updated);
    const focusIdx = Math.min(5, pasted.length >= 6 ? 5 : pasted.length);
    smsOtpInputRefs.current[focusIdx]?.focus();
  };

  // Verify entered 6-digit SMS OTP with backend
  const handleVerifySmsOtp = async () => {
    if (selectedRole !== 'student' && selectedRole !== 'driver') return;
    if (smsVerifying) return;

    const code = smsOtpDigits.join('');
    if (!/^\d{6}$/.test(code)) {
      setSmsError('Please enter the complete 6-digit SMS verification code.');
      return;
    }

    const phoneCheck = validatePakistaniPhone(activeRegPhoneRaw);
    if (!phoneCheck.isValid) {
      setSmsError('Please enter a valid Pakistani mobile number before verifying.');
      return;
    }

    setSmsError(null);
    setSmsSuccess(null);
    setErrorMsg(null);
    setSmsVerifying(true);

    try {
      const res = await fetch('/api/auth/sms/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phoneCheck.formatted,
          otp: code,
          role: selectedRole,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.verificationToken) {
        setSmsError(data.error || 'SMS verification failed. Please check the code and try again.');
        return;
      }

      setVerifiedPhoneProof({
        phone: data.phone || phoneCheck.formatted,
        role: selectedRole,
        token: data.verificationToken,
      });
      setSmsOtpSession(null);
      setSmsOtpDigits(['', '', '', '', '', '']);
      setSmsSuccess(data.message || 'Phone number verified via SMS!');
    } catch {
      setSmsError('Unable to connect to server. Please check your network connection.');
    } finally {
      setSmsVerifying(false);
    }
  };

  // Handle Student Login / Register
  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (authMode === 'login') {
      if (!studentForm.email.trim() || !studentForm.password) {
        setErrorMsg('Please enter your email and password to sign in.');
        return;
      }

      setLoading(true);
      try {
        const res = await fetch('/api/auth/student/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: studentForm.email.trim(),
            password: studentForm.password,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Invalid email or password. Please try again.');
        }

        onAuthSuccess(data.token, data.user);
      } catch (err: any) {
        if (err.name === 'TypeError' || err.message?.includes('fetch') || err.message?.includes('Failed to fetch')) {
          setErrorMsg('Unable to connect to server. Please check your network connection.');
        } else {
          setErrorMsg(err.message || 'Sign-in failed. Please verify your credentials.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    // Register flow: Validate Pakistani phone number & require SMS OTP verification
    const phoneCheck = validatePakistaniPhone(studentForm.phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(
        phoneCheck.error || 'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.'
      );
      return;
    }

    if (
      !verifiedPhoneProof ||
      verifiedPhoneProof.role !== 'student' ||
      verifiedPhoneProof.phone !== phoneCheck.formatted
    ) {
      setErrorMsg(
        'Please click "Send OTP" and verify your phone number via SMS before creating your student account.'
      );
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/student/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...studentForm,
          phone: phoneCheck.formatted,
          phoneVerificationToken: verifiedPhoneProof.token,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 403 && data.code) {
          setVerifiedPhoneProof(null);
        }
        throw new Error(data.error || 'Student registration failed');
      }

      resetSmsVerificationState();
      onAuthSuccess(data.token, data.user);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Handle Driver Login / Register
  const handleDriverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (authMode === 'login') {
      if (!driverForm.email.trim() || !driverForm.password) {
        setErrorMsg('Please enter your email and password to sign in.');
        return;
      }

      setLoading(true);
      try {
        const res = await fetch('/api/auth/driver/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: driverForm.email.trim(),
            password: driverForm.password,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Invalid driver email or password. Please try again.');
        }

        onAuthSuccess(data.token, data.user);
      } catch (err: any) {
        if (err.name === 'TypeError' || err.message?.includes('fetch') || err.message?.includes('Failed to fetch')) {
          setErrorMsg('Unable to connect to server. Please check your network connection.');
        } else {
          setErrorMsg(err.message || 'Sign-in failed. Please verify your credentials.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    // Register flow: Validate Pakistani phone number & require SMS OTP verification
    const phoneCheck = validatePakistaniPhone(driverForm.phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(
        phoneCheck.error || 'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.'
      );
      return;
    }

    if (
      !verifiedPhoneProof ||
      verifiedPhoneProof.role !== 'driver' ||
      verifiedPhoneProof.phone !== phoneCheck.formatted
    ) {
      setErrorMsg(
        'Please click "Send OTP" and verify your phone number via SMS before registering your driver account.'
      );
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/driver/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...driverForm,
          phone: phoneCheck.formatted,
          phoneVerificationToken: verifiedPhoneProof.token,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 403 && data.code) {
          setVerifiedPhoneProof(null);
        }
        throw new Error(data.error || 'Driver registration failed');
      }

      resetSmsVerificationState();

      if (data.requiresAdminApproval || !data.token) {
        const registeredEmail = driverForm.email.trim().toLowerCase();
        setDriverForm({ ...initialDriverForm, email: registeredEmail });
        setAuthMode('login');
        setSuccessMsg(
          data.message ||
            'Driver account created and phone verified! Please wait for administrator approval before signing in.'
        );
        return;
      }

      onAuthSuccess(data.token, data.user);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const combinedSmsOtp = smsOtpDigits.join('');
  const isSmsOtpComplete = /^\d{6}$/.test(combinedSmsOtp);
  const showSmsOtpPanel =
    authMode === 'register' &&
    Boolean(selectedRole) &&
    !isCurrentPhoneSmsVerified &&
    Boolean(smsOtpSession && smsOtpSession.role === selectedRole);

  // Shared inline SMS OTP Verification Block rendered inside both Student & Driver registration forms
  const renderPhoneAndSmsOtpSection = (accent: 'blue' | 'emerald') => {
    const phoneValue = selectedRole === 'student' ? studentForm.phone : driverForm.phone;
    const phoneCheck = validatePakistaniPhone(phoneValue);
    const hasTypedPhone = phoneValue && phoneValue.trim() !== '+92' && phoneValue.trim() !== '';
    const focusRingClass =
      accent === 'blue' ? 'focus:ring-blue-500' : 'focus:ring-emerald-500';
    const buttonAccentClass =
      accent === 'blue'
        ? 'bg-blue-600 hover:bg-blue-500'
        : 'bg-emerald-600 hover:bg-emerald-500';
    const textAccentClass =
      accent === 'blue'
        ? 'text-blue-600 hover:text-blue-500 dark:text-blue-400'
        : 'text-emerald-600 hover:text-emerald-500 dark:text-emerald-400';

    const inCooldown = Boolean(
      smsOtpSession &&
        phoneCheck.isValid &&
        smsOtpSession.phone === phoneCheck.formatted &&
        smsOtpSession.role === selectedRole &&
        smsOtpSession.cooldownRemaining > 0
    );

    return (
      <div className="space-y-3">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
              Phone Number (Pakistani Mobile)
            </label>
            <span className="text-[10px] text-slate-400 font-mono">+92 3XX XXXXXXX</span>
          </div>

          <div className="flex items-stretch gap-2">
            <div className="relative flex-1">
              <Phone className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
              <input
                type="tel"
                required
                data-testid="registration-phone-input"
                value={phoneValue}
                onChange={(e) => {
                  const formatted = formatPakistaniPhoneInput(e.target.value);
                  if (selectedRole === 'student') {
                    setStudentForm({ ...studentForm, phone: formatted });
                  } else {
                    setDriverForm({ ...driverForm, phone: formatted });
                  }
                  resetSmsVerificationState();
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="+92 3XX XXXXXXX"
                className={`w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 ${focusRingClass} focus:outline-none font-mono`}
              />
            </div>

            <button
              type="button"
              data-testid="send-sms-otp-btn"
              disabled={smsSending || isCurrentPhoneSmsVerified || inCooldown}
              onClick={handleSendSmsOtp}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold text-white shadow-sm transition inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                isCurrentPhoneSmsVerified ? 'bg-emerald-600' : buttonAccentClass
              }`}
            >
              {smsSending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Sending...
                </>
              ) : isCurrentPhoneSmsVerified ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Verified
                </>
              ) : inCooldown && smsOtpSession ? (
                `Wait ${smsOtpSession.cooldownRemaining}s`
              ) : smsOtpSession ? (
                'Resend OTP'
              ) : (
                <>
                  <MessageSquare className="w-3.5 h-3.5" />
                  Send OTP
                </>
              )}
            </button>
          </div>

          {hasTypedPhone && (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              {phoneCheck.isValid ? (
                isCurrentPhoneSmsVerified ? (
                  <span
                    data-testid="sms-phone-verified-badge"
                    className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-semibold"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    Phone verified via SMS ({verifiedPhoneProof?.phone})
                  </span>
                ) : (
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Valid Pakistani mobile number
                  </span>
                )
              ) : (
                <span className="text-[11px] text-rose-500 dark:text-rose-400 flex items-center gap-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {phoneCheck.error}
                </span>
              )}
            </div>
          )}

          {smsError && !showSmsOtpPanel && (
            <div
              data-testid="sms-otp-error"
              className="mt-2 p-2.5 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{smsError}</span>
            </div>
          )}
        </div>

        {/* Inline 6-Digit SMS OTP Verification Panel */}
        {showSmsOtpPanel && smsOtpSession && (
          <div
            data-testid="sms-otp-panel"
            className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950/90 border border-slate-200 dark:border-slate-800 space-y-3 animate-in fade-in"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <ShieldCheck
                    className={`w-4 h-4 ${
                      accent === 'blue'
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  />
                  Verify Phone Number via SMS
                </h3>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  Enter the 6-digit SMS code sent to{' '}
                  <span data-testid="sms-otp-target-phone" className="font-mono font-semibold text-slate-900 dark:text-slate-200">
                    {smsOtpSession.phone}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-1 text-[11px] font-medium shrink-0">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                {smsExpiryRemaining > 0 ? (
                  <span
                    data-testid="sms-otp-expiry-timer"
                    className="font-mono font-bold text-slate-700 dark:text-slate-200"
                  >
                    {formatSecondsCountdown(smsExpiryRemaining)}
                  </span>
                ) : (
                  <span
                    data-testid="sms-otp-expired-label"
                    className="text-rose-600 dark:text-rose-400 font-semibold"
                  >
                    Expired
                  </span>
                )}
              </div>
            </div>

            {smsSuccess && (
              <div
                data-testid="sms-otp-success"
                className="p-2.5 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-[11px] rounded-xl flex items-center gap-2"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{smsSuccess}</span>
              </div>
            )}

            {smsError && (
              <div
                data-testid="sms-otp-error"
                className="p-2.5 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-[11px] rounded-xl flex items-center gap-2"
              >
                <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>{smsError}</span>
              </div>
            )}

            {/* 6-Digit Segmented SMS OTP Input */}
            <div className="grid grid-cols-6 gap-2 max-w-xs mx-auto">
              {smsOtpDigits.map((digit, index) => (
                <input
                  key={index}
                  id={`sms-otp-digit-${index}`}
                  data-testid={`sms-otp-digit-${index}`}
                  ref={(el) => {
                    smsOtpInputRefs.current[index] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  aria-label={`SMS verification code digit ${index + 1}`}
                  maxLength={6}
                  value={digit}
                  onChange={(e) => handleOtpDigitChange(index, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(index, e)}
                  onPaste={handleOtpPaste}
                  className={`w-full h-11 text-center text-base font-mono font-bold rounded-xl border bg-white dark:bg-slate-900 text-slate-900 dark:text-white transition focus:outline-none focus:ring-2 border-slate-300 dark:border-slate-700 ${focusRingClass}`}
                />
              ))}
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                data-testid="resend-sms-otp-btn"
                disabled={smsOtpSession.cooldownRemaining > 0 || smsSending}
                onClick={handleSendSmsOtp}
                className={`inline-flex items-center gap-1.5 text-[11px] font-bold transition cursor-pointer disabled:cursor-not-allowed ${
                  smsOtpSession.cooldownRemaining > 0 || smsSending
                    ? 'text-slate-400 dark:text-slate-500'
                    : textAccentClass
                }`}
              >
                {smsSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {smsOtpSession.cooldownRemaining > 0
                  ? `Resend OTP in ${smsOtpSession.cooldownRemaining}s`
                  : 'Resend OTP'}
              </button>

              <button
                type="button"
                data-testid="verify-sms-otp-btn"
                disabled={smsVerifying || !isSmsOtpComplete}
                onClick={handleVerifySmsOtp}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${buttonAccentClass}`}
              >
                {smsVerifying ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                Verify OTP
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-blue-50/50 to-indigo-100 dark:from-slate-900 dark:via-slate-950 dark:to-indigo-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 lg:p-8 relative transition-colors duration-200">
      {/* TOP-RIGHT THEME TOGGLE */}
      <div className="fixed top-4 right-4 z-30">
        <ThemeToggle />
      </div>

      {/* BRAND HEADER */}
      <div className="text-center max-w-xl mx-auto mb-6 sm:mb-8 flex flex-col items-center">
        <img
          src="/rove-logo.webp"
          alt="Rove"
          className="h-20 sm:h-24 w-auto object-contain rounded-2xl shadow-lg"
        />
        <p className="text-slate-600 dark:text-slate-400 text-sm sm:text-base font-medium mt-2.5 tracking-wide">
          Your campus. Your ride
        </p>
      </div>

      {/* STAGE 1: ROLE SELECTION WELCOME SCREEN */}
      {!selectedRole && (
        <div className="w-full max-w-3xl grid grid-cols-1 md:grid-cols-2 gap-6 animate-in fade-in zoom-in-95 duration-200">
          {/* STUDENT EXPERIENCE CARD */}
          <button
            type="button"
            onClick={() => {
              setSelectedRole('student');
              setAuthMode('login');
              setErrorMsg(null);
              setSuccessMsg(null);
              resetSmsVerificationState();
            }}
            className="group relative bg-white hover:bg-blue-50/40 dark:bg-slate-900/80 dark:hover:bg-slate-800/90 border border-slate-200 hover:border-blue-500/60 dark:border-slate-800 dark:hover:border-blue-500/60 p-8 rounded-3xl text-left transition-all duration-300 shadow-xl hover:shadow-2xl hover:shadow-blue-500/10 flex flex-col justify-between cursor-pointer"
          >
            <div>
              <div className="w-14 h-14 rounded-2xl bg-blue-50 text-blue-600 border border-blue-200 dark:bg-blue-600/20 dark:text-blue-400 dark:border-blue-500/30 flex items-center justify-center mb-6 group-hover:scale-105 transition">
                <GraduationCap className="w-7 h-7" />
              </div>
              <div className="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-1">
                Student Portal
              </div>
              <h2 className="text-2xl font-black text-slate-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition">
                Continue as Student
              </h2>
              <p className="text-slate-600 dark:text-slate-400 text-xs sm:text-sm mt-3 leading-relaxed">
                Schedule your daily morning pickups and afternoon drop-offs, select pickup locations with real-time address search, and track your assigned driver on the live map.
              </p>
            </div>

            <div className="mt-8 pt-4 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs font-bold text-blue-600 dark:text-blue-400">
              <span>Sign In or Register</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1.5 transition" />
            </div>
          </button>

          {/* DRIVER EXPERIENCE CARD */}
          <button
            type="button"
            onClick={() => {
              setSelectedRole('driver');
              setAuthMode('login');
              setErrorMsg(null);
              setSuccessMsg(null);
              resetSmsVerificationState();
            }}
            className="group relative bg-white hover:bg-emerald-50/40 dark:bg-slate-900/80 dark:hover:bg-slate-800/90 border border-slate-200 hover:border-emerald-500/60 dark:border-slate-800 dark:hover:border-emerald-500/60 p-8 rounded-3xl text-left transition-all duration-300 shadow-xl hover:shadow-2xl hover:shadow-emerald-500/10 flex flex-col justify-between cursor-pointer"
          >
            <div>
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-600/20 dark:text-emerald-400 dark:border-emerald-500/30 flex items-center justify-center mb-6 group-hover:scale-105 transition">
                <Car className="w-7 h-7" />
              </div>
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-1">
                Driver Terminal
              </div>
              <h2 className="text-2xl font-black text-slate-900 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition">
                Continue as Driver
              </h2>
              <p className="text-slate-600 dark:text-slate-400 text-xs sm:text-sm mt-3 leading-relaxed">
                Manage your daily van routes, view assigned student pickup stops in sequence, toggle your availability, and share your live GPS location with students.
              </p>
            </div>

            <div className="mt-8 pt-4 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs font-bold text-emerald-600 dark:text-emerald-400">
              <span>Sign In or Register</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1.5 transition" />
            </div>
          </button>
        </div>
      )}

      {/* STAGE 2: AUTHENTICATION FORM (STUDENT OR DRIVER) */}
      {selectedRole && (
        <div className="w-full max-w-lg bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-200">
          {/* Back button & Role indicator */}
          <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-6">
            <button
              type="button"
              onClick={() => {
                setSelectedRole(null);
                setErrorMsg(null);
                setSuccessMsg(null);
                resetSmsVerificationState();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Role Selection
            </button>

            <span
              className={`text-xs font-black uppercase px-2.5 py-1 rounded-full border ${
                selectedRole === 'student'
                  ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/30'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/30'
              }`}
            >
              {selectedRole.toUpperCase()} PORTAL
            </span>
          </div>

          {/* Switcher Tab: Sign In vs Sign Up */}
          <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-950/80 rounded-2xl border border-slate-200 dark:border-slate-800 mb-6">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setErrorMsg(null);
                setSuccessMsg(null);
                resetSmsVerificationState();
              }}
              className={`py-2 text-xs font-bold rounded-xl transition cursor-pointer ${
                authMode === 'login'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('register');
                setErrorMsg(null);
                setSuccessMsg(null);
                resetSmsVerificationState();
              }}
              className={`py-2 text-xs font-bold rounded-xl transition cursor-pointer ${
                authMode === 'register'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Sign Up
            </button>
          </div>

          {successMsg && (
            <div className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2 animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div
              data-testid="auth-form-error"
              className="mb-4 p-3 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2 animate-in fade-in"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* STUDENT FORM */}
          {selectedRole === 'student' && (
            <form onSubmit={handleStudentSubmit} className="space-y-4">
              {authMode === 'register' && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Full Name</label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                      <input
                        type="text"
                        required
                        value={studentForm.fullName}
                        onChange={(e) => setStudentForm({ ...studentForm, fullName: e.target.value })}
                        placeholder="Enter full name"
                        className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Student ID</label>
                      <input
                        type="text"
                        required
                        value={studentForm.studentIdNumber}
                        onChange={(e) =>
                          setStudentForm({ ...studentForm, studentIdNumber: e.target.value })
                        }
                        placeholder="Enter student ID number"
                        className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Gender</label>
                      <select
                        value={studentForm.gender}
                        onChange={(e) => setStudentForm({ ...studentForm, gender: e.target.value })}
                        className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                      >
                        <option value="female">Female</option>
                        <option value="male">Male</option>
                        <option value="other">Other</option>
                      </select>
                    </div>
                  </div>

                  {/* Phone + Inline SMS OTP Verification */}
                  {renderPhoneAndSmsOtpSection('blue')}

                  {/* Real Location Autocomplete & GPS */}
                  <div>
                    <LocationSearchInput
                      label="Home / Default Pickup Location (Real Location Search)"
                      placeholder="Search pickup address or click GPS icon..."
                      initialValue={studentForm.homeAddress}
                      onSelect={(loc: SelectedLocation) => {
                        setStudentForm({
                          ...studentForm,
                          homeAddress: loc.address,
                          pickupArea: loc.area,
                          latitude: loc.latitude,
                          longitude: loc.longitude,
                        });
                      }}
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">University Email</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="email"
                    required
                    value={studentForm.email}
                    onChange={(e) => setStudentForm({ ...studentForm, email: e.target.value })}
                    placeholder="Enter university email address"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="password"
                    required
                    value={studentForm.password}
                    onChange={(e) => setStudentForm({ ...studentForm, password: e.target.value })}
                    placeholder="Enter password"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                data-testid="student-auth-submit-btn"
                disabled={loading}
                className="w-full py-3 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition flex items-center justify-center gap-2 mt-4 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                {authMode === 'login' ? 'Sign In as Student' : 'Register Student Account'}
              </button>
            </form>
          )}

          {/* DRIVER FORM */}
          {selectedRole === 'driver' && (
            <form onSubmit={handleDriverSubmit} className="space-y-4">
              {authMode === 'register' && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Driver Full Name</label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                      <input
                        type="text"
                        required
                        value={driverForm.fullName}
                        onChange={(e) => setDriverForm({ ...driverForm, fullName: e.target.value })}
                        placeholder="Enter driver full name"
                        className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Phone + Inline SMS OTP Verification */}
                  {renderPhoneAndSmsOtpSection('emerald')}

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">License Number</label>
                    <input
                      type="text"
                      required
                      value={driverForm.licenseNumber}
                      onChange={(e) =>
                        setDriverForm({ ...driverForm, licenseNumber: e.target.value })
                      }
                      placeholder="Enter license number"
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Driver Email</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="email"
                    required
                    value={driverForm.email}
                    onChange={(e) => setDriverForm({ ...driverForm, email: e.target.value })}
                    placeholder="Enter driver email address"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="password"
                    required
                    value={driverForm.password}
                    onChange={(e) => setDriverForm({ ...driverForm, password: e.target.value })}
                    placeholder="Enter password"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                data-testid="driver-auth-submit-btn"
                disabled={loading}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition flex items-center justify-center gap-2 mt-4 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Car className="w-4 h-4" />
                )}
                {authMode === 'login' ? 'Sign In as Driver' : 'Register Driver Account'}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
