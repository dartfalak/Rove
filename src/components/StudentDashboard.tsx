import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Clock,
  MapPin,
  Calendar,
  Phone,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Car,
  Navigation,
  Edit3,
  User as UserIcon,
  Sparkles,
  ArrowRight,
  Trash2,
  Building,
  Crosshair,
  Check,
  Search,
  X,
  RotateCcw,
} from 'lucide-react';
import { User, StudentProfile, AssignedTrip } from '../types.ts';
import { TransportationMap, MapMarker, RouteInfo } from './TransportationMap.tsx';
import { LocationSearchInput, SelectedLocation } from './LocationSearchInput.tsx';
import { GoogleMapsLocationPickerModal } from './GoogleMapsLocationPickerModal.tsx';
import { isLocationInPakistan, PAKISTAN_LOCATION_ERROR_MSG } from '../utils/pakistanBoundary.ts';
import {
  CLASS_START_TIMES,
  calculatePickupTimeOneHourBefore,
  calculateSmartPickupSchedule,
} from '../utils/rideScheduleHelper.ts';
import { useRealtimeSync } from '../utils/realtimeClient.ts';
import { formatDisplayEmail, formatDisplayName } from '../utils/formatters.ts';
import { getAuthHeaders } from '../utils/authHeaders.ts';

interface StudentDashboardProps {
  currentUser: User;
  onRefreshUser?: () => void;
  onLogout?: () => void;
  onNavigateHome?: () => void;
}

const PICKUP_OPTIONS = ['8:00 AM', '11:00 AM', '2:00 PM'];
const DROPOFF_OPTIONS = ['11:00 AM', '2:00 PM', '3:00 PM', '5:00 PM'];

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  currentUser,
  onLogout,
  onNavigateHome,
}) => {
  const todayStr = new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);

  const [studentProfile, setStudentProfile] = useState<StudentProfile | null>(null);
  const [selectedClassStartTime, setSelectedClassStartTime] = useState<string>('8:00 AM');
  const [selectedPickupTiming, setSelectedPickupTiming] = useState<string>(() =>
    calculatePickupTimeOneHourBefore('8:00 AM')
  );
  const [selectedDropoffTiming, setSelectedDropoffTiming] = useState<string>('3:00 PM');

  // Route points & metrics for Live Transportation Route Map
  const [routePoints, setRoutePoints] = useState<[number, number][]>([]);
  const [routeInfo, setRouteInfo] = useState<RouteInfo | null>(null);
  const [routeUnavailableReason, setRouteUnavailableReason] = useState<string | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState<boolean>(false);
  const hasManuallySelectedLocationRef = useRef<boolean>(false);

  // Pickup Location & Precision
  const [pickupAddress, setPickupAddress] = useState<string>('');
  const [pickupArea, setPickupArea] = useState<string>('');
  const [pickupLat, setPickupLat] = useState<number>(0);
  const [pickupLng, setPickupLng] = useState<number>(0);
  const [isLocationConfirmed, setIsLocationConfirmed] = useState<boolean>(false);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [isLocatingQuick, setIsLocatingQuick] = useState<boolean>(false);

  // Destination Location (pre-filled from saved regular university or schedule)
  const [destinationAddress, setDestinationAddress] = useState<string>('');
  const [destinationLat, setDestinationLat] = useState<number>(0);
  const [destinationLng, setDestinationLng] = useState<number>(0);
  const [isDestinationModalOpen, setIsDestinationModalOpen] = useState<boolean>(false);
  const [isDestMapPickerOpen, setIsDestMapPickerOpen] = useState<boolean>(false);
  const [destinationSaveAsDefault, setDestinationSaveAsDefault] = useState<boolean>(false);

  const [assignedPickupTrip, setAssignedPickupTrip] = useState<AssignedTrip | null>(null);
  const [assignedDropoffTrip, setAssignedDropoffTrip] = useState<AssignedTrip | null>(null);
  const [pickupStatusLabel, setPickupStatusLabel] = useState<string | null>(null);
  const [recentRides, setRecentRides] = useState<any[]>([]);
  const [currentScheduleForSelectedDate, setCurrentScheduleForSelectedDate] = useState<any | null>(null);
  const [deleteConfirmRide, setDeleteConfirmRide] = useState<any | null>(null);
  const [deletingRideId, setDeletingRideId] = useState<number | null>(null);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const [deleteFeedback, setDeleteFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const deleteFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bookingSubmitLockRef = useRef<boolean>(false);

  const [isMapPickerOpen, setIsMapPickerOpen] = useState<boolean>(false);

  useEffect(() => {
    return () => {
      if (deleteFeedbackTimerRef.current) clearTimeout(deleteFeedbackTimerRef.current);
      if (saveSuccessTimerRef.current) clearTimeout(saveSuccessTimerRef.current);
    };
  }, []);

  const showDeleteFeedback = (type: 'success' | 'error', message: string) => {
    if (deleteFeedbackTimerRef.current) {
      clearTimeout(deleteFeedbackTimerRef.current);
      deleteFeedbackTimerRef.current = null;
    }
    setDeleteFeedback({ type, message });
    if (type === 'success') {
      deleteFeedbackTimerRef.current = setTimeout(() => {
        setDeleteFeedback(null);
        deleteFeedbackTimerRef.current = null;
      }, 3000);
    }
  };

  // Quick Locate Me using Browser Geolocation API with high accuracy & fresh reading
  const handleQuickLocateMe = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser or device.');
      return;
    }

    setIsLocatingQuick(true);
    setBookingError(null);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Math.round(pos.coords.accuracy);

        // Validate that device GPS coordinate is inside Pakistan
        if (!isLocationInPakistan(lat, lng)) {
          setIsLocatingQuick(false);
          setBookingError(PAKISTAN_LOCATION_ERROR_MSG);
          alert(PAKISTAN_LOCATION_ERROR_MSG);
          return;
        }

        setPickupLat(lat);
        setPickupLng(lng);
        setGpsAccuracy(accuracy);
        hasManuallySelectedLocationRef.current = true;

        try {
          const res = await fetch(`/api/locations/reverse?lat=${lat}&lng=${lng}`);
          if (res.ok) {
            const data = await res.json();
            if (data.address) setPickupAddress(data.address);
            if (data.area) setPickupArea(data.area);
          }
        } catch (e) {
          console.warn('Reverse geocode error:', e);
        }

        setIsLocatingQuick(false);
        setSaveSuccess(`Fresh GPS reading locked (±${accuracy}m). Click "Choose on Map" to drag pin to your exact doorstep.`);
        setTimeout(() => setSaveSuccess(null), 5000);
        if (destinationLat !== 0 && destinationLng !== 0) {
          fetchDrivingRoute(lat, lng, destinationLat, destinationLng);
        }
      },
      (err) => {
        console.warn('GPS location error:', err);
        setIsLocatingQuick(false);
        if (err.code === err.PERMISSION_DENIED) {
          alert('Location access was denied. Please allow location permissions in your browser or select your location on the map.');
        } else {
          alert('Unable to acquire device GPS coordinates. Please click "Choose on Map" to place your pin.');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000,
      }
    );
  };

  // Fetch real road driving route between pickup and drop-off destination
  const fetchDrivingRoute = async (pLat: number, pLng: number, dLat: number, dLng: number) => {
    if (!isLocationInPakistan(pLat, pLng) || !isLocationInPakistan(dLat, dLng)) {
      setRoutePoints([]);
      setRouteInfo(null);
      return;
    }
    setIsLoadingRoute(true);
    try {
      const res = await fetch(
        `/api/routes/directions?originLat=${pLat}&originLng=${pLng}&destLat=${dLat}&destLng=${dLng}`
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.points && data.points.length >= 2) {
        setRoutePoints(data.points);
        setRouteInfo({
          distanceKm: data.distanceKm,
          durationMinutes: data.durationMinutes,
          formattedDistance: data.formattedDistance,
          formattedDuration: data.formattedDuration,
          summary: data.summary,
        });
        setRouteUnavailableReason(null);
      } else {
        setRoutePoints([]);
        setRouteInfo(null);
        setRouteUnavailableReason(data.error || 'Road routing data is currently unavailable.');
      }
    } catch (err) {
      console.warn('Failed to load driving route directions:', err);
      setRoutePoints([]);
      setRouteInfo(null);
      setRouteUnavailableReason('Road routing data is currently unavailable.');
    } finally {
      setIsLoadingRoute(false);
    }
  };

  // Confirm exact pickup location from Google Maps picker and persist to database
  const handleConfirmExactPickupLocation = async (loc: {
    address: string;
    area: string;
    latitude: number;
    longitude: number;
    saveAsDefault?: boolean;
  }) => {
    if (!isLocationInPakistan(loc.latitude, loc.longitude)) {
      setBookingError(PAKISTAN_LOCATION_ERROR_MSG);
      throw new Error(PAKISTAN_LOCATION_ERROR_MSG);
    }

    try {
      const res = await fetch('/api/student/update-pickup-location', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          address: loc.address,
          area: loc.area,
          latitude: loc.latitude,
          longitude: loc.longitude,
          scheduleDate: selectedDate,
          saveAsDefault: loc.saveAsDefault !== false,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to update pickup location');
      }

      setPickupAddress(loc.address);
      setPickupArea(loc.area);
      setPickupLat(loc.latitude);
      setPickupLng(loc.longitude);
      setIsLocationConfirmed(true);
      hasManuallySelectedLocationRef.current = true;
      setBookingError(null);

      if (studentProfile) {
        setStudentProfile({
          ...studentProfile,
          homeAddress: loc.address,
          pickupArea: loc.area,
          latitude: loc.latitude,
          longitude: loc.longitude,
          isLocationConfirmed: true,
        });
      }

      setSaveSuccess('Exact doorstep pickup location confirmed and saved to your profile!');
      setTimeout(() => setSaveSuccess(null), 4000);
      if (destinationLat !== 0 && destinationLng !== 0) {
        fetchDrivingRoute(loc.latitude, loc.longitude, destinationLat, destinationLng);
      }
    } catch (err: any) {
      console.error('Error confirming pickup location:', err);
      throw err;
    }
  };

  // Select destination (university campus or one-time drop-off)
  const handleSelectDestination = async (dest: {
    address: string;
    lat: number;
    lng: number;
    saveAsDefault?: boolean;
  }) => {
    if (!isLocationInPakistan(dest.lat, dest.lng)) {
      setBookingError(PAKISTAN_LOCATION_ERROR_MSG);
      throw new Error(PAKISTAN_LOCATION_ERROR_MSG);
    }

    setDestinationAddress(dest.address);
    setDestinationLat(dest.lat);
    setDestinationLng(dest.lng);
    setIsDestinationModalOpen(false);
    setBookingError(null);

    try {
      const res = await fetch('/api/student/update-destination', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          destinationAddress: dest.address,
          destinationLat: dest.lat,
          destinationLng: dest.lng,
          saveAsDefault: Boolean(dest.saveAsDefault),
          scheduleDate: selectedDate,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to save destination');
      }

      if (dest.saveAsDefault && studentProfile) {
        setStudentProfile({
          ...studentProfile,
          defaultDestinationAddress: dest.address,
          defaultDestinationLat: dest.lat,
          defaultDestinationLng: dest.lng,
        });
      }

      setSaveSuccess(
        dest.saveAsDefault
          ? `Regular university destination updated to "${dest.address}".`
          : `Drop-off for ${selectedDate} set to "${dest.address}" (your regular university remains unchanged).`
      );
      setTimeout(() => setSaveSuccess(null), 4000);
      await fetchSchedule(selectedDate);
    } catch (err: any) {
      console.warn('Failed to update destination:', err);
      setBookingError(err.message || 'Failed to update destination');
    }
  };

  const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState({
    fullName: currentUser.fullName,
    phone: currentUser.phone,
    studentIdNumber: '',
    gender: 'female',
    homeAddress: '',
  });

  // Fetch student schedule and assignments from backend
  const fetchSchedule = async (date: string) => {
    try {
      const res = await fetch(`/api/student/dashboard?date=${date}`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        setStudentProfile(data.student);
        if (data.student) {
          setProfileForm({
            fullName: currentUser.fullName,
            phone: currentUser.phone,
            studentIdNumber: data.student.studentIdNumber || '',
            gender: data.student.gender || 'female',
            homeAddress: data.student.homeAddress || '',
          });
        }

        if (data.allRides) {
          setRecentRides(data.allRides);
        }

        setPickupStatusLabel(data.pickupStatusLabel || null);
        setCurrentScheduleForSelectedDate(
          data.schedule && data.schedule.status !== 'cancelled' ? data.schedule : null
        );

        if (data.schedule) {
          setSelectedClassStartTime(data.schedule.classStartTime || '8:00 AM');
          setSelectedPickupTiming(data.schedule.pickupTiming);
          setSelectedDropoffTiming(data.schedule.dropoffTiming);

          // Respect manually selected coordinates in current session, else load from schedule/student
          if (!hasManuallySelectedLocationRef.current || !pickupAddress) {
            const chosenAddress = data.schedule.pickupAddress || data.student?.homeAddress || '';
            const chosenArea = data.schedule.pickupArea || data.student?.pickupArea || '';
            const chosenLat = data.schedule.pickupLat || data.student?.latitude || 0;
            const chosenLng = data.schedule.pickupLng || data.student?.longitude || 0;

            setPickupAddress(chosenAddress);
            setPickupArea(chosenArea);
            if (chosenLat !== 0 && chosenLng !== 0 && isLocationInPakistan(chosenLat, chosenLng)) {
              setPickupLat(chosenLat);
              setPickupLng(chosenLng);
            }
            setIsLocationConfirmed(Boolean(data.schedule.isLocationConfirmed || data.student?.isLocationConfirmed));
          }

          if (data.schedule.destinationAddress && data.schedule.destinationLat && data.schedule.destinationLng) {
            setDestinationAddress(data.schedule.destinationAddress);
            setDestinationLat(data.schedule.destinationLat);
            setDestinationLng(data.schedule.destinationLng);
          } else if (
            data.student?.defaultDestinationAddress &&
            data.student?.defaultDestinationLat &&
            data.student?.defaultDestinationLng
          ) {
            setDestinationAddress(data.student.defaultDestinationAddress);
            setDestinationLat(data.student.defaultDestinationLat);
            setDestinationLng(data.student.defaultDestinationLng);
          }
        } else if (data.student) {
          if (!hasManuallySelectedLocationRef.current || !pickupAddress) {
            if (data.student.homeAddress) {
              setPickupAddress(data.student.homeAddress);
            }
            if (data.student.pickupArea) {
              setPickupArea(data.student.pickupArea);
            }
            if (
              data.student.latitude &&
              data.student.longitude &&
              data.student.latitude !== 0 &&
              data.student.longitude !== 0 &&
              isLocationInPakistan(data.student.latitude, data.student.longitude)
            ) {
              setPickupLat(data.student.latitude);
              setPickupLng(data.student.longitude);
            }
            setIsLocationConfirmed(Boolean(data.student.isLocationConfirmed));
          }

          // When no booking exists for this date, pre-fill from saved regular university destination (or clear)
          if (
            data.student.defaultDestinationAddress &&
            data.student.defaultDestinationLat &&
            data.student.defaultDestinationLng &&
            data.student.defaultDestinationLat !== 0 &&
            data.student.defaultDestinationLng !== 0
          ) {
            setDestinationAddress(data.student.defaultDestinationAddress);
            setDestinationLat(data.student.defaultDestinationLat);
            setDestinationLng(data.student.defaultDestinationLng);
          } else {
            setDestinationAddress('');
            setDestinationLat(0);
            setDestinationLng(0);
          }
        }

        const pickupTrip: AssignedTrip | null = data.assignedPickupTrip || null;
        const dropoffTrip: AssignedTrip | null = data.assignedDropoffTrip || null;
        setAssignedPickupTrip(pickupTrip);
        setAssignedDropoffTrip(dropoffTrip);

        const nextActiveTrip = pickupTrip || dropoffTrip;
        if (nextActiveTrip) {
          if (nextActiveTrip.sharedRoutePoints && nextActiveTrip.sharedRoutePoints.length >= 2) {
            setRoutePoints(nextActiveTrip.sharedRoutePoints);
            setRouteInfo(nextActiveTrip.routeInfo || null);
            setRouteUnavailableReason(nextActiveTrip.routeUnavailableReason || null);
          } else {
            setRoutePoints([]);
            setRouteInfo(null);
            setRouteUnavailableReason(
              nextActiveTrip.routeUnavailableReason || 'Road routing data is currently unavailable.'
            );
          }
        }
      }
    } catch (err) {
      console.error('Failed to load student schedule:', err);
    } finally {
      setLoading(false);
    }
  };

  // Real-time WebSocket synchronization + 25s fallback poll
  useRealtimeSync(currentUser.uid, () => {
    fetchSchedule(selectedDate);
  });

  useEffect(() => {
    fetchSchedule(selectedDate);
    const interval = setInterval(() => {
      fetchSchedule(selectedDate);
    }, 25000);
    return () => clearInterval(interval);
  }, [selectedDate, currentUser.uid]);

  const hasValidPickup =
    pickupLat !== 0 &&
    pickupLng !== 0 &&
    isLocationInPakistan(pickupLat, pickupLng);
  const hasValidDestination =
    Boolean(destinationAddress.trim()) &&
    destinationLat !== 0 &&
    destinationLng !== 0 &&
    isLocationInPakistan(destinationLat, destinationLng);

  const savedRegDestAddress = studentProfile?.defaultDestinationAddress?.trim() || '';
  const savedRegDestLat = studentProfile?.defaultDestinationLat || 0;
  const savedRegDestLng = studentProfile?.defaultDestinationLng || 0;
  const hasSavedRegularDest = Boolean(
    savedRegDestAddress &&
    savedRegDestLat !== 0 &&
    savedRegDestLng !== 0 &&
    isLocationInPakistan(savedRegDestLat, savedRegDestLng)
  );
  const isUsingRegularDest =
    hasSavedRegularDest &&
    destinationAddress.trim() === savedRegDestAddress &&
    Math.abs(destinationLat - savedRegDestLat) < 0.0005 &&
    Math.abs(destinationLng - savedRegDestLng) < 0.0005;

  // Fetch student's personal point-to-point road route automatically when no shared trip route is assigned yet
  useEffect(() => {
    const activeTripNow = assignedPickupTrip || assignedDropoffTrip;
    if (activeTripNow) return;
    if (hasValidPickup && hasValidDestination) {
      fetchDrivingRoute(pickupLat, pickupLng, destinationLat, destinationLng);
    } else {
      setRoutePoints([]);
      setRouteInfo(null);
      setRouteUnavailableReason(null);
    }
  }, [assignedPickupTrip, assignedDropoffTrip, hasValidPickup, hasValidDestination, pickupLat, pickupLng, destinationLat, destinationLng]);

  // Active non-cancelled booking check for selectedDate
  const activeBookingForSelectedDate =
    (currentScheduleForSelectedDate &&
    currentScheduleForSelectedDate.scheduleDate === selectedDate &&
    currentScheduleForSelectedDate.status !== 'cancelled'
      ? currentScheduleForSelectedDate
      : null) ||
    recentRides.find((r) => r.scheduleDate === selectedDate && r.status !== 'cancelled') ||
    null;
  const isRideAlreadyBookedForDate = Boolean(activeBookingForSelectedDate);

  // Dynamic Journey Schedule Calculation (only computed when both pickup and destination are selected)
  const scheduleCalc =
    hasValidPickup && hasValidDestination
      ? calculateSmartPickupSchedule(
          pickupLat,
          pickupLng,
          destinationLat,
          destinationLng,
          selectedClassStartTime
        )
      : null;

  // 1-Click Ride Booking with strict location validation & duplicate-booking guard
  const handleSaveSchedule = async () => {
    if (saving || bookingSubmitLockRef.current || isRideAlreadyBookedForDate) return;
    setBookingError(null);

    // Validate pickup location existence: either in state or saved in profile
    const effectiveLat = pickupLat || (studentProfile?.latitude && studentProfile.latitude !== 0 ? studentProfile.latitude : 0);
    const effectiveLng = pickupLng || (studentProfile?.longitude && studentProfile.longitude !== 0 ? studentProfile.longitude : 0);
    const effectiveAddress =
      pickupAddress?.trim() ||
      studentProfile?.homeAddress?.trim() ||
      (effectiveLat && effectiveLng ? `Pickup Location (${effectiveLat.toFixed(5)}, ${effectiveLng.toFixed(5)})` : '');

    if (!effectiveAddress || !effectiveLat || !effectiveLng) {
      setBookingError('Please select location');
      return;
    }

    if (!isLocationInPakistan(effectiveLat, effectiveLng)) {
      setBookingError(PAKISTAN_LOCATION_ERROR_MSG);
      return;
    }

    if (!destinationAddress.trim() || !destinationLat || !destinationLng) {
      setBookingError('Please select destination location');
      return;
    }

    if (!isLocationInPakistan(destinationLat, destinationLng)) {
      setBookingError(PAKISTAN_LOCATION_ERROR_MSG);
      return;
    }

    const activeScheduleCalc = calculateSmartPickupSchedule(
      effectiveLat,
      effectiveLng,
      destinationLat,
      destinationLng,
      selectedClassStartTime
    );

    bookingSubmitLockRef.current = true;
    setSaving(true);
    setSaveSuccess(null);
    try {
      const res = await fetch('/api/student/request-ride', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          scheduleDate: selectedDate,
          classStartTime: selectedClassStartTime,
          pickupTiming: activeScheduleCalc.suggestedPickupTime,
          dropoffTiming: selectedDropoffTiming,
          pickupAddress: effectiveAddress,
          pickupArea,
          pickupLat: effectiveLat,
          pickupLng: effectiveLng,
          destinationAddress,
          destinationLat,
          destinationLng,
          isLocationConfirmed: isLocationConfirmed || Boolean(studentProfile?.isLocationConfirmed),
          saveAsDefaultPickup: true,
          saveAsDefaultDestination: !hasSavedRegularDest,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409) {
          await fetchSchedule(selectedDate);
        }
        throw new Error(data.error || 'Failed to book ride');
      }

      if (data.schedule) {
        setCurrentScheduleForSelectedDate(data.schedule);
        setRecentRides((prev) => {
          const filtered = prev.filter((r) => r.id !== data.schedule.id);
          return [data.schedule, ...filtered];
        });
      }

      const scheduledPickup =
        data.schedule?.pickupTiming || calculatePickupTimeOneHourBefore(selectedClassStartTime);
      setSaveSuccess(
        `Ride booked successfully for your ${selectedClassStartTime} class! Scheduled pickup: ${scheduledPickup} (1 hour before class).`
      );
      if (saveSuccessTimerRef.current) clearTimeout(saveSuccessTimerRef.current);
      saveSuccessTimerRef.current = setTimeout(() => {
        setSaveSuccess(null);
        saveSuccessTimerRef.current = null;
      }, 5000);
      await fetchSchedule(selectedDate);
      fetchDrivingRoute(effectiveLat, effectiveLng, destinationLat, destinationLng);
    } catch (err: any) {
      console.error('Failed to save schedule:', err);
      setBookingError(err.message || 'Failed to book ride');
    } finally {
      bookingSubmitLockRef.current = false;
      setSaving(false);
    }
  };

  const handleCancelRide = (ride: any) => {
    if (deleteFeedbackTimerRef.current) {
      clearTimeout(deleteFeedbackTimerRef.current);
      deleteFeedbackTimerRef.current = null;
    }
    setDeleteFeedback(null);
    setDeleteModalError(null);
    if (ride?.isCompleted) {
      showDeleteFeedback(
        'error',
        'Completed rides cannot be deleted so your ride history stays preserved.'
      );
      return;
    }
    setDeleteConfirmRide(ride);
  };

  const confirmDeleteRide = async () => {
    if (!deleteConfirmRide || deletingRideId !== null) return;
    const targetRide = deleteConfirmRide;
    setDeletingRideId(targetRide.id);
    setDeleteFeedback(null);
    setDeleteModalError(null);
    setBookingError(null);
    setSaveSuccess(null);
    try {
      const token =
        localStorage.getItem('rove_auth_token') ||
        localStorage.getItem('uniride_auth_token') ||
        '';
      const res = await fetch(`/api/student/ride/${targetRide.id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(token ? { Authorization: `Bearer ${token}` } : undefined),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = data.error || 'Unable to delete ride booking.';
        setDeleteModalError(errMsg);
        showDeleteFeedback('error', errMsg);
        return;
      }

      // Immediately update UI without requiring page refresh
      setRecentRides((prev) => prev.filter((r) => r.id !== targetRide.id));
      if (targetRide.scheduleDate === selectedDate) {
        setCurrentScheduleForSelectedDate(null);
        setAssignedPickupTrip(null);
        setAssignedDropoffTrip(null);
        setPickupStatusLabel(null);
        setRoutePoints([]);
        setRouteInfo(null);
        setRouteUnavailableReason(null);
      }
      setDeleteConfirmRide(null);
      setDeleteModalError(null);
      showDeleteFeedback(
        'success',
        data.message || 'Booking deleted successfully and removed from active schedules.'
      );
      await fetchSchedule(selectedDate);
    } catch (err) {
      console.error('Cancel ride error:', err);
      const errMsg = 'Network error while deleting booking. Please try again.';
      setDeleteModalError(errMsg);
      showDeleteFeedback('error', errMsg);
    } finally {
      setDeletingRideId(null);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    try {
      const res = await fetch('/api/student/profile', {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          fullName: profileForm.fullName,
          phone: profileForm.phone,
          studentIdNumber: profileForm.studentIdNumber.trim().toUpperCase(),
          gender: profileForm.gender,
          homeAddress: profileForm.homeAddress,
          pickupArea: pickupArea,
          latitude: pickupLat,
          longitude: pickupLng,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setProfileError(null);
        setShowProfileModal(false);
        fetchSchedule(selectedDate);
      } else {
        setProfileError(data.error || 'Failed to update profile.');
      }
    } catch (err: any) {
      console.error('Failed to update profile:', err);
      setProfileError(err?.message || 'Failed to update profile.');
    }
  };

  // Determine active trip for live tracking (prioritize active on_the_way leg, else pickup leg)
  const activeTrip =
    (assignedPickupTrip && assignedPickupTrip.status === 'on_the_way' ? assignedPickupTrip : null) ||
    (assignedDropoffTrip && assignedDropoffTrip.status === 'on_the_way' ? assignedDropoffTrip : null) ||
    (assignedPickupTrip && assignedPickupTrip.status !== 'completed' ? assignedPickupTrip : null) ||
    assignedPickupTrip ||
    assignedDropoffTrip;
  const isDriverSharing = Boolean(
    activeTrip?.liveTracking?.isSharing &&
    activeTrip.liveTracking.latitude !== 0 &&
    activeTrip.liveTracking.longitude !== 0
  );

  // Map markers for live tracking (Strictly Student's own Pickup + Drop-off + Genuine Live Assigned Driver Van)
  const mapMarkers: MapMarker[] = [];

  if (pickupLat !== 0 && pickupLng !== 0) {
    mapMarkers.push({
      id: 'student-pickup',
      lat: pickupLat,
      lng: pickupLng,
      type: 'student',
      title: 'Your Pickup Location',
      subtitle: pickupAddress || pickupArea,
      badge: scheduleCalc?.suggestedPickupTime || calculatePickupTimeOneHourBefore(selectedClassStartTime),
    });
  }

  if (destinationLat !== 0 && destinationLng !== 0 && destinationAddress) {
    mapMarkers.push({
      id: 'destination',
      lat: destinationLat,
      lng: destinationLng,
      type: 'campus',
      title: 'Your University / Drop-off',
      subtitle: destinationAddress,
      badge: 'Drop-off',
    });
  }

  if (isDriverSharing && activeTrip?.liveTracking) {
    const driverDisplayName = formatDisplayName(activeTrip.driver.name) || 'Not provided';
    const plateDisplay = activeTrip.vehicle?.regNumber?.trim();
    mapMarkers.push({
      id: 'driver-car',
      lat: activeTrip.liveTracking.latitude,
      lng: activeTrip.liveTracking.longitude,
      type: 'driver',
      title: `Driver: ${driverDisplayName}`,
      subtitle: plateDisplay ? `Number Plate: ${plateDisplay}` : 'Live Driver GPS',
      badge:
        activeTrip.liveTracking.etaMinutes != null
          ? `~${activeTrip.liveTracking.etaMinutes} min ETA`
          : 'Live GPS',
      isSharing: true,
      heading: activeTrip.liveTracking.heading,
    });
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-12">
      {/* Top Banner / Student Identity */}
      <div className="bg-gradient-to-r from-indigo-50 via-white to-blue-50 dark:from-slate-900 dark:via-indigo-950 dark:to-slate-900 text-slate-900 dark:text-white rounded-2xl p-6 sm:p-8 shadow-sm dark:shadow-xl border border-indigo-200/80 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-6 transition-colors duration-200">
        <div>
          <div className="flex items-center gap-3 flex-wrap mb-3">
            <button
              type="button"
              onClick={onNavigateHome}
              data-testid="student-banner-logo-btn"
              title="Go to Rove Home"
              aria-label="Go to Rove Home"
              className="inline-flex items-center cursor-pointer rounded-lg p-0.5 -m-0.5 hover:opacity-90 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
            >
              <img
                src="/rove-logo.webp"
                alt="Rove"
                className="h-9 sm:h-10 w-auto object-contain rounded-lg shrink-0 ring-1 ring-slate-900/10 dark:ring-white/10"
              />
            </button>
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-100 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-300 rounded-full text-xs font-semibold uppercase tracking-wider border border-indigo-200 dark:border-indigo-500/30">
              <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              Student Transportation Dashboard
            </div>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Welcome, {formatDisplayName(currentUser.fullName)}
          </h1>
          <p className="text-slate-600 dark:text-slate-300 text-sm mt-1 flex flex-wrap items-center gap-3">
            <span>
              Student ID:{' '}
              <strong className="text-slate-900 dark:text-white font-mono">
                {studentProfile?.studentIdNumber || 'Not provided'}
              </strong>
            </span>
            {studentProfile?.gender && (
              <>
                <span>•</span>
                <span>
                  Gender:{' '}
                  <strong className="text-slate-900 dark:text-white capitalize">
                    {studentProfile.gender}
                  </strong>
                </span>
              </>
            )}
            {pickupArea && (
              <>
                <span>•</span>
                <span>
                  Area: <strong className="text-slate-900 dark:text-white">{pickupArea}</strong>
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-3 self-start md:self-center">
          <button
            onClick={() => setShowProfileModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-indigo-50 text-slate-800 border border-slate-300 dark:bg-white/10 dark:hover:bg-white/20 dark:text-white rounded-xl text-xs font-medium transition backdrop-blur-sm dark:border-white/10 cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300" />
            Profile & Locations
          </button>
        </div>
      </div>

      {/* Main Grid: Left = Schedule & Request Rides, Right = Live Tracking & Driver Details */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* LEFT COLUMN: Request Rides & Schedule Pickups */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm transition-colors duration-200">
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-100 dark:border-slate-800 gap-3 flex-wrap">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  Request & Schedule Daily Ride
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Select pickup location, destination, and preferred timings for the day.
                </p>
              </div>

              {/* Date Selector */}
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={selectedDate}
                  min={todayStr}
                  onChange={(e) => {
                    setSelectedDate(e.target.value);
                    setCurrentScheduleForSelectedDate(null);
                  }}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800"
                />
              </div>
            </div>

            {/* PICKUP LOCATION */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                  <span>Pickup Location</span>
                </label>

                {/* Accuracy Status Badge */}
                {!hasValidPickup && !pickupAddress ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                    <span>No location selected</span>
                  </span>
                ) : isLocationConfirmed ? (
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
              </div>

              {/* Interactive Pickup Location Card */}
              <div className="w-full bg-white dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-2xl p-4 shadow-xs hover:border-blue-500 dark:hover:border-blue-500 transition-all">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div
                    onClick={() => setIsMapPickerOpen(true)}
                    className="flex items-start gap-3 min-w-0 flex-1 cursor-pointer group"
                    title="Click to view or adjust exact doorstep pin"
                  >
                    <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 group-hover:bg-rose-100 dark:group-hover:bg-rose-900/50 group-hover:scale-105 transition shadow-2xs">
                      <MapPin className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition">
                        {pickupAddress || 'No pickup location selected'}
                      </div>
                      {hasValidPickup ? (
                        <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs font-mono text-slate-500 dark:text-slate-400">
                          <span className="bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-md text-slate-700 dark:text-slate-300 font-semibold border border-slate-200 dark:border-slate-700">
                            {pickupLat.toFixed(5)}, {pickupLng.toFixed(5)}
                          </span>
                          {pickupArea && (
                            <span className="text-blue-700 dark:text-blue-300 font-semibold bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 rounded-md border border-blue-100 dark:border-blue-800/70 font-sans">
                              {pickupArea}
                            </span>
                          )}
                          {gpsAccuracy !== null && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                              (Device GPS: ±{gpsAccuracy}m)
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Click Locate Me or Choose on Map to set your pickup point.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Dual Action Controls: Quick Locate Me & Choose on Map */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleQuickLocateMe}
                      disabled={isLocatingQuick}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 active:bg-slate-300 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-bold transition shadow-2xs disabled:opacity-50 cursor-pointer"
                      title="Request fresh high-accuracy device GPS reading"
                    >
                      <Crosshair className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${isLocatingQuick ? 'animate-spin' : ''}`} />
                      <span>{isLocatingQuick ? 'Locating...' : 'Locate Me'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsMapPickerOpen(true)}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-xl text-xs sm:text-sm font-bold shadow-md hover:shadow-lg transition-all shrink-0 cursor-pointer"
                      title="Open interactive Google Map to place pin on exact house entrance"
                    >
                      <MapPin className="w-4 h-4 text-white" />
                      <span>Choose on Map</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* UNIVERSITY / DROP-OFF DESTINATION */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Building className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>University / Drop-Off Destination</span>
                </label>
                {destinationAddress ? (
                  isUsingRegularDest ? (
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                      Saved Regular University
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-0.5 rounded-full border border-amber-200 dark:border-amber-800">
                      Custom Booking Destination
                    </span>
                  )
                ) : (
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700">
                    Not selected
                  </span>
                )}
              </div>

              <div className="w-full bg-white dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-2xl p-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 shadow-2xs">
                      <Building className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                        {destinationAddress || 'No university / destination selected'}
                      </div>
                      {hasValidDestination ? (
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono">
                          Coordinates: {destinationLat.toFixed(5)}, {destinationLng.toFixed(5)}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Select your university campus or pin your exact drop-off point on the map.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {hasSavedRegularDest && !isUsingRegularDest && (
                      <button
                        type="button"
                        onClick={() =>
                          handleSelectDestination({
                            address: savedRegDestAddress,
                            lat: savedRegDestLat,
                            lng: savedRegDestLng,
                            saveAsDefault: false,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs font-bold transition cursor-pointer"
                        title="Revert to your saved regular university for this booking"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Use Regular</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setDestinationSaveAsDefault(!hasSavedRegularDest);
                        setIsDestinationModalOpen(true);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 hover:text-indigo-700 dark:hover:text-indigo-300 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 hover:border-indigo-300 dark:hover:border-indigo-700 rounded-xl text-xs font-bold transition shadow-2xs shrink-0 cursor-pointer"
                      title="Search or pin university / destination"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{destinationAddress ? 'Change Destination' : 'Select University'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* FIRST: CLASS START TIME */}
            <div className="mb-6" data-testid="section-class-start-time">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Class Start Time</span>
                </span>
                <span className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold lowercase">
                  Asia/Karachi PKT
                </span>
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {CLASS_START_TIMES.map((item) => {
                  const isSelected = selectedClassStartTime === item.time;
                  return (
                    <button
                      key={item.time}
                      type="button"
                      onClick={() => setSelectedClassStartTime(item.time)}
                      className={`p-3 rounded-xl border text-center transition flex flex-col items-center justify-center gap-1 cursor-pointer ${
                        isSelected
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-50/70 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200 shadow-sm ring-2 ring-blue-500/20'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Clock className={`w-4 h-4 ${isSelected ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}`} />
                      <span className="font-bold text-sm">{item.time}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SECOND: AFTERNOON RETURN DROP-OFF TIMING */}
            <div className="mb-6" data-testid="section-afternoon-dropoff-timing">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Afternoon Return Drop-Off Timing
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {DROPOFF_OPTIONS.map((time) => {
                  const isSelected = selectedDropoffTiming === time;
                  return (
                    <button
                      key={time}
                      type="button"
                      onClick={() => setSelectedDropoffTiming(time)}
                      className={`p-3 rounded-xl border text-center transition flex flex-col items-center justify-center gap-1 cursor-pointer ${
                        isSelected
                          ? 'border-indigo-600 dark:border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/60 text-indigo-900 dark:text-indigo-200 shadow-sm ring-2 ring-indigo-500/20'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Clock className={`w-4 h-4 ${isSelected ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'}`} />
                      <span className="font-bold text-sm">{time}</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">From Campus</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* THIRD: RIDE OVERVIEW */}
            <div className="mb-6" data-testid="section-smart-scheduling-engine">
              {scheduleCalc ? (
                <div className="bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-slate-800/90 dark:to-indigo-950/60 border border-blue-200 dark:border-slate-700 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-600 dark:bg-blue-400 animate-pulse" />
                      <span className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-200">
                        Ride Overview
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
                    <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xs p-2.5 rounded-xl border border-blue-100 dark:border-slate-700">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold uppercase">Route Distance</div>
                      <div className="font-extrabold text-slate-900 dark:text-white text-sm mt-0.5">{scheduleCalc.distanceKm} km</div>
                    </div>

                    <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xs p-2.5 rounded-xl border border-blue-100 dark:border-slate-700">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold uppercase">Est. Transit Time</div>
                      <div className="font-extrabold text-slate-900 dark:text-white text-sm mt-0.5">{scheduleCalc.travelMinutes} mins</div>
                    </div>

                    <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-xs p-2.5 rounded-xl border border-blue-100 dark:border-slate-700">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold uppercase">Class Start Time</div>
                      <div className="font-extrabold text-blue-700 dark:text-blue-400 text-sm mt-0.5">{selectedClassStartTime}</div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-500" />
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      Ride Overview
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Select both your pickup location and drop-off destination above to calculate your route distance and estimated travel time.
                  </p>
                </div>
              )}
            </div>

            {/* 1-CLICK "BOOK MY RIDE" ACTION BUTTON */}
            <div className="pt-2">
              {bookingError && (
                <div className="mb-3 p-3.5 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs font-bold rounded-xl flex items-center gap-2 animate-in fade-in">
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{bookingError}</span>
                </div>
              )}

              <button
                type="button"
                data-testid="book-ride-btn"
                onClick={handleSaveSchedule}
                disabled={saving || isRideAlreadyBookedForDate}
                className={`w-full py-4 px-4 font-extrabold rounded-2xl transition-all flex items-center justify-center gap-2.5 ${
                  isRideAlreadyBookedForDate
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700 cursor-not-allowed shadow-none'
                    : 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white shadow-lg shadow-blue-500/25 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer'
                }`}
              >
                {saving ? (
                  <span className="inline-block animate-spin mr-2">⏳</span>
                ) : isRideAlreadyBookedForDate ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Sparkles className="w-5 h-5 text-blue-200" />
                )}
                <span>
                  {isRideAlreadyBookedForDate
                    ? `Book My Ride — Already Booked (${
                        activeBookingForSelectedDate?.pickupTiming ||
                        scheduleCalc?.suggestedPickupTime ||
                        calculatePickupTimeOneHourBefore(selectedClassStartTime)
                      })`
                    : scheduleCalc
                    ? `Book My Ride for ${selectedClassStartTime} Class (Pickup at ${scheduleCalc.suggestedPickupTime})`
                    : `Book My Ride for ${selectedClassStartTime} Class`}
                </span>
              </button>

              {isRideAlreadyBookedForDate && (
                <p
                  data-testid="already-booked-hint"
                  className="mt-2 text-xs font-medium text-slate-500 dark:text-slate-400 text-center"
                >
                  You already have an active ride booking for {selectedDate}. Delete or cancel it below if you want to book a different time.
                </p>
              )}

              {saveSuccess && (
                <div className="mt-3 p-3.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold rounded-xl flex items-center gap-2 animate-in fade-in">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{saveSuccess}</span>
                </div>
              )}
            </div>
          </div>

          {/* Student's Scheduled Rides List */}
          <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 transition-colors duration-200">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>Your Booked Daily Rides</span>
              <span className="text-blue-600 dark:text-blue-400 font-mono">{recentRides.length} Total</span>
            </h3>

            {deleteFeedback && (
              <div
                data-testid="booking-delete-feedback"
                className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                  deleteFeedback.type === 'success'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                }`}
              >
                {deleteFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                )}
                <span>{deleteFeedback.message}</span>
              </div>
            )}

            {recentRides.length > 0 ? (
              <div className="space-y-2.5 max-h-56 overflow-y-auto" data-testid="booked-rides-list">
                {recentRides.map((ride) => (
                  <div
                    key={ride.id}
                    data-testid={`booked-ride-item-${ride.id}`}
                    className="p-3 bg-white dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                        <span>{ride.scheduleDate}</span>
                        <span className="bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-800 px-1.5 py-0.2 rounded text-[10px] font-bold">
                          {ride.pickupTiming} / {ride.dropoffTiming}
                        </span>
                        {ride.isCompleted && (
                          <span
                            data-testid={`ride-completed-badge-${ride.id}`}
                            className="bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase"
                          >
                            Completed
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {ride.pickupAddress}{ride.destinationAddress ? ` → ${ride.destinationAddress}` : ''}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCancelRide(ride)}
                      disabled={Boolean(ride.isCompleted) || deletingRideId === ride.id}
                      data-testid={`delete-booking-btn-${ride.id}`}
                      aria-label="Delete Booking"
                      className={`p-2 rounded-lg transition shrink-0 ${
                        ride.isCompleted
                          ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                          : 'text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer'
                      }`}
                      title={
                        ride.isCompleted
                          ? 'Completed rides cannot be deleted'
                          : 'Delete Booking'
                      }
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400 dark:text-slate-500 italic">No previous rides scheduled yet.</p>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Uber-like Live Tracking & Driver Details */}
        <div className="lg:col-span-6 space-y-6">
          {/* ASSIGNED DRIVER & VEHICLE CARD */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm transition-colors duration-200">
            <div className="flex items-center justify-between gap-2 flex-wrap mb-4">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Car className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                Assigned Driver & Live Status
              </h2>

              {activeTrip ? (
                <span
                  data-testid="student-pickup-status-badge"
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                    activeTrip.pickupStatusCode === 'completed' ||
                    activeTrip.pickupStatusCode === 'dropped_off' ||
                    activeTrip.pickupStatusCode === 'picked_up' ||
                    activeTrip.pickupStatusCode === 'ride_in_progress' ||
                    activeTrip.pickupStatusCode === 'arrived_at_pickup'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                      : activeTrip.pickupStatusCode === 'approaching_pickup' ||
                        activeTrip.pickupStatusCode === 'driver_approaching'
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                      : activeTrip.pickupStatusCode === 'picking_up_other'
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                      : isDriverSharing
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {isDriverSharing &&
                    activeTrip.pickupStatusCode !== 'completed' &&
                    activeTrip.pickupStatusCode !== 'dropped_off' && (
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                    )}
                  <span>{activeTrip.pickupStatusLabel || pickupStatusLabel || 'Driver Assigned'}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-full text-xs font-medium">
                  {pickupStatusLabel || 'Awaiting Driver Assignment'}
                </span>
              )}
            </div>

            {activeTrip ? (
              <div className="space-y-4">
                {/* Simplified Student-Facing Driver Info: Name and Number Plate ONLY + Call Driver */}
                <div
                  data-testid="student-driver-info-card"
                  className="p-4 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 bg-slate-900 dark:bg-slate-700 text-white rounded-full flex items-center justify-center font-bold text-lg shadow-sm shrink-0">
                        {(formatDisplayName(activeTrip.driver.name) || 'D').charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-400">
                          Assigned Driver
                        </div>
                        <div
                          data-testid="student-driver-name"
                          className="font-bold text-slate-900 dark:text-white text-base truncate"
                        >
                          {formatDisplayName(activeTrip.driver.name) || 'Not provided'}
                        </div>
                      </div>
                    </div>

                    {activeTrip.driver.phone?.trim() ? (
                      <a
                        href={`tel:${activeTrip.driver.phone.trim()}`}
                        data-testid="call-driver-link"
                        className="inline-flex items-center gap-2 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-sm shrink-0"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        Call Driver
                      </a>
                    ) : null}
                  </div>

                  <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700">
                    <div className="p-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl">
                      <span className="text-[10px] text-slate-400 dark:text-slate-400 block font-semibold uppercase tracking-wider">
                        Vehicle Number Plate
                      </span>
                      <strong
                        data-testid="student-driver-plate"
                        className="text-xs text-slate-800 dark:text-slate-200 block font-mono truncate mt-0.5"
                      >
                        {activeTrip.vehicle?.regNumber?.trim() || 'Not provided'}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Real-Time Pickup & Drop-Off Progress Card */}
                {isDriverSharing && activeTrip.liveTracking && activeTrip.pickupStatusCode !== 'dropped_off' ? (
                  <div className="p-4 bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/60 dark:to-teal-950/50 border border-emerald-200 dark:border-emerald-800 rounded-xl flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow shrink-0">
                        <Navigation className="w-5 h-5 animate-pulse" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                          {activeTrip.pickupStatusLabel || 'Driver Live On Road'}
                        </div>
                        <div className="text-xs text-emerald-700 dark:text-emerald-300">
                          {activeTrip.liveTracking.gpsStatus === 'paused'
                            ? 'Driver GPS signal paused temporarily (waiting for reconnect)...'
                            : activeTrip.pickupStatusCode === 'picking_up_other' && activeTrip.stopsAheadCount && activeTrip.stopsAheadCount > 0
                            ? `${activeTrip.stopsAheadCount} scheduled pickup${activeTrip.stopsAheadCount > 1 ? 's' : ''} ahead on route • Est. pickup: ${activeTrip.scheduledPickupTime || selectedPickupTiming}`
                            : activeTrip.pickupStatusCode === 'approaching_pickup' ||
                              activeTrip.pickupStatusCode === 'driver_approaching'
                            ? 'Your driver has marked approaching and is heading to your pickup.'
                            : activeTrip.pickupStatusCode === 'arrived_at_pickup'
                            ? 'Your assigned van has reached your pickup location.'
                            : activeTrip.pickupStatusCode === 'picked_up'
                            ? 'You are on board. Heading toward your destination.'
                            : activeTrip.pickupStatusCode === 'ride_in_progress'
                            ? 'On road toward your drop-off destination.'
                            : activeTrip.liveTracking.etaUnavailableReason
                            ? activeTrip.liveTracking.etaUnavailableReason
                            : 'Heading along the road route toward your pickup'}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xl font-black text-emerald-800 dark:text-emerald-300">
                        {activeTrip.pickupStatusCode === 'arrived_at_pickup'
                          ? 'Arrived'
                          : activeTrip.liveTracking.etaMinutes != null
                          ? `~${activeTrip.liveTracking.etaMinutes} mins`
                          : 'ETA unavailable'}
                      </div>
                      {activeTrip.liveTracking.distanceKm != null && (
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                          {activeTrip.liveTracking.distanceKm} km by road
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="p-4 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl flex items-start justify-between gap-3 text-xs text-slate-700 dark:text-slate-300">
                    <div className="flex items-start gap-3">
                      {activeTrip.pickupStatusCode === 'dropped_off' || activeTrip.pickupStatusCode === 'completed' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-5 h-5 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <strong className="font-bold block text-slate-900 dark:text-white">
                          {activeTrip.pickupStatusCode === 'dropped_off'
                            ? 'Dropped Off'
                            : activeTrip.pickupStatusCode === 'completed'
                            ? 'Trip Completed'
                            : activeTrip.pickupStatusCode === 'arrived_at_pickup'
                            ? 'Driver has arrived at your pickup'
                            : activeTrip.pickupStatusCode === 'picked_up'
                            ? 'Picked Up'
                            : activeTrip.pickupStatusCode === 'ride_in_progress'
                            ? 'Ride in Progress'
                            : activeTrip.pickupStatusCode === 'picking_up_other'
                            ? 'Driver is picking up another student'
                            : activeTrip.pickupStatusCode === 'approaching_pickup' ||
                              activeTrip.pickupStatusCode === 'driver_approaching'
                            ? 'Driver is Approaching'
                            : 'Driver Assigned • Live GPS offline'}
                        </strong>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                          {activeTrip.pickupStatusCode === 'dropped_off'
                            ? activeTrip.droppedAt
                              ? `You were automatically marked dropped off at your verified destination (${new Date(
                                  activeTrip.droppedAt
                                ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}).`
                              : 'You have been marked dropped off at your verified destination.'
                            : activeTrip.pickupStatusCode === 'completed'
                            ? `Your scheduled ${activeTrip.timing} ride has been marked completed.`
                            : activeTrip.pickupStatusCode === 'picking_up_other'
                            ? `Scheduled pickup: ${activeTrip.scheduledPickupTime || selectedPickupTiming}. Live ETA unavailable until driver GPS is active.`
                            : activeTrip.pickupStatusCode === 'arrived_at_pickup'
                            ? 'Please meet your driver at your confirmed pickup location.'
                            : activeTrip.pickupStatusCode === 'picked_up'
                            ? 'You are on board your assigned van.'
                            : activeTrip.pickupStatusCode === 'approaching_pickup' ||
                              activeTrip.pickupStatusCode === 'driver_approaching'
                            ? 'Your driver is approaching your pickup point. Please be ready.'
                            : `Scheduled pickup: ${activeTrip.scheduledPickupTime || selectedPickupTiming}. Live van marker and ETA will appear once your driver shares live GPS.`}
                        </p>
                      </div>
                    </div>
                    {activeTrip.scheduledPickupTime &&
                      activeTrip.pickupStatusCode !== 'completed' &&
                      activeTrip.pickupStatusCode !== 'dropped_off' && (
                        <div className="text-right shrink-0">
                          <div className="text-[10px] uppercase font-bold text-slate-400">Est. Pickup</div>
                          <div className="text-sm font-extrabold text-slate-800 dark:text-white">{activeTrip.scheduledPickupTime}</div>
                        </div>
                      )}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 text-center bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-dashed border-slate-200 dark:border-slate-700">
                <Car className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">No driver assigned yet for {selectedDate}.</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
                  No live van location or ETA is available until a driver accepts your ride and starts sharing GPS.
                </p>
              </div>
            )}
          </div>

          {/* INTERACTIVE LIVE TRACKING MAP */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-sm transition-colors duration-200">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Navigation className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Live Transportation Route Map
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {isDriverSharing
                  ? 'Live Driver GPS'
                  : isLoadingRoute
                  ? 'Calculating road route...'
                  : routePoints.length >= 2
                  ? 'Road Route Ready'
                  : 'Route Standby'}
              </span>
            </div>

            <TransportationMap
              markers={mapMarkers}
              routePoints={routePoints}
              routeInfo={routeInfo}
              routeUnavailableReason={routeUnavailableReason}
              showRouteLine={true}
              pickupLegendLabel="Your Pickup"
              dropoffLegendLabel="Your Drop-off"
              isActiveRide={Boolean(
                activeTrip ||
                (recentRides && recentRides.some((r) => r.scheduleDate === selectedDate && r.status !== 'cancelled')) ||
                (hasValidPickup && hasValidDestination)
              )}
              emptyMessage={`No active ride scheduled for ${selectedDate}. Select your pickup location and university destination above to preview the road route and track your assigned driver once live.`}
              className="h-96 w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 relative"
            />
          </div>
        </div>
      </div>

      {/* EDIT PROFILE MODAL */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <UserIcon className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                Edit Student Profile & Pickup Location
              </h3>
              <button
                onClick={() => setShowProfileModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4 pt-4">
              {profileError && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {profileError}
                </div>
              )}
              <div className="p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between">
                <span className="font-bold uppercase text-slate-500 dark:text-slate-400">Account Email</span>
                <span className="font-mono text-slate-800 dark:text-slate-200 lowercase">{formatDisplayEmail(currentUser.email)}</span>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={profileForm.fullName}
                  onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">Student ID</label>
                  <input
                    type="text"
                    required
                    value={profileForm.studentIdNumber}
                    onChange={(e) => setProfileForm({ ...profileForm, studentIdNumber: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">Gender</label>
                  <select
                    value={profileForm.gender}
                    onChange={(e) => setProfileForm({ ...profileForm, gender: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 dark:text-slate-400 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={profileForm.phone}
                  onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                  placeholder="Phone number"
                  className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold uppercase text-slate-600 dark:text-slate-400">Home Pickup Address</label>
                  <button
                    type="button"
                    onClick={() => {
                      setShowProfileModal(false);
                      setIsMapPickerOpen(true);
                    }}
                    className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 flex items-center gap-1 cursor-pointer"
                  >
                    <MapPin className="w-3 h-3 text-rose-500" />
                    <span>Pin on Google Maps</span>
                  </button>
                </div>
                <LocationSearchInput
                  initialValue={profileForm.homeAddress}
                  onSelect={(loc: SelectedLocation) => {
                    setProfileForm({ ...profileForm, homeAddress: loc.address });
                    setPickupAddress(loc.address);
                    setPickupArea(loc.area);
                    setPickupLat(loc.latitude);
                    setPickupLng(loc.longitude);
                  }}
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowProfileModal(false)}
                  className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-sm font-semibold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold rounded-lg shadow-sm cursor-pointer"
                >
                  Save Profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* GOOGLE MAPS PRECISE PICKUP LOCATION PICKER MODAL */}
      <GoogleMapsLocationPickerModal
        isOpen={isMapPickerOpen}
        onClose={() => setIsMapPickerOpen(false)}
        initialLat={pickupLat}
        initialLng={pickupLng}
        initialAddress={pickupAddress}
        initialArea={pickupArea}
        mode="pickup"
        onConfirmLocation={handleConfirmExactPickupLocation}
      />

      {/* GOOGLE MAPS UNIVERSITY / DESTINATION PIN PICKER MODAL */}
      <GoogleMapsLocationPickerModal
        isOpen={isDestMapPickerOpen}
        onClose={() => setIsDestMapPickerOpen(false)}
        initialLat={destinationLat || savedRegDestLat || 33.6844}
        initialLng={destinationLng || savedRegDestLng || 73.0479}
        initialAddress={destinationAddress || savedRegDestAddress}
        mode="destination"
        defaultSaveAsDefault={!hasSavedRegularDest}
        onConfirmLocation={async (loc) => {
          await handleSelectDestination({
            address: loc.address,
            lat: loc.latitude,
            lng: loc.longitude,
            saveAsDefault: loc.saveAsDefault,
          });
        }}
      />

      {/* SMART DESTINATION SELECTION MODAL */}
      {isDestinationModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <Building className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Select University / Drop-Off Destination</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Search your university or drop a pin directly on your campus drop-off gate
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsDestinationModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Saved Regular University Destination Quick Select */}
            {hasSavedRegularDest && (
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                  Your Saved Regular University
                </label>
                <button
                  type="button"
                  onClick={() =>
                    handleSelectDestination({
                      address: savedRegDestAddress,
                      lat: savedRegDestLat,
                      lng: savedRegDestLng,
                      saveAsDefault: false,
                    })
                  }
                  className={`w-full p-3.5 rounded-xl border text-left transition flex items-start gap-3 cursor-pointer ${
                    isUsingRegularDest
                      ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/50 text-emerald-950 dark:text-emerald-200 ring-2 ring-emerald-500/20'
                      : 'border-slate-200 dark:border-slate-700 hover:border-emerald-400 dark:hover:border-emerald-600 hover:bg-emerald-50/30 dark:hover:bg-emerald-950/30 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <Building className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-xs sm:text-sm truncate">{savedRegDestAddress}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {savedRegDestLat.toFixed(5)}, {savedRegDestLng.toFixed(5)}
                    </div>
                  </div>
                  {isUsingRegularDest && <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />}
                </button>
              </div>
            )}

            {/* Pin Directly on Map Button */}
            <div className="p-3.5 bg-indigo-50/70 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded-2xl flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-indigo-950 dark:text-indigo-200">Pin Exact University Gate on Map</div>
                <div className="text-[11px] text-indigo-700 dark:text-indigo-300">
                  Ideal if search suggestions don't show your exact entrance gate.
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsDestinationModalOpen(false);
                  setIsDestMapPickerOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs shrink-0 cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Pin on Map</span>
              </button>
            </div>

            {/* Custom Location Search */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                Search University, Campus Gate, or Address (Pakistan)
              </label>
              <LocationSearchInput
                label=""
                placeholder="e.g. Capital University of Science and Technology, NUST, FAST..."
                initialValue={destinationAddress}
                showCurrentLocationBtn={false}
                onSelect={(loc: SelectedLocation) => {
                  handleSelectDestination({
                    address: loc.address,
                    lat: loc.latitude,
                    lng: loc.longitude,
                    saveAsDefault: destinationSaveAsDefault,
                  });
                }}
              />
            </div>

            {/* Save as regular toggle */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
              <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-semibold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={destinationSaveAsDefault}
                  onChange={(e) => setDestinationSaveAsDefault(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 border-slate-300 dark:border-slate-600 dark:bg-slate-800"
                />
                <span>Save as my regular university destination</span>
              </label>
              <button
                type="button"
                onClick={() => setIsDestinationModalOpen(false)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold rounded-xl transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {/* DELETE BOOKING CONFIRMATION MODAL (Portaled to document.body above map/header layers) */}
      {deleteConfirmRide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            data-testid="delete-booking-confirm-modal"
            onClick={() => {
              if (deletingRideId === null) {
                setDeleteConfirmRide(null);
                setDeleteModalError(null);
              }
            }}
            className="fixed inset-0 z-[9999] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Delete Ride Booking?</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    This will permanently remove your booking for{' '}
                    <strong className="text-slate-800 dark:text-slate-200">{deleteConfirmRide.scheduleDate}</strong> ({deleteConfirmRide.pickupTiming} / {deleteConfirmRide.dropoffTiming}).
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                <div className="font-semibold text-slate-900 dark:text-white truncate">
                  Pickup: {deleteConfirmRide.pickupAddress}
                </div>
                {deleteConfirmRide.destinationAddress && (
                  <div className="text-slate-500 dark:text-slate-400 truncate">
                    Destination: {deleteConfirmRide.destinationAddress}
                  </div>
                )}
              </div>

              {deleteModalError && (
                <div
                  data-testid="delete-modal-error"
                  className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 rounded-xl text-xs font-semibold flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{deleteModalError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={deletingRideId !== null}
                  onClick={() => {
                    setDeleteConfirmRide(null);
                    setDeleteModalError(null);
                  }}
                  data-testid="cancel-delete-booking-btn"
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50"
                >
                  Keep Booking
                </button>
                <button
                  type="button"
                  disabled={deletingRideId !== null}
                  onClick={confirmDeleteRide}
                  data-testid="confirm-delete-booking-btn"
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {deletingRideId !== null ? 'Deleting...' : 'Delete Booking'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
