import React, { useState } from 'react';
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

export const WelcomeAuth: React.FC<WelcomeAuthProps> = ({ onAuthSuccess }) => {
  const [selectedRole, setSelectedRole] = useState<'student' | 'driver' | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // Loading, Success & Error states
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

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

    // Register flow: Validate Pakistani phone number
    const phoneCheck = validatePakistaniPhone(studentForm.phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(
        phoneCheck.error || 'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.'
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

    // Register flow: Validate Pakistani phone number
    const phoneCheck = validatePakistaniPhone(driverForm.phone);
    if (!phoneCheck.isValid) {
      setErrorMsg(
        phoneCheck.error || 'Please enter a valid Pakistani mobile number in +92 3XX XXXXXXX format.'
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
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Driver registration failed');
      }

      if (data.requiresAdminApproval || !data.token) {
        const registeredEmail = driverForm.email.trim().toLowerCase();
        setDriverForm({ ...initialDriverForm, email: registeredEmail });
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
                        data-testid="registration-phone-input"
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
                              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Valid Pakistani mobile number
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
                        data-testid="registration-phone-input"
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
                              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Valid Pakistani mobile number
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
