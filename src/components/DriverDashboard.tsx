import React, { useState, useEffect } from 'react';
import {
  Car,
  Navigation,
  MapPin,
  Phone,
  Clock,
  Shield,
  Users,
  Compass,
  RefreshCw,
  Play,
  Square,
  Calendar,
  CheckCircle2,
  Inbox,
  AlertCircle,
  X,
  ExternalLink,
  Building,
  Flag,
  ChevronDown,
  ChevronUp,
  Route,
  Edit3,
  Trash2,
} from 'lucide-react';
import { User, DriverTrip, Vehicle, DriverProfile } from '../types.ts';
import { TransportationMap, MapMarker } from './TransportationMap.tsx';
import { useRealtimeSync } from '../utils/realtimeClient.ts';
import { formatDisplayEmail, formatDisplayName } from '../utils/formatters.ts';
import { driverGpsSession, GpsMode, GpsSessionSnapshot } from '../utils/gpsSession.ts';
import { calculatePickupTimeOneHourBefore } from '../utils/rideScheduleHelper.ts';

interface DriverDashboardProps {
  currentUser: User;
  onLogout?: () => void;
}

export const DriverDashboard: React.FC<DriverDashboardProps> = ({ currentUser, onLogout }) => {
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [driverProfile, setDriverProfile] = useState<DriverProfile | null>(null);
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [isAvailable, setIsAvailable] = useState<boolean>(true);

  const [trips, setTrips] = useState<DriverTrip[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<any[]>([]);
  const [selectedTripId, setSelectedTripId] = useState<number | null>(null);
  const [isRouteExpanded, setIsRouteExpanded] = useState<boolean>(false);

  const [gpsState, setGpsState] = useState<GpsSessionSnapshot>(() => driverGpsSession.getSnapshot());
  const [acceptingId, setAcceptingId] = useState<number | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isLocatingGps, setIsLocatingGps] = useState<boolean>(false);

  // Student pickup location modal & error states
  const [selectedStudentLocation, setSelectedStudentLocation] = useState<{
    studentName: string;
    studentId?: string;
    address: string;
    area?: string;
    lat: number;
    lng: number;
    timing?: string;
    phone?: string;
    scheduleId?: number;
    isLocationConfirmed?: boolean;
    classStartTime?: string;
    destinationAddress?: string;
    destinationLat?: number;
    destinationLng?: number;
  } | null>(null);

  const [locationErrorModal, setLocationErrorModal] = useState<{
    studentName: string;
    message: string;
  } | null>(null);

  const [updatingTripId, setUpdatingTripId] = useState<number | null>(null);
  const [updatingAssignmentId, setUpdatingAssignmentId] = useState<number | null>(null);

  // Driver Vehicle Information Modal State
  const [showVehicleModal, setShowVehicleModal] = useState<boolean>(false);
  const [vehicleForm, setVehicleForm] = useState<{
    model: string;
    registrationNumber: string;
    color: string;
    capacity: string;
  }>({
    model: '',
    registrationNumber: '',
    color: '',
    capacity: '',
  });
  const [savingVehicle, setSavingVehicle] = useState<boolean>(false);
  const [clearingVehicle, setClearingVehicle] = useState<boolean>(false);
  const [vehicleError, setVehicleError] = useState<string | null>(null);

  const gpsIsSharing = gpsState.status !== 'stopped';
  const effectiveCoords = gpsState.coords;

  const fetchDriverData = async (date: string) => {
    try {
      const res = await fetch(`/api/driver/dashboard?date=${date}`, {
        headers: { 'x-uniride-user': currentUser.uid },
      });
      if (res.ok) {
        const data = await res.json();
        setDriverProfile(data.driver);
        setVehicle(data.vehicle);
        setIsAvailable(data.driver?.isAvailable ?? true);
        const fetchedTrips: DriverTrip[] = data.trips || [];
        setTrips(fetchedTrips);
        setIncomingRequests(data.incomingRequests || []);

        if (localStorage.getItem('rove_auth_token') || localStorage.getItem('uniride_auth_token')) {
          driverGpsSession.syncWithServerState(currentUser.uid, data.liveLocation || null);
        }

        if (fetchedTrips.length > 0) {
          const preferredTrip =
            fetchedTrips.find((t) => t.status === 'on_the_way') ||
            fetchedTrips.find((t) => t.tripType === 'pickup' && t.status !== 'completed') ||
            fetchedTrips.find((t) => t.status !== 'completed') ||
            fetchedTrips[0];
          setSelectedTripId((prev) =>
            prev && fetchedTrips.some((t) => t.id === prev) ? prev : preferredTrip.id
          );
        } else {
          setSelectedTripId(null);
        }
      }
    } catch (err) {
      console.error('Failed to load driver dashboard:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Subscribe to persistent global GPS session (never kills active GPS on component unmount/navigation)
  useEffect(() => {
    const unsubscribe = driverGpsSession.subscribe((snapshot) => {
      setGpsState(snapshot);
      if (snapshot.errorMessage) {
        setActionError(snapshot.errorMessage);
      }
    });
    return () => {
      unsubscribe();
    };
  }, []);

  // Real-time WebSocket synchronization + 25s fallback poll
  useRealtimeSync(currentUser.uid, () => {
    fetchDriverData(selectedDate);
  });

  useEffect(() => {
    fetchDriverData(selectedDate);
    const interval = setInterval(() => {
      fetchDriverData(selectedDate);
    }, 25000);
    return () => {
      clearInterval(interval);
    };
  }, [selectedDate, currentUser.uid]);

  // Toggle Availability
  const handleToggleAvailability = async () => {
    const nextState = !isAvailable;
    try {
      const res = await fetch('/api/driver/toggle-availability', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify({ isAvailable: nextState }),
      });
      if (res.ok) {
        setIsAvailable(nextState);
        setActionSuccess(`Availability set to: ${nextState ? 'Available for Rides' : 'Offline'}`);
        setTimeout(() => setActionSuccess(null), 3000);
      }
    } catch (err) {
      console.error('Failed to update availability:', err);
    }
  };

  // Accept a complete student ride request
  const handleAcceptRide = async (scheduleId: number) => {
    if (acceptingId !== null) return;
    setAcceptingId(scheduleId);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch('/api/driver/accept-ride', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify({ scheduleId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setActionSuccess(data.message || 'Ride accepted and added to your assigned trips!');
        await fetchDriverData(selectedDate);
        setTimeout(() => setActionSuccess(null), 4000);
      } else {
        setActionError(data.error || 'Unable to accept ride request.');
        await fetchDriverData(selectedDate);
        setTimeout(() => setActionError(null), 5000);
      }
    } catch (err) {
      console.error('Failed to accept ride:', err);
      setActionError('Network error while accepting ride. Please try again.');
      setTimeout(() => setActionError(null), 5000);
    } finally {
      setAcceptingId(null);
    }
  };

  // View Student Pickup Location on Interactive Map
  const handleViewStudentLocation = (req: any) => {
    const lat = req.pickupLat ?? req.latitude;
    const lng = req.pickupLng ?? req.longitude;
    const numLat = typeof lat === 'number' ? lat : parseFloat(lat);
    const numLng = typeof lng === 'number' ? lng : parseFloat(lng);

    const isValidCoords =
      !isNaN(numLat) &&
      !isNaN(numLng) &&
      numLat !== 0 &&
      numLng !== 0 &&
      numLat >= -90 &&
      numLat <= 90 &&
      numLng >= -180 &&
      numLng <= 180;

    if (!isValidCoords) {
      setLocationErrorModal({
        studentName: req.studentName || 'Student',
        message: `Pickup GPS coordinates are unavailable for ${req.studentName || 'this student'}'s ride request. Address provided: "${req.pickupAddress || 'No address specified'}"`,
      });
      return;
    }

    setSelectedStudentLocation({
      studentName: req.studentName || 'Student',
      studentId: req.studentId,
      address: req.pickupAddress || req.pickupArea || 'Pickup Location',
      area: req.pickupArea,
      lat: numLat,
      lng: numLng,
      timing: req.pickupTiming ? `Pickup: ${req.pickupTiming}` : undefined,
      phone: req.studentPhone,
      scheduleId: req.scheduleId,
      isLocationConfirmed: Boolean(req.isLocationConfirmed),
      classStartTime: req.classStartTime || undefined,
      destinationAddress: req.destinationAddress || undefined,
      destinationLat: req.destinationLat,
      destinationLng: req.destinationLng,
    });
  };

  // View Stop Location on Interactive Map
  const handleViewStopLocation = (stop: any) => {
    const lat = stop.student?.latitude ?? stop.student?.lat;
    const lng = stop.student?.longitude ?? stop.student?.lng;
    const numLat = typeof lat === 'number' ? lat : parseFloat(lat);
    const numLng = typeof lng === 'number' ? lng : parseFloat(lng);

    const isValidCoords =
      !isNaN(numLat) &&
      !isNaN(numLng) &&
      numLat !== 0 &&
      numLng !== 0 &&
      numLat >= -90 &&
      numLat <= 90 &&
      numLng >= -180 &&
      numLng <= 180;

    if (!isValidCoords) {
      setLocationErrorModal({
        studentName: stop.student?.name || 'Student',
        message: `Pickup GPS coordinates are unavailable for ${stop.student?.name || 'this student'}. Address provided: "${stop.student?.address || 'No address specified'}"`,
      });
      return;
    }

    setSelectedStudentLocation({
      studentName: stop.student?.name || 'Student',
      studentId: stop.student?.studentIdNumber,
      address: stop.student?.address || stop.student?.area || 'Pickup Location',
      area: stop.student?.area,
      lat: numLat,
      lng: numLng,
      phone: stop.student?.phone,
      isLocationConfirmed: Boolean(stop.student?.isLocationConfirmed),
      classStartTime: stop.student?.classStartTime || undefined,
      destinationAddress: stop.student?.destination || undefined,
      destinationLat: stop.student?.destinationLat,
      destinationLng: stop.student?.destinationLng,
    });
  };

  // Mutually Exclusive Pickup GPS / Drop-Off GPS session toggle
  const handleToggleModeGps = async (targetMode: GpsMode) => {
    setActionError(null);
    setActionSuccess(null);

    if (gpsState.status !== 'stopped' && gpsState.gpsMode === targetMode) {
      setIsLocatingGps(true);
      const stopRes = await driverGpsSession.stopSharing(currentUser.uid);
      setIsLocatingGps(false);
      if (stopRes.ok) {
        setActionSuccess(`${targetMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS'} stopped.`);
        setTimeout(() => setActionSuccess(null), 3500);
      } else if (stopRes.error) {
        setActionError(stopRes.error);
      }
      await fetchDriverData(selectedDate);
      return;
    }

    if (gpsState.status !== 'stopped' && gpsState.gpsMode && gpsState.gpsMode !== targetMode) {
      const activeLabel = gpsState.gpsMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
      const targetLabel = targetMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
      setActionError(
        `${activeLabel} is already active. Please complete or stop ${activeLabel} before starting ${targetLabel}.`
      );
      return;
    }

    const matchingTrip =
      trips.find((t) => t.id === selectedTripId && t.tripType === targetMode && t.status !== 'completed') ||
      trips.find((t) => t.tripType === targetMode && t.status !== 'completed') ||
      null;

    setIsLocatingGps(true);
    const startRes = await driverGpsSession.startSharing(
      currentUser.uid,
      targetMode,
      matchingTrip?.id ?? null
    );
    setIsLocatingGps(false);

    if (!startRes.ok) {
      setActionError(startRes.error || 'Failed to start live GPS sharing.');
      return;
    }

    setActionSuccess(
      `${targetMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS'} session is now Active.`
    );
    setTimeout(() => setActionSuccess(null), 3500);
    await fetchDriverData(selectedDate);
  };

  // Real Device GPS Immediate Refresh (respects active GPS mode)
  const handleUseDeviceGps = async () => {
    setActionError(null);
    const requestedMode: GpsMode =
      gpsState.gpsMode ||
      (activeTrip?.tripType === 'dropoff' ? 'dropoff' : 'pickup');
    const targetTripId =
      gpsState.activeTripId ??
      trips.find((t) => t.tripType === requestedMode && t.status !== 'completed')?.id ??
      null;

    setIsLocatingGps(true);
    const res = await driverGpsSession.pushCurrentDeviceGps(
      currentUser.uid,
      requestedMode,
      targetTripId
    );
    setIsLocatingGps(false);

    if (!res.ok) {
      setActionError(res.error || 'Failed to update device GPS coordinates.');
    } else if (res.coords) {
      setActionSuccess(
        `Live ${requestedMode === 'pickup' ? 'Pickup' : 'Drop-Off'} GPS updated (${res.coords.lat.toFixed(5)}, ${res.coords.lng.toFixed(5)}).`
      );
      setTimeout(() => setActionSuccess(null), 3500);
      await fetchDriverData(selectedDate);
    }
  };

  // Trip & Stop Progression Actions
  const handleStartTrip = async (tripId: number) => {
    if (updatingTripId !== null) return;
    setUpdatingTripId(tripId);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch(`/api/driver/trips/${tripId}/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify(
          effectiveCoords
            ? { latitude: effectiveCoords.lat, longitude: effectiveCoords.lng, heading: 0, speed: 0 }
            : {}
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'Could not start route.');
      } else {
        setActionSuccess('Route started! Assigned students have been notified.');
        await fetchDriverData(selectedDate);
        setTimeout(() => setActionSuccess(null), 4000);
      }
    } catch {
      setActionError('Network error starting route.');
    } finally {
      setUpdatingTripId(null);
    }
  };

  const handleCompleteTrip = async (tripId: number) => {
    if (updatingTripId !== null) return;
    setUpdatingTripId(tripId);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch(`/api/driver/trips/${tripId}/complete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'Could not complete trip.');
      } else {
        setActionSuccess('Trip marked completed.');
        await fetchDriverData(selectedDate);
        setTimeout(() => setActionSuccess(null), 4000);
      }
    } catch {
      setActionError('Network error completing trip.');
    } finally {
      setUpdatingTripId(null);
    }
  };

  // Single manual per-student status action: Approaching (Drop-Off is fully automatic via verified GPS geofence)
  const handleUpdateStopStatus = async (assignmentId: number) => {
    if (updatingAssignmentId !== null) return;
    setUpdatingAssignmentId(assignmentId);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch(`/api/driver/assignments/${assignmentId}/status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify({ status: 'approaching' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'Unable to update stop status.');
        await fetchDriverData(selectedDate);
        setTimeout(() => setActionError(null), 5000);
      } else {
        setActionSuccess('Driver approaching notification sent to student.');
        await fetchDriverData(selectedDate);
        setTimeout(() => setActionSuccess(null), 4000);
      }
    } catch {
      setActionError('Network error updating stop status.');
    } finally {
      setUpdatingAssignmentId(null);
    }
  };

  // Vehicle Details Management
  const openVehicleModal = () => {
    setVehicleError(null);
    setVehicleForm({
      model: vehicle?.model?.trim() || '',
      registrationNumber: vehicle?.registrationNumber?.trim() || '',
      color: vehicle?.color?.trim() || '',
      capacity: vehicle?.capacity ? String(vehicle.capacity) : '',
    });
    setShowVehicleModal(true);
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingVehicle) return;
    setVehicleError(null);

    const registrationNumber = vehicleForm.registrationNumber.trim().toUpperCase();

    if (!registrationNumber) {
      setVehicleError('Please enter your vehicle registration / plate number.');
      return;
    }

    setSavingVehicle(true);
    try {
      const res = await fetch('/api/driver/vehicle', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify({ registrationNumber }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setVehicleError(data.error || 'Failed to save vehicle details.');
        return;
      }
      setVehicle(data.vehicle || null);
      setShowVehicleModal(false);
      setActionSuccess('Vehicle plate number saved and linked to your driver account.');
      await fetchDriverData(selectedDate);
      setTimeout(() => setActionSuccess(null), 4000);
    } catch {
      setVehicleError('Network error while saving vehicle details.');
    } finally {
      setSavingVehicle(false);
    }
  };

  const handleClearVehicle = async () => {
    if (clearingVehicle) return;
    setVehicleError(null);
    setClearingVehicle(true);
    try {
      const res = await fetch('/api/driver/vehicle', {
        method: 'DELETE',
        headers: {
          'x-uniride-user': currentUser.uid,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setVehicleError(data.error || 'Failed to clear vehicle details.');
        return;
      }
      setVehicle(null);
      setShowVehicleModal(false);
      setActionSuccess('Vehicle details removed.');
      await fetchDriverData(selectedDate);
      setTimeout(() => setActionSuccess(null), 4000);
    } catch {
      setVehicleError('Network error while clearing vehicle details.');
    } finally {
      setClearingVehicle(false);
    }
  };

  const activeTrip =
    trips.find((t) => t.id === selectedTripId) ||
    trips.find((t) => t.status === 'on_the_way') ||
    trips.find((t) => t.tripType === 'pickup' && t.status !== 'completed') ||
    trips[0];

  // Consolidate all assigned trips & students for selectedDate into a single structured route view
  const pickupTrips = trips.filter((t) => t.tripType === 'pickup');
  const dropoffTrips = trips.filter((t) => t.tripType === 'dropoff');

  type ConsolidatedStudentRow = {
    key: string;
    scheduleId?: number;
    student: DriverTrip['stops'][number]['student'];
    pickupTrip?: DriverTrip;
    pickupStop?: DriverTrip['stops'][number];
    dropoffTrip?: DriverTrip;
    dropoffStop?: DriverTrip['stops'][number];
    currentLeg: 'pickup' | 'dropoff';
    currentTrip: DriverTrip;
    currentStop: DriverTrip['stops'][number];
    isNextPickup: boolean;
    statusLabel: string;
    statusTone: 'emerald' | 'blue' | 'amber' | 'slate';
    etaMinutes: number | null;
    distanceKm: number | null;
  };

  const consolidatedMap = new Map<
    string,
    {
      key: string;
      scheduleId?: number;
      student: DriverTrip['stops'][number]['student'];
      pickupTrip?: DriverTrip;
      pickupStop?: DriverTrip['stops'][number];
      dropoffTrip?: DriverTrip;
      dropoffStop?: DriverTrip['stops'][number];
    }
  >();

  for (const trip of [...pickupTrips, ...dropoffTrips]) {
    for (const stop of trip.stops || []) {
      const key = stop.scheduleId ? `sched-${stop.scheduleId}` : `student-${stop.student.id}`;
      const existing = consolidatedMap.get(key) || {
        key,
        scheduleId: stop.scheduleId,
        student: stop.student,
      };
      // Prefer richer stop info
      existing.student = { ...existing.student, ...stop.student };
      if (trip.tripType === 'pickup') {
        existing.pickupTrip = trip;
        existing.pickupStop = stop;
      } else {
        existing.dropoffTrip = trip;
        existing.dropoffStop = stop;
      }
      consolidatedMap.set(key, existing);
    }
  }

  // Determine the single primary active/upcoming trip so only one stop is highlighted as Next Pickup
  const primaryTripForNextPickup =
    trips.find((t) => t.status === 'on_the_way' && Boolean(t.nextStopAssignmentId)) ||
    trips.find((t) => t.tripType === 'pickup' && t.status !== 'completed' && Boolean(t.nextStopAssignmentId)) ||
    trips.find((t) => t.status !== 'completed' && Boolean(t.nextStopAssignmentId)) ||
    null;

  const consolidatedStudents: ConsolidatedStudentRow[] = Array.from(consolidatedMap.values())
    .map((entry) => {
      const pickupActive =
        entry.pickupTrip &&
        entry.pickupStop &&
        entry.pickupTrip.status !== 'completed' &&
        entry.pickupStop.status !== 'dropped';

      const useDropoffLeg = !pickupActive && Boolean(entry.dropoffTrip && entry.dropoffStop);
      const currentLeg: 'pickup' | 'dropoff' = useDropoffLeg ? 'dropoff' : 'pickup';
      const currentTrip = (useDropoffLeg ? entry.dropoffTrip : entry.pickupTrip || entry.dropoffTrip)!;
      const currentStop = (useDropoffLeg ? entry.dropoffStop : entry.pickupStop || entry.dropoffStop)!;

      const isTripDone = currentTrip.status === 'completed' || currentStop.status === 'dropped';
      const isNextPickup =
        !isTripDone &&
        currentStop.status !== 'picked_up' &&
        Boolean(primaryTripForNextPickup) &&
        currentTrip.id === primaryTripForNextPickup!.id &&
        currentStop.assignmentId === primaryTripForNextPickup!.nextStopAssignmentId;

      let statusLabel = 'Waiting for pickup';
      let statusTone: 'emerald' | 'blue' | 'amber' | 'slate' = 'slate';

      if (currentStop.status === 'dropped') {
        statusLabel = 'Dropped Off';
        statusTone = 'emerald';
      } else if (isTripDone) {
        statusLabel = 'Completed';
        statusTone = 'slate';
      } else if (currentStop.status === 'picked_up') {
        statusLabel = gpsIsSharing ? 'Travelling to destination' : 'Picked up';
        statusTone = 'emerald';
      } else if (currentStop.status === 'arrived') {
        statusLabel = 'Arrived at pickup';
        statusTone = 'amber';
      } else if (currentStop.status === 'approaching') {
        statusLabel = 'Driver is Approaching';
        statusTone = 'blue';
      } else {
        statusLabel = 'Waiting for pickup';
        statusTone = 'slate';
      }

      return {
        ...entry,
        currentLeg,
        currentTrip,
        currentStop,
        isNextPickup,
        statusLabel,
        statusTone,
        etaMinutes: !isTripDone && currentStop.status !== 'picked_up' ? currentStop.etaMinutes ?? null : null,
        distanceKm: !isTripDone && currentStop.status !== 'picked_up' ? currentStop.distanceKm ?? null : null,
      };
    })
    .sort((a, b) => {
      if (a.isNextPickup !== b.isNextPickup) return a.isNextPickup ? -1 : 1;
      const orderA = a.pickupStop?.stopOrder ?? a.currentStop.stopOrder ?? 999;
      const orderB = b.pickupStop?.stopOrder ?? b.currentStop.stopOrder ?? 999;
      return orderA - orderB;
    });

  const totalAssignedStudentsCount = consolidatedStudents.length;
  const totalPickupsCount = consolidatedStudents.filter((s) => Boolean(s.pickupStop)).length;
  const totalDropoffsCount = consolidatedStudents.filter((s) => Boolean(s.dropoffStop)).length;
  const completedPickupsCount = consolidatedStudents.filter(
    (s) => s.pickupStop && (s.pickupStop.status === 'picked_up' || s.pickupStop.status === 'dropped' || s.pickupTrip?.status === 'completed')
  ).length;
  const completedDropoffsCount = consolidatedStudents.filter(
    (s) => s.dropoffStop && (s.dropoffStop.status === 'dropped' || s.dropoffTrip?.status === 'completed')
  ).length;

  const uniqueClassShifts = Array.from(
    new Set(
      consolidatedStudents
        .map((s) => s.student.classStartTime)
        .filter((t): t is string => Boolean(t))
    )
  );
  const routeScheduleSummary =
    uniqueClassShifts.length > 0
      ? `Classes: ${uniqueClassShifts.join(', ')}`
      : trips.length > 0
      ? `${trips.map((t) => `${t.tripType === 'pickup' ? 'Pickup' : 'Return'} ${t.timing}`).slice(0, 2).join(' • ')}`
      : 'No scheduled route';

  const overallRouteStatus: 'No Assigned Rides' | 'Completed' | 'Route Active' | 'Scheduled' =
    trips.length === 0 || totalAssignedStudentsCount === 0
      ? 'No Assigned Rides'
      : trips.every((t) => t.status === 'completed')
      ? 'Completed'
      : trips.some((t) => t.status === 'on_the_way') || gpsIsSharing
      ? 'Route Active'
      : 'Scheduled';

  // Collect real unique university/drop-off destinations from assigned students
  const uniqueDestinations: Array<{ address: string; lat: number; lng: number }> = [];
  if (activeTrip?.stops) {
    const seen = new Set<string>();
    for (const stop of activeTrip.stops) {
      const dLat = stop.student.destinationLat;
      const dLng = stop.student.destinationLng;
      const dAddr = stop.student.destination;
      if (dLat && dLng && dLat !== 0 && dLng !== 0) {
        const key = `${dLat.toFixed(4)},${dLng.toFixed(4)}`;
        if (!seen.has(key)) {
          seen.add(key);
          uniqueDestinations.push({
            address: dAddr || 'Student Drop-off Destination',
            lat: dLat,
            lng: dLng,
          });
        }
      }
    }
  }

  // Map markers for driver continuous shared route
  const mapMarkers: MapMarker[] = [];

  if (gpsIsSharing && effectiveCoords && effectiveCoords.lat !== 0 && effectiveCoords.lng !== 0) {
    mapMarkers.push({
      id: 'driver-pos',
      lat: effectiveCoords.lat,
      lng: effectiveCoords.lng,
      type: 'driver',
      title: vehicle?.model?.trim() ? `Your Vehicle (${vehicle.model})` : 'Your Vehicle (Live GPS)',
      subtitle: vehicle?.registrationNumber?.trim()
        ? `${vehicle.registrationNumber}${vehicle.capacity ? ` • ${vehicle.capacity} Seats` : ''} • ${
            gpsState.gpsMode === 'dropoff' ? 'Drop-Off GPS' : 'Pickup GPS'
          }`
        : gpsState.gpsMode === 'dropoff'
        ? 'Drop-Off GPS Active'
        : 'Pickup GPS Active',
      badge: gpsState.status === 'paused' ? 'Paused' : 'Live GPS',
      isSharing: true,
    });
  }

  if (activeTrip && activeTrip.stops) {
    activeTrip.stops.forEach((stop) => {
      const lat = stop.student.latitude || stop.student.lat;
      const lng = stop.student.longitude || stop.student.lng;
      if (lat && lng) {
        const isNextStop = stop.assignmentId === activeTrip.nextStopAssignmentId;
        mapMarkers.push({
          id: `stop-${stop.assignmentId}`,
          lat,
          lng,
          type: 'stop',
          title: `Stop #${stop.stopOrder}: ${formatDisplayName(stop.student.name)}`,
          subtitle: `${stop.student.address}${stop.student.area ? ` (${stop.student.area})` : ''}`,
          badge:
            stop.status === 'dropped'
              ? 'Dropped Off'
              : stop.status === 'approaching'
              ? 'Approaching'
              : stop.etaMinutes != null
              ? `#${stop.stopOrder} • ~${stop.etaMinutes}m`
              : `#${stop.stopOrder}`,
          stopOrder: stop.stopOrder,
          stopStatus: stop.status,
          isNextStop,
        });
      }
    });
  }

  uniqueDestinations.forEach((dest, idx) => {
    mapMarkers.push({
      id: `dest-${idx}`,
      lat: dest.lat,
      lng: dest.lng,
      type: 'campus',
      title: dest.address,
      subtitle: 'Confirmed Student Drop-off Destination',
      badge: 'Drop-off',
    });
  });

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-12">
      {/* Top Banner: Driver & Dedicated Vehicle Card */}
      <div className="bg-gradient-to-r from-emerald-50 via-white to-indigo-50 dark:from-slate-900 dark:via-slate-800 dark:to-indigo-950 text-slate-900 dark:text-white rounded-2xl p-6 sm:p-8 shadow-sm dark:shadow-xl border border-emerald-200/80 dark:border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-6 transition-colors duration-200">
        <div>
          <div className="flex items-center gap-3 flex-wrap mb-3">
            <img
              src="/rove-logo.webp"
              alt="Rove"
              className="h-9 sm:h-10 w-auto object-contain rounded-lg shrink-0 ring-1 ring-slate-900/10 dark:ring-white/10"
            />
            <span className="inline-flex items-center gap-2 px-3 py-1 bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 rounded-full text-xs font-semibold uppercase tracking-wider border border-emerald-200 dark:border-emerald-500/30">
              Driver Transportation Terminal
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Driver {formatDisplayName(currentUser.fullName)}
          </h1>

          <div className="text-slate-600 dark:text-slate-300 text-sm mt-2 flex flex-wrap items-center gap-4">
            <span className="lowercase text-slate-800 dark:text-slate-200 font-medium">
              {formatDisplayEmail(currentUser.email)}
            </span>
            <span>•</span>
            <span className="flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400" /> License:{' '}
              <strong className="text-slate-900 dark:text-white">{driverProfile?.licenseNumber || 'Active'}</strong>
            </span>
            <span>•</span>
            <span className="flex items-center gap-1.5">
              <Phone className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> {driverProfile?.phone || currentUser.phone}
            </span>
          </div>
        </div>

        {/* Mutually Exclusive Pickup vs Drop-Off Live GPS Control Box */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
          <div
            data-testid="driver-gps-control-box"
            className="p-4 bg-white/95 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-700/80 rounded-2xl flex flex-col gap-3 min-w-[300px] shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">Live GPS Session</span>
              <span
                data-testid="driver-gps-status-badge"
                className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                  gpsState.status === 'active'
                    ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                    : gpsState.status === 'paused'
                    ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    gpsState.status === 'active'
                      ? 'bg-emerald-500 animate-ping'
                      : gpsState.status === 'paused'
                      ? 'bg-amber-500'
                      : 'bg-slate-400 dark:bg-slate-500'
                  }`}
                />
                {gpsState.status === 'active'
                  ? `Active • ${gpsState.gpsMode === 'dropoff' ? 'Drop-Off GPS' : 'Pickup GPS'}`
                  : gpsState.status === 'paused'
                  ? `Paused • ${gpsState.gpsMode === 'dropoff' ? 'Drop-Off GPS' : 'Pickup GPS'}`
                  : 'Stopped'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="toggle-pickup-gps-btn"
                onClick={() => handleToggleModeGps('pickup')}
                disabled={isLocatingGps || (gpsIsSharing && gpsState.gpsMode === 'dropoff')}
                title={
                  gpsIsSharing && gpsState.gpsMode === 'dropoff'
                    ? 'Drop-Off GPS is active. Stop or complete Drop-Off GPS first.'
                    : 'Start or stop Pickup GPS'
                }
                className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                  gpsIsSharing && gpsState.gpsMode === 'pickup'
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {gpsIsSharing && gpsState.gpsMode === 'pickup' ? (
                  <>
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop Pickup GPS</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>Start Pickup GPS</span>
                  </>
                )}
              </button>

              <button
                type="button"
                data-testid="toggle-dropoff-gps-btn"
                onClick={() => handleToggleModeGps('dropoff')}
                disabled={isLocatingGps || (gpsIsSharing && gpsState.gpsMode === 'pickup')}
                title={
                  gpsIsSharing && gpsState.gpsMode === 'pickup'
                    ? 'Pickup GPS is active. Stop or complete Pickup GPS first.'
                    : 'Start or stop Drop-Off GPS'
                }
                className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-md disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                  gpsIsSharing && gpsState.gpsMode === 'dropoff'
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                }`}
              >
                {gpsIsSharing && gpsState.gpsMode === 'dropoff' ? (
                  <>
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop Drop-Off GPS</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    <span>Start Drop-Off GPS</span>
                  </>
                )}
              </button>
            </div>

            {gpsIsSharing && gpsState.gpsMode && (
              <div
                data-testid="gps-mode-conflict-notice"
                className="text-[11px] text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5"
              >
                {gpsState.gpsMode === 'pickup'
                  ? 'Pickup GPS is active. Stop or complete Pickup GPS before starting Drop-Off GPS.'
                  : 'Drop-Off GPS is active. Stop or complete Drop-Off GPS before starting Pickup GPS.'}
              </div>
            )}

            {gpsState.status === 'paused' && gpsState.pausedReason && (
              <div
                data-testid="gps-paused-notice"
                className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/60 rounded-lg px-2.5 py-1.5"
              >
                {gpsState.pausedReason}
              </div>
            )}

            {/* Real Device Geolocation Refresh */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="update-device-gps-btn"
                onClick={handleUseDeviceGps}
                disabled={isLocatingGps}
                title="Acquire fresh coordinates from your device GPS"
                className="w-full py-1.5 px-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-lg text-[10px] font-bold transition flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer"
              >
                <Navigation className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                {isLocatingGps ? 'Reading Device GPS...' : 'Update Device GPS'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {actionSuccess && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs font-bold rounded-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          {actionSuccess}
        </div>
      )}

      {actionError && (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-xs font-bold rounded-xl flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          {actionError}
        </div>
      )}

      {/* Date Bar & Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs transition-colors duration-200">
        <div className="flex items-center gap-3">
          <Calendar className="w-5 h-5 text-slate-500 dark:text-slate-400" />
          <span className="text-sm font-bold text-slate-800 dark:text-slate-200">Trip Schedule for:</span>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="px-3 py-1.5 text-xs font-bold border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200"
          />
        </div>

        <button
          onClick={() => {
            setRefreshing(true);
            fetchDriverData(selectedDate);
          }}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh Trips & Student Requests
        </button>
      </div>

      {/* MY VEHICLE INFORMATION CARD */}
      <div
        data-testid="driver-vehicle-card"
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm transition-colors duration-200"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
              <Car className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">My Vehicle Details</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Only your vehicle plate number is shown to your assigned students.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {vehicle && (
              <button
                type="button"
                onClick={handleClearVehicle}
                disabled={clearingVehicle}
                data-testid="clear-vehicle-btn"
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-xl text-xs font-bold transition disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{clearingVehicle ? 'Clearing...' : 'Clear Vehicle'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={openVehicleModal}
              data-testid="edit-vehicle-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{vehicle ? 'Edit Vehicle Details' : 'Add Vehicle Details'}</span>
            </button>
          </div>
        </div>

        <div className="pt-4">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 max-w-sm">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Plate Number
            </div>
            <div
              data-testid="driver-vehicle-plate"
              className={`text-sm font-bold mt-0.5 truncate ${
                vehicle?.registrationNumber?.trim() ? 'text-slate-900 dark:text-white font-mono' : 'text-slate-400 dark:text-slate-500 italic'
              }`}
            >
              {vehicle?.registrationNumber?.trim() || 'Not provided'}
            </div>
          </div>
        </div>
      </div>

      {/* INCOMING RIDE REQUESTS SECTION */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm transition-colors duration-200">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100 dark:border-slate-800 gap-2 flex-wrap">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Inbox className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              Incoming Student Ride Requests ({incomingRequests.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Students who booked transportation for {selectedDate}. Click "Accept Ride" to assign them to your route.
            </p>
          </div>

          <span className="text-xs font-semibold px-2.5 py-1 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-800 rounded-full">
            {vehicle?.capacity ? `Capacity: ${vehicle.capacity} Seats` : 'Vehicle: Not provided'}
          </span>
        </div>

        {incomingRequests.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {incomingRequests.map((req) => (
              <div
                key={req.scheduleId}
                className="p-4 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100/70 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl transition flex flex-col justify-between gap-3 shadow-2xs"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h4 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                        {formatDisplayName(req.studentName)}
                      </h4>
                      {req.studentId && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 shrink-0">
                          ID: {req.studentId}
                        </span>
                      )}
                    </div>

                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shrink-0">
                      Scheduled Ride
                    </span>
                  </div>

                  {/* Confirmed vs Approximate Location Badge */}
                  <div className="flex items-center gap-2">
                    {req.isLocationConfirmed ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>Doorstep Confirmed Pin</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                        <AlertCircle className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>Approximate GPS Area</span>
                      </span>
                    )}
                  </div>

                  {/* Pickup Address */}
                  <p className="text-xs text-slate-700 dark:text-slate-300 flex items-start gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                    <span className="truncate font-medium">{req.pickupAddress}</span>
                  </p>

                  {/* Destination Address */}
                  {req.destinationAddress && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 flex items-start gap-1.5">
                      <Building className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0 mt-0.5" />
                      <span className="truncate font-medium">{req.destinationAddress}</span>
                    </p>
                  )}

                  {/* Timings */}
                  <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    {req.classStartTime && (
                      <span className="bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300 px-2 py-0.5 rounded flex items-center gap-1">
                        <Clock className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                        Class: {req.classStartTime}
                      </span>
                    )}
                    <span className="bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 px-2 py-0.5 rounded">
                      Pickup: {req.pickupTiming}
                    </span>
                    <span className="bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300 px-2 py-0.5 rounded">
                      Dropoff: {req.dropoffTiming}
                    </span>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleViewStudentLocation(req)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg text-xs font-bold transition shadow-2xs cursor-pointer"
                      title="View Student Pickup Location on Map"
                    >
                      <MapPin className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                      <span>Location</span>
                    </button>
                    {req.studentPhone && (
                      <a
                        href={`tel:${req.studentPhone}`}
                        className="p-1.5 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-bold transition"
                        title="Call student"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-1 justify-end">
                    <button
                      type="button"
                      onClick={() => handleAcceptRide(req.scheduleId)}
                      disabled={acceptingId !== null}
                      className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                    >
                      {acceptingId === req.scheduleId ? 'Accepting...' : 'Accept Ride'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-8 text-center text-slate-400 dark:text-slate-500 text-xs italic">
            No incoming ride requests.
          </div>
        )}
      </div>

      {/* CONSOLIDATED ASSIGNED ROUTE SUMMARY CARD + EXPANDABLE ACCORDION MANIFEST */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Your Assigned Trips
          </h3>
          {trips.length > 0 && (
            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              {vehicle?.capacity ? `Vehicle Capacity: ${vehicle.capacity} Seats` : 'Vehicle: Not provided'}
            </span>
          )}
        </div>

        {trips.length > 0 && totalAssignedStudentsCount > 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden transition-colors duration-200">
            {/* SINGLE COMPACT CONSOLIDATED ROUTE SUMMARY CARD (Toggleable Accordion Header) */}
            <button
              type="button"
              onClick={() => setIsRouteExpanded((prev) => !prev)}
              aria-expanded={isRouteExpanded}
              data-testid="assigned-route-summary-card"
              className="w-full p-5 sm:p-6 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition flex flex-col gap-4 cursor-pointer"
            >
              <div className="flex items-start sm:items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                    <Route className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                        Today’s Assigned Route
                      </h3>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase border ${
                          overallRouteStatus === 'Route Active'
                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : overallRouteStatus === 'Completed'
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                        }`}
                      >
                        {overallRouteStatus}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {routeScheduleSummary} • {selectedDate}
                    </p>
                  </div>
                </div>

                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold shrink-0">
                  <span>{isRouteExpanded ? 'Hide Students' : 'View Assigned Students'}</span>
                  {isRouteExpanded ? (
                    <ChevronUp className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                  )}
                </div>
              </div>

              {/* Compact Route KPI Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Total Students Assigned
                  </div>
                  <div className="text-lg font-black text-slate-900 dark:text-white mt-0.5">
                    {totalAssignedStudentsCount}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/60">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                    Total Pickups
                  </div>
                  <div className="text-lg font-black text-blue-950 dark:text-blue-100 mt-0.5">
                    {totalPickupsCount}
                    <span className="text-xs font-semibold text-blue-700 dark:text-blue-300 ml-1.5">
                      ({completedPickupsCount} done)
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/60">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                    Total Drop-offs
                  </div>
                  <div className="text-lg font-black text-indigo-950 dark:text-indigo-100 mt-0.5">
                    {totalDropoffsCount}
                    <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 ml-1.5">
                      ({completedDropoffsCount} done)
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900/60">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                    Route Status
                  </div>
                  <div className="text-sm font-extrabold text-emerald-950 dark:text-emerald-100 mt-1 truncate">
                    {overallRouteStatus}
                  </div>
                </div>
              </div>
            </button>

            {/* EXPANDABLE ACCORDION SECTION: Shift Controls + Organized Assigned Student List */}
            {isRouteExpanded && (
              <div
                data-testid="assigned-route-expanded-list"
                className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 p-5 sm:p-6 space-y-5"
              >
                {/* Shift / Leg Trip Controls (Start Route, Complete Trip & Map Focus) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Route Legs & Shift Controls ({trips.length})
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Select a leg to inspect on the map or start/complete the route
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    {trips.map((trip) => {
                      const isMapFocused = activeTrip?.id === trip.id;
                      return (
                        <div
                          key={trip.id}
                          className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs transition ${
                            isMapFocused
                              ? 'bg-white dark:bg-slate-900 border-blue-500 ring-2 ring-blue-500/15 shadow-2xs'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedTripId(trip.id)}
                            className="flex items-center gap-2 text-left cursor-pointer"
                            title="Show this leg on the Live Shared Route Map"
                          >
                            <span
                              className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded ${
                                trip.tripType === 'pickup'
                                  ? 'bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300'
                                  : 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300'
                              }`}
                            >
                              {trip.tripType === 'pickup' ? 'Pickup' : 'Drop-off'}
                            </span>
                            <span className="font-bold text-slate-800 dark:text-slate-200">
                              {trip.tripType === 'pickup'
                                ? (() => {
                                    const shiftClassTime =
                                      trip.stops?.[0]?.student?.classStartTime || trip.timing;
                                    return `${calculatePickupTimeOneHourBefore(shiftClassTime)} (${shiftClassTime} Class)`;
                                  })()
                                : trip.timing}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                trip.status === 'on_the_way'
                                  ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                                  : trip.status === 'completed'
                                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                  : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {trip.status.replace(/_/g, ' ')}
                            </span>
                          </button>

                          {trip.status === 'scheduled' && (
                            <button
                              type="button"
                              disabled={updatingTripId === trip.id}
                              onClick={() => handleStartTrip(trip.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold transition disabled:opacity-50 cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              <span>{updatingTripId === trip.id ? 'Starting...' : 'Start Route'}</span>
                            </button>
                          )}

                          {trip.status !== 'completed' && trip.stops && trip.stops.length > 0 && (
                            <button
                              type="button"
                              disabled={updatingTripId === trip.id}
                              onClick={() => handleCompleteTrip(trip.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 dark:hover:bg-slate-600 text-white rounded-lg text-[11px] font-bold transition disabled:opacity-50 cursor-pointer"
                            >
                              <Flag className="w-3 h-3" />
                              <span>Complete Trip</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Organized Student Manifest Accordion List */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      Assigned Students & Route Stops ({consolidatedStudents.length})
                    </h4>
                  </div>

                  <div className="space-y-3">
                    {consolidatedStudents.map((row, index) => {
                      const stop = row.currentStop;
                      const isUpdating = updatingAssignmentId === stop.assignmentId;
                      const isDone = row.currentTrip.status === 'completed' || stop.status === 'dropped';
                      const isPickedUp = stop.status === 'picked_up';
                      const isApproaching = stop.status === 'approaching';
                      const isArrived = stop.status === 'arrived';

                      return (
                        <div
                          key={row.key}
                          className={`p-4 rounded-xl border bg-white dark:bg-slate-900 transition space-y-3 ${
                            row.isNextPickup
                              ? 'border-rose-300 dark:border-rose-700 ring-2 ring-rose-500/15 bg-rose-50/20 dark:bg-rose-950/20'
                              : isDone
                              ? 'border-slate-200 dark:border-slate-800 opacity-90'
                              : isPickedUp
                              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/20 dark:bg-emerald-950/20'
                              : 'border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-4 flex-wrap sm:flex-nowrap">
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <div
                                className={`w-8 h-8 rounded-full text-white font-black text-xs flex items-center justify-center shrink-0 shadow-xs ${
                                  isDone || isPickedUp
                                    ? 'bg-emerald-600'
                                    : row.isNextPickup
                                    ? 'bg-rose-600'
                                    : 'bg-blue-600'
                                }`}
                              >
                                {isDone || isPickedUp ? '✓' : `#${stop.stopOrder || index + 1}`}
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h5 className="font-bold text-slate-900 dark:text-white text-sm">
                                    {formatDisplayName(row.student.name)}
                                  </h5>

                                  {row.student.studentIdNumber && (
                                    <span className="text-[10px] font-bold font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                      ID: {row.student.studentIdNumber}
                                    </span>
                                  )}

                                  {row.isNextPickup && (
                                    <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-rose-600 text-white">
                                      Next Pickup
                                    </span>
                                  )}

                                  <span
                                    className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                                      row.statusTone === 'emerald'
                                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                        : row.statusTone === 'blue'
                                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                                        : row.statusTone === 'amber'
                                        ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    {row.statusLabel}
                                  </span>

                                  {row.etaMinutes != null && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                      Live ETA ~{row.etaMinutes} min
                                      {row.distanceKm != null ? ` (${row.distanceKm} km)` : ''}
                                    </span>
                                  )}
                                </div>

                                {/* Class start, expected pickup, and return drop-off schedule pills */}
                                <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] font-semibold">
                                  {row.student.classStartTime && (
                                    <span className="bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-100 dark:border-blue-800 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                                      <Clock className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                                      Class: {row.student.classStartTime}
                                    </span>
                                  )}
                                  {row.student.pickupTiming && (
                                    <span className="bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-100 dark:border-emerald-800 px-2 py-0.5 rounded-md">
                                      Pickup: {row.student.pickupTiming}
                                    </span>
                                  )}
                                  {row.student.dropoffTiming && (
                                    <span className="bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-100 dark:border-indigo-800 px-2 py-0.5 rounded-md">
                                      Return Drop-off: {row.student.dropoffTiming}
                                    </span>
                                  )}
                                </div>

                                {/* Addresses */}
                                <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-2 flex items-start gap-1.5">
                                  <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                                  <span>
                                    Pickup: {row.student.address}
                                    {row.student.area ? ` (${row.student.area})` : ''}
                                  </span>
                                </p>

                                {row.student.destination && (
                                  <p className="text-xs text-indigo-700 dark:text-indigo-300 font-medium mt-0.5 flex items-start gap-1.5">
                                    <Building className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0 mt-0.5" />
                                    <span>Drop-off: {row.student.destination}</span>
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleViewStopLocation(stop)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg text-xs font-bold transition shadow-2xs cursor-pointer"
                                title={`View ${row.student.name}'s Pickup Location on Map`}
                              >
                                <MapPin className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                                <span>Location</span>
                              </button>
                              {row.student.phone && (
                                <a
                                  href={`tel:${row.student.phone}`}
                                  className="p-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition shadow-xs"
                                  title={`Call ${row.student.name}`}
                                >
                                  <Phone className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          </div>

                          {/* Simplified Driver Pickup Control (Approaching only) + Automatic Drop-Off */}
                          {row.pickupStop?.status === 'dropped' && row.currentLeg === 'dropoff' && stop.status !== 'dropped' && (
                            <div
                              data-testid={`pickup-dropped-summary-${row.pickupStop.assignmentId}`}
                              className="px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-200"
                            >
                              <span className="inline-flex items-center gap-1.5 font-bold">
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                                Morning Leg: Dropped Off
                              </span>
                              {row.pickupStop.droppedAt && (
                                <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                                  Recorded: {new Date(row.pickupStop.droppedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              )}
                            </div>
                          )}

                          {stop.status === 'dropped' ? (
                            <div
                              data-testid={`stop-dropped-badge-${stop.assignmentId}`}
                              className="pt-2.5 border-t border-emerald-100 dark:border-emerald-900/60 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-200"
                            >
                              <span className="inline-flex items-center gap-1.5 font-bold">
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                                Dropped Off
                              </span>
                              {stop.droppedAt && (
                                <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                                  Recorded: {new Date(stop.droppedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              )}
                            </div>
                          ) : row.currentTrip.status !== 'completed' ? (
                            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                  {stop.autoDropoffUnavailableReason
                                    ? stop.autoDropoffUnavailableReason
                                    : 'Drop-off updates automatically at verified destination GPS.'}
                                </span>

                                <button
                                  type="button"
                                  data-testid={`approaching-btn-${stop.assignmentId}`}
                                  disabled={updatingAssignmentId !== null || isApproaching || isArrived || isPickedUp}
                                  onClick={() => handleUpdateStopStatus(stop.assignmentId)}
                                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition disabled:opacity-50 ${
                                    isApproaching
                                      ? 'bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 cursor-default'
                                      : 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer'
                                  }`}
                                >
                                  {isUpdating
                                    ? 'Updating...'
                                    : isApproaching
                                    ? 'Approaching Sent'
                                    : 'Approaching'}
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center text-slate-500 dark:text-slate-400 transition-colors duration-200">
            <Car className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">No assigned trips for {selectedDate}.</h3>
            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
              Accept incoming student ride requests above to build today’s assigned route.
            </p>
          </div>
        )}
      </div>

      {/* LIVE CONTINUOUS SHARED ROUTE MAP */}
      {activeTrip && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm transition-colors duration-200">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Compass className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                Shared Road Route & Van Position
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Showing {activeTrip.tripType === 'pickup' ? 'Morning Pickup' : 'Afternoon Drop-off'} ({activeTrip.timing}) • {activeTrip.stops?.length || 0} stop{(activeTrip.stops?.length || 0) === 1 ? '' : 's'}
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              {gpsState.status === 'active'
                ? 'Live GPS Active'
                : gpsState.status === 'paused'
                ? 'GPS Paused'
                : 'GPS Stopped'}
            </span>
          </div>

          <TransportationMap
            markers={mapMarkers}
            routePoints={activeTrip.sharedRoutePoints || []}
            routeInfo={activeTrip.routeInfo || null}
            routeUnavailableReason={activeTrip.routeUnavailableReason || null}
            showRouteLine={true}
            pickupLegendLabel="Student Stops"
            dropoffLegendLabel="University Drop-offs"
            className="h-[460px] w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 relative"
          />

          <div className="mt-4 p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-slate-900 border-2 border-emerald-400 inline-block" />
              <span>Your Van {gpsIsSharing ? `(${gpsState.status === 'paused' ? 'Paused' : 'Live'})` : '(Stopped)'}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-rose-600 inline-block" />
              <span>Next Pickup</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-blue-600 inline-block" />
              <span>Scheduled Stops</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-md bg-indigo-600 inline-block" />
              <span>Student Drop-offs</span>
            </div>
          </div>
        </div>
      )}

      {/* INTERACTIVE STUDENT PICKUP LOCATION MAP MODAL */}
      {selectedStudentLocation && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-5 bg-gradient-to-r from-slate-900 to-indigo-950 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center">
                  <MapPin className="w-5 h-5 text-rose-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    {formatDisplayName(selectedStudentLocation.studentName)}'s Pickup Location
                  </h3>
                  <p className="text-xs text-slate-300">
                    Exact student GPS coordinates on interactive map
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedStudentLocation(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Student Location Meta Info */}
              <div className="p-4 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedStudentLocation.isLocationConfirmed ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>Confirmed Doorstep Pin</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        <span>Approximate GPS Area</span>
                      </span>
                    )}

                    {selectedStudentLocation.classStartTime && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                        <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Class: {selectedStudentLocation.classStartTime}</span>
                      </span>
                    )}
                  </div>

                  <div className="font-bold text-slate-900 dark:text-white text-sm flex items-start gap-2">
                    <MapPin className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{selectedStudentLocation.address}</span>
                  </div>

                  {selectedStudentLocation.destinationAddress && (
                    <div className="text-slate-700 dark:text-slate-300 font-medium flex items-center gap-1.5">
                      <Building className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0" />
                      <span>Drop-Off: {selectedStudentLocation.destinationAddress}</span>
                    </div>
                  )}

                  {selectedStudentLocation.area && (
                    <div className="text-slate-500 dark:text-slate-400 font-medium">
                      Sector / Area: {selectedStudentLocation.area}
                    </div>
                  )}

                  {selectedStudentLocation.timing && (
                    <div className="text-blue-700 dark:text-blue-400 font-semibold">
                      {selectedStudentLocation.timing}
                    </div>
                  )}

                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Exact Coordinates: {selectedStudentLocation.lat.toFixed(6)}, {selectedStudentLocation.lng.toFixed(6)}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {selectedStudentLocation.phone && (
                    <a
                      href={`tel:${selectedStudentLocation.phone}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-xl font-bold transition"
                    >
                      <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Call</span>
                    </a>
                  )}
                  <a
                    href={`https://www.google.com/maps?q=${selectedStudentLocation.lat},${selectedStudentLocation.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded-xl font-bold transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Google Maps</span>
                  </a>
                </div>
              </div>

              {/* Interactive Map */}
              <div className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 shadow-sm">
                <TransportationMap
                  center={[selectedStudentLocation.lat, selectedStudentLocation.lng]}
                  zoom={15}
                  markers={[
                    {
                      id: 'student-pickup-point',
                      lat: selectedStudentLocation.lat,
                      lng: selectedStudentLocation.lng,
                      type: 'student',
                      title: selectedStudentLocation.studentName,
                      subtitle: selectedStudentLocation.address,
                      badge: 'Pickup Point',
                    },
                    ...(gpsIsSharing && effectiveCoords && effectiveCoords.lat !== 0 && effectiveCoords.lng !== 0
                      ? [
                          {
                            id: 'driver-live-van',
                            lat: effectiveCoords.lat,
                            lng: effectiveCoords.lng,
                            type: 'driver' as const,
                            title: 'Your Van',
                            badge: gpsState.status === 'paused' ? 'Paused' : 'Live GPS',
                            isSharing: true,
                          },
                        ]
                      : []),
                    ...(selectedStudentLocation.destinationLat &&
                    selectedStudentLocation.destinationLng &&
                    selectedStudentLocation.destinationLat !== 0 &&
                    selectedStudentLocation.destinationLng !== 0
                      ? [
                          {
                            id: 'student-destination-point',
                            lat: selectedStudentLocation.destinationLat,
                            lng: selectedStudentLocation.destinationLng,
                            type: 'campus' as const,
                            title: selectedStudentLocation.destinationAddress || 'Student Drop-off Destination',
                            badge: 'Drop-off',
                          },
                        ]
                      : []),
                  ]}
                  showRouteLine={true}
                  className="h-[340px] w-full relative"
                />

                <div className="absolute bottom-3 left-3 z-[400] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-800 dark:text-slate-200 shadow flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block animate-pulse" />
                  <span>Red Pin: Student Exact Pickup Location</span>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setSelectedStudentLocation(null)}
                className="px-4 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Close Map
              </button>

              {selectedStudentLocation.scheduleId && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={acceptingId !== null}
                    onClick={() => {
                      const sid = selectedStudentLocation.scheduleId!;
                      setSelectedStudentLocation(null);
                      handleAcceptRide(sid);
                    }}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition shadow-xs disabled:opacity-50 cursor-pointer"
                  >
                    {acceptingId === selectedStudentLocation.scheduleId ? 'Accepting...' : 'Accept Ride'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* LOCATION UNAVAILABLE WARNING DIALOG */}
      {locationErrorModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 text-left">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 flex items-center justify-center">
                <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Location Unavailable
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {locationErrorModal.studentName}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-700 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 leading-relaxed">
              {locationErrorModal.message}
            </p>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              This student has not yet geocoded or saved valid GPS coordinates for their pickup spot. Please contact the student directly or refer to their written street address.
            </p>

            <div className="flex items-center justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setLocationErrorModal(null)}
                className="px-4 py-2 bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition shadow cursor-pointer"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}
      {/* DRIVER VEHICLE DETAILS MODAL */}
      {showVehicleModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden text-left">
            <div className="p-5 bg-slate-900 dark:bg-slate-950 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center">
                  <Car className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold">
                    {vehicle ? 'Edit Vehicle Details' : 'Add Vehicle Details'}
                  </h3>
                  <p className="text-xs text-slate-300">
                    Saved directly to your authenticated driver profile
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowVehicleModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveVehicle} className="p-5 space-y-4">
              {vehicleError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 rounded-xl text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{vehicleError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Registration / Plate Number <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={vehicleForm.registrationNumber}
                  onChange={(e) =>
                    setVehicleForm((f) => ({ ...f, registrationNumber: e.target.value.toUpperCase() }))
                  }
                  placeholder="e.g. ICT-782"
                  data-testid="vehicle-input-plate"
                  className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowVehicleModal(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingVehicle}
                  data-testid="save-vehicle-btn"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {savingVehicle ? 'Saving...' : 'Save Vehicle Details'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
