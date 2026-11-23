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

interface VerificationState {
  registrationRef?: string;
  email: string;
  role: 'student' | 'driver';
  cooldownRemaining: number;
  expiresAtMs: number;
  isResending: boolean;
  sourceMode: 'register' | 'login';
}

const PENDING_VERIFY_STORAGE_KEY = 'rove_pending_verify_ref';

function getStoredPendingVerifyRef(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const urlRef = new URLSearchParams(window.location.search).get('verify')?.trim();
    if (urlRef) return urlRef;
    const sessionRef = window.sessionStorage.getItem(PENDING_VERIFY_STORAGE_KEY)?.trim();
    return sessionRef || null;
  } catch {
    return null;
  }
}

function persistPendingVerifyRef(ref?: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (ref && ref.trim()) {
      window.sessionStorage.setItem(PENDING_VERIFY_STORAGE_KEY, ref.trim());
    } else {
      window.sessionStorage.removeItem(PENDING_VERIFY_STORAGE_KEY);
    }

    const url = new URL(window.location.href);
    if (ref && ref.trim()) {
      url.searchParams.set('verify', ref.trim());
    } else {
      url.searchParams.delete('verify');
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore storage/history restrictions
  }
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

  // Loading, Success & Error states
  const [loading, setLoading] = useState(false);
  const [restoringPending, setRestoringPending] = useState<boolean>(() =>
    Boolean(getStoredPendingVerifyRef())
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Unverified Login / Duplicate Unverified Registration quick-action state
  const [pendingVerifyShortcut, setPendingVerifyShortcut] = useState<{
    registrationRef?: string;
    email: string;
    role: 'student' | 'driver';
    sourceMode: 'register' | 'login';
  } | null>(null);

  // Dedicated 6-Digit Email OTP Verification State
  const [verificationState, setVerificationState] = useState<VerificationState | null>(null);
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [expiryRemaining, setExpiryRemaining] = useState<number>(300);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);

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

  // Restore active pending email verification seamlessly across browser refreshes
  useEffect(() => {
    const pendingRef = getStoredPendingVerifyRef();
    if (!pendingRef) {
      setRestoringPending(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/auth/pending-registration?ref=${encodeURIComponent(pendingRef)}`
        );
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;

        if (res.ok && data.found && data.status === 'pending') {
          enterOtpVerificationScreen({
            registrationRef: data.registrationRef || pendingRef,
            email: data.email,
            role: data.role === 'driver' ? 'driver' : 'student',
            cooldownSeconds: data.cooldownSeconds ?? 0,
            expiresInSeconds: data.expiresInSeconds ?? 300,
            sourceMode: 'register',
          });
        } else if (res.ok && data.found && data.status === 'verified') {
          persistPendingVerifyRef(null);
          const role = data.role === 'driver' ? 'driver' : 'student';
          setSelectedRole(role);
          setAuthMode('login');
          if (role === 'student') {
            setStudentForm((prev) => ({ ...prev, email: data.email || prev.email }));
          } else {
            setDriverForm((prev) => ({ ...prev, email: data.email || prev.email }));
          }
          setSuccessMsg('Email verified successfully! You can now sign in to your Rove account.');
        } else {
          persistPendingVerifyRef(null);
        }
      } catch {
        // Leave stored ref untouched on transient network error so manual reload can retry
      } finally {
        if (!cancelled) {
          setRestoringPending(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // 1-second timer for Resend OTP cooldown & 5-minute OTP expiration countdown
  useEffect(() => {
    if (!verificationState) return;

    const updateRemaining = () => {
      const secsToExpiry = Math.max(
        0,
        Math.ceil((verificationState.expiresAtMs - Date.now()) / 1000)
      );
      setExpiryRemaining(secsToExpiry);
      setVerificationState((prev) =>
        prev
          ? {
              ...prev,
              cooldownRemaining: Math.max(0, prev.cooldownRemaining - 1),
            }
          : null
      );
    };

    setExpiryRemaining(
      Math.max(0, Math.ceil((verificationState.expiresAtMs - Date.now()) / 1000))
    );

    const interval = setInterval(updateRemaining, 1000);
    return () => clearInterval(interval);
  }, [Boolean(verificationState), verificationState?.expiresAtMs]);

  // Auto-focus first OTP box when entering verification screen
  useEffect(() => {
    if (verificationState) {
      const t = setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 60);
      return () => clearTimeout(t);
    }
  }, [Boolean(verificationState)]);

  const enterOtpVerificationScreen = (params: {
    registrationRef?: string;
    email: string;
    role: 'student' | 'driver';
    cooldownSeconds?: number;
    expiresInSeconds?: number;
    sourceMode: 'register' | 'login';
    successBanner?: string | null;
    errorBanner?: string | null;
  }) => {
    setSelectedRole(params.role);
    setOtpDigits(['', '', '', '', '', '']);
    setPendingVerifyShortcut(null);
    setSuccessMsg(params.successBanner ?? null);
    setErrorMsg(params.errorBanner ?? null);
    const expiresInSec = params.expiresInSeconds ?? 300;
    setExpiryRemaining(expiresInSec);
    if (params.registrationRef) {
      persistPendingVerifyRef(params.registrationRef);
    }
    setVerificationState({
      registrationRef: params.registrationRef,
      email: params.email,
      role: params.role,
      cooldownRemaining: params.cooldownSeconds ?? 30,
      expiresAtMs: Date.now() + expiresInSec * 1000,
      isResending: false,
      sourceMode: params.sourceMode,
    });
  };

  // Triggered when an unverified user tries to log in or re-register and clicks Verify Email / Resend OTP
  const handleOpenOrResendVerification = async (target: {
    registrationRef?: string;
    email: string;
    role: 'student' | 'driver';
    sourceMode: 'register' | 'login';
  }) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          registrationRef: target.registrationRef,
          email: target.email,
          role: target.role,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        enterOtpVerificationScreen({
          registrationRef: data.registrationRef || target.registrationRef,
          email: data.email || target.email,
          role: target.role,
          cooldownSeconds: data.cooldownSeconds ?? 30,
          expiresInSeconds: data.expiresInSeconds ?? 300,
          sourceMode: target.sourceMode,
          successBanner:
            data.message || 'A new 6-digit verification code has been sent to your email address.',
        });
      } else if (res.status === 429) {
        enterOtpVerificationScreen({
          registrationRef: target.registrationRef,
          email: target.email,
          role: target.role,
          cooldownSeconds: data.retryAfterSeconds ?? 30,
          expiresInSeconds: 300,
          sourceMode: target.sourceMode,
          errorBanner: data.error || 'Please wait before requesting another code, or enter the code already sent.',
        });
      } else {
        setErrorMsg(data.error || 'Unable to send verification code. Please try again.');
      }
    } catch {
      setErrorMsg('Unable to connect to server. Please check your network connection.');
    } finally {
      setLoading(false);
    }
  };

  // Handle OTP input digit change
  const handleOtpDigitChange = (index: number, rawValue: string) => {
    const cleanDigits = rawValue.replace(/\D/g, '');
    if (errorMsg) setErrorMsg(null);

    if (!cleanDigits) {
      const updated = [...otpDigits];
      updated[index] = '';
      setOtpDigits(updated);
      return;
    }

    // Handle multi-digit paste/autofill directly into a single input box
    if (cleanDigits.length > 1) {
      const updated = [...otpDigits];
      let cursor = index;
      for (const ch of cleanDigits) {
        if (cursor >= 6) break;
        updated[cursor] = ch;
        cursor++;
      }
      setOtpDigits(updated);
      const focusTarget = Math.min(5, cursor);
      otpInputRefs.current[focusTarget]?.focus();
      return;
    }

    const updated = [...otpDigits];
    updated[index] = cleanDigits;
    setOtpDigits(updated);

    if (index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (otpDigits[index]) {
        const updated = [...otpDigits];
        updated[index] = '';
        setOtpDigits(updated);
      } else if (index > 0) {
        const updated = [...otpDigits];
        updated[index - 1] = '';
        setOtpDigits(updated);
        otpInputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
      e.preventDefault();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
      e.preventDefault();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    if (errorMsg) setErrorMsg(null);
    const updated = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      updated[i] = pasted[i];
    }
    setOtpDigits(updated);
    const focusIdx = Math.min(5, pasted.length >= 6 ? 5 : pasted.length);
    otpInputRefs.current[focusIdx]?.focus();
  };

  // Verify submitted 6-digit OTP
  const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verificationState) return;

    const code = otpDigits.join('');
    if (!/^\d{6}$/.test(code)) {
      setErrorMsg('Please enter the complete 6-digit verification code.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          registrationRef: verificationState.registrationRef,
          email: verificationState.email,
          otp: code,
          role: verificationState.role,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setErrorMsg(data.error || 'Verification failed. Please check the code and try again.');
        return;
      }

      // Email verified: clear persisted ref, preserve login email prefill, clear password/signup form, return to Sign In
      const verifiedRole = verificationState.role;
      const verifiedEmail = verificationState.email;

      persistPendingVerifyRef(null);

      if (verifiedRole === 'student') {
        setStudentForm({ ...initialStudentForm, email: verifiedEmail });
      } else {
        setDriverForm({ ...initialDriverForm, email: verifiedEmail });
      }

      setVerificationState(null);
      setOtpDigits(['', '', '', '', '', '']);
      setPendingVerifyShortcut(null);
      setSelectedRole(verifiedRole);
      setAuthMode('login');
      setSuccessMsg(
        data.message || 'Email verified successfully! You can now sign in to your Rove account.'
      );
    } catch {
      setErrorMsg('Unable to connect to server. Please check your network connection.');
    } finally {
      setLoading(false);
    }
  };

  // Resend OTP from inside the Verification Screen
  const handleResendOtpClick = async () => {
    if (!verificationState || verificationState.cooldownRemaining > 0 || verificationState.isResending) {
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setVerificationState((prev) => (prev ? { ...prev, isResending: true } : null));

    try {
      const res = await fetch('/api/auth/resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          registrationRef: verificationState.registrationRef,
          email: verificationState.email,
          role: verificationState.role,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (res.status === 429 && typeof data.retryAfterSeconds === 'number') {
          setVerificationState((prev) =>
            prev
              ? {
                  ...prev,
                  cooldownRemaining: data.retryAfterSeconds,
                  isResending: false,
                }
              : null
          );
        } else {
          setVerificationState((prev) => (prev ? { ...prev, isResending: false } : null));
        }
        setErrorMsg(data.error || 'Unable to resend verification code.');
        return;
      }

      const nextExpiresSec = data.expiresInSeconds ?? 300;
      const nextRef = data.registrationRef || verificationState.registrationRef;
      if (nextRef) persistPendingVerifyRef(nextRef);
      setOtpDigits(['', '', '', '', '', '']);
      setExpiryRemaining(nextExpiresSec);
      setVerificationState((prev) =>
        prev
          ? {
              ...prev,
              registrationRef: nextRef,
              cooldownRemaining: data.cooldownSeconds ?? 30,
              expiresAtMs: Date.now() + nextExpiresSec * 1000,
              isResending: false,
            }
          : null
      );
      setSuccessMsg(data.message || 'A new 6-digit verification code has been sent to your email.');
      setTimeout(() => otpInputRefs.current[0]?.focus(), 50);
    } catch {
      setVerificationState((prev) => (prev ? { ...prev, isResending: false } : null));
      setErrorMsg('Unable to connect to server. Please check your network connection.');
    }
  };

  // Handle Student Login / Register
  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setPendingVerifyShortcut(null);

    // If Sign-In: Authenticate immediately without any confirmation dialog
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
          if (res.status === 403 && data.requiresEmailVerification) {
            setPendingVerifyShortcut({
              registrationRef: data.registrationRef,
              email: data.email || studentForm.email.trim().toLowerCase(),
              role: 'student',
              sourceMode: 'login',
            });
          }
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

    // Register flow: Validate Pakistani phone number
    const phoneCheck = validatePakistaniPhone(studentForm.phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(phoneCheck.error || 'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.');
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
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409 && data.requiresEmailVerification) {
          setPendingVerifyShortcut({
            registrationRef: data.registrationRef,
            email: data.email || studentForm.email.trim().toLowerCase(),
            role: 'student',
            sourceMode: 'register',
          });
        }
        throw new Error(data.error || 'Student registration failed');
      }

      // Transition to dedicated Email OTP Verification screen (keep form intact in case user clicks Back to fix email)
      enterOtpVerificationScreen({
        registrationRef: data.registrationRef,
        email: data.email || studentForm.email.trim().toLowerCase(),
        role: 'student',
        cooldownSeconds: data.cooldownSeconds ?? 30,
        expiresInSeconds: data.expiresInSeconds ?? 300,
        sourceMode: 'register',
        successBanner: null,
      });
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
    setPendingVerifyShortcut(null);

    // If Sign-In: Authenticate immediately without any confirmation dialog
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
          if (res.status === 403 && data.requiresEmailVerification) {
            setPendingVerifyShortcut({
              registrationRef: data.registrationRef,
              email: data.email || driverForm.email.trim().toLowerCase(),
              role: 'driver',
              sourceMode: 'login',
            });
          }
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

    // Register flow: Validate Pakistani phone number
    const phoneCheck = validatePakistaniPhone(driverForm.phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(phoneCheck.error || 'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.');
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
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409 && data.requiresEmailVerification) {
          setPendingVerifyShortcut({
            registrationRef: data.registrationRef,
            email: data.email || driverForm.email.trim().toLowerCase(),
            role: 'driver',
            sourceMode: 'register',
          });
        }
        throw new Error(data.error || 'Driver registration failed');
      }

      // Transition to dedicated Email OTP Verification screen (keep form intact in case user clicks Back to fix email)
      enterOtpVerificationScreen({
        registrationRef: data.registrationRef,
        email: data.email || driverForm.email.trim().toLowerCase(),
        role: 'driver',
        cooldownSeconds: data.cooldownSeconds ?? 30,
        expiresInSeconds: data.expiresInSeconds ?? 300,
        sourceMode: 'register',
        successBanner: null,
      });
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  };

  const combinedOtp = otpDigits.join('');
  const isOtpComplete = /^\d{6}$/.test(combinedOtp);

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

      {/* RESTORING PENDING VERIFICATION STATE */}
      {restoringPending && !verificationState && (
        <div className="w-full max-w-lg bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 shadow-2xl flex flex-col items-center justify-center gap-3 text-center">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600 dark:text-blue-400" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
            Restoring your pending email verification...
          </p>
        </div>
      )}

      {/* STAGE 1: ROLE SELECTION WELCOME SCREEN */}
      {!restoringPending && !selectedRole && !verificationState && (
        <div className="w-full max-w-3xl grid grid-cols-1 md:grid-cols-2 gap-6 animate-in fade-in zoom-in-95 duration-200">
          {/* STUDENT EXPERIENCE CARD */}
          <button
            type="button"
            onClick={() => {
              setSelectedRole('student');
              setAuthMode('login');
              setErrorMsg(null);
              setSuccessMsg(null);
              setPendingVerifyShortcut(null);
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
              setPendingVerifyShortcut(null);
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

      {/* STAGE 2A: DEDICATED 6-DIGIT EMAIL OTP VERIFICATION SCREEN */}
      {verificationState && (
        <div
          data-testid="otp-verification-screen"
          className="w-full max-w-lg bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-200"
        >
          {/* Top navigation & Role badge */}
          <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-6">
            <button
              type="button"
              data-testid="back-to-register-btn"
              onClick={() => {
                const targetRole = verificationState.role;
                const returnMode = verificationState.sourceMode;
                persistPendingVerifyRef(null);
                setVerificationState(null);
                setOtpDigits(['', '', '', '', '', '']);
                setErrorMsg(null);
                setSuccessMsg(null);
                setSelectedRole(targetRole);
                setAuthMode(returnMode);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              {verificationState.sourceMode === 'register'
                ? 'Back to Registration'
                : 'Back to Sign In'}
            </button>

            <span
              className={`text-xs font-black uppercase px-2.5 py-1 rounded-full border ${
                verificationState.role === 'student'
                  ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/10 dark:text-blue-400 dark:border-blue-500/30'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/30'
              }`}
            >
              {verificationState.role.toUpperCase()} PORTAL
            </span>
          </div>

          {/* Icon + Heading + Instructions */}
          <div className="text-center mb-6">
            <div
              className={`w-14 h-14 mx-auto rounded-2xl border flex items-center justify-center mb-4 ${
                verificationState.role === 'student'
                  ? 'bg-blue-50 text-blue-600 border-blue-200 dark:bg-blue-500/15 dark:text-blue-400 dark:border-blue-500/30'
                  : 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/30'
              }`}
            >
              <ShieldCheck className="w-7 h-7" />
            </div>

            <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
              Verify Your Email
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              We’ve sent a verification code to your email address. Please enter the 6-digit code to verify your account.
            </p>
            <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Mail className="w-3.5 h-3.5 text-slate-500" />
              <span data-testid="otp-target-email">{verificationState.email}</span>
            </div>
          </div>

          {successMsg && (
            <div className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2 animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 p-3 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs rounded-xl flex items-center gap-2 animate-in fade-in">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleVerifyOtpSubmit} className="space-y-5">
            {/* 6-Digit Segmented OTP Input */}
            <div>
              <label
                htmlFor="otp-digit-0"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 text-center mb-3"
              >
                6-Digit Verification Code
              </label>
              <div className="grid grid-cols-6 gap-2 sm:gap-3 max-w-xs sm:max-w-sm mx-auto">
                {otpDigits.map((digit, index) => (
                  <input
                    key={index}
                    id={`otp-digit-${index}`}
                    data-testid={`otp-digit-${index}`}
                    ref={(el) => {
                      otpInputRefs.current[index] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={index === 0 ? 'one-time-code' : 'off'}
                    aria-label={`Verification code digit ${index + 1}`}
                    maxLength={6}
                    value={digit}
                    onChange={(e) => handleOtpDigitChange(index, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(index, e)}
                    onPaste={handleOtpPaste}
                    className={`w-full h-12 sm:h-14 text-center text-lg sm:text-2xl font-mono font-bold rounded-xl border bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white transition focus:outline-none focus:ring-2 ${
                      verificationState.role === 'student'
                        ? 'border-slate-300 dark:border-slate-700 focus:ring-blue-500 focus:border-blue-500'
                        : 'border-slate-300 dark:border-slate-700 focus:ring-emerald-500 focus:border-emerald-500'
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* Expiration Countdown Indicator */}
            <div className="flex items-center justify-center gap-1.5 text-xs font-medium">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              {expiryRemaining > 0 ? (
                <span className="text-slate-600 dark:text-slate-400">
                  Code expires in{' '}
                  <span
                    data-testid="otp-expiry-timer"
                    className="font-mono font-bold text-slate-900 dark:text-white"
                  >
                    {formatSecondsCountdown(expiryRemaining)}
                  </span>
                </span>
              ) : (
                <span data-testid="otp-expired-label" className="text-rose-600 dark:text-rose-400 font-semibold">
                  Verification code expired. Please request a new code.
                </span>
              )}
            </div>

            {/* Verify Email Submit Button */}
            <button
              type="submit"
              data-testid="verify-otp-btn"
              disabled={loading || !isOtpComplete}
              className={`w-full py-3 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed ${
                verificationState.role === 'student'
                  ? 'bg-blue-600 hover:bg-blue-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              Verify Email
            </button>
          </form>

          {/* Resend OTP Section with 30-second Cooldown */}
          <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
            <span className="text-slate-600 dark:text-slate-400">
              Didn’t receive the code?
            </span>

            <button
              type="button"
              data-testid="resend-otp-btn"
              disabled={verificationState.cooldownRemaining > 0 || verificationState.isResending}
              onClick={handleResendOtpClick}
              className={`inline-flex items-center gap-1.5 font-bold transition cursor-pointer disabled:cursor-not-allowed ${
                verificationState.cooldownRemaining > 0 || verificationState.isResending
                  ? 'text-slate-400 dark:text-slate-500'
                  : verificationState.role === 'student'
                  ? 'text-blue-600 hover:text-blue-500 dark:text-blue-400'
                  : 'text-emerald-600 hover:text-emerald-500 dark:text-emerald-400'
              }`}
            >
              {verificationState.isResending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {verificationState.cooldownRemaining > 0
                ? `Resend OTP in ${verificationState.cooldownRemaining}s`
                : 'Resend OTP'}
            </button>
          </div>
        </div>
      )}

      {/* STAGE 2B: AUTHENTICATION FORM (STUDENT OR DRIVER) */}
      {selectedRole && !verificationState && (
        <div className="w-full max-w-lg bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-200">
          {/* Back button & Role indicator */}
          <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-6">
            <button
              type="button"
              onClick={() => {
                setSelectedRole(null);
                setErrorMsg(null);
                setSuccessMsg(null);
                setPendingVerifyShortcut(null);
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
                setPendingVerifyShortcut(null);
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
                setPendingVerifyShortcut(null);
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
            <div className="mb-4 p-3 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs rounded-xl space-y-2.5 animate-in fade-in">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>{errorMsg}</span>
              </div>
              {pendingVerifyShortcut && (
                <div className="flex flex-wrap items-center gap-2 pt-1 pl-6">
                  <button
                    type="button"
                    data-testid="login-verify-email-btn"
                    disabled={loading}
                    onClick={() => handleOpenOrResendVerification(pendingVerifyShortcut)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold text-white transition cursor-pointer disabled:opacity-50 ${
                      pendingVerifyShortcut.role === 'student'
                        ? 'bg-blue-600 hover:bg-blue-500'
                        : 'bg-emerald-600 hover:bg-emerald-500'
                    }`}
                  >
                    Resend Verification Code &amp; Verify Email
                  </button>
                  <button
                    type="button"
                    data-testid="login-enter-otp-btn"
                    onClick={() =>
                      enterOtpVerificationScreen({
                        registrationRef: pendingVerifyShortcut.registrationRef,
                        email: pendingVerifyShortcut.email,
                        role: pendingVerifyShortcut.role,
                        cooldownSeconds: 0,
                        expiresInSeconds: 300,
                        sourceMode: pendingVerifyShortcut.sourceMode,
                      })
                    }
                    className="px-3 py-1.5 rounded-lg text-[11px] font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                  >
                    Enter Existing Code
                  </button>
                </div>
              )}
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

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                        Phone Number (Pakistani Mobile)
                      </label>
                      <span className="text-[10px] text-slate-400 font-mono">+92 3XX XXXXXXX</span>
                    </div>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                      <input
                        type="tel"
                        required
                        value={studentForm.phone}
                        onChange={(e) => {
                          const formatted = formatPakistaniPhoneInput(e.target.value);
                          setStudentForm({ ...studentForm, phone: formatted });
                        }}
                        placeholder="+92 3XX XXXXXXX"
                        className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono"
                      />
                    </div>
                    {studentForm.phone && studentForm.phone.trim() !== '+92' && studentForm.phone.trim() !== '' && (
                      <div className="mt-1.5">
                        {(() => {
                          const res = validatePakistaniPhone(studentForm.phone);
                          if (res.isValid) {
                            return (
                              <span className="text-[11px] text-emerald-400 flex items-center gap-1 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Valid Pakistani mobile number
                              </span>
                            );
                          }
                          return (
                            <span className="text-[11px] text-rose-400 flex items-center gap-1 font-medium">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {res.error}
                            </span>
                          );
                        })()}
                      </div>
                    )}
                  </div>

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
                disabled={loading}
                className="w-full py-3 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition flex items-center justify-center gap-2 mt-4 disabled:opacity-50"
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

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                        Phone Number (Pakistani Mobile)
                      </label>
                      <span className="text-[10px] text-slate-400 font-mono">+92 3XX XXXXXXX</span>
                    </div>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                      <input
                        type="tel"
                        required
                        value={driverForm.phone}
                        onChange={(e) => {
                          const formatted = formatPakistaniPhoneInput(e.target.value);
                          setDriverForm({ ...driverForm, phone: formatted });
                        }}
                        placeholder="+92 3XX XXXXXXX"
                        className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none font-mono"
                      />
                    </div>
                    {driverForm.phone && driverForm.phone.trim() !== '+92' && driverForm.phone.trim() !== '' && (
                      <div className="mt-1.5">
                        {(() => {
                          const res = validatePakistaniPhone(driverForm.phone);
                          if (res.isValid) {
                            return (
                              <span className="text-[11px] text-emerald-400 flex items-center gap-1 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Valid Pakistani mobile number
                              </span>
                            );
                          }
                          return (
                            <span className="text-[11px] text-rose-400 flex items-center gap-1 font-medium">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {res.error}
                            </span>
                          );
                        })()}
                      </div>
                    )}
                  </div>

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
                disabled={loading}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition flex items-center justify-center gap-2 mt-4 disabled:opacity-50"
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
