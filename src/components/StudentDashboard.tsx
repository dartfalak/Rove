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

interface StudentDashboardProps {
  currentUser: User;
  onRefreshUser?: () => void;
  onLogout?: () => void;
}

const PICKUP_OPTIONS = ['8:00 AM', '11:00 AM', '2:00 PM'];
const DROPOFF_OPTIONS = ['11:00 AM', '2:00 PM', '3:00 PM', '5:00 PM'];

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  currentUser,
  onLogout,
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
  const [deleteConfirmRide, setDeleteConfirmRide] = useState<any | null>(null);
  const [deletingRideId, setDeletingRideId] = useState<number | null>(null);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const [deleteFeedback, setDeleteFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const deleteFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
          Authorization: `Bearer ${localStorage.getItem('rove_auth_token') || ''}`,
        },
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
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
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
        headers: { 'x-uniride-user': currentUser.uid },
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

  // 1-Click Ride Booking with strict location validation
  const handleSaveSchedule = async () => {
    if (saving) return;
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

    setSaving(true);
    setSaveSuccess(null);
    try {
      const res = await fetch('/api/student/request-ride', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
          Authorization: `Bearer ${localStorage.getItem('rove_auth_token') || ''}`,
        },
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
        throw new Error(data.error || 'Failed to book ride');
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
        headers: {
          'x-uniride-user': currentUser.uid,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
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
    try {
      const res = await fetch('/api/student/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify({
          fullName: profileForm.fullName,
          phone: profileForm.phone,
          studentIdNumber: profileForm.studentIdNumber,
          gender: profileForm.gender,
          homeAddress: profileForm.homeAddress,
          pickupArea: pickupArea,
          latitude: pickupLat,
          longitude: pickupLng,
        }),
      });

      if (res.ok) {
        setShowProfileModal(false);
        fetchSchedule(selectedDate);
      }
    } catch (err) {
      console.error('Failed to update profile:', err);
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
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-6 sm:p-8 shadow-xl border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <div className="flex items-center gap-3 flex-wrap mb-3">
            <img
              src="/rove-logo.webp"
              alt="Rove"
              className="h-9 sm:h-10 w-auto object-contain rounded-lg shrink-0"
            />
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-500/20 text-indigo-300 rounded-full text-xs font-semibold uppercase tracking-wider border border-indigo-500/30">
              <ShieldCheck className="w-4 h-4 text-indigo-400" />
              Student Transportation Dashboard
            </div>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Welcome, {formatDisplayName(currentUser.fullName)}
          </h1>
          <p className="text-slate-300 text-sm mt-1 flex flex-wrap items-center gap-3">
            <span>
              Student ID:{' '}
              <strong className="text-white font-mono">
                {studentProfile?.studentIdNumber || 'Not provided'}
              </strong>
            </span>
            {studentProfile?.gender && (
              <>
                <span>•</span>
                <span>
                  Gender:{' '}
                  <strong className="text-white capitalize">
                    {studentProfile.gender}
                  </strong>
                </span>
              </>
            )}
            {pickupArea && (
              <>
                <span>•</span>
                <span>
                  Area: <strong className="text-white">{pickupArea}</strong>
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-3 self-start md:self-center">
          <button
            onClick={() => setShowProfileModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-medium transition backdrop-blur-sm border border-white/10"
          >
            <Edit3 className="w-3.5 h-3.5 text-indigo-300" />
            Profile & Locations
          </button>
        </div>
      </div>

      {/* Main Grid: Left = Schedule & Request Rides, Right = Live Tracking & Driver Details */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* LEFT COLUMN: Request Rides & Schedule Pickups */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-blue-600" />
                  Request & Schedule Daily Ride
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select pickup location, destination, and preferred timings for the day.
                </p>
              </div>

              {/* Date Selector */}
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={selectedDate}
                  min={todayStr}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none text-slate-700 bg-slate-50"
                />
              </div>
            </div>

            {/* 1. SMART PICKUP LOCATION */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-rose-500" />
                  <span>1. Pickup Location</span>
                </label>

                {/* Accuracy Status Badge */}
                {!hasValidPickup && !pickupAddress ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                    <span>No location selected</span>
                  </span>
                ) : isLocationConfirmed ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Confirmed Doorstep Pin</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                    <span>Approximate GPS Area</span>
                  </span>
                )}
              </div>

              {/* Interactive Pickup Location Card */}
              <div className="w-full bg-white border border-slate-300 rounded-2xl p-4 shadow-xs hover:border-blue-500 transition-all">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div
                    onClick={() => setIsMapPickerOpen(true)}
                    className="flex items-start gap-3 min-w-0 flex-1 cursor-pointer group"
                    title="Click to view or adjust exact doorstep pin"
                  >
                    <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0 group-hover:bg-rose-100 group-hover:scale-105 transition shadow-2xs">
                      <MapPin className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm sm:text-base font-bold text-slate-900 truncate group-hover:text-blue-600 transition">
                        {pickupAddress || 'No pickup location selected'}
                      </div>
                      {hasValidPickup ? (
                        <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs font-mono text-slate-500">
                          <span className="bg-slate-100 px-2.5 py-0.5 rounded-md text-slate-700 font-semibold border border-slate-200">
                            {pickupLat.toFixed(5)}, {pickupLng.toFixed(5)}
                          </span>
                          {pickupArea && (
                            <span className="text-blue-700 font-semibold bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100 font-sans">
                              {pickupArea}
                            </span>
                          )}
                          {gpsAccuracy !== null && (
                            <span className="text-[11px] text-slate-500 font-sans">
                              (Device GPS: ±{gpsAccuracy}m)
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 mt-1">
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
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold transition shadow-2xs disabled:opacity-50 cursor-pointer"
                      title="Request fresh high-accuracy device GPS reading"
                    >
                      <Crosshair className={`w-3.5 h-3.5 text-blue-600 ${isLocatingQuick ? 'animate-spin' : ''}`} />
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

            {/* 2. SMART DESTINATION SYSTEM */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Building className="w-3.5 h-3.5 text-indigo-600" />
                  <span>2. University / Drop-Off Destination</span>
                </label>
                {destinationAddress ? (
                  isUsingRegularDest ? (
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                      Saved Regular University
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded-full border border-amber-200">
                      Custom Booking Destination
                    </span>
                  )
                ) : (
                  <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                    Not selected
                  </span>
                )}
              </div>

              <div className="w-full bg-white border border-slate-300 rounded-2xl p-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0 shadow-2xs">
                      <Building className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm sm:text-base font-bold text-slate-900 truncate">
                        {destinationAddress || 'No university / destination selected'}
                      </div>
                      {hasValidDestination ? (
                        <div className="text-xs text-slate-500 mt-1 font-mono">
                          Coordinates: {destinationLat.toFixed(5)}, {destinationLng.toFixed(5)}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 mt-1">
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
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold transition"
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
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 border border-slate-300 hover:border-indigo-300 rounded-xl text-xs font-bold transition shadow-2xs shrink-0 cursor-pointer"
                      title="Search or pin university / destination"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>{destinationAddress ? 'Change Destination' : 'Select University'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* 3. AUTOMATIC SCHEDULED PICKUP SYSTEM */}
            <div className="mb-6">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-600" />
                  <span>3. Class Start Time</span>
                </span>
                <span className="text-[11px] text-blue-600 font-semibold lowercase">
                  Asia/Karachi PKT
                </span>
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mb-4">
                {CLASS_START_TIMES.map((item) => {
                  const isSelected = selectedClassStartTime === item.time;
                  return (
                    <button
                      key={item.time}
                      type="button"
                      onClick={() => setSelectedClassStartTime(item.time)}
                      className={`p-3 rounded-xl border text-center transition flex flex-col items-center justify-center gap-1 ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70 text-blue-900 shadow-sm ring-2 ring-blue-500/20'
                          : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      <Clock className={`w-4 h-4 ${isSelected ? 'text-blue-600' : 'text-slate-400'}`} />
                      <span className="font-bold text-sm">{item.time}</span>
                      <span className="text-[10px] text-slate-500">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Intelligent Journey Estimation Card */}
              {scheduleCalc ? (
                <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-600 animate-pulse" />
                      <span className="text-xs font-bold uppercase tracking-wider text-blue-900">
                        Rove Smart Scheduling Engine
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                      Pickup = Class Start Time − 1 Hour
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
                    <div className="bg-white/80 backdrop-blur-xs p-2.5 rounded-xl border border-blue-100">
                      <div className="text-[10px] text-slate-500 font-semibold uppercase">Route Distance</div>
                      <div className="font-extrabold text-slate-900 text-sm mt-0.5">{scheduleCalc.distanceKm} km</div>
                      <div className="text-[10px] text-slate-400">Doorstep to Campus</div>
                    </div>

                    <div className="bg-white/80 backdrop-blur-xs p-2.5 rounded-xl border border-blue-100">
                      <div className="text-[10px] text-slate-500 font-semibold uppercase">Est. Transit Time</div>
                      <div className="font-extrabold text-slate-900 text-sm mt-0.5">{scheduleCalc.travelMinutes} mins</div>
                      <div className="text-[10px] text-slate-400">Estimated travel</div>
                    </div>

                    <div className="bg-white/80 backdrop-blur-xs p-2.5 rounded-xl border border-blue-100">
                      <div className="text-[10px] text-slate-500 font-semibold uppercase">Class Start Time</div>
                      <div className="font-extrabold text-blue-700 text-sm mt-0.5">{selectedClassStartTime}</div>
                      <div className="text-[10px] text-blue-600 font-medium">Selected shift</div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-blue-200/60 flex items-center justify-between text-xs font-semibold text-blue-900">
                    <span>Scheduled Pickup Time (1 hr before class):</span>
                    <span
                      data-testid="calculated-pickup-time"
                      className="text-base font-extrabold text-blue-700 bg-white px-3 py-1 rounded-lg border border-blue-200 shadow-2xs"
                    >
                      {scheduleCalc.suggestedPickupTime}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs text-slate-600">
                  Select both your pickup location and drop-off destination above to calculate your estimated travel time and scheduled pickup time.
                </div>
              )}
            </div>

            {/* AFTERNOON RETURN DROPOFF TIMING */}
            <div className="mb-6">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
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
                      className={`p-3 rounded-xl border text-center transition flex flex-col items-center justify-center gap-1 ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-50/70 text-indigo-900 shadow-sm ring-2 ring-indigo-500/20'
                          : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      <Clock className={`w-4 h-4 ${isSelected ? 'text-indigo-600' : 'text-slate-400'}`} />
                      <span className="font-bold text-sm">{time}</span>
                      <span className="text-[10px] text-slate-500">From Campus</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 1-CLICK "BOOK MY RIDE" ACTION BUTTON */}
            <div className="pt-2">
              {bookingError && (
                <div className="mb-3 p-3.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold rounded-xl flex items-center gap-2 animate-in fade-in">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{bookingError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleSaveSchedule}
                disabled={saving}
                className="w-full py-4 px-4 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-extrabold rounded-2xl shadow-lg shadow-blue-500/25 transition-all flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer"
              >
                {saving ? (
                  <span className="inline-block animate-spin mr-2">⏳</span>
                ) : (
                  <Sparkles className="w-5 h-5 text-blue-200" />
                )}
                <span>
                  {scheduleCalc
                    ? `Book My Ride for ${selectedClassStartTime} Class (Pickup at ${scheduleCalc.suggestedPickupTime})`
                    : `Book My Ride for ${selectedClassStartTime} Class`}
                </span>
              </button>

              {saveSuccess && (
                <div className="mt-3 p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold rounded-xl flex items-center gap-2 animate-in fade-in">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{saveSuccess}</span>
                </div>
              )}
            </div>
          </div>

          {/* Student's Scheduled Rides List */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span>Your Booked Daily Rides</span>
              <span className="text-blue-600 font-mono">{recentRides.length} Total</span>
            </h3>

            {deleteFeedback && (
              <div
                data-testid="booking-delete-feedback"
                className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                  deleteFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {deleteFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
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
                    className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span>{ride.scheduleDate}</span>
                        <span className="bg-blue-50 text-blue-700 px-1.5 py-0.2 rounded text-[10px] font-bold">
                          {ride.pickupTiming} / {ride.dropoffTiming}
                        </span>
                        {ride.isCompleted && (
                          <span
                            data-testid={`ride-completed-badge-${ride.id}`}
                            className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase"
                          >
                            Completed
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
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
                          ? 'text-slate-300 cursor-not-allowed'
                          : 'text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer'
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
              <p className="text-xs text-slate-400 italic">No previous rides scheduled yet.</p>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Uber-like Live Tracking & Driver Details */}
        <div className="lg:col-span-6 space-y-6">
          {/* ASSIGNED DRIVER & VEHICLE CARD */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
            <div className="flex items-center justify-between gap-2 flex-wrap mb-4">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Car className="w-5 h-5 text-emerald-600" />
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
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : activeTrip.pickupStatusCode === 'approaching_pickup' ||
                        activeTrip.pickupStatusCode === 'driver_approaching'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : activeTrip.pickupStatusCode === 'picking_up_other'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : isDriverSharing
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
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
                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 text-slate-600 rounded-full text-xs font-medium">
                  {pickupStatusLabel || 'Awaiting Driver Assignment'}
                </span>
              )}
            </div>

            {activeTrip ? (
              <div className="space-y-4">
                {/* Simplified Student-Facing Driver Info: Name and Number Plate ONLY + Call Driver */}
                <div
                  data-testid="student-driver-info-card"
                  className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 bg-slate-900 text-white rounded-full flex items-center justify-center font-bold text-lg shadow-sm shrink-0">
                        {(formatDisplayName(activeTrip.driver.name) || 'D').charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Assigned Driver
                        </div>
                        <div
                          data-testid="student-driver-name"
                          className="font-bold text-slate-900 text-base truncate"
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

                  <div className="pt-2 border-t border-slate-200/80">
                    <div className="p-2.5 bg-white border border-slate-200 rounded-xl">
                      <span className="text-[10px] text-slate-400 block font-semibold uppercase tracking-wider">
                        Vehicle Number Plate
                      </span>
                      <strong
                        data-testid="student-driver-plate"
                        className="text-xs text-slate-800 block font-mono truncate mt-0.5"
                      >
                        {activeTrip.vehicle?.regNumber?.trim() || 'Not provided'}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Real-Time Pickup & Drop-Off Progress Card */}
                {isDriverSharing && activeTrip.liveTracking && activeTrip.pickupStatusCode !== 'dropped_off' ? (
                  <div className="p-4 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow shrink-0">
                        <Navigation className="w-5 h-5 animate-pulse" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-emerald-900">
                          {activeTrip.pickupStatusLabel || 'Driver Live On Road'}
                        </div>
                        <div className="text-xs text-emerald-700">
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
                      <div className="text-xl font-black text-emerald-800">
                        {activeTrip.pickupStatusCode === 'arrived_at_pickup'
                          ? 'Arrived'
                          : activeTrip.liveTracking.etaMinutes != null
                          ? `~${activeTrip.liveTracking.etaMinutes} mins`
                          : 'ETA unavailable'}
                      </div>
                      {activeTrip.liveTracking.distanceKm != null && (
                        <div className="text-[11px] text-emerald-600 font-medium">
                          {activeTrip.liveTracking.distanceKm} km by road
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-start justify-between gap-3 text-xs text-slate-700">
                    <div className="flex items-start gap-3">
                      {activeTrip.pickupStatusCode === 'dropped_off' || activeTrip.pickupStatusCode === 'completed' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <strong className="font-bold block text-slate-900">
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
                        <p className="mt-0.5 text-slate-600">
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
                          <div className="text-sm font-extrabold text-slate-800">{activeTrip.scheduledPickupTime}</div>
                        </div>
                      )}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                <Car className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-700">No driver assigned yet for {selectedDate}.</p>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  No live van location or ETA is available until a driver accepts your ride and starts sharing GPS.
                </p>
              </div>
            )}
          </div>

          {/* INTERACTIVE LIVE TRACKING MAP */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Navigation className="w-4 h-4 text-blue-600" />
                Live Transportation Route Map
              </h3>
              <span className="text-xs text-slate-500">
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
              className="h-96 w-full rounded-xl overflow-hidden border border-slate-200 relative"
            />
          </div>
        </div>
      </div>

      {/* EDIT PROFILE MODAL */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <UserIcon className="w-5 h-5 text-blue-600" />
                Edit Student Profile & Pickup Location
              </h3>
              <button
                onClick={() => setShowProfileModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4 pt-4">
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 flex items-center justify-between">
                <span className="font-bold uppercase text-slate-500">Account Email</span>
                <span className="font-mono text-slate-800 lowercase">{formatDisplayEmail(currentUser.email)}</span>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={profileForm.fullName}
                  onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Student ID</label>
                  <input
                    type="text"
                    required
                    value={profileForm.studentIdNumber}
                    onChange={(e) => setProfileForm({ ...profileForm, studentIdNumber: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Gender</label>
                  <select
                    value={profileForm.gender}
                    onChange={(e) => setProfileForm({ ...profileForm, gender: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase text-slate-600 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={profileForm.phone}
                  onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                  placeholder="Phone number"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold uppercase text-slate-600">Home Pickup Address</label>
                  <button
                    type="button"
                    onClick={() => {
                      setShowProfileModal(false);
                      setIsMapPickerOpen(true);
                    }}
                    className="text-xs font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer"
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
                  className="px-4 py-2 border border-slate-300 text-slate-700 text-sm font-semibold rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold rounded-lg shadow-sm"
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
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center">
                  <Building className="w-5 h-5 text-indigo-600" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Select University / Drop-Off Destination</h3>
                  <p className="text-xs text-slate-500">
                    Search your university or drop a pin directly on your campus drop-off gate
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsDestinationModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Saved Regular University Destination Quick Select */}
            {hasSavedRegularDest && (
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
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
                  className={`w-full p-3.5 rounded-xl border text-left transition flex items-start gap-3 ${
                    isUsingRegularDest
                      ? 'border-emerald-600 bg-emerald-50/70 text-emerald-950 ring-2 ring-emerald-500/20'
                      : 'border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/30 text-slate-800'
                  }`}
                >
                  <Building className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-xs sm:text-sm truncate">{savedRegDestAddress}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {savedRegDestLat.toFixed(5)}, {savedRegDestLng.toFixed(5)}
                    </div>
                  </div>
                  {isUsingRegularDest && <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
                </button>
              </div>
            )}

            {/* Pin Directly on Map Button */}
            <div className="p-3.5 bg-indigo-50/70 border border-indigo-200 rounded-2xl flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-indigo-950">Pin Exact University Gate on Map</div>
                <div className="text-[11px] text-indigo-700">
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
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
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
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3 flex-wrap">
              <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={destinationSaveAsDefault}
                  onChange={(e) => setDestinationSaveAsDefault(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 border-slate-300"
                />
                <span>Save as my regular university destination</span>
              </label>
              <button
                type="button"
                onClick={() => setIsDestinationModalOpen(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition"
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
              className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Delete Ride Booking?</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    This will permanently remove your booking for{' '}
                    <strong className="text-slate-800">{deleteConfirmRide.scheduleDate}</strong> ({deleteConfirmRide.pickupTiming} / {deleteConfirmRide.dropoffTiming}).
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
                <div className="font-semibold text-slate-900 truncate">
                  Pickup: {deleteConfirmRide.pickupAddress}
                </div>
                {deleteConfirmRide.destinationAddress && (
                  <div className="text-slate-500 truncate">
                    Destination: {deleteConfirmRide.destinationAddress}
                  </div>
                )}
              </div>

              {deleteModalError && (
                <div
                  data-testid="delete-modal-error"
                  className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{deleteModalError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={deletingRideId !== null}
                  onClick={() => {
                    setDeleteConfirmRide(null);
                    setDeleteModalError(null);
                  }}
                  data-testid="cancel-delete-booking-btn"
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50"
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
