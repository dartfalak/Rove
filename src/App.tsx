import React, { useState, useEffect } from 'react';
import {
  Car,
  GraduationCap,
  LogOut,
  Shield,
  User as UserIcon,
  Sparkles,
} from 'lucide-react';
import { User } from './types.ts';
import { WelcomeAuth } from './components/WelcomeAuth.tsx';
import { StudentDashboard } from './components/StudentDashboard.tsx';
import { DriverDashboard } from './components/DriverDashboard.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(
    localStorage.getItem('rove_auth_token') || localStorage.getItem('uniride_auth_token')
  );
  const [loading, setLoading] = useState<boolean>(true);

  // Fetch current user from session token
  const fetchCurrentUser = async (tokenToUse?: string) => {
    const token =
      tokenToUse ||
      localStorage.getItem('rove_auth_token') ||
      localStorage.getItem('uniride_auth_token');
    if (!token) {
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
        setCurrentUser(data.user);
      } else {
        // Token expired or invalid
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
    setAuthToken(token);
    setCurrentUser(user);
  };

  const [showLogoutConfirm, setShowLogoutConfirm] = useState<boolean>(false);

  const handleLogout = () => {
    setShowLogoutConfirm(true);
  };

  const confirmLogout = () => {
    setShowLogoutConfirm(false);
    localStorage.removeItem('rove_auth_token');
    localStorage.removeItem('uniride_auth_token');
    setAuthToken(null);
    setCurrentUser(null);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="text-center space-y-4">
          <div className="w-14 h-14 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-white font-bold text-base">Loading Rove Terminal...</p>
        </div>
      </div>
    );
  }

  // If not logged in, show the Welcome & Authentication Page
  if (!currentUser) {
    return <WelcomeAuth onAuthSuccess={handleAuthSuccess} />;
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col font-sans text-slate-800">
      {/* SEPARATE ROLE-SPECIFIC NAVBAR */}
      <header className="bg-slate-950 text-white sticky top-0 z-40 border-b border-slate-800 shadow-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Logo & Brand */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center shadow-lg shadow-blue-500/20">
              <Car className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-black text-xl tracking-tight text-white">Rove</span>
                <span
                  className={`px-2 py-0.5 text-[10px] font-extrabold uppercase rounded-full border ${
                    currentUser.role === 'student'
                      ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                      : currentUser.role === 'driver'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : 'bg-purple-500/20 text-purple-300 border-purple-500/30'
                  }`}
                >
                  {currentUser.role === 'student'
                    ? 'Student Pass'
                    : currentUser.role === 'driver'
                    ? 'Driver Terminal'
                    : 'Admin Control'}
                </span>
              </div>
              <p className="text-[10px] text-slate-400 -mt-0.5 font-medium hidden sm:block">
                Your campus. Your ride
              </p>
            </div>
          </div>

          {/* User Profile & Log Out */}
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2.5 text-right">
              <div className="hidden sm:block">
                <div className="text-xs font-bold text-white">{currentUser.fullName}</div>
                <div className="text-[10px] text-slate-400 capitalize">{currentUser.email}</div>
              </div>
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shadow-sm ${
                  currentUser.role === 'student'
                    ? 'bg-blue-600 text-white'
                    : currentUser.role === 'driver'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-purple-600 text-white'
                }`}
              >
                {currentUser.role === 'student' ? (
                  <GraduationCap className="w-5 h-5" />
                ) : (
                  <Car className="w-5 h-5" />
                )}
              </div>
            </div>

            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-rose-950/60 hover:text-rose-300 hover:border-rose-800 text-slate-300 border border-slate-800 rounded-xl text-xs font-semibold transition"
              title="Sign Out of Rove"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* DISTINCT EXPERIENCE ROUTING: STRICT ROLE ISOLATION */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
        {currentUser.role === 'student' ? (
          <StudentDashboard currentUser={currentUser} onLogout={handleLogout} />
        ) : currentUser.role === 'driver' ? (
          <DriverDashboard currentUser={currentUser} onLogout={handleLogout} />
        ) : (
          <AdminDashboard currentUser={currentUser} />
        )}
      </main>

      {/* FOOTER */}
      <footer className="bg-white border-t border-slate-200 py-6 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p>© 2026 Rove • University Pick & Drop Transportation Platform</p>
          <div className="flex items-center gap-4 text-slate-400">
            <span>Real Location Geocoding API</span>
            <span>•</span>
            <span>Strict Role Access Control</span>
            <span>•</span>
            <span>Cloud SQL PostgreSQL</span>
          </div>
        </div>
      </footer>

      {/* SIGN-OUT CONFIRMATION DIALOG */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4 text-left">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center">
                <LogOut className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Sign Out</h3>
                <p className="text-xs text-slate-400">Confirmation Required</p>
              </div>
            </div>

            <p className="text-sm text-slate-200 font-medium">
              Are you sure you want to sign out?
            </p>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmLogout}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl shadow transition"
              >
                Yes, Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
