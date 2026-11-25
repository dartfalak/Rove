import React, { useState, useEffect } from 'react';
import {
  Users,
  Car,
  TrendingUp,
  MapPin,
  Calendar,
  Sparkles,
  RefreshCw,
  Plus,
  Trash2,
  Phone,
  Clock,
  Compass,
  ArrowRight,
  Shield,
  Layers,
  BarChart3,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { User, OverviewStats } from '../types.ts';
import { TransportationMap, MapMarker } from './TransportationMap.tsx';
import { formatDisplayEmail, formatDisplayName } from '../utils/formatters.ts';
import { getAuthHeaders } from '../utils/authHeaders.ts';

interface AdminDashboardProps {
  currentUser: User;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = () => {
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  const [activeTab, setActiveTab] = useState<
    'operations' | 'live_fleet' | 'students' | 'drivers' | 'driver_approvals' | 'analytics'
  >('operations');

  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [pickupStats, setPickupStats] = useState<Record<string, number>>({});
  const [dropoffStats, setDropoffStats] = useState<Record<string, number>>({});

  const [students, setStudents] = useState<any[]>([]);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [trips, setTrips] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [allUsers, setAllUsers] = useState<any[]>([]);
  const [fleetLive, setFleetLive] = useState<any>({ drivers: [], campus: { lat: 33.6844, lng: 73.0479 } });

  // Driver Whitelist & Approvals State
  const [driverWhitelist, setDriverWhitelist] = useState<any[]>([]);
  const [registeredDriversList, setRegisteredDriversList] = useState<any[]>([]);
  const [driverApprovalFilter, setDriverApprovalFilter] = useState<
    'all' | 'pending_approval' | 'approved' | 'rejected'
  >('all');
  const [whitelistEmailInput, setWhitelistEmailInput] = useState<string>('');
  const [whitelistNameInput, setWhitelistNameInput] = useState<string>('');
  const [whitelistNotesInput, setWhitelistNotesInput] = useState<string>('');
  const [approvalActionMsg, setApprovalActionMsg] = useState<string | null>(null);
  const [approvalErrorMsg, setApprovalErrorMsg] = useState<string | null>(null);
  const [isApprovingEmail, setIsApprovingEmail] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [assigning, setAssigning] = useState<boolean>(false);
  const [assignMessage, setAssignMessage] = useState<string | null>(null);

  // Student filter and modal
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [showAddStudentModal, setShowAddStudentModal] = useState<boolean>(false);
  const [newStudentForm, setNewStudentForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    studentIdNumber: '',
    gender: 'female',
    homeAddress: '',
    pickupArea: '',
    latitude: 0,
    longitude: 0,
  });

  // Reassign Driver Modal
  const [reassignModalTrip, setReassignModalTrip] = useState<any | null>(null);
  const [selectedNewDriverId, setSelectedNewDriverId] = useState<number | null>(null);

  const loadDriverApprovals = async () => {
    try {
      const res = await fetch('/api/admin/driver-approvals', {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        setDriverWhitelist(data.whitelist || []);
        setRegisteredDriversList(data.registeredDrivers || []);
      }
    } catch (err) {
      console.error('Failed to load driver approvals:', err);
    }
  };

  const handleApproveDriverEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whitelistEmailInput.trim()) return;
    setIsApprovingEmail(true);
    setApprovalActionMsg(null);
    setApprovalErrorMsg(null);
    try {
      const res = await fetch('/api/admin/approve-driver-email', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          email: whitelistEmailInput.trim(),
          fullName: whitelistNameInput.trim(),
          notes: whitelistNotesInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to approve email');
      setApprovalActionMsg(data.message || 'Driver email pre-approved successfully!');
      setWhitelistEmailInput('');
      setWhitelistNameInput('');
      setWhitelistNotesInput('');
      await loadDriverApprovals();
      setTimeout(() => setApprovalActionMsg(null), 4000);
    } catch (err: any) {
      setApprovalErrorMsg(err.message);
    } finally {
      setIsApprovingEmail(false);
    }
  };

  const handleRevokeDriverEmail = async (email: string) => {
    try {
      const res = await fetch('/api/admin/revoke-driver-email', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        setApprovalActionMsg(`Revoked authorization for "${email}".`);
        await loadDriverApprovals();
        setTimeout(() => setApprovalActionMsg(null), 3000);
      }
    } catch (err) {
      console.error('Error revoking driver email:', err);
    }
  };

  const handleUpdateDriverStatus = async (driverId: number, status: string) => {
    try {
      const res = await fetch('/api/admin/update-driver-status', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ driverId, status }),
      });
      if (res.ok) {
        setApprovalActionMsg(`Driver account status set to "${status}".`);
        await loadDriverApprovals();
        await loadAllData(selectedDate);
        setTimeout(() => setApprovalActionMsg(null), 3000);
      }
    } catch (err) {
      console.error('Error updating driver status:', err);
    }
  };

  // Load Data
  const loadAllData = async (date: string) => {
    try {
      // 1. Overview stats
      const statsRes = await fetch(`/api/admin/overview?date=${date}`, {
        headers: getAuthHeaders(),
      });
      if (statsRes.ok) {
        const statsData = await statsRes.json();
        setStats(statsData.stats);
        setPickupStats(statsData.pickupTimingStats || {});
        setDropoffStats(statsData.dropoffTimingStats || {});
      }

      // 2. Students
      const studentsRes = await fetch(`/api/admin/students?date=${date}`, {
        headers: getAuthHeaders(),
      });
      if (studentsRes.ok) {
        setStudents(await studentsRes.json());
      }

      // 3. Drivers
      const driversRes = await fetch(`/api/admin/drivers`, {
        headers: getAuthHeaders(),
      });
      if (driversRes.ok) {
        setDrivers(await driversRes.json());
      }

      // 4. Scheduled Trips
      const tripsRes = await fetch(`/api/admin/trips?date=${date}`, {
        headers: getAuthHeaders(),
      });
      if (tripsRes.ok) {
        const tripsData = await tripsRes.json();
        setTrips(Array.isArray(tripsData) ? tripsData : tripsData.trips || []);
      }

      // 5. Live Fleet Map Data
      const fleetRes = await fetch(`/api/admin/fleet-live`, {
        headers: getAuthHeaders(),
      });
      if (fleetRes.ok) {
        setFleetLive(await fleetRes.json());
      }

      // 6. Ride Bookings & Platform Activity
      const bookingsRes = await fetch(`/api/admin/bookings?date=${date}`, {
        headers: getAuthHeaders(),
      });
      if (bookingsRes.ok) {
        setBookings(await bookingsRes.json());
      }

      // 7. All Users Directory
      const usersRes = await fetch(`/api/admin/users`, {
        headers: getAuthHeaders(),
      });
      if (usersRes.ok) {
        setAllUsers(await usersRes.json());
      }
    } catch (err) {
      console.error('Failed to load admin data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAllData(selectedDate);
    loadDriverApprovals();
    const interval = setInterval(() => {
      loadAllData(selectedDate);
      loadDriverApprovals();
    }, 8000);
    return () => clearInterval(interval);
  }, [selectedDate]);

  // Run Intelligent Driver Assignment
  const handleRunAssignment = async () => {
    setAssigning(true);
    setAssignMessage(null);
    try {
      const res = await fetch('/api/admin/run-assignment', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ date: selectedDate }),
      });

      if (res.ok) {
        const data = await res.json();
        setAssignMessage(data.message);
        await loadAllData(selectedDate);
        setTimeout(() => setAssignMessage(null), 5000);
      }
    } catch (err) {
      console.error('Failed to run assignment:', err);
    } finally {
      setAssigning(false);
    }
  };

  // Reassign Driver
  const handleSaveDriverReassign = async () => {
    if (!reassignModalTrip || !selectedNewDriverId) return;
    try {
      const res = await fetch(`/api/admin/trips/${reassignModalTrip.id}/reassign-driver`, {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ driverId: selectedNewDriverId }),
      });

      if (res.ok) {
        setReassignModalTrip(null);
        await loadAllData(selectedDate);
      }
    } catch (err) {
      console.error('Failed to reassign driver:', err);
    }
  };

  // Add Student
  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/admin/students', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(newStudentForm),
      });

      if (res.ok) {
        setShowAddStudentModal(false);
        setNewStudentForm({
          fullName: '',
          email: '',
          phone: '',
          studentIdNumber: '',
          gender: 'female',
          homeAddress: '',
          pickupArea: '',
          latitude: 0,
          longitude: 0,
        });
        await loadAllData(selectedDate);
      }
    } catch (err) {
      console.error('Failed to add student:', err);
    }
  };

  // Remove Student
  const handleRemoveStudent = async (id: number) => {
    if (!confirm('Are you sure you want to remove this student account?')) return;
    try {
      const res = await fetch(`/api/admin/students/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        loadAllData(selectedDate);
      }
    } catch (err) {
      console.error('Failed to remove student:', err);
    }
  };

  // Remove User (Student or Driver)
  const handleRemoveUser = async (userId: number, label: string) => {
    if (!confirm(`Are you sure you want to remove user "${label}"?`)) return;
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        setApprovalActionMsg(`Removed user "${label}".`);
        await loadAllData(selectedDate);
        await loadDriverApprovals();
        setTimeout(() => setApprovalActionMsg(null), 3000);
      }
    } catch (err) {
      console.error('Failed to remove user:', err);
    }
  };

  const pendingDriversCount = registeredDriversList.filter((d) => d.status === 'pending_approval').length;
  const approvedDriversCount = registeredDriversList.filter((d) => d.status === 'approved').length;
  const rejectedDriversCount = registeredDriversList.filter((d) => d.status === 'rejected').length;
  const filteredRegisteredDrivers = registeredDriversList.filter((d) =>
    driverApprovalFilter === 'all' ? true : d.status === driverApprovalFilter
  );

  // Fleet Map Markers
  const fleetMarkers: MapMarker[] = [
    {
      id: 'campus',
      lat: fleetLive.campus?.lat || 33.6844,
      lng: fleetLive.campus?.lng || 73.0479,
      type: 'campus',
      title: 'University Main Gate',
      subtitle: 'Transportation Hub & Parking Terminal',
      badge: 'Campus Terminal',
    },
  ];

  if (fleetLive.drivers) {
    fleetLive.drivers.forEach((d: any) => {
      if (d.location?.latitude && d.location?.longitude) {
        fleetMarkers.push({
          id: `driver-${d.id}`,
          lat: d.location.latitude,
          lng: d.location.longitude,
          type: 'driver',
          title: `Driver ${formatDisplayName(d.name)}`,
          subtitle: `${d.vehicle?.model?.trim() || 'Vehicle not provided'} • ${d.location.speed || 0} km/h`,
          badge: d.location.isSharing ? 'Live on Road' : 'Standby',
          isSharing: d.location.isSharing,
          heading: d.location.heading,
        });
      }
    });
  }

  const filteredStudents = students.filter(
    (s) =>
      s.fullName.toLowerCase().includes(studentSearch.toLowerCase()) ||
      s.studentIdNumber.toLowerCase().includes(studentSearch.toLowerCase()) ||
      s.pickupArea.toLowerCase().includes(studentSearch.toLowerCase())
  );

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-16">
      {/* Top Banner: Dispatch Office & Key Metrics */}
      <div className="bg-gradient-to-r from-indigo-50 via-white to-slate-50 dark:from-slate-950 dark:via-slate-900 dark:to-indigo-950 text-slate-900 dark:text-white rounded-2xl p-6 sm:p-8 shadow-sm dark:shadow-xl border border-indigo-200/80 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-6 transition-colors duration-200">
        <div>
          <div className="flex items-center gap-3 flex-wrap mb-3">
            <img
              src="/rove-logo.webp"
              alt="Rove"
              className="h-9 sm:h-10 w-auto object-contain rounded-lg shrink-0 ring-1 ring-slate-900/10 dark:ring-white/10"
            />
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-100 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-300 rounded-full text-xs font-semibold uppercase tracking-wider border border-indigo-200 dark:border-indigo-500/30">
              <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              Central Transportation Operations Control
            </div>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Rove Administration & Fleet Control
          </h1>
          <p className="text-slate-600 dark:text-slate-300 text-sm mt-1">
            Automating university pick & drop scheduling, intelligent route clustering, and live fleet monitoring.
          </p>
        </div>

        {/* Date Selector & Refresh */}
        <div className="flex items-center gap-3 bg-white dark:bg-slate-900/80 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700/80 shadow-xs">
          <Calendar className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="bg-transparent text-slate-900 dark:text-white text-xs font-bold focus:outline-none"
          />
          <button
            onClick={() => loadAllData(selectedDate)}
            className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-lg transition cursor-pointer"
            title="Refresh Data"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* KPI STAT CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Registered Students</span>
            <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white">{stats?.totalStudents || 0}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">~90% Female Students</div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Active Drivers</span>
            <Car className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white">{stats?.totalDrivers || 0}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Individual Van Owners</div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Fleet Capacity</span>
            <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white">{stats?.totalFleetCapacity || 54}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Seats across 4 vans</div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Daily Schedules</span>
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white">{stats?.activeDailySchedules || 0}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Selected for {selectedDate}</div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Scheduled Trips</span>
            <TrendingUp className="w-4 h-4 text-purple-600 dark:text-purple-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white">{trips.length}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Pickup & Dropoff trips</div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Live Vans on Road</span>
            <Compass className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
            {stats?.activeSharingDrivers || 0}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">Broadcasting live GPS</div>
        </div>
      </div>

      {/* NAVIGATION TABS */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 overflow-x-auto pb-1">
        <button
          onClick={() => setActiveTab('operations')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 cursor-pointer ${
            activeTab === 'operations'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          Transportation Operations & Auto-Assignment
        </button>

        <button
          onClick={() => setActiveTab('live_fleet')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 cursor-pointer ${
            activeTab === 'live_fleet'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Compass className="w-4 h-4" />
          Live Fleet Map ({stats?.activeSharingDrivers || 0} Active)
        </button>

        <button
          onClick={() => setActiveTab('students')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 cursor-pointer ${
            activeTab === 'students'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Users className="w-4 h-4" />
          Student Management ({students.length})
        </button>

        <button
          onClick={() => setActiveTab('drivers')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 cursor-pointer ${
            activeTab === 'drivers'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Car className="w-4 h-4" />
          Driver & Vehicle Fleet ({drivers.length})
        </button>

        <button
          onClick={() => setActiveTab('driver_approvals')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 cursor-pointer ${
            activeTab === 'driver_approvals'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Shield className="w-4 h-4" />
          <span>Driver Approvals ({registeredDriversList.length})</span>
          {pendingDriversCount > 0 && (
            <span className="px-1.5 py-0.5 text-[10px] font-black rounded-full bg-amber-400 text-slate-950">
              {pendingDriversCount} Pending
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('analytics')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 cursor-pointer ${
            activeTab === 'analytics'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          Transportation Analytics
        </button>
      </div>

      {/* TAB 1: TRANSPORTATION OPERATIONS & AUTOMATED ASSIGNMENT */}
      {activeTab === 'operations' && (
        <div className="space-y-6">
          {/* Automated Assignment Action Bar */}
          <div className="bg-gradient-to-r from-blue-900 to-indigo-900 text-white p-6 rounded-2xl shadow-md border border-blue-800 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-blue-500/20 text-blue-200 rounded-full text-xs font-bold uppercase mb-2">
                <Sparkles className="w-3.5 h-3.5 text-blue-300" />
                Intelligent Scheduling Engine
              </div>
              <h2 className="text-xl font-extrabold">Automatic Driver Assignment System</h2>
              <p className="text-xs text-blue-200 mt-1 max-w-2xl">
                Automatically clusters students by pickup & drop-off timings, groups nearby geographic neighborhoods, respects 14-seat van capacities, and avoids overlapping driver duties.
              </p>
            </div>

            <button
              onClick={handleRunAssignment}
              disabled={assigning}
              className="px-5 py-3 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl shadow-lg transition flex items-center justify-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {assigning ? (
                <span className="inline-block animate-spin">⏳</span>
              ) : (
                <Sparkles className="w-4 h-4 text-slate-950" />
              )}
              Run Intelligent Driver Assignment for {selectedDate}
            </button>
          </div>

          {assignMessage && (
            <div className="p-4 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs font-bold rounded-xl flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              {assignMessage}
            </div>
          )}

          {/* Scheduled Trips for Date */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Scheduled Daily Trips ({trips.length} Trips)
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Sorted by timing & direction for {selectedDate}
              </span>
            </div>

            {trips.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {trips.map((t) => (
                  <div
                    key={t.id}
                    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 shadow-xs flex flex-col justify-between gap-4 hover:border-slate-300 dark:hover:border-slate-700 transition"
                  >
                    <div>
                      {/* Trip Header */}
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                        <span
                          className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-md ${
                            t.tripType === 'pickup'
                              ? 'bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300'
                              : 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300'
                          }`}
                        >
                          {t.tripType.toUpperCase()} TRIP
                        </span>
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          {t.timing}
                        </span>
                      </div>

                      {/* Driver & Van Info */}
                      <div className="mt-3 p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-100 dark:border-slate-700">
                        <div className="flex items-center justify-between">
                          <div className="font-bold text-sm text-slate-900 dark:text-white">{formatDisplayName(t.driver.name)}</div>
                          <button
                            onClick={() => {
                              setReassignModalTrip(t);
                              setSelectedNewDriverId(t.driver.id);
                            }}
                            className="text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 font-bold cursor-pointer"
                          >
                            Reassign
                          </button>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {t.vehicle?.model?.trim()
                            ? `${t.vehicle.model}${t.vehicle.registrationNumber ? ` (${t.vehicle.registrationNumber})` : ''}`
                            : 'Vehicle details not provided'}
                        </div>
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold mt-1 flex items-center gap-1">
                          <Users className="w-3 h-3" />
                          {t.stops?.length || 0} Students Assigned{t.vehicle?.capacity ? ` / ${t.vehicle.capacity} Max Seats` : ''}
                        </div>
                      </div>

                      {/* Stops list snippet */}
                      <div className="mt-3 space-y-1.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Route Sequence:
                        </div>
                        {t.stops && t.stops.slice(0, 4).map((stop: any) => (
                          <div
                            key={stop.assignmentId}
                            className="text-xs text-slate-700 dark:text-slate-300 flex items-center justify-between py-1 border-b border-slate-50 dark:border-slate-800"
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <span className="w-4 h-4 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-[9px] flex items-center justify-center shrink-0">
                                {stop.stopOrder}
                              </span>
                              <span className="truncate">{formatDisplayName(stop.student.name)}</span>
                            </span>
                            <span className="text-[11px] text-slate-400 shrink-0 font-medium ml-2">
                              {stop.student.area}
                            </span>
                          </div>
                        ))}
                        {t.stops && t.stops.length > 4 && (
                          <div className="text-[11px] text-slate-400 italic pt-1">
                            +{t.stops.length - 4} more student stops along route...
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Status: <strong className="text-slate-800 dark:text-slate-200 capitalize">{t.status.replace('_', ' ')}</strong></span>
                      <span className="text-blue-600 dark:text-blue-400 font-bold">Optimized Route</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center text-slate-500 dark:text-slate-400">
                <Sparkles className="w-12 h-12 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
                <h4 className="font-bold text-slate-800 dark:text-slate-200">No trips generated for {selectedDate} yet</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
                  Click the "Run Intelligent Driver Assignment" button above to distribute students among available vans.
                </p>
              </div>
            )}
          </div>

          {/* Ride Bookings & Platform Activity */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  Ride Bookings & Platform Activity ({bookings.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Student ride bookings, class timings, calculated pickup times, and booking status
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-bold uppercase text-[10px]">
                  <tr>
                    <th className="p-3">Date</th>
                    <th className="p-3">Student</th>
                    <th className="p-3">Class / Pickup / Drop-off</th>
                    <th className="p-3">Pickup Location</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {bookings.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                      <td className="p-3 font-mono font-bold text-slate-800 dark:text-slate-200">{b.scheduleDate}</td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900 dark:text-white">{formatDisplayName(b.student?.fullName)}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{b.student?.studentIdNumber} • {b.student?.phone}</div>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1.5">
                          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-[10px]">
                            Class: {b.classStartTime}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold text-[10px]">
                            Pickup: {b.pickupTiming}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold text-[10px]">
                            Drop-off: {b.dropoffTiming}
                          </span>
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">{b.pickupArea}</div>
                        <div className="text-[10px] text-slate-400 truncate max-w-xs">{b.pickupAddress}</div>
                      </td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          {b.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {bookings.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        No ride bookings recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: LIVE FLEET MAP */}
      {activeTab === 'live_fleet' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Compass className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  Live University Fleet Tracking Radar
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Monitors active vans across Islamabad & Rawalpindi in real-time as drivers broadcast GPS coordinates.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping" />
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">Live GPS Stream Active</span>
              </div>
            </div>

            <TransportationMap
              markers={fleetMarkers}
              showRouteLine={false}
              className="h-[520px] w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700"
            />
          </div>

          {/* Active Drivers Status Roster */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {fleetLive.drivers?.map((d: any) => (
              <div
                key={d.id}
                className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 shadow-2xs flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-sm text-slate-900 dark:text-white">{formatDisplayName(d.name)}</h4>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        d.location?.isSharing
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {d.location?.isSharing ? 'Live on Road' : 'Standby'}
                    </span>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {d.vehicle?.model?.trim() || 'Vehicle details not provided'}
                  </p>

                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {d.location?.lastAddress || 'Base Terminal'}
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Speed: <strong className="text-slate-800 dark:text-slate-200">{d.location?.speed || 0} km/h</strong></span>
                  <a href={`tel:${d.phone}`} className="text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1">
                    <Phone className="w-3 h-3" /> Call
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: STUDENT MANAGEMENT */}
      {activeTab === 'students' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Users className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  Registered Student Directory
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  View and manage student profiles, pickup locations, and daily timings.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="text"
                  placeholder="Search student, ID, or area..."
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 w-48 sm:w-64 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />

                <button
                  onClick={() => setShowAddStudentModal(true)}
                  className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 shadow-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add Student
                </button>
              </div>
            </div>

            {/* Students Data Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px] border-y border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-3 px-4">Student ID</th>
                    <th className="py-3 px-4">Full Name</th>
                    <th className="py-3 px-4">Gender</th>
                    <th className="py-3 px-4">Pickup Area & Address</th>
                    <th className="py-3 px-4">Contact</th>
                    <th className="py-3 px-4">Today's Selected Timings</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredStudents.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                      <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-white">{s.studentIdNumber}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{formatDisplayName(s.fullName)}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            s.gender === 'female'
                              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                              : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                          }`}
                        >
                          {s.gender}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">{s.pickupArea}</div>
                        <div className="text-[11px] text-slate-400 truncate max-w-xs">{s.homeAddress}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{s.phone || 'N/A'}</td>
                      <td className="py-3 px-4">
                        {s.todaySchedule ? (
                          <div className="flex items-center gap-2">
                            <span className="bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 font-bold px-2 py-0.5 rounded text-[10px]">
                              ↑ {s.todaySchedule.pickupTiming}
                            </span>
                            <span className="bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 font-bold px-2 py-0.5 rounded text-[10px]">
                              ↓ {s.todaySchedule.dropoffTiming}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Not scheduled</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => handleRemoveStudent(s.id)}
                          className="text-slate-400 hover:text-rose-600 p-1.5 transition cursor-pointer"
                          title="Remove student"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DRIVER & VEHICLE FLEET */}
      {activeTab === 'drivers' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2 mb-1">
              <Car className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              University Driver & Dedicated Van Roster
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
              All 3-4 university van drivers are automatically available for daily transportation. No fixed driver rotation.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {drivers.map((d) => (
                <div
                  key={d.driver.id}
                  className="p-5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold text-lg flex items-center justify-center shadow-xs">
                        {formatDisplayName(d.user.fullName).charAt(0)}
                      </div>
                      <div>
                        <h3 className="font-extrabold text-base text-slate-900 dark:text-white">{formatDisplayName(d.user.fullName)}</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">License: {d.driver.licenseNumber}</p>
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-bold px-2.5 py-1 rounded-full uppercase ${
                        d.driver.status === 'approved' || d.driver.status === 'active'
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                          : d.driver.status === 'rejected'
                          ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                          : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {d.driver.status}
                    </span>
                  </div>

                  {/* Vehicle Spec Card */}
                  <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-700 grid grid-cols-3 gap-2 text-center text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400 block font-medium">Vehicle</span>
                      <strong className="text-slate-800 dark:text-slate-200 block truncate">
                        {d.vehicle?.model?.trim() || 'Not provided'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block font-medium">Color</span>
                      <strong className="text-slate-800 dark:text-slate-200 block truncate">
                        {d.vehicle?.color?.trim() || 'Not provided'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block font-medium">Plate / Seats</span>
                      <strong className="text-emerald-700 dark:text-emerald-400 font-bold block truncate">
                        {d.vehicle?.registrationNumber?.trim()
                          ? `${d.vehicle.registrationNumber}${d.vehicle.capacity ? ` (${d.vehicle.capacity})` : ''}`
                          : 'Not provided'}
                      </strong>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <span className="flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      {d.driver.phone || d.user.phone}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 font-medium">
                      GPS: {d.location?.isSharing ? '🟢 Live' : '⚪ Standby'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB: DRIVER REGISTRATION APPROVALS & WHITELIST */}
      {activeTab === 'driver_approvals' && (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* Restriction Policy Banner */}
          <div className="bg-gradient-to-r from-slate-900 to-indigo-950 text-white rounded-2xl p-6 border border-slate-800 shadow-md">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-purple-500/20 text-purple-300 border border-purple-500/30 flex items-center justify-center shrink-0">
                <Shield className="w-6 h-6" />
              </div>
              <div className="flex-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-200 text-xs font-bold uppercase mb-1">
                  Driver Access Control Active
                </div>
                <h2 className="text-xl font-black">Driver Registration &amp; Administrator Approval System</h2>
                <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
                  All new driver registrations are placed in <strong className="text-amber-300">Pending Approval</strong> status automatically. Review driver profile details below and click <strong className="text-emerald-300">Approve</strong> or <strong className="text-rose-300">Reject</strong> before drivers can sign in, appear in driver pools, or accept student rides.
                </p>
              </div>
            </div>
          </div>

          {/* Action / Error Feedback */}
          {approvalActionMsg && (
            <div className="p-4 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2 animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{approvalActionMsg}</span>
            </div>
          )}

          {approvalErrorMsg && (
            <div className="p-4 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 rounded-xl text-xs font-bold flex items-center gap-2 animate-in fade-in">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{approvalErrorMsg}</span>
            </div>
          )}

          {/* Form: Pre-Approve New Driver Email */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 mb-1">
              <Plus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Authorize New Driver Email Address
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Enter the driver's official email address. Once approved, the driver will be authorized to register their account and vehicle.
            </p>

            <form onSubmit={handleApproveDriverEmail} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                  Driver Email *
                </label>
                <input
                  type="email"
                  required
                  placeholder="e.g. driver.new@uniride.edu"
                  value={whitelistEmailInput}
                  onChange={(e) => setWhitelistEmailInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-hidden bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                  Full Name (Optional)
                </label>
                <input
                  type="text"
                  placeholder="Enter driver full name"
                  value={whitelistNameInput}
                  onChange={(e) => setWhitelistNameInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-hidden bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                  Authorization Notes
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="e.g. License Verified / Employee ID"
                    value={whitelistNotesInput}
                    onChange={(e) => setWhitelistNotesInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-hidden bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={isApprovingEmail}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold text-xs rounded-xl shadow-xs transition shrink-0 disabled:opacity-50 cursor-pointer"
                  >
                    {isApprovingEmail ? 'Approving...' : 'Authorize'}
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Section 1: Pre-Approved Email Whitelist */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                  Pre-Approved Driver Whitelist
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Emails authorized to create university driver accounts</p>
              </div>
              <span className="px-2.5 py-1 bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 text-xs font-bold rounded-lg border border-purple-200 dark:border-purple-800">
                {driverWhitelist.length} Approved Emails
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-bold uppercase">
                  <tr>
                    <th className="p-3">Authorized Email</th>
                    <th className="p-3">Driver Name</th>
                    <th className="p-3">Whitelist Status</th>
                    <th className="p-3">Admin Notes</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {driverWhitelist.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition">
                      <td className="p-3 font-mono font-bold text-slate-900 dark:text-white">{formatDisplayEmail(item.email)}</td>
                      <td className="p-3 text-slate-700 dark:text-slate-300">{item.fullName ? formatDisplayName(item.fullName) : '—'}</td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold text-[10px] uppercase ${
                            item.status === 'approved'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                          }`}
                        >
                          {item.status}
                        </span>
                      </td>
                      <td className="p-3 text-slate-500 dark:text-slate-400">{item.notes || '—'}</td>
                      <td className="p-3 text-right">
                        {item.status === 'approved' ? (
                          <button
                            type="button"
                            onClick={() => handleRevokeDriverEmail(item.email)}
                            className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg font-bold text-[11px] transition cursor-pointer"
                          >
                            Revoke Approval
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={async () => {
                              setWhitelistEmailInput(item.email);
                              await fetch('/api/admin/approve-driver-email', {
                                method: 'POST',
                                headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                                body: JSON.stringify({ email: item.email }),
                              });
                              await loadDriverApprovals();
                            }}
                            className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg font-bold text-[11px] transition cursor-pointer"
                          >
                            Re-Approve
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {driverWhitelist.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        No pre-approved driver emails yet. Use the form above to authorize driver email addresses.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 2: Registered Driver Accounts & Approvals */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Car className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  Registered Driver Accounts & Approval Queue
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Review driver details and approve or reject accounts. Only approved drivers can sign in and accept rides.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: 'all', label: `All (${registeredDriversList.length})` },
                  { key: 'pending_approval', label: `Pending (${pendingDriversCount})` },
                  { key: 'approved', label: `Approved (${approvedDriversCount})` },
                  { key: 'rejected', label: `Rejected (${rejectedDriversCount})` },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setDriverApprovalFilter(f.key as any)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      driverApprovalFilter === f.key
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-bold uppercase">
                  <tr>
                    <th className="p-3">Driver Details</th>
                    <th className="p-3">Contact</th>
                    <th className="p-3">License & Van</th>
                    <th className="p-3">Driver Account Status</th>
                    <th className="p-3 text-right">Approval Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredRegisteredDrivers.map((d) => (
                    <tr key={d.driverId} data-testid={`driver-approval-row-${d.driverId}`} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition">
                      <td className="p-3">
                        <div className="font-bold text-slate-900 dark:text-white">{formatDisplayName(d.fullName)}</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {formatDisplayEmail(d.email) || 'No email provided'}
                        </div>
                      </td>
                      <td className="p-3 text-slate-700 dark:text-slate-300 font-mono">{d.phone || '—'}</td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {d.vehicle?.model?.trim() || 'Vehicle details not provided'}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          License: {d.licenseNumber} • {d.vehicle?.registrationNumber?.trim() || 'No plate'}
                        </div>
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold text-[10px] uppercase ${
                            d.status === 'approved'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : d.status === 'rejected'
                              ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {d.status === 'pending_approval' ? 'Pending' : d.status || 'Pending'}
                        </span>
                      </td>
                      <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                        {d.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateDriverStatus(d.driverId, 'approved')}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[11px] transition shadow-2xs cursor-pointer"
                          >
                            Approve
                          </button>
                        )}
                        {d.status !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateDriverStatus(d.driverId, 'rejected')}
                            className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg font-bold text-[11px] transition cursor-pointer"
                          >
                            Reject
                          </button>
                        )}
                        {d.status !== 'pending_approval' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateDriverStatus(d.driverId, 'pending_approval')}
                            className="px-2.5 py-1 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-lg font-bold text-[11px] transition cursor-pointer"
                          >
                            Set Pending
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveUser(d.userId, formatDisplayName(d.fullName))}
                          className="p-1 text-slate-400 hover:text-rose-600 transition cursor-pointer align-middle"
                          title="Remove user"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {filteredRegisteredDrivers.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-slate-400">
                        No drivers match this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 3: Platform User Accounts Directory */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  All Platform User Accounts ({allUsers.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Manage registered students, drivers, and administrator roles</p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-bold uppercase text-[10px]">
                  <tr>
                    <th className="p-3">Name</th>
                    <th className="p-3">Role</th>
                    <th className="p-3">Email / Phone</th>
                    <th className="p-3">Profile Details</th>
                    <th className="p-3 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {allUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                      <td className="p-3 font-bold text-slate-900 dark:text-white">{formatDisplayName(u.fullName)}</td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] uppercase ${
                          u.role === 'admin'
                            ? 'bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300'
                            : u.role === 'driver'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                        }`}>
                          {u.role}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="font-mono text-slate-700 dark:text-slate-300">{formatDisplayEmail(u.email) || 'No email'}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{u.phone || '—'}</div>
                      </td>
                      <td className="p-3 text-slate-500 dark:text-slate-400">
                        {u.role === 'student'
                          ? `Student ID: ${u.studentIdNumber || '—'}`
                          : u.role === 'driver'
                          ? `License: ${u.licenseNumber || '—'} (${u.driverStatus || 'pending'})`
                          : 'Transport Administrator'}
                      </td>
                      <td className="p-3 text-right">
                        {u.role !== 'admin' ? (
                          <button
                            type="button"
                            onClick={() => handleRemoveUser(u.id, formatDisplayName(u.fullName))}
                            className="text-slate-400 hover:text-rose-600 p-1 transition cursor-pointer"
                            title="Remove user"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400 font-semibold">Protected</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: TRANSPORTATION ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Pickup Timings Distribution */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 mb-4">
                <Clock className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                Morning Pickup Timing Distribution
              </h3>

              <div className="space-y-3">
                {Object.entries(pickupStats).map(([time, count]) => {
                  const pct = stats?.activeDailySchedules ? Math.round((count / stats.activeDailySchedules) * 100) : 0;
                  return (
                    <div key={time} className="space-y-1">
                      <div className="flex justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                        <span>{time} Slot</span>
                        <span>{count} Students ({pct}%)</span>
                      </div>
                      <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-600 rounded-full transition-all duration-500"
                          style={{ width: `${Math.max(5, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Drop-off Timings Distribution */}
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 mb-4">
                <Clock className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                Afternoon Drop-off Timing Distribution
              </h3>

              <div className="space-y-3">
                {Object.entries(dropoffStats).map(([time, count]) => {
                  const pct = stats?.activeDailySchedules ? Math.round((count / stats.activeDailySchedules) * 100) : 0;
                  return (
                    <div key={time} className="space-y-1">
                      <div className="flex justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                        <span>{time} Slot</span>
                        <span>{count} Students ({pct}%)</span>
                      </div>
                      <div className="h-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-indigo-600 rounded-full transition-all duration-500"
                          style={{ width: `${Math.max(5, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

        </div>
      )}

      {/* REASSIGN DRIVER MODAL */}
      {reassignModalTrip && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800">
            <h3 className="text-base font-bold text-slate-900 dark:text-white mb-2">
              Reassign Driver for {reassignModalTrip.tripType.toUpperCase()} ({reassignModalTrip.timing})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Select an available driver for this trip ({reassignModalTrip.stops?.length || 0} students):
            </p>

            <div className="space-y-2 mb-6">
              {drivers.map((d) => (
                <button
                  key={d.driver.id}
                  onClick={() => setSelectedNewDriverId(d.driver.id)}
                  className={`w-full p-3 rounded-xl border text-left text-xs transition flex items-center justify-between cursor-pointer ${
                    selectedNewDriverId === d.driver.id
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200 font-bold'
                      : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <span>{formatDisplayName(d.user.fullName)}</span>
                  <span className="text-slate-500 dark:text-slate-400 font-medium">
                    {d.vehicle?.model?.trim()
                      ? `${d.vehicle.model}${d.vehicle.capacity ? ` (${d.vehicle.capacity} Seats)` : ''}`
                      : 'Vehicle not provided'}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                onClick={() => setReassignModalTrip(null)}
                className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveDriverReassign}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm cursor-pointer"
              >
                Confirm Reassignment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD STUDENT MODAL */}
      {showAddStudentModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Add New Student to Rove</h3>
              <button onClick={() => setShowAddStudentModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer">
                ✕
              </button>
            </div>

            <form onSubmit={handleAddStudent} className="space-y-3 pt-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Student Full Name</label>
                <input
                  type="text"
                  required
                  value={newStudentForm.fullName}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, fullName: e.target.value })}
                  placeholder="Enter full name"
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Student ID Number</label>
                  <input
                    type="text"
                    required
                    value={newStudentForm.studentIdNumber}
                    onChange={(e) =>
                      setNewStudentForm({ ...newStudentForm, studentIdNumber: e.target.value })
                    }
                    placeholder="Enter student ID number"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Gender</label>
                  <select
                    value={newStudentForm.gender}
                    onChange={(e) => setNewStudentForm({ ...newStudentForm, gender: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">University Email</label>
                <input
                  type="email"
                  required
                  value={newStudentForm.email}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, email: e.target.value })}
                  placeholder="Enter university email address"
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={newStudentForm.phone}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, phone: e.target.value })}
                  placeholder="Enter phone number"
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Pickup Area & Address</label>
                <input
                  type="text"
                  value={newStudentForm.homeAddress}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, homeAddress: e.target.value })}
                  placeholder="Enter pickup address"
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddStudentModal(false)}
                  className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm cursor-pointer"
                >
                  Create Student Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
