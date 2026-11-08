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
} from 'lucide-react';
import { User, OverviewStats } from '../types.ts';
import { TransportationMap, MapMarker } from './TransportationMap.tsx';

interface AdminDashboardProps {
  currentUser: User;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = () => {
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  const [activeTab, setActiveTab] = useState<
    'operations' | 'live_fleet' | 'students' | 'drivers' | 'analytics'
  >('operations');

  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [pickupStats, setPickupStats] = useState<Record<string, number>>({});
  const [dropoffStats, setDropoffStats] = useState<Record<string, number>>({});

  const [students, setStudents] = useState<any[]>([]);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [trips, setTrips] = useState<any[]>([]);
  const [fleetLive, setFleetLive] = useState<any>({ drivers: [], campus: { lat: 33.6844, lng: 73.0479 } });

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
    pickupArea: 'Sector F-10',
    latitude: 33.693,
    longitude: 73.008,
  });

  // Reassign Driver Modal
  const [reassignModalTrip, setReassignModalTrip] = useState<any | null>(null);
  const [selectedNewDriverId, setSelectedNewDriverId] = useState<number | null>(null);

  // Load Data
  const loadAllData = async (date: string) => {
    try {
      // 1. Overview stats
      const statsRes = await fetch(`/api/admin/overview?date=${date}`, {
        headers: { 'x-uniride-user': 'admin-uniride-001' },
      });
      if (statsRes.ok) {
        const statsData = await statsRes.json();
        setStats(statsData.stats);
        setPickupStats(statsData.pickupTimingStats || {});
        setDropoffStats(statsData.dropoffTimingStats || {});
      }

      // 2. Students
      const studentsRes = await fetch(`/api/admin/students?date=${date}`, {
        headers: { 'x-uniride-user': 'admin-uniride-001' },
      });
      if (studentsRes.ok) {
        setStudents(await studentsRes.json());
      }

      // 3. Drivers
      const driversRes = await fetch(`/api/admin/drivers`, {
        headers: { 'x-uniride-user': 'admin-uniride-001' },
      });
      if (driversRes.ok) {
        setDrivers(await driversRes.json());
      }

      // 4. Scheduled Trips
      const tripsRes = await fetch(`/api/admin/trips?date=${date}`, {
        headers: { 'x-uniride-user': 'admin-uniride-001' },
      });
      if (tripsRes.ok) {
        const tripsData = await tripsRes.json();
        setTrips(tripsData.trips || []);
      }

      // 5. Live Fleet Map Data
      const fleetRes = await fetch(`/api/admin/fleet-live`, {
        headers: { 'x-uniride-user': 'admin-uniride-001' },
      });
      if (fleetRes.ok) {
        setFleetLive(await fleetRes.json());
      }
    } catch (err) {
      console.error('Failed to load admin data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAllData(selectedDate);
    const interval = setInterval(() => {
      loadAllData(selectedDate);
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
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': 'admin-uniride-001',
        },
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
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': 'admin-uniride-001',
        },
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
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': 'admin-uniride-001',
        },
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
          pickupArea: 'Sector F-10',
          latitude: 33.693,
          longitude: 73.008,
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
        headers: { 'x-uniride-user': 'admin-uniride-001' },
      });
      if (res.ok) {
        loadAllData(selectedDate);
      }
    } catch (err) {
      console.error('Failed to remove student:', err);
    }
  };

  // Reset database seed
  const handleResetSeed = async () => {
    if (!confirm('Reset database with fresh realistic university pick & drop data?')) return;
    try {
      const res = await fetch('/api/system/reset-seed', {
        method: 'POST',
      });
      if (res.ok) {
        alert('Database reset and re-seeded successfully!');
        loadAllData(selectedDate);
      }
    } catch (err) {
      console.error('Reset error:', err);
    }
  };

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
          title: `Driver ${d.name}`,
          subtitle: `${d.vehicle?.model || 'Van'} (${d.vehicle?.regNumber || 'ICT-782'}) • ${d.location.speed || 0} km/h`,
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
      <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 text-white rounded-2xl p-6 sm:p-8 shadow-xl border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-500/20 text-indigo-300 rounded-full text-xs font-semibold uppercase tracking-wider mb-3 border border-indigo-500/30">
            <Shield className="w-4 h-4 text-indigo-400" />
            Central Transportation Operations Control
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            UniRide Administration & Fleet Control
          </h1>
          <p className="text-slate-300 text-sm mt-1">
            Automating university pick & drop scheduling, intelligent route clustering, and live fleet monitoring.
          </p>
        </div>

        {/* Date Selector & Refresh */}
        <div className="flex items-center gap-3 bg-slate-900/80 p-2.5 rounded-xl border border-slate-700/80">
          <Calendar className="w-4 h-4 text-indigo-400 shrink-0" />
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="bg-transparent text-white text-xs font-bold focus:outline-none"
          />
          <button
            onClick={() => loadAllData(selectedDate)}
            className="p-1.5 hover:bg-slate-800 text-slate-300 rounded-lg transition"
            title="Refresh Data"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* KPI STAT CARDS */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Registered Students</span>
            <Users className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-black text-slate-900">{stats?.totalStudents || 0}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">~90% Female Students</div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Active Drivers</span>
            <Car className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-slate-900">{stats?.totalDrivers || 0}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Individual Van Owners</div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Fleet Capacity</span>
            <Layers className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-black text-slate-900">{stats?.totalFleetCapacity || 54}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Seats across 4 vans</div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Daily Schedules</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-black text-slate-900">{stats?.activeDailySchedules || 0}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Selected for {selectedDate}</div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Scheduled Trips</span>
            <TrendingUp className="w-4 h-4 text-purple-600" />
          </div>
          <div className="text-2xl font-black text-slate-900">{trips.length}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Pickup & Dropoff trips</div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Live Vans on Road</span>
            <Compass className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-black text-emerald-600">
            {stats?.activeSharingDrivers || 0}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Broadcasting live GPS</div>
        </div>
      </div>

      {/* NAVIGATION TABS */}
      <div className="flex items-center gap-2 border-b border-slate-200 overflow-x-auto pb-1">
        <button
          onClick={() => setActiveTab('operations')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 ${
            activeTab === 'operations'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          Transportation Operations & Auto-Assignment
        </button>

        <button
          onClick={() => setActiveTab('live_fleet')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 ${
            activeTab === 'live_fleet'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Compass className="w-4 h-4" />
          Live Fleet Map ({stats?.activeSharingDrivers || 0} Active)
        </button>

        <button
          onClick={() => setActiveTab('students')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 ${
            activeTab === 'students'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Users className="w-4 h-4" />
          Student Management ({students.length})
        </button>

        <button
          onClick={() => setActiveTab('drivers')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 ${
            activeTab === 'drivers'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Car className="w-4 h-4" />
          Driver & Vehicle Fleet ({drivers.length})
        </button>

        <button
          onClick={() => setActiveTab('analytics')}
          className={`px-4 py-2.5 text-xs font-bold rounded-lg transition shrink-0 flex items-center gap-2 ${
            activeTab === 'analytics'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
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
              className="px-5 py-3 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl shadow-lg transition flex items-center justify-center gap-2 shrink-0 disabled:opacity-50"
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
            <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold rounded-xl flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              {assignMessage}
            </div>
          )}

          {/* Scheduled Trips for Date */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-600" />
                Scheduled Daily Trips ({trips.length} Trips)
              </h3>
              <span className="text-xs text-slate-500">
                Sorted by timing & direction for {selectedDate}
              </span>
            </div>

            {trips.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {trips.map((t) => (
                  <div
                    key={t.id}
                    className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between gap-4 hover:border-slate-300 transition"
                  >
                    <div>
                      {/* Trip Header */}
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                        <span
                          className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-md ${
                            t.tripType === 'pickup'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {t.tripType.toUpperCase()} TRIP
                        </span>
                        <span className="text-xs font-bold text-slate-700 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          {t.timing}
                        </span>
                      </div>

                      {/* Driver & Van Info */}
                      <div className="mt-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
                        <div className="flex items-center justify-between">
                          <div className="font-bold text-sm text-slate-900">{t.driver.name}</div>
                          <button
                            onClick={() => {
                              setReassignModalTrip(t);
                              setSelectedNewDriverId(t.driver.id);
                            }}
                            className="text-[11px] text-blue-600 hover:text-blue-800 font-bold"
                          >
                            Reassign
                          </button>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {t.vehicle?.model || 'Toyota HiAce'} ({t.vehicle?.registrationNumber || 'ICT-782'})
                        </div>
                        <div className="text-[11px] text-emerald-700 font-semibold mt-1 flex items-center gap-1">
                          <Users className="w-3 h-3" />
                          {t.stops?.length || 0} Students Assigned / {t.vehicle?.capacity || 14} Max Seats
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
                            className="text-xs text-slate-700 flex items-center justify-between py-1 border-b border-slate-50"
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <span className="w-4 h-4 rounded-full bg-slate-200 text-slate-800 font-bold text-[9px] flex items-center justify-center shrink-0">
                                {stop.stopOrder}
                              </span>
                              <span className="truncate">{stop.student.name}</span>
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

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                      <span>Status: <strong className="text-slate-800 capitalize">{t.status.replace('_', ' ')}</strong></span>
                      <span className="text-blue-600 font-bold">Optimized Route</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
                <Sparkles className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                <h4 className="font-bold text-slate-800">No trips generated for {selectedDate} yet</h4>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  Click the "Run Intelligent Driver Assignment" button above to distribute students among available vans.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: LIVE FLEET MAP */}
      {activeTab === 'live_fleet' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Compass className="w-5 h-5 text-emerald-600" />
                  Live University Fleet Tracking Radar
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Monitors active vans across Islamabad & Rawalpindi in real-time as drivers broadcast GPS coordinates.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping" />
                <span className="text-xs font-bold text-emerald-700">Live GPS Stream Active</span>
              </div>
            </div>

            <TransportationMap
              markers={fleetMarkers}
              showRouteLine={false}
              className="h-[520px] w-full rounded-xl overflow-hidden border border-slate-200"
            />
          </div>

          {/* Active Drivers Status Roster */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {fleetLive.drivers?.map((d: any) => (
              <div
                key={d.id}
                className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-sm text-slate-900">{d.name}</h4>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        d.location?.isSharing
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {d.location?.isSharing ? 'Live on Road' : 'Standby'}
                    </span>
                  </div>

                  <p className="text-xs text-slate-500 mt-1 font-mono">
                    {d.vehicle?.model} ({d.vehicle?.regNumber})
                  </p>

                  <p className="text-xs text-slate-600 mt-2 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {d.location?.lastAddress || 'Base Terminal'}
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                  <span>Speed: <strong className="text-slate-800">{d.location?.speed || 0} km/h</strong></span>
                  <a href={`tel:${d.phone}`} className="text-blue-600 font-bold hover:underline flex items-center gap-1">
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
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Users className="w-5 h-5 text-blue-600" />
                  Registered Student Directory
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  View and manage student profiles, pickup locations, and daily timings.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="text"
                  placeholder="Search student, ID, or area..."
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500 w-48 sm:w-64"
                />

                <button
                  onClick={() => setShowAddStudentModal(true)}
                  className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 shadow-xs"
                >
                  <Plus className="w-4 h-4" />
                  Add Student
                </button>
              </div>
            </div>

            {/* Students Data Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider text-[10px] border-y border-slate-200">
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
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-4 font-mono font-bold text-slate-900">{s.studentIdNumber}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{s.fullName}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            s.gender === 'female'
                              ? 'bg-rose-50 text-rose-700 border border-rose-200'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {s.gender}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">{s.pickupArea}</div>
                        <div className="text-[11px] text-slate-400 truncate max-w-xs">{s.homeAddress}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600">{s.phone || 'N/A'}</td>
                      <td className="py-3 px-4">
                        {s.todaySchedule ? (
                          <div className="flex items-center gap-2">
                            <span className="bg-blue-50 text-blue-800 font-bold px-2 py-0.5 rounded text-[10px]">
                              ↑ {s.todaySchedule.pickupTiming}
                            </span>
                            <span className="bg-indigo-50 text-indigo-800 font-bold px-2 py-0.5 rounded text-[10px]">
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
                          className="text-slate-400 hover:text-rose-600 p-1.5 transition"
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
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2 mb-1">
              <Car className="w-5 h-5 text-emerald-600" />
              University Driver & Dedicated Van Roster
            </h2>
            <p className="text-xs text-slate-500 mb-6">
              All 3-4 university van drivers are automatically available for daily transportation. No fixed driver rotation.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {drivers.map((d) => (
                <div
                  key={d.driver.id}
                  className="p-5 rounded-2xl border border-slate-200 bg-slate-50/70 shadow-xs flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-xl bg-slate-900 text-white font-bold text-lg flex items-center justify-center shadow-xs">
                        {d.user.fullName.charAt(0)}
                      </div>
                      <div>
                        <h3 className="font-extrabold text-base text-slate-900">{d.user.fullName}</h3>
                        <p className="text-xs text-slate-500 font-mono mt-0.5">License: {d.driver.licenseNumber}</p>
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-bold px-2.5 py-1 rounded-full uppercase ${
                        d.driver.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {d.driver.status}
                    </span>
                  </div>

                  {/* Vehicle Spec Card */}
                  <div className="bg-white p-4 rounded-xl border border-slate-200 grid grid-cols-3 gap-2 text-center text-xs">
                    <div>
                      <span className="text-[10px] text-slate-400 block font-medium">Van Model</span>
                      <strong className="text-slate-800 block truncate">{d.vehicle?.model || 'HiAce'}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block font-medium">Registration</span>
                      <strong className="text-slate-900 font-mono block">{d.vehicle?.registrationNumber || 'ICT-782'}</strong>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block font-medium">Capacity</span>
                      <strong className="text-emerald-700 font-bold block">{d.vehicle?.capacity || 14} Seats</strong>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600 pt-2 border-t border-slate-200">
                    <span className="flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      {d.driver.phone || d.user.phone}
                    </span>
                    <span className="text-slate-500 font-medium">
                      GPS: {d.location?.isSharing ? '🟢 Live' : '⚪ Standby'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: TRANSPORTATION ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Pickup Timings Distribution */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-4">
                <Clock className="w-5 h-5 text-blue-600" />
                Morning Pickup Timing Distribution
              </h3>

              <div className="space-y-3">
                {Object.entries(pickupStats).map(([time, count]) => {
                  const pct = stats?.activeDailySchedules ? Math.round((count / stats.activeDailySchedules) * 100) : 0;
                  return (
                    <div key={time} className="space-y-1">
                      <div className="flex justify-between text-xs font-bold text-slate-700">
                        <span>{time} Slot</span>
                        <span>{count} Students ({pct}%)</span>
                      </div>
                      <div className="h-3 bg-slate-100 rounded-full overflow-hidden">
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
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2 mb-4">
                <Clock className="w-5 h-5 text-indigo-600" />
                Afternoon Drop-off Timing Distribution
              </h3>

              <div className="space-y-3">
                {Object.entries(dropoffStats).map(([time, count]) => {
                  const pct = stats?.activeDailySchedules ? Math.round((count / stats.activeDailySchedules) * 100) : 0;
                  return (
                    <div key={time} className="space-y-1">
                      <div className="flex justify-between text-xs font-bold text-slate-700">
                        <span>{time} Slot</span>
                        <span>{count} Students ({pct}%)</span>
                      </div>
                      <div className="h-3 bg-slate-100 rounded-full overflow-hidden">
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

          {/* System Control / Re-seed Card */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <h4 className="font-bold text-slate-900 text-sm">Demo Data & Simulation Reset</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Quickly restore all 12 student schedules, 4 drivers, dedicated vans, and route assignments to defaults.
              </p>
            </div>
            <button
              onClick={handleResetSeed}
              className="px-4 py-2 border border-slate-300 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition shrink-0"
            >
              Reset / Re-Seed Database
            </button>
          </div>
        </div>
      )}

      {/* REASSIGN DRIVER MODAL */}
      {reassignModalTrip && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900 mb-2">
              Reassign Driver for {reassignModalTrip.tripType.toUpperCase()} ({reassignModalTrip.timing})
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Select an available driver for this trip ({reassignModalTrip.stops?.length || 0} students):
            </p>

            <div className="space-y-2 mb-6">
              {drivers.map((d) => (
                <button
                  key={d.driver.id}
                  onClick={() => setSelectedNewDriverId(d.driver.id)}
                  className={`w-full p-3 rounded-xl border text-left text-xs transition flex items-center justify-between ${
                    selectedNewDriverId === d.driver.id
                      ? 'border-blue-600 bg-blue-50 text-blue-900 font-bold'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <span>{d.user.fullName}</span>
                  <span className="font-mono text-slate-500">
                    {d.vehicle?.model} ({d.vehicle?.registrationNumber})
                  </span>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                onClick={() => setReassignModalTrip(null)}
                className="px-4 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveDriverReassign}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm"
              >
                Confirm Reassignment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD STUDENT MODAL */}
      {showAddStudentModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">Add New Student to UniRide</h3>
              <button onClick={() => setShowAddStudentModal(false)} className="text-slate-400 p-1">
                ✕
              </button>
            </div>

            <form onSubmit={handleAddStudent} className="space-y-3 pt-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Student Full Name</label>
                <input
                  type="text"
                  required
                  value={newStudentForm.fullName}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, fullName: e.target.value })}
                  placeholder="e.g. Sana Malik"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Student ID Number</label>
                  <input
                    type="text"
                    required
                    value={newStudentForm.studentIdNumber}
                    onChange={(e) =>
                      setNewStudentForm({ ...newStudentForm, studentIdNumber: e.target.value })
                    }
                    placeholder="e.g. CS-2024-055"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Gender</label>
                  <select
                    value={newStudentForm.gender}
                    onChange={(e) => setNewStudentForm({ ...newStudentForm, gender: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">University Email</label>
                <input
                  type="email"
                  required
                  value={newStudentForm.email}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, email: e.target.value })}
                  placeholder="sana.malik@student.university.edu"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={newStudentForm.phone}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, phone: e.target.value })}
                  placeholder="+92 300 7654321"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">Pickup Area & Address</label>
                <input
                  type="text"
                  value={newStudentForm.homeAddress}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, homeAddress: e.target.value })}
                  placeholder="House 12, Street 5, Sector F-8"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddStudentModal(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm"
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
