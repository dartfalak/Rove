import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  Car,
  MapPin,
  Calendar,
  RefreshCw,
  Plus,
  Trash2,
  Phone,
  Clock,
  Shield,
  CheckCircle2,
  AlertCircle,
  Edit3,
  UserCheck,
  Navigation,
  Search,
} from 'lucide-react';
import { User, OverviewStats } from '../types.ts';
import { TransportationMap, MapMarker } from './TransportationMap.tsx';
import { LocationSearchInput, SelectedLocation } from './LocationSearchInput.tsx';
import { GoogleMapsLocationPickerModal } from './GoogleMapsLocationPickerModal.tsx';
import { formatDisplayEmail, formatDisplayName } from '../utils/formatters.ts';
import { getAuthHeaders } from '../utils/authHeaders.ts';

interface AdminDashboardProps {
  currentUser: User;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = () => {
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [students, setStudents] = useState<any[]>([]);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Filters & search
  const [driverFilter, setDriverFilter] = useState<'all' | 'pending_approval' | 'approved' | 'rejected'>('all');
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [bookingScope, setBookingScope] = useState<'all' | 'selected_date'>('all');

  // Action feedback banners
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Map focus state when selecting a student
  const [mapFocusTarget, setMapFocusTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    token: number;
  } | null>(null);

  // Manual driver assignment modal for a booking
  const [assignModalBooking, setAssignModalBooking] = useState<any | null>(null);
  const [selectedAssignDriverId, setSelectedAssignDriverId] = useState<number | null>(null);
  const [assignSubmitting, setAssignSubmitting] = useState<boolean>(false);

  // Student pickup location confirmation/edit modal
  const [editingLocationStudent, setEditingLocationStudent] = useState<any | null>(null);

  // Add Student modal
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

  const showSuccess = (msg: string) => {
    setErrorMsg(null);
    setActionMsg(msg);
    setTimeout(() => setActionMsg(null), 4000);
  };

  const showError = (msg: string) => {
    setActionMsg(null);
    setErrorMsg(msg);
  };

  const loadAllData = async (date: string) => {
    try {
      const [statsRes, studentsRes, driversRes, bookingsRes] = await Promise.all([
        fetch(`/api/admin/overview?date=${date}`, { headers: getAuthHeaders() }),
        fetch(`/api/admin/students?date=${date}`, { headers: getAuthHeaders() }),
        fetch(`/api/admin/drivers`, { headers: getAuthHeaders() }),
        fetch(`/api/admin/bookings?date=${date}`, { headers: getAuthHeaders() }),
      ]);

      if (statsRes.ok) {
        const statsData = await statsRes.json();
        setStats(statsData.stats || null);
      }
      if (studentsRes.ok) {
        setStudents(await studentsRes.json());
      }
      if (driversRes.ok) {
        setDrivers(await driversRes.json());
      }
      if (bookingsRes.ok) {
        setBookings(await bookingsRes.json());
      }
    } catch (err) {
      console.error('Failed to load Rove Admin data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAllData(selectedDate);
    const interval = setInterval(() => {
      loadAllData(selectedDate);
    }, 10000);
    return () => clearInterval(interval);
  }, [selectedDate]);

  // Approve / Reject / Set Pending driver registration
  const handleUpdateDriverStatus = async (driverId: number, status: 'approved' | 'rejected' | 'pending_approval') => {
    try {
      const res = await fetch('/api/admin/update-driver-status', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ driverId, status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError(data.error || 'Failed to update driver status.');
        return;
      }
      showSuccess(`Driver account status updated to "${status}".`);
      await loadAllData(selectedDate);
    } catch (err: any) {
      showError(err?.message || 'Failed to update driver status.');
    }
  };

  // Remove non-admin user (student or driver)
  const handleRemoveUser = async (userId: number, label: string) => {
    if (!confirm(`Are you sure you want to remove "${label}"?`)) return;
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError(data.error || 'Failed to remove user.');
        return;
      }
      showSuccess(`Removed "${label}".`);
      await loadAllData(selectedDate);
    } catch (err: any) {
      showError(err?.message || 'Failed to remove user.');
    }
  };

  // Manual driver assignment to a ride booking
  const handleConfirmManualAssign = async () => {
    if (!assignModalBooking || !selectedAssignDriverId) return;
    setAssignSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/bookings/${assignModalBooking.id}/assign-driver`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ driverId: selectedAssignDriverId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError(data.error || 'Failed to assign driver.');
        return;
      }
      setAssignModalBooking(null);
      setSelectedAssignDriverId(null);
      showSuccess(data.message || 'Driver manually assigned to booking.');
      await loadAllData(selectedDate);
    } catch (err: any) {
      showError(err?.message || 'Failed to assign driver.');
    } finally {
      setAssignSubmitting(false);
    }
  };

  // Explicit Admin confirmation/correction of a student's pickup coordinates
  const handleConfirmStudentLocation = async (loc: {
    address: string;
    area: string;
    latitude: number;
    longitude: number;
  }) => {
    if (!editingLocationStudent) return;
    const res = await fetch(`/api/admin/students/${editingLocationStudent.id}/pickup-location`, {
      method: 'PUT',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        address: loc.address,
        area: loc.area,
        latitude: loc.latitude,
        longitude: loc.longitude,
        syncBookings: true,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to save pickup location.');
    }
    setEditingLocationStudent(null);
    showSuccess(`Confirmed pickup location for ${formatDisplayName(editingLocationStudent.fullName)}.`);
    setMapFocusTarget({
      lat: loc.latitude,
      lng: loc.longitude,
      zoom: 16,
      token: Date.now(),
    });
    await loadAllData(selectedDate);
  };

  // Add Student
  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const res = await fetch('/api/admin/students', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(newStudentForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showError(data.error || 'Failed to add student.');
        return;
      }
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
      showSuccess('Student account created.');
      await loadAllData(selectedDate);
    } catch (err: any) {
      showError(err?.message || 'Failed to add student.');
    }
  };

  // Computed counts & filtered views (strictly genuine DB records, zero demo defaults)
  const pendingDriversCount = drivers.filter((d) => d.driver?.status === 'pending_approval').length;
  const approvedDriversCount = drivers.filter((d) => d.driver?.status === 'approved').length;
  const rejectedDriversCount = drivers.filter((d) => d.driver?.status === 'rejected').length;

  const filteredDrivers = drivers.filter((d) =>
    driverFilter === 'all' ? true : d.driver?.status === driverFilter
  );

  const availableApprovedDrivers = drivers.filter(
    (d) => d.driver?.status === 'approved' && d.driver?.isAvailable
  );

  const filteredStudents = students.filter(
    (s) =>
      (s.fullName || '').toLowerCase().includes(studentSearch.toLowerCase()) ||
      (s.studentIdNumber || '').toLowerCase().includes(studentSearch.toLowerCase()) ||
      (s.pickupArea || '').toLowerCase().includes(studentSearch.toLowerCase()) ||
      (s.homeAddress || '').toLowerCase().includes(studentSearch.toLowerCase())
  );

  const visibleBookings =
    bookingScope === 'selected_date'
      ? bookings.filter((b) => b.scheduleDate === selectedDate)
      : bookings;

  // Map Markers: strictly each registered student's actual saved pickup coordinates from PostgreSQL
  const studentMapMarkers: MapMarker[] = useMemo(() => {
    return students
      .filter((s) => s.hasValidLocation && s.latitude && s.longitude)
      .map((s) => ({
        id: `student-${s.id}`,
        lat: Number(s.latitude),
        lng: Number(s.longitude),
        type: 'student' as const,
        title: `${formatDisplayName(s.fullName)}${s.studentIdNumber ? ` (${s.studentIdNumber})` : ''}`,
        subtitle: `${s.homeAddress} (${Number(s.latitude).toFixed(5)}, ${Number(s.longitude).toFixed(5)})`,
        badge: s.isLocationConfirmed ? 'Confirmed Pickup' : 'Saved Location',
      }));
  }, [students]);

  const studentsNeedingLocationFix = students.filter((s) => !s.hasValidLocation || s.locationIssue);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* HEADER */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <img
            src="/rove-logo.webp"
            alt="Rove"
            className="h-10 w-auto object-contain rounded-xl ring-1 ring-slate-900/10 dark:ring-white/10 shrink-0"
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                Rove Admin
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300 rounded-full text-[10px] font-bold uppercase border border-purple-200 dark:border-purple-800">
                <Shield className="w-3 h-3" /> Admin
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Manage registered students, verified pickup locations, driver approvals, and ride bookings.
            </p>
          </div>
        </div>

        {/* Date Filter & Refresh */}
        <div className="flex items-center gap-2.5 bg-slate-50 dark:bg-slate-800/80 p-2 rounded-xl border border-slate-200 dark:border-slate-700 self-start sm:self-auto">
          <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 ml-1" />
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="bg-transparent text-slate-900 dark:text-white text-xs font-bold focus:outline-none"
          />
          <button
            type="button"
            onClick={() => loadAllData(selectedDate)}
            className="p-1.5 hover:bg-white dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg transition cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* FEEDBACK MESSAGES */}
      {actionMsg && (
        <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 rounded-xl text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* ESSENTIAL SUMMARY STATS (4 cards, no Fleet Capacity) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Registered Students</span>
            <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white">{stats?.totalStudents ?? students.length}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            {studentMapMarkers.length} with verified map coordinates
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Registered Drivers</span>
            <Car className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white">{drivers.length}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            {approvedDriversCount} approved • {availableApprovedDrivers.length} available
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Pending Approvals</span>
            <Shield className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-2xl font-black text-amber-600 dark:text-amber-400">{pendingDriversCount}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            Awaiting administrator review
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Ride Bookings</span>
            <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white">{bookings.length}</div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            {stats?.activeDailySchedules ?? 0} scheduled for {selectedDate}
          </div>
        </div>
      </div>

      {/* SECTION 1: STUDENT PICKUP LOCATIONS MAP */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MapPin className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              Student Pickup Locations ({studentMapMarkers.length} Saved Pins)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Displays each registered student&apos;s exact saved database pickup coordinates. Click any student below to inspect or confirm their pin.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3">
          <div className="lg:col-span-2 p-4">
            <TransportationMap
              markers={studentMapMarkers}
              showRouteLine={false}
              isActiveRide={studentMapMarkers.length > 0}
              emptyMessage="No students have saved verified pickup coordinates yet. Use Confirm / Edit Location on a student record to set a real doorstep coordinate."
              pickupLegendLabel="Saved Student Pickup"
              focusTarget={mapFocusTarget}
              className="h-[380px] w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700"
            />
          </div>

          <div className="border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 p-4 space-y-2.5 max-h-[412px] overflow-y-auto">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
              <span>Saved Coordinates Audit</span>
              {studentsNeedingLocationFix.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px]">
                  {studentsNeedingLocationFix.length} Attention
                </span>
              )}
            </div>

            {students.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No registered students found.</p>
            ) : (
              students.map((s) => (
                <div
                  key={s.id}
                  data-testid={`admin-map-student-${s.id}`}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-xs text-slate-900 dark:text-white truncate">
                        {formatDisplayName(s.fullName)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {s.studentIdNumber || 'No Student ID'}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        s.hasValidLocation && !s.locationIssue
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                          : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {s.hasValidLocation && !s.locationIssue ? 'Verified' : 'Review'}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                    {s.homeAddress?.trim() || 'No pickup address saved'}
                  </p>

                  {s.hasValidLocation ? (
                    <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      {Number(s.latitude).toFixed(5)}, {Number(s.longitude).toFixed(5)}
                    </div>
                  ) : null}

                  {s.locationIssue && (
                    <div className="text-[10px] text-amber-700 dark:text-amber-300 font-medium">
                      {s.locationIssue}
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    {s.hasValidLocation && (
                      <button
                        type="button"
                        onClick={() =>
                          setMapFocusTarget({
                            lat: Number(s.latitude),
                            lng: Number(s.longitude),
                            zoom: 16,
                            token: Date.now(),
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Navigation className="w-3 h-3" /> Center Pin
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingLocationStudent(s)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" /> Confirm / Edit
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* SECTION 2: DRIVER REGISTRATIONS, APPROVALS & VEHICLES */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Car className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Drivers &amp; Approval Queue ({drivers.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Review genuine registered drivers, inspect vehicle information, and approve or reject accounts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { key: 'all', label: `All (${drivers.length})` },
              { key: 'pending_approval', label: `Pending (${pendingDriversCount})` },
              { key: 'approved', label: `Approved (${approvedDriversCount})` },
              { key: 'rejected', label: `Rejected (${rejectedDriversCount})` },
            ].map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setDriverFilter(f.key as any)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  driverFilter === f.key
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
            <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-bold uppercase text-[10px]">
              <tr>
                <th className="p-3.5">Driver</th>
                <th className="p-3.5">Contact</th>
                <th className="p-3.5">License &amp; Vehicle</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredDrivers.map((d) => {
                const status = d.driver?.status || 'pending_approval';
                const hasVehicleInfo = Boolean(
                  d.vehicle?.model?.trim() || d.vehicle?.registrationNumber?.trim() || d.vehicle?.color?.trim()
                );
                return (
                  <tr
                    key={d.driver.id}
                    data-testid={`driver-approval-row-${d.driver.id}`}
                    className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                  >
                    <td className="p-3.5">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {formatDisplayName(d.user.fullName)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {formatDisplayEmail(d.user.email) || 'No email provided'}
                      </div>
                    </td>
                    <td className="p-3.5 font-mono text-slate-700 dark:text-slate-300">
                      {d.driver.phone || d.user.phone || '—'}
                    </td>
                    <td className="p-3.5">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        License: {d.driver.licenseNumber || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {hasVehicleInfo
                          ? [d.vehicle?.model, d.vehicle?.color, d.vehicle?.registrationNumber]
                              .filter((v) => v && String(v).trim())
                              .join(' • ')
                          : 'No vehicle registered'}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold text-[10px] uppercase ${
                            status === 'approved'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                              : status === 'rejected'
                              ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {status === 'pending_approval' ? 'Pending' : status}
                        </span>
                        {status === 'approved' && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">
                            {d.driver.isAvailable ? '• Available' : '• Unavailable'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                      {status !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => handleUpdateDriverStatus(d.driver.id, 'approved')}
                          className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[11px] transition cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                      {status !== 'rejected' && (
                        <button
                          type="button"
                          onClick={() => handleUpdateDriverStatus(d.driver.id, 'rejected')}
                          className="px-2.5 py-1 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg font-bold text-[11px] transition cursor-pointer"
                        >
                          Reject
                        </button>
                      )}
                      {status !== 'pending_approval' && (
                        <button
                          type="button"
                          onClick={() => handleUpdateDriverStatus(d.driver.id, 'pending_approval')}
                          className="px-2.5 py-1 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-lg font-bold text-[11px] transition cursor-pointer"
                        >
                          Set Pending
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveUser(d.user.id, formatDisplayName(d.user.fullName))}
                        className="p-1 text-slate-400 hover:text-rose-600 transition cursor-pointer align-middle"
                        title="Remove driver"
                      >
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {filteredDrivers.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-slate-400">
                    No registered drivers match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 3: RIDE BOOKINGS & MANUAL DRIVER ASSIGNMENT */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              Ride Bookings &amp; Manual Driver Assignment ({visibleBookings.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              View student bookings and manually assign an available, approved driver when needed.
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setBookingScope('all')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                bookingScope === 'all'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              All Bookings ({bookings.length})
            </button>
            <button
              type="button"
              onClick={() => setBookingScope('selected_date')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                bookingScope === 'selected_date'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {selectedDate} Only
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-bold uppercase text-[10px]">
              <tr>
                <th className="p-3.5">Date</th>
                <th className="p-3.5">Student</th>
                <th className="p-3.5">Timings</th>
                <th className="p-3.5">Pickup Location</th>
                <th className="p-3.5">Status &amp; Assigned Driver</th>
                <th className="p-3.5 text-right">Assignment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleBookings.map((b) => {
                const isCancelled = b.status === 'cancelled';
                const isCompleted = Boolean(b.assignedDriver?.hasCompletedTrip);
                return (
                  <tr
                    key={b.id}
                    data-testid={`booking-row-${b.id}`}
                    className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                  >
                    <td className="p-3.5 font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {b.scheduleDate}
                    </td>
                    <td className="p-3.5">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {formatDisplayName(b.student?.fullName)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {b.student?.studentIdNumber || '—'} • {b.student?.phone || '—'}
                      </div>
                    </td>
                    <td className="p-3.5">
                      <div className="flex flex-wrap gap-1">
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
                    <td className="p-3.5 max-w-xs">
                      <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {b.pickupArea || '—'}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {b.pickupAddress || 'No address saved'}
                      </div>
                      {b.hasValidLocation && (
                        <div className="text-[10px] font-mono text-slate-400">
                          {Number(b.pickupLat).toFixed(5)}, {Number(b.pickupLng).toFixed(5)}
                        </div>
                      )}
                    </td>
                    <td className="p-3.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                          isCancelled
                            ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                            : b.status === 'accepted'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                        }`}
                      >
                        {b.status}
                      </span>
                      <div className="text-[11px] text-slate-700 dark:text-slate-300 font-semibold mt-1">
                        {b.assignedDriver ? (
                          <span>
                            Driver: {formatDisplayName(b.assignedDriver.fullName)}
                            {b.assignedDriver.vehicleRegistrationNumber
                              ? ` (${b.assignedDriver.vehicleRegistrationNumber})`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400 font-normal">Unassigned</span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 text-right whitespace-nowrap">
                      {!isCancelled && !isCompleted ? (
                        <button
                          type="button"
                          onClick={() => {
                            setAssignModalBooking(b);
                            setSelectedAssignDriverId(
                              b.assignedDriver?.driverId || availableApprovedDrivers[0]?.driver?.id || null
                            );
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-bold transition cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          {b.assignedDriver ? 'Change Driver' : 'Assign Driver'}
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 font-medium">
                          {isCompleted ? 'Completed' : 'Cancelled'}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {visibleBookings.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-400">
                    No ride bookings found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 4: REGISTERED STUDENTS */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Registered Students ({students.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All registered student accounts with verified pickup addresses and coordinates.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search name, ID, or area..."
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 w-44 sm:w-56 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowAddStudentModal(true)}
              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Student
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 font-bold uppercase text-[10px] border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="p-3.5">Student ID</th>
                <th className="p-3.5">Name &amp; Gender</th>
                <th className="p-3.5">Contact</th>
                <th className="p-3.5">Saved Pickup Address &amp; Coordinates</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredStudents.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="p-3.5 font-mono font-bold text-slate-900 dark:text-white">
                    {s.studentIdNumber || '—'}
                  </td>
                  <td className="p-3.5">
                    <div className="font-bold text-slate-900 dark:text-white">
                      {formatDisplayName(s.fullName)}
                    </div>
                    <span
                      className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                        s.gender === 'female'
                          ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                          : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      }`}
                    >
                      {s.gender}
                    </span>
                  </td>
                  <td className="p-3.5">
                    <div className="font-mono text-slate-700 dark:text-slate-300 flex items-center gap-1">
                      <Phone className="w-3 h-3 text-slate-400" />
                      {s.phone || '—'}
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {formatDisplayEmail(s.email) || '—'}
                    </div>
                  </td>
                  <td className="p-3.5 max-w-sm">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      {s.homeAddress?.trim() || 'No pickup location saved'}
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                      {s.hasValidLocation
                        ? `${Number(s.latitude).toFixed(5)}, ${Number(s.longitude).toFixed(5)}${
                            s.isLocationConfirmed ? ' • Confirmed' : ' • Unconfirmed'
                          }`
                        : 'Coordinates missing — requires confirmation'}
                    </div>
                  </td>
                  <td className="p-3.5 text-right whitespace-nowrap space-x-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingLocationStudent(s)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold transition cursor-pointer"
                    >
                      Edit Location
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveUser(s.userId, formatDisplayName(s.fullName))}
                      className="p-1.5 text-slate-400 hover:text-rose-600 transition cursor-pointer align-middle"
                      title="Remove student"
                    >
                      <Trash2 className="w-4 h-4 inline" />
                    </button>
                  </td>
                </tr>
              ))}
              {filteredStudents.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-slate-400">
                    No matching students found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* MANUAL DRIVER ASSIGNMENT MODAL */}
      {assignModalBooking && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800">
            <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
              Assign Driver to Booking #{assignModalBooking.id}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              {formatDisplayName(assignModalBooking.student?.fullName)} • {assignModalBooking.scheduleDate} •{' '}
              Pickup {assignModalBooking.pickupTiming} / Drop-off {assignModalBooking.dropoffTiming}
            </p>

            {availableApprovedDrivers.length === 0 ? (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 mb-5">
                No approved, available drivers are currently ready for assignment. Approve a driver above first.
              </div>
            ) : (
              <div className="space-y-2 mb-6 max-h-64 overflow-y-auto">
                {availableApprovedDrivers.map((d) => (
                  <button
                    key={d.driver.id}
                    type="button"
                    onClick={() => setSelectedAssignDriverId(d.driver.id)}
                    className={`w-full p-3 rounded-xl border text-left text-xs transition flex items-center justify-between cursor-pointer ${
                      selectedAssignDriverId === d.driver.id
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200 font-bold'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div>
                      <div className="font-bold">{formatDisplayName(d.user.fullName)}</div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                        {d.driver.phone || d.user.phone}
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                      {d.vehicle?.registrationNumber?.trim()
                        ? `${d.vehicle.model || 'Vehicle'} (${d.vehicle.registrationNumber})`
                        : d.vehicle?.model?.trim() || 'Approved Driver'}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setAssignModalBooking(null);
                  setSelectedAssignDriverId(null);
                }}
                className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={assignSubmitting || !selectedAssignDriverId || availableApprovedDrivers.length === 0}
                onClick={handleConfirmManualAssign}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {assignSubmitting ? 'Assigning...' : 'Confirm Assignment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXPLICIT STUDENT PICKUP LOCATION PICKER MODAL */}
      <GoogleMapsLocationPickerModal
        isOpen={Boolean(editingLocationStudent)}
        onClose={() => setEditingLocationStudent(null)}
        initialLat={editingLocationStudent?.latitude || 0}
        initialLng={editingLocationStudent?.longitude || 0}
        initialAddress={editingLocationStudent?.homeAddress || ''}
        initialArea={editingLocationStudent?.pickupArea || ''}
        mode="pickup"
        defaultSaveAsDefault={true}
        onConfirmLocation={handleConfirmStudentLocation}
      />

      {/* ADD STUDENT MODAL */}
      {showAddStudentModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Add Student</h3>
              <button
                type="button"
                onClick={() => setShowAddStudentModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddStudent} className="space-y-3 pt-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Full Name</label>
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
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Student ID</label>
                  <input
                    type="text"
                    required
                    value={newStudentForm.studentIdNumber}
                    onChange={(e) =>
                      setNewStudentForm({ ...newStudentForm, studentIdNumber: e.target.value })
                    }
                    placeholder="Enter student ID"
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
                  placeholder="Enter university email"
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={newStudentForm.phone}
                  onChange={(e) => setNewStudentForm({ ...newStudentForm, phone: e.target.value })}
                  placeholder="+92 3XX XXXXXXX"
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <LocationSearchInput
                  label="Pickup Location (Optional Real Search)"
                  placeholder="Search pickup address..."
                  initialValue={newStudentForm.homeAddress}
                  onSelect={(loc: SelectedLocation) => {
                    setNewStudentForm({
                      ...newStudentForm,
                      homeAddress: loc.address,
                      pickupArea: loc.area,
                      latitude: loc.latitude,
                      longitude: loc.longitude,
                    });
                  }}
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
                  Create Student
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
