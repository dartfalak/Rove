import React, { useState, useEffect } from 'react';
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
  Shield,
  KeyRound,
  Clock,
  Eye,
  EyeOff,
} from 'lucide-react';
import { User } from '../types.ts';
import { LocationSearchInput, SelectedLocation } from './LocationSearchInput.tsx';
import { PasswordSignupFields } from './PasswordSignupFields.tsx';
import {
  validatePakistaniPhone,
  formatPakistaniPhoneInput,
} from '../utils/phoneValidation.ts';
import { validateSignupPassword } from '../utils/passwordValidation.ts';
import { ThemeToggle, useTheme } from '../utils/theme.tsx';

interface WelcomeAuthProps {
  onAuthSuccess: (token: string, user: User) => void;
  activeUser?: User | null;
  onResumePortal?: () => void;
}

export const WelcomeAuth: React.FC<WelcomeAuthProps> = ({
  onAuthSuccess,
  activeUser = null,
  onResumePortal,
}) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [selectedRole, setSelectedRole] = useState<'student' | 'driver' | 'admin' | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // Admin portal state (never exposed as public role registration)
  const [adminMode, setAdminMode] = useState<'login' | 'setup'>('login');
  const [adminSetupStatus, setAdminSetupStatus] = useState<{
    isSetupRequired: boolean;
    requiresSetupSecret: boolean;
  }>({ isSetupRequired: false, requiresSetupSecret: false });
  const [adminForm, setAdminForm] = useState({
    email: '',
    password: '',
    newAdminPassword: '',
    setupSecret: '',
  });

  // Loading, Success & Error states
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [authNoticeType, setAuthNoticeType] = useState<'error' | 'pending'>('error');
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Initial Form Templates
  const initialStudentForm = {
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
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
    password: '',
    confirmPassword: '',
    phone: '+92 ',
    licenseNumber: '',
    vehicleColor: '',
    vehicleCapacity: 14,
  };

  // Student Form State
  const [studentForm, setStudentForm] = useState(initialStudentForm);

  // Driver Form State
  const [driverForm, setDriverForm] = useState(initialDriverForm);
  const [driverLoginIdentifier, setDriverLoginIdentifier] = useState('');

  const studentSignupPasswordValidation = validateSignupPassword(
    studentForm.password,
    studentForm.confirmPassword
  );
  const driverSignupPasswordValidation = validateSignupPassword(
    driverForm.password,
    driverForm.confirmPassword
  );

  useEffect(() => {
    if (selectedRole !== 'admin') return;
    let active = true;
    fetch('/api/auth/admin/setup-status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) {
          setAdminSetupStatus({
            isSetupRequired: Boolean(data.isSetupRequired),
            requiresSetupSecret: Boolean(data.requiresSetupSecret),
          });
          if (!data.isSetupRequired) {
            setAdminMode('login');
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedRole]);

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

    // Register flow: Validate Pakistani phone number & password requirements
    const phoneCheck = validatePakistaniPhone(studentForm.phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(phoneCheck.error || 'Please enter a valid Pakistani mobile number.');
      return;
    }

    if (!studentSignupPasswordValidation.isComplexityValid) {
      setErrorMsg('Password is invalid. Please choose a stronger password.');
      return;
    }

    if (!studentSignupPasswordValidation.passwordsMatch) {
      setErrorMsg('Passwords do not match.');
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
        throw new Error(data.error || 'Student registration failed');
      }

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
    setAuthNoticeType('error');
    setSuccessMsg(null);

    if (authMode === 'login') {
      if (!driverLoginIdentifier.trim() || !driverForm.password) {
        setErrorMsg('Please enter your phone number or email and password to sign in.');
        return;
      }

      setLoading(true);
      try {
        const res = await fetch('/api/auth/driver/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier: driverLoginIdentifier.trim(),
            password: driverForm.password,
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = String(data.error || '');
          if (data.driverStatus === 'pending_approval' || msg.toLowerCase().includes('pending admin approval')) {
            setAuthNoticeType('pending');
            setErrorMsg(
              msg ||
                'Your registration is pending admin approval. You’ll be able to access the Driver Portal once your account is approved.'
            );
            return;
          }
          setAuthNoticeType('error');
          throw new Error(msg || 'Invalid driver credentials. Please try again.');
        }

        onAuthSuccess(data.token, data.user);
      } catch (err: any) {
        if (err.name === 'TypeError' || err.message?.includes('fetch') || err.message?.includes('Failed to fetch')) {
          setAuthNoticeType('error');
          setErrorMsg('Unable to connect to server. Please check your network connection.');
        } else {
          setErrorMsg(err.message || 'Sign-in failed. Please verify your credentials.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    // Register flow: Validate Pakistani phone number & password requirements (no email required)
    const phoneCheck = validatePakistaniPhone(driverForm.phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(phoneCheck.error || 'Please enter a valid Pakistani mobile number.');
      return;
    }

    if (!driverSignupPasswordValidation.isComplexityValid) {
      setErrorMsg('Password is invalid. Please choose a stronger password.');
      return;
    }

    if (!driverSignupPasswordValidation.passwordsMatch) {
      setErrorMsg('Passwords do not match.');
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
        throw new Error(data.error || 'Driver registration failed');
      }

      if (data.requiresAdminApproval || !data.token) {
        setDriverLoginIdentifier('');
        setDriverForm({ ...initialDriverForm });
        setAuthMode('login');
        setSuccessMsg(
          data.message ||
            'Driver account created and is pending administrator approval. You can sign in once an administrator approves your account.'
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

  // Handle Admin Sign In or One-Time Primary Admin Setup
  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!adminForm.email.trim() || !adminForm.password) {
      setErrorMsg('Please enter your email and password.');
      return;
    }

    setLoading(true);
    try {
      if (adminMode === 'setup') {
        const res = await fetch('/api/auth/admin/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: adminForm.email.trim(),
            currentPassword: adminForm.password,
            newAdminPassword: adminForm.newAdminPassword.trim() || undefined,
            setupSecret: adminForm.setupSecret.trim() || undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Primary Admin setup failed.');
        }
        onAuthSuccess(data.token, data.user);
        return;
      }

      const res = await fetch('/api/auth/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: adminForm.email.trim(),
          password: adminForm.password,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Invalid administrator credentials.');
      }
      onAuthSuccess(data.token, data.user);
    } catch (err: any) {
      setErrorMsg(err.message || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogoHomeClick = () => {
    setSelectedRole(null);
    setErrorMsg(null);
    setAuthNoticeType('error');
    setSuccessMsg(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 lg:p-8 relative overflow-x-hidden transition-colors duration-200">
      {/* DYNAMIC LIGHT/DARK CAMPUS BACKGROUND IMAGES */}
      <div
        aria-hidden="true"
        data-testid="campus-bg-light"
        className={`fixed inset-0 z-0 pointer-events-none bg-[url('/assets/aistudio/lightmode_85798650.webp')] bg-cover bg-center bg-no-repeat saturate-[1.15] contrast-[1.06] transition-opacity duration-500 ${
          isDark ? 'opacity-0' : 'opacity-100'
        }`}
      />
      <div
        aria-hidden="true"
        data-testid="campus-bg-dark"
        className={`fixed inset-0 z-0 pointer-events-none bg-[url('/assets/aistudio/darkmode_ba4ab746.webp')] bg-cover bg-center bg-no-repeat transition-opacity duration-500 ${
          isDark ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {/* SUBTLE TRANSLUCENT READABILITY OVERLAY (Dark Mode only; Light Mode stays crisp & vivid) */}
      <div
        aria-hidden="true"
        data-testid="campus-bg-overlay"
        className="fixed inset-0 z-0 pointer-events-none bg-transparent dark:bg-gradient-to-b dark:from-slate-950/70 dark:via-slate-950/50 dark:to-slate-950/70 transition-colors duration-300"
      />

      {/* TOP-RIGHT THEME TOGGLE */}
      <div className="fixed top-4 right-4 z-30">
        <ThemeToggle />
      </div>

      {/* CLICKABLE BRAND HEADER (Navigates to Home role-selection screen) */}
      <button
        type="button"
        onClick={handleLogoHomeClick}
        data-testid="rove-logo-home-btn"
        title="Go to Rove Home"
        aria-label="Go to Rove Home"
        className="relative z-10 text-center max-w-xl mx-auto mb-6 sm:mb-8 flex flex-col items-center cursor-pointer rounded-2xl p-1.5 hover:opacity-95 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        <img
          src="/rove-logo.webp"
          alt="Rove"
          className="h-20 sm:h-24 w-auto object-contain rounded-2xl shadow-lg"
        />
        <p className="text-slate-900 dark:text-slate-100 text-sm sm:text-base font-semibold mt-2.5 tracking-wide drop-shadow-[0_1px_2px_rgba(255,255,255,0.85)] dark:drop-shadow-xs">
          Your campus. Your ride
        </p>
      </button>

      {/* STAGE 1: ROLE SELECTION WELCOME SCREEN (Student & Driver only for public registration) */}
      {!selectedRole && (
        <div className="relative z-10 w-full max-w-3xl space-y-6 animate-in fade-in zoom-in-95 duration-200">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* STUDENT EXPERIENCE CARD */}
            <button
              type="button"
              onClick={() => {
                if (activeUser?.role === 'student' && onResumePortal) {
                  onResumePortal();
                  return;
                }
                setSelectedRole('student');
                setAuthMode('login');
                setShowLoginPassword(false);
                setStudentForm({ ...initialStudentForm });
                setErrorMsg(null);
                setAuthNoticeType('error');
                setSuccessMsg(null);
              }}
              className="group relative bg-white hover:bg-white dark:bg-slate-900/85 dark:hover:bg-slate-900/95 border border-slate-200 hover:border-blue-500/60 dark:border-slate-800 dark:hover:border-blue-500/60 p-8 rounded-3xl text-left transition-all duration-300 shadow-xl shadow-slate-900/15 dark:shadow-black/40 hover:shadow-2xl hover:shadow-blue-500/15 dark:backdrop-blur-md flex flex-col justify-between cursor-pointer"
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
                  Skip the group chats. Your next ride starts here.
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
                if (activeUser?.role === 'driver' && onResumePortal) {
                  onResumePortal();
                  return;
                }
                setSelectedRole('driver');
                setAuthMode('login');
                setShowLoginPassword(false);
                setDriverLoginIdentifier('');
                setDriverForm({ ...initialDriverForm });
                setErrorMsg(null);
                setAuthNoticeType('error');
                setSuccessMsg(null);
              }}
              className="group relative bg-white hover:bg-white dark:bg-slate-900/85 dark:hover:bg-slate-900/95 border border-slate-200 hover:border-emerald-500/60 dark:border-slate-800 dark:hover:border-emerald-500/60 p-8 rounded-3xl text-left transition-all duration-300 shadow-xl shadow-slate-900/15 dark:shadow-black/40 hover:shadow-2xl hover:shadow-emerald-500/15 dark:backdrop-blur-md flex flex-col justify-between cursor-pointer"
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
                  Less coordination. Smoother rides. You’re in control.
                </p>
              </div>

              <div className="mt-8 pt-4 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs font-bold text-emerald-600 dark:text-emerald-400">
                <span>Sign In or Register</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1.5 transition" />
              </div>
            </button>
          </div>

          {/* RESTRICTED ADMIN PORTAL ACCESS LINK (Sign-In Only) */}
          <div className="flex justify-center">
            <button
              type="button"
              data-testid="admin-portal-entry-btn"
              onClick={() => {
                if (activeUser?.role === 'admin' && onResumePortal) {
                  onResumePortal();
                  return;
                }
                setSelectedRole('admin');
                setAdminMode('login');
                setShowLoginPassword(false);
                setErrorMsg(null);
                setSuccessMsg(null);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-slate-800 hover:text-purple-700 dark:text-slate-300 dark:hover:text-purple-300 bg-white hover:bg-white dark:bg-slate-900/80 dark:hover:bg-slate-900/95 border border-slate-200 dark:border-slate-800 hover:border-purple-300 dark:hover:border-purple-700/60 transition cursor-pointer shadow-md shadow-slate-900/15 dark:shadow-sm dark:backdrop-blur-sm"
            >
              <Shield className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
              Admin Portal Access
            </button>
          </div>
        </div>
      )}

      {/* STAGE 2: AUTHENTICATION FORM (STUDENT, DRIVER, OR RESTRICTED ADMIN) */}
      {selectedRole && (
        <div className="relative z-10 w-full max-w-lg bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl shadow-slate-900/20 dark:backdrop-blur-md animate-in fade-in zoom-in-95 duration-200">
          {/* Back button & Role indicator */}
          <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-6">
            <button
              type="button"
              onClick={() => {
                setSelectedRole(null);
                setErrorMsg(null);
                setSuccessMsg(null);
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
                  : selectedRole === 'driver'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/30'
                  : 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/10 dark:text-purple-400 dark:border-purple-500/30'
              }`}
            >
              {selectedRole.toUpperCase()} PORTAL
            </span>
          </div>

          {/* Switcher Tab: Sign In vs Sign Up (for Student & Driver only) */}
          {selectedRole !== 'admin' && (
            <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-950/80 rounded-2xl border border-slate-200 dark:border-slate-800 mb-6">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setShowLoginPassword(false);
                  setDriverLoginIdentifier('');
                  setStudentForm((prev) => ({ ...prev, password: '', confirmPassword: '' }));
                  setDriverForm((prev) => ({ ...prev, password: '', confirmPassword: '' }));
                  setErrorMsg(null);
                  setAuthNoticeType('error');
                  setSuccessMsg(null);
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
                  setShowLoginPassword(false);
                  setDriverLoginIdentifier('');
                  setStudentForm((prev) => ({ ...prev, password: '', confirmPassword: '' }));
                  setDriverForm((prev) => ({ ...prev, password: '', confirmPassword: '' }));
                  setErrorMsg(null);
                  setAuthNoticeType('error');
                  setSuccessMsg(null);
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
          )}

          {/* Admin Portal Header / Optional Primary Setup Switcher */}
          {selectedRole === 'admin' && (
            <div className="mb-6">
              {adminSetupStatus.isSetupRequired ? (
                <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-950/80 rounded-2xl border border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    data-testid="admin-tab-login"
                    onClick={() => {
                      setAdminMode('login');
                      setErrorMsg(null);
                      setSuccessMsg(null);
                    }}
                    className={`py-2 text-xs font-bold rounded-xl transition cursor-pointer ${
                      adminMode === 'login'
                        ? 'bg-purple-700 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    Admin Sign In
                  </button>
                  <button
                    type="button"
                    data-testid="admin-tab-setup"
                    onClick={() => {
                      setAdminMode('setup');
                      setErrorMsg(null);
                      setSuccessMsg(null);
                    }}
                    className={`py-2 text-xs font-bold rounded-xl transition cursor-pointer ${
                      adminMode === 'setup'
                        ? 'bg-purple-700 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    Primary Admin Setup
                  </button>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800/60 flex items-center gap-2.5 text-xs text-purple-900 dark:text-purple-200">
                  <Shield className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                  <span>Restricted Administrator Access. Sign in with your verified Admin credentials.</span>
                </div>
              )}
            </div>
          )}

          {successMsg && (
            <div
              data-testid="auth-form-success"
              className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs rounded-xl flex items-center gap-2 animate-in fade-in"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div
              data-testid="auth-form-error"
              className={`mb-4 p-3 text-xs rounded-xl flex items-center gap-2 animate-in fade-in border ${
                authNoticeType === 'pending'
                  ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300'
                  : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
              }`}
            >
              {authNoticeType === 'pending' ? (
                <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              )}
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

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Phone Number
                    </label>
                    <div className="relative flex items-center bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl focus-within:ring-2 focus-within:ring-blue-500">
                      <div className="flex items-center gap-1.5 pl-3 pr-2.5 py-2 border-r border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 text-xs font-mono font-semibold select-none shrink-0">
                        <Phone className="w-4 h-4 text-slate-500 shrink-0" />
                        <span>+92</span>
                      </div>
                      <input
                        type="tel"
                        required
                        data-testid="registration-phone-input"
                        value={studentForm.phone.replace(/^\+92\s*/, '')}
                        onChange={(e) => {
                          const formatted = formatPakistaniPhoneInput(e.target.value);
                          setStudentForm({ ...studentForm, phone: formatted });
                        }}
                        placeholder="Enter phone number"
                        className="w-full px-3 py-2 text-xs bg-transparent text-slate-900 dark:text-white focus:outline-none font-mono"
                      />
                    </div>
                    {studentForm.phone && studentForm.phone.trim() !== '+92' && studentForm.phone.trim() !== '' && (
                      <div className="mt-1.5">
                        {(() => {
                          const res = validatePakistaniPhone(studentForm.phone);
                          if (res.isValid) {
                            return (
                              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Valid mobile number
                              </span>
                            );
                          }
                          return (
                            <span className="text-[11px] text-rose-500 dark:text-rose-400 flex items-center gap-1 font-medium">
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
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {authMode === 'register' ? 'Email' : 'University Email'}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="email"
                    required
                    value={studentForm.email}
                    onChange={(e) => setStudentForm({ ...studentForm, email: e.target.value })}
                    placeholder={
                      authMode === 'register'
                        ? 'Enter your email address'
                        : 'Enter university email address'
                    }
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {authMode === 'register' ? (
                <PasswordSignupFields
                  password={studentForm.password}
                  confirmPassword={studentForm.confirmPassword}
                  onPasswordChange={(val) => setStudentForm((prev) => ({ ...prev, password: val }))}
                  onConfirmPasswordChange={(val) =>
                    setStudentForm((prev) => ({ ...prev, confirmPassword: val }))
                  }
                  accentColor="blue"
                  testIdPrefix="student-signup"
                />
              ) : (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      value={studentForm.password}
                      onChange={(e) => setStudentForm({ ...studentForm, password: e.target.value })}
                      placeholder="Enter password"
                      className="w-full pl-9 pr-10 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((prev) => !prev)}
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer"
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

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

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Phone Number
                    </label>
                    <div className="relative flex items-center bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl focus-within:ring-2 focus-within:ring-emerald-500">
                      <div className="flex items-center gap-1.5 pl-3 pr-2.5 py-2 border-r border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 text-xs font-mono font-semibold select-none shrink-0">
                        <Phone className="w-4 h-4 text-slate-500 shrink-0" />
                        <span>+92</span>
                      </div>
                      <input
                        type="tel"
                        required
                        data-testid="registration-phone-input"
                        value={driverForm.phone.replace(/^\+92\s*/, '')}
                        onChange={(e) => {
                          const formatted = formatPakistaniPhoneInput(e.target.value);
                          setDriverForm({ ...driverForm, phone: formatted });
                        }}
                        placeholder="Enter phone number"
                        className="w-full px-3 py-2 text-xs bg-transparent text-slate-900 dark:text-white focus:outline-none font-mono"
                      />
                    </div>
                    {driverForm.phone && driverForm.phone.trim() !== '+92' && driverForm.phone.trim() !== '' && (
                      <div className="mt-1.5">
                        {(() => {
                          const res = validatePakistaniPhone(driverForm.phone);
                          if (res.isValid) {
                            return (
                              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Valid mobile number
                              </span>
                            );
                          }
                          return (
                            <span className="text-[11px] text-rose-500 dark:text-rose-400 flex items-center gap-1 font-medium">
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

              {authMode === 'login' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number or Email
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                    <input
                      type="text"
                      required
                      autoComplete="off"
                      data-testid="driver-login-identifier"
                      value={driverLoginIdentifier}
                      onChange={(e) => setDriverLoginIdentifier(e.target.value)}
                      placeholder="Enter phone number or email"
                      className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {authMode === 'register' ? (
                <PasswordSignupFields
                  password={driverForm.password}
                  confirmPassword={driverForm.confirmPassword}
                  onPasswordChange={(val) => setDriverForm((prev) => ({ ...prev, password: val }))}
                  onConfirmPasswordChange={(val) =>
                    setDriverForm((prev) => ({ ...prev, confirmPassword: val }))
                  }
                  accentColor="emerald"
                  testIdPrefix="driver-signup"
                />
              ) : (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      required
                      value={driverForm.password}
                      onChange={(e) => setDriverForm({ ...driverForm, password: e.target.value })}
                      placeholder="Enter password"
                      className="w-full pl-9 pr-10 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((prev) => !prev)}
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer"
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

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

          {/* ADMIN SIGN-IN & PRIMARY ADMIN SETUP FORM */}
          {selectedRole === 'admin' && (
            <form onSubmit={handleAdminSubmit} className="space-y-4">
              {adminMode === 'setup' && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  Verify ownership of your primary owner account to activate the Rove Administrator role. Once configured, this one-time setup locks permanently.
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {adminMode === 'setup' ? 'Owner Account Email' : 'Administrator Email'}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="email"
                    required
                    data-testid="admin-email-input"
                    value={adminForm.email}
                    onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
                    placeholder="Enter administrator email"
                    className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {adminMode === 'setup' ? 'Current Account Password (Verify Ownership)' : 'Password'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type={showLoginPassword ? 'text' : 'password'}
                    required
                    data-testid="admin-password-input"
                    value={adminForm.password}
                    onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })}
                    placeholder={adminMode === 'setup' ? 'Enter current account password' : 'Enter password'}
                    className="w-full pl-9 pr-10 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition cursor-pointer"
                  >
                    {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {adminMode === 'setup' && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      New Admin Password <span className="font-normal text-slate-400">(Optional)</span>
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                      <input
                        type="password"
                        value={adminForm.newAdminPassword}
                        onChange={(e) => setAdminForm({ ...adminForm, newAdminPassword: e.target.value })}
                        placeholder="Leave blank to keep verified password"
                        className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {adminSetupStatus.requiresSetupSecret && (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Admin Setup Secret
                      </label>
                      <div className="relative">
                        <Shield className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                        <input
                          type="password"
                          required
                          value={adminForm.setupSecret}
                          onChange={(e) => setAdminForm({ ...adminForm, setupSecret: e.target.value })}
                          placeholder="Enter setup secret"
                          className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              <button
                type="submit"
                data-testid="admin-auth-submit-btn"
                disabled={loading}
                className="w-full py-3 bg-purple-700 hover:bg-purple-600 text-white font-bold text-xs uppercase tracking-wider rounded-xl shadow-lg transition flex items-center justify-center gap-2 mt-4 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Shield className="w-4 h-4" />
                )}
                {adminMode === 'setup' ? 'Verify Ownership & Activate Admin' : 'Sign In to Admin Portal'}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
