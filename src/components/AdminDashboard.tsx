import React, { useState, useEffect, useMemo, useRef } from 'react';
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
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { User, OverviewStats } from '../types.ts';
import { TransportationMap, MapMarker } from './TransportationMap.tsx';
import { LocationSearchInput, SelectedLocation } from './LocationSearchInput.tsx';
import { GoogleMapsLocationPickerModal } from './GoogleMapsLocationPickerModal.tsx';
import { formatDisplayEmail, formatDisplayName } from '../utils/formatters.ts';
import { getAuthHeaders } from '../utils/authHeaders.ts';

interface AdminDashboardProps {
  currentUser: User;
  onNavigateHome?: () => void;
}

interface DeleteTargetState {
  kind: 'driver' | 'student';
  id: number;
  name: string;
  subtitle?: string;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ onNavigateHome }) => {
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
  const [studentFilter, setStudentFilter] = useState<'all' | 'selected_date'>('all');
  const [expandedStudentIds, setExpandedStudentIds] = useState<Record<number, boolean>>({});

  // Action feedback banners
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const actionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearActionTimer = () => {
    if (actionTimerRef.current) {
      clearTimeout(actionTimerRef.current);
      actionTimerRef.current = null;
    }
  };

  const showSuccess = (msg: string) => {
    clearActionTimer();
    setErrorMsg(null);
    setActionMsg(msg);
    actionTimerRef.current = setTimeout(() => {
      setActionMsg(null);
      actionTimerRef.current = null;
    }, 4500);
  };

  const showError = (msg: string) => {
    clearActionTimer();
    setActionMsg(null);
    setErrorMsg(msg);
  };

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

  // Delete confirmation modal (replaces blocked window.confirm inside iframes)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTargetState | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState<boolean>(false);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);

  // Student pickup location confirmation/edit modal
  const [editingLocationStudent, setEditingLocationStudent] = useState<any | null>(null);

  // Add Student modal
  const [showAddStudentModal, setShowAddStudentModal] = useState<boolean>(false);
  const [addStudentError, setAddStudentError] = useState<string | null>(null);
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
        const studentRows = await studentsRes.json();
        setStudents(Array.isArray(studentRows) ? studentRows : []);
      }
      if (driversRes.ok) {
        const driverRows = await driversRes.json();
        setDrivers(Array.isArray(driverRows) ? driverRows : []);
      }
      if (bookingsRes.ok) {
        const bookingRows = await bookingsRes.json();
        setBookings(Array.isArray(bookingRows) ? bookingRows : []);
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

  // Approve or Reject driver registration (Pending is automatic default on registration)
  const handleUpdateDriverStatus = async (driverId: number, status: 'approved' | 'rejected') => {
    clearActionTimer();
    setActionMsg(null);
    setErrorMsg(null);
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
      await loadAllData(selectedDate);
      showSuccess(`Driver account status updated to "${status}".`);
    } catch (err: any) {
      showError(err?.message || 'Failed to update driver status.');
    }
  };

  // Execute confirmed database deletion for Driver or Student
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    clearActionTimer();
    setActionMsg(null);
    setErrorMsg(null);
    setDeleteSubmitting(true);
    setDeleteModalError(null);

    try {
      const endpoint =
        deleteTarget.kind === 'driver'
          ? `/api/admin/drivers/${deleteTarget.id}`
          : `/api/admin/students/${deleteTarget.id}`;

      const res = await fetch(endpoint, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errText = data.error || `Failed to delete ${deleteTarget.kind}.`;
        setDeleteModalError(errText);
        showError(errText);
        return;
      }

      const deletedLabel = deleteTarget.name;
      const deletedKind = deleteTarget.kind;
      const deletedId = deleteTarget.id;
      setDeleteTarget(null);
      setDeleteModalError(null);
      if (deletedKind === 'driver') {
        setDrivers((prev) => prev.filter((d) => d.driver?.id !== deletedId));
      } else {
        setStudents((prev) => prev.filter((s) => s.id !== deletedId));
      }
      await loadAllData(selectedDate);
      showSuccess(data.message || `Deleted "${deletedLabel}" successfully.`);
    } catch (err: any) {
      const errText = err?.message || `Failed to delete ${deleteTarget.kind}.`;
      setDeleteModalError(errText);
      showError(errText);
    } finally {
      setDeleteSubmitting(false);
    }
  };

  // Manual driver assignment to a ride booking
  const handleConfirmManualAssign = async () => {
    if (!assignModalBooking || !selectedAssignDriverId) return;
    clearActionTimer();
    setActionMsg(null);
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
      await loadAllData(selectedDate);
      showSuccess(data.message || 'Driver manually assigned to booking.');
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

  // Add Student (client check + strict backend unique Student ID enforcement)
  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddStudentError(null);
    setErrorMsg(null);

    const normalizedSid = newStudentForm.studentIdNumber.trim().replace(/\s+/g, ' ').toUpperCase();
    if (!normalizedSid) {
      setAddStudentError('A unique Student ID is required.');
      return;
    }
    const existingSidMatch = students.some(
      (st) => (st.studentIdNumber || '').trim().toUpperCase() === normalizedSid
    );
    if (existingSidMatch) {
      setAddStudentError(`Student ID "${normalizedSid}" is already registered to another student.`);
      return;
    }

    try {
      const res = await fetch('/api/admin/students', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ...newStudentForm,
          studentIdNumber: normalizedSid,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error || 'Failed to add student.';
        setAddStudentError(msg);
        showError(msg);
        return;
      }
      setShowAddStudentModal(false);
      setAddStudentError(null);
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
      const msg = err?.message || 'Failed to add student.';
      setAddStudentError(msg);
      showError(msg);
    }
  };

  const toggleExpandStudent = (studentId: number) => {
    setExpandedStudentIds((prev) => ({
      ...prev,
      [studentId]: !prev[studentId],
    }));
  };

  // Ensure each student appears strictly once (deduped by student profile id)
  const uniqueStudents = useMemo(() => {
    const seen = new Set<number>();
    const list: any[] = [];
    for (const s of students) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      const studentBookings = Array.isArray(s.bookings)
        ? s.bookings
        : bookings.filter((b) => b.student?.id === s.id);
      list.push({ ...s, bookings: studentBookings });
    }
    return list;
  }, [students, bookings]);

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

  const filteredStudents = uniqueStudents.filter((s) => {
    const matchesSearch =
      (s.fullName || '').toLowerCase().includes(studentSearch.toLowerCase()) ||
      (s.studentIdNumber || '').toLowerCase().includes(studentSearch.toLowerCase()) ||
      (s.pickupArea || '').toLowerCase().includes(studentSearch.toLowerCase()) ||
      (s.homeAddress || '').toLowerCase().includes(studentSearch.toLowerCase());
    if (!matchesSearch) return false;

    if (studentFilter === 'selected_date') {
      return Boolean(s.bookings?.some((b: any) => b.scheduleDate === selectedDate));
    }
    return true;
  });

  // Map Markers: strictly each registered student's actual saved pickup coordinates from PostgreSQL
  const studentMapMarkers: MapMarker[] = useMemo(() => {
    return uniqueStudents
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
  }, [uniqueStudents]);

  const studentsNeedingLocationFix = uniqueStudents.filter((s) => !s.hasValidLocation || s.locationIssue);
  const totalBookingsCount = uniqueStudents.reduce((acc, s) => acc + (s.bookings?.length || 0), 0);

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      {/* HEADER */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <button
          type="button"
          onClick={onNavigateHome}
          data-testid="admin-banner-logo-btn"
          title="Go to Rove Home"
          aria-label="Go to Rove Home"
          className="flex items-center gap-3.5 text-left cursor-pointer rounded-xl p-1 -m-1 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
        >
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
              Manage student profiles, pickup locations, driver approvals, and manual ride assignments.
            </p>
          </div>
        </button>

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
        <div
          data-testid="admin-action-success"
          className="p-3.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 rounded-xl text-xs font-bold flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div
          data-testid="admin-action-error"
          className="p-3.5 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 rounded-xl text-xs font-bold flex items-center gap-2"
        >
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
          <div data-testid="stat-students-count" className="text-2xl font-black text-slate-900 dark:text-white">
            {stats?.totalStudents ?? uniqueStudents.length}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            {studentMapMarkers.length} with verified map coordinates
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Registered Drivers</span>
            <Car className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div data-testid="stat-drivers-count" className="text-2xl font-black text-slate-900 dark:text-white">
            {drivers.length}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            {approvedDriversCount} approved • {availableApprovedDrivers.length} available
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Pending Approvals</span>
            <Shield className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div data-testid="stat-pending-count" className="text-2xl font-black text-amber-600 dark:text-amber-400">
            {pendingDriversCount}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
            Awaiting administrator review
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center justify-between text-slate-400 mb-1">
            <span className="text-[11px] font-bold uppercase tracking-wider">Ride Bookings</span>
            <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div data-testid="stat-bookings-count" className="text-2xl font-black text-slate-900 dark:text-white">
            {totalBookingsCount}
          </div>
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

            {uniqueStudents.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">No registered students found.</p>
            ) : (
              uniqueStudents.map((s) => (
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

      {/* SECTION 2: DRIVERS & APPROVAL QUEUE */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Car className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Drivers &amp; Approval Queue ({drivers.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Review registered drivers, inspect vehicle details, and approve, reject, or remove accounts.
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
                          {status === 'pending_approval'
                            ? 'PENDING'
                            : status === 'approved'
                            ? 'APPROVED'
                            : status === 'rejected'
                            ? 'REJECTED'
                            : String(status).toUpperCase()}
                        </span>
                        {status === 'approved' && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 font-medium">
                            {d.driver.isAvailable ? '• Available' : '• Unavailable'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={status === 'approved'}
                        onClick={() => handleUpdateDriverStatus(d.driver.id, 'approved')}
                        className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition ${
                          status === 'approved'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 opacity-60 cursor-not-allowed'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                        }`}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={status === 'rejected'}
                        onClick={() => handleUpdateDriverStatus(d.driver.id, 'rejected')}
                        className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition border ${
                          status === 'rejected'
                            ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 opacity-60 cursor-not-allowed'
                            : 'bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 cursor-pointer'
                        }`}
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        data-testid={`delete-driver-btn-${d.driver.id}`}
                        onClick={() => {
                          setDeleteModalError(null);
                          setDeleteTarget({
                            kind: 'driver',
                            id: d.driver.id,
                            name: formatDisplayName(d.user.fullName),
                            subtitle: `License ${d.driver.licenseNumber || '—'} • ${d.driver.phone || d.user.phone || 'No phone'}`,
                          });
                        }}
                        className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition cursor-pointer align-middle"
                        title="Delete driver"
                        aria-label={`Delete driver ${formatDisplayName(d.user.fullName)}`}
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

      {/* SECTION 3: UNIFIED STUDENTS & BOOKINGS */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Students &amp; Bookings ({uniqueStudents.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Each student appears once with their verified pickup location. Expand a student to view booking history and manually assign a driver.
            </p>
          </div>

          <div
            data-testid="students-bookings-controls"
            className="flex flex-col items-start lg:items-end gap-2.5 w-full lg:w-auto shrink-0"
          >
            <div
              data-testid="students-filter-row"
              className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl"
            >
              {([
                { key: 'all', label: `All (${uniqueStudents.length})` },
                {
                  key: 'selected_date',
                  label: `${selectedDate}`,
                },
              ] as const).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStudentFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    studentFilter === tab.key
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div
              data-testid="students-search-action-row"
              className="flex items-center gap-2.5 w-full sm:w-auto"
            >
              <div className="relative flex-1 min-w-0 sm:flex-initial sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search name, ID, or area..."
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  className="w-full h-9 pl-8 pr-3 text-xs border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <button
                type="button"
                data-testid="add-student-btn"
                onClick={() => {
                  setAddStudentError(null);
                  setShowAddStudentModal(true);
                }}
                className="h-9 px-3.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Student
              </button>
            </div>
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {filteredStudents.map((s) => {
            const studentBookings: any[] = s.bookings || [];
            const isExpanded = Boolean(expandedStudentIds[s.id]);
            const latest = studentBookings[0] || null;

            return (
              <div
                key={s.id}
                data-testid={`student-booking-card-${s.id}`}
                className="transition-colors"
              >
                {/* Collapsed Single Student Summary Row */}
                <div className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 flex-1 items-center">
                    {/* Student ID & Identity */}
                    <div className="lg:col-span-4 flex items-start gap-3 min-w-0">
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono font-bold text-[11px] text-slate-900 dark:text-white shrink-0 border border-slate-200 dark:border-slate-700">
                        {s.studentIdNumber || '—'}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                            {formatDisplayName(s.fullName)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                              s.gender === 'female'
                                ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            }`}
                          >
                            {s.gender}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono flex items-center gap-1 mt-0.5">
                          <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>{s.phone || '—'}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono truncate">
                          {formatDisplayEmail(s.email) || '—'}
                        </div>
                      </div>
                    </div>

                    {/* Saved Pickup Location */}
                    <div className="lg:col-span-5 min-w-0">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {s.homeAddress?.trim() || 'No pickup location saved'}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                        {s.hasValidLocation
                          ? `${Number(s.latitude).toFixed(5)}, ${Number(s.longitude).toFixed(5)} • ${
                              s.isLocationConfirmed ? 'Confirmed' : 'Unconfirmed'
                            }`
                          : 'Coordinates missing — edit to confirm'}
                      </div>
                    </div>

                    {/* Booking Count & Latest Status */}
                    <div className="lg:col-span-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold">
                          {studentBookings.length} {studentBookings.length === 1 ? 'Booking' : 'Bookings'}
                        </span>
                        {latest && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                              latest.status === 'cancelled'
                                ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                : latest.status === 'accepted'
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {latest.status}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
                        {latest ? (
                          latest.assignedDriver ? (
                            <span>
                              Driver: <strong className="text-slate-700 dark:text-slate-200">{formatDisplayName(latest.assignedDriver.fullName)}</strong>
                            </span>
                          ) : (
                            <span>Latest ({latest.scheduleDate}): Unassigned</span>
                          )
                        ) : (
                          <span>No ride bookings yet</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`expand-student-btn-${s.id}`}
                      onClick={() => toggleExpandStudent(s.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-bold transition cursor-pointer"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="w-3.5 h-3.5" /> Hide Details
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" /> View Bookings ({studentBookings.length})
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditingLocationStudent(s)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold transition cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" /> Edit Location
                    </button>

                    <button
                      type="button"
                      data-testid={`delete-student-btn-${s.id}`}
                      onClick={() => {
                        setDeleteModalError(null);
                        setDeleteTarget({
                          kind: 'student',
                          id: s.id,
                          name: formatDisplayName(s.fullName),
                          subtitle: `${s.studentIdNumber || 'No ID'} • ${formatDisplayEmail(s.email) || s.phone || ''}`,
                        });
                      }}
                      className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition cursor-pointer"
                      title="Delete student"
                      aria-label={`Delete student ${formatDisplayName(s.fullName)}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Expanded Student Booking History, Pickup Location & Manual Driver Assignment */}
                {isExpanded && (
                  <div
                    data-testid={`expanded-student-panel-${s.id}`}
                    className="bg-slate-50/90 dark:bg-slate-950/50 border-t border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4"
                  >
                    {/* Pickup Location Summary Box */}
                    <div className="bg-white dark:bg-slate-900 rounded-xl p-3.5 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-rose-500" /> Verified Saved Pickup Location
                        </div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          {s.homeAddress?.trim() || 'No pickup address saved'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {s.hasValidLocation
                            ? `${Number(s.latitude).toFixed(5)}, ${Number(s.longitude).toFixed(5)} (${s.pickupArea || 'Area unset'})`
                            : 'Missing verified coordinates'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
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
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-50 cursor-pointer"
                          >
                            <Navigation className="w-3 h-3" /> Center Pin
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingLocationStudent(s)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" /> Confirm / Edit Location
                        </button>
                      </div>
                    </div>

                    {/* Booking History */}
                    <div>
                      <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2.5 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-indigo-500" />
                        Booking History ({studentBookings.length})
                      </div>

                      {studentBookings.length === 0 ? (
                        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-400 text-center">
                          No ride bookings found for this student.
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {studentBookings.map((b: any) => {
                            const isCancelled = b.status === 'cancelled';
                            const isCompleted = Boolean(b.assignedDriver?.hasCompletedTrip);
                            return (
                              <div
                                key={b.id}
                                data-testid={`booking-row-${b.id}`}
                                className="bg-white dark:bg-slate-900 rounded-xl p-3.5 border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                              >
                                <div className="space-y-1.5 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono font-bold text-xs text-slate-900 dark:text-white">
                                      #{b.id} • {b.scheduleDate}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                        isCancelled
                                          ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                          : b.status === 'accepted'
                                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                          : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                      }`}
                                    >
                                      {b.status}
                                    </span>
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

                                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                                    <span className="font-semibold">Pickup:</span> {b.pickupAddress || 'No address'}
                                    {b.destinationAddress ? (
                                      <>
                                        {' '}
                                        <span className="text-slate-400">→</span>{' '}
                                        <span className="font-semibold">Destination:</span> {b.destinationAddress}
                                      </>
                                    ) : null}
                                  </div>

                                  <div className="text-[11px] text-slate-700 dark:text-slate-300 font-semibold">
                                    {b.assignedDriver ? (
                                      <span>
                                        Assigned Driver: {formatDisplayName(b.assignedDriver.fullName)}
                                        {b.assignedDriver.phone ? ` • ${b.assignedDriver.phone}` : ''}
                                        {b.assignedDriver.vehicleRegistrationNumber
                                          ? ` (${b.assignedDriver.vehicleRegistrationNumber})`
                                          : ''}
                                      </span>
                                    ) : (
                                      <span className="text-slate-400 font-normal">Assigned Driver: Unassigned</span>
                                    )}
                                  </div>
                                </div>

                                <div className="shrink-0">
                                  {!isCancelled && !isCompleted ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAssignModalBooking({
                                          ...b,
                                          student: {
                                            id: s.id,
                                            fullName: s.fullName,
                                            studentIdNumber: s.studentIdNumber,
                                            phone: s.phone,
                                          },
                                        });
                                        setSelectedAssignDriverId(
                                          b.assignedDriver?.driverId ||
                                            availableApprovedDrivers[0]?.driver?.id ||
                                            null
                                        );
                                      }}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-bold transition cursor-pointer"
                                    >
                                      <UserCheck className="w-3.5 h-3.5" />
                                      {b.assignedDriver ? 'Change Driver' : 'Assign Driver'}
                                    </button>
                                  ) : (
                                    <span className="text-[10px] text-slate-400 font-medium">
                                      {isCompleted ? 'Completed' : 'Cancelled'}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {filteredStudents.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-400">
              No matching students found.
            </div>
          )}
        </div>
      </section>

      {/* DELETE CONFIRMATION MODAL (In-App Cancel / Delete) */}
      {deleteTarget && (
        <div
          data-testid="delete-confirm-modal"
          className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Delete {deleteTarget.kind === 'driver' ? 'Driver' : 'Student'}?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  Are you sure you want to permanently remove{' '}
                  <strong className="text-slate-900 dark:text-white">{deleteTarget.name}</strong>?
                </p>
                {deleteTarget.subtitle && (
                  <p className="text-[11px] text-slate-400 font-mono mt-1">{deleteTarget.subtitle}</p>
                )}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
              {deleteTarget.kind === 'driver'
                ? 'Unstarted student bookings assigned to this driver will be preserved and returned to Scheduled status. Drivers with active or completed trip history cannot be deleted.'
                : 'This permanently deletes the student account and their unstarted bookings.'}
            </div>

            {deleteModalError && (
              <div
                data-testid="delete-modal-error"
                className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300"
              >
                {deleteModalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteModalError(null);
                }}
                className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-delete-btn"
                disabled={deleteSubmitting}
                onClick={handleConfirmDelete}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm cursor-pointer disabled:opacity-50"
              >
                {deleteSubmitting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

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
              {addStudentError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {addStudentError}
                </div>
              )}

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
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                    Unique Student ID
                  </label>
                  <input
                    type="text"
                    required
                    value={newStudentForm.studentIdNumber}
                    onChange={(e) =>
                      setNewStudentForm({ ...newStudentForm, studentIdNumber: e.target.value })
                    }
                    placeholder="e.g. BCS211016"
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white uppercase"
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
