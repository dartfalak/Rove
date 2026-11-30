import React, { useState, useEffect } from 'react';
import {
  Car,
  GraduationCap,
  LogOut,
  Shield,
} from 'lucide-react';
import { User } from './types.ts';
import { WelcomeAuth } from './components/WelcomeAuth.tsx';
import { StudentDashboard } from './components/StudentDashboard.tsx';
import { DriverDashboard } from './components/DriverDashboard.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { SignOutConfirmModal } from './components/SignOutConfirmModal.tsx';
import { formatDisplayEmail, formatDisplayName } from './utils/formatters.ts';
import { driverGpsSession } from './utils/gpsSession.ts';
import { ThemeProvider, ThemeToggle } from './utils/theme.tsx';

function AppContent() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(
    localStorage.getItem('rove_auth_token') || localStorage.getItem('uniride_auth_token')
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [showHomePage, setShowHomePage] = useState<boolean>(false);

  // Fetch current user from session token
  const fetchCurrentUser = async (tokenToUse?: string) => {
    const token =
      tokenToUse ||
      localStorage.getItem('rove_auth_token') ||
      localStorage.getItem('uniride_auth_token');
    if (!token) {
      await driverGpsSession.stopOnLogout();
      setCurrentUser(null);
      setLoading(false);
      return;
    }

    try {
      const res = await fetch('/api/auth/me', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (res.ok) {
        const data = await res.json();
        driverGpsSession.resetAuthLock();
        setCurrentUser(data.user);
      } else {
        // Token expired or invalid — stop any active GPS watcher
        await driverGpsSession.stopOnLogout();
        localStorage.removeItem('rove_auth_token');
        localStorage.removeItem('uniride_auth_token');
        setAuthToken(null);
        setCurrentUser(null);
      }
    } catch (err) {
      console.error('Failed to verify session:', err);
      setCurrentUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCurrentUser();
  }, []);

  const handleAuthSuccess = (token: string, user: User) => {
    localStorage.setItem('rove_auth_token', token);
    localStorage.removeItem('uniride_auth_token');
    driverGpsSession.resetAuthLock();
    setAuthToken(token);
    setCurrentUser(user);
    setShowHomePage(false);
  };

  const navigateToHome = () => {
    setShowHomePage(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const [showLogoutConfirm, setShowLogoutConfirm] = useState<boolean>(false);

  const handleLogout = () => {
    setShowLogoutConfirm(true);
  };

  const confirmLogout = async () => {
    setShowLogoutConfirm(false);
    const logoutUid = currentUser?.role === 'driver' ? currentUser.uid : undefined;
    const capturedToken =
      localStorage.getItem('rove_auth_token') ||
      localStorage.getItem('uniride_auth_token') ||
      authToken ||
      undefined;

    localStorage.removeItem('rove_auth_token');
    localStorage.removeItem('uniride_auth_token');
    setAuthToken(null);
    setCurrentUser(null);
    setShowHomePage(false);

    await driverGpsSession.stopOnLogout(logoutUid, capturedToken);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4 transition-colors duration-200">
        <div className="text-center space-y-4">
          <img
            src="/rove-logo.webp"
            alt="Rove"
            className="h-16 w-auto object-contain mx-auto rounded-xl shadow-md"
          />
          <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-slate-800 dark:text-white font-bold text-base">Loading Rove Terminal...</p>
        </div>
      </div>
    );
  }

  // If not logged in or user clicked a Rove logo to view Home, show the Welcome & Role Selection Page
  if (!currentUser || showHomePage) {
    return (
      <WelcomeAuth
        onAuthSuccess={handleAuthSuccess}
        activeUser={currentUser}
        onResumePortal={() => setShowHomePage(false)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex flex-col font-sans text-slate-800 dark:text-slate-100 transition-colors duration-200">
      {/* SEPARATE ROLE-SPECIFIC NAVBAR */}
      <header className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md text-slate-900 dark:text-white sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800 shadow-xs transition-colors duration-200">
        <div className="w-full max-w-[1440px] mx-auto px-2.5 sm:px-5 lg:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          {/* Clickable Logo & Brand Area */}
          <button
            type="button"
            onClick={navigateToHome}
            data-testid="navbar-logo-home-btn"
            title="Go to Rove Home"
            aria-label="Go to Rove Home"
            className="flex items-center gap-2.5 sm:gap-3 min-w-0 text-left cursor-pointer rounded-xl p-1 -ml-1 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
          >
            <img
              src="/rove-logo.webp"
              alt="Rove"
              className="h-8 sm:h-11 w-auto object-contain rounded-lg shrink-0 shadow-2xs ring-1 ring-slate-900/10 dark:ring-white/10"
            />
            <div className="min-w-0 hidden sm:block">
              <div className="flex items-center gap-2">
                <span
                  className={`px-2 py-0.5 text-[10px] font-extrabold uppercase rounded-full border ${
                    currentUser.role === 'student'
                      ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/30'
                      : currentUser.role === 'driver'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30'
                      : 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/20 dark:text-purple-300 dark:border-purple-500/30'
                  }`}
                >
                  {currentUser.role === 'student'
                    ? 'Student Pass'
                    : currentUser.role === 'driver'
                    ? 'Driver Terminal'
                    : 'Rove Admin'}
                </span>
              </div>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">
                Your campus. Your ride
              </p>
            </div>
          </button>

          {/* Header Controls (L -> R): Email | Name & Profile Icon | Circular Theme Toggle | Sign Out */}
          <div
            data-testid="header-right-controls"
            className="ml-auto flex items-center justify-end gap-1.5 sm:gap-3 min-w-0 flex-1"
          >
            {/* 1. User Email or Phone */}
            {(formatDisplayEmail(currentUser.email) || currentUser.phone) && (
              <span
                data-testid="header-user-email"
                title={formatDisplayEmail(currentUser.email) || currentUser.phone}
                className="inline-block text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 lowercase truncate min-w-0 max-w-[78px] sm:max-w-[180px] md:max-w-[230px] lg:max-w-[280px] pr-1.5 sm:pr-2.5 border-r border-slate-200 dark:border-slate-700/80"
              >
                {formatDisplayEmail(currentUser.email) || currentUser.phone}
              </span>
            )}

            {/* 2. User Name / Profile & Profile Icon */}
            <div
              data-testid="header-user-profile"
              className="flex items-center gap-1.5 sm:gap-2.5 min-w-0"
            >
              <span
                data-testid="header-user-name"
                title={formatDisplayName(currentUser.fullName)}
                className="inline-block text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap min-w-0 max-w-[68px] sm:max-w-[140px] md:max-w-[170px] truncate"
              >
                {formatDisplayName(currentUser.fullName)}
              </span>
              <div
                className={`hidden sm:flex w-9 h-9 rounded-xl items-center justify-center font-bold text-xs shadow-sm shrink-0 ${
                  currentUser.role === 'student'
                    ? 'bg-blue-600 text-white'
                    : currentUser.role === 'driver'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-purple-600 text-white'
                }`}
                title={`${formatDisplayName(currentUser.fullName)}${formatDisplayEmail(currentUser.email) ? ` (${formatDisplayEmail(currentUser.email)})` : ''}`}
              >
                {currentUser.role === 'student' ? (
                  <GraduationCap className="w-5 h-5" />
                ) : currentUser.role === 'admin' ? (
                  <Shield className="w-5 h-5" />
                ) : (
                  <Car className="w-5 h-5" />
                )}
              </div>
            </div>

            {/* 3. Single Circular Light/Dark Mode Toggle */}
            <ThemeToggle />

            {/* 4. Sign Out Button (Far Right) */}
            <button
              type="button"
              data-testid="header-signout-btn"
              onClick={handleLogout}
              className="inline-flex items-center justify-center gap-1.5 h-9 px-2.5 sm:px-3 bg-slate-100 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-700 border border-slate-300 dark:bg-slate-800 dark:hover:bg-rose-950/60 dark:hover:text-rose-300 dark:hover:border-rose-800 dark:text-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer shrink-0 whitespace-nowrap"
              title="Sign Out of Rove"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* DISTINCT EXPERIENCE ROUTING: STRICT ROLE ISOLATION */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
        {currentUser.role === 'student' ? (
          <StudentDashboard
            currentUser={currentUser}
            onLogout={handleLogout}
            onNavigateHome={navigateToHome}
          />
        ) : currentUser.role === 'driver' ? (
          <DriverDashboard
            currentUser={currentUser}
            onLogout={handleLogout}
            onNavigateHome={navigateToHome}
            onSessionRevoked={() => {
              localStorage.removeItem('rove_auth_token');
              localStorage.removeItem('uniride_auth_token');
              setAuthToken(null);
              setCurrentUser(null);
              setShowHomePage(false);
              driverGpsSession.stopOnLogout().catch(() => {});
            }}
          />
        ) : (
          <AdminDashboard currentUser={currentUser} onNavigateHome={navigateToHome} />
        )}
      </main>

      {/* FOOTER */}
      <footer className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 py-6 text-center text-xs text-slate-500 dark:text-slate-400 transition-colors duration-200">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p>© 2026 Rove • University Pick & Drop Transportation Platform</p>
        </div>
      </footer>

      {/* SIGN-OUT CONFIRMATION DIALOG (Rendered via Portal outside dashboard/map stacking context) */}
      <SignOutConfirmModal
        isOpen={showLogoutConfirm}
        onCancel={() => setShowLogoutConfirm(false)}
        onConfirm={confirmLogout}
      />
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AppContent />
    </ThemeProvider>
  );
}
