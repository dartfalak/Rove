import React, { useState, useEffect, useRef } from 'react';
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
} from 'lucide-react';
import { User, StudentProfile, AssignedTrip } from '../types.ts';
import { TransportationMap, MapMarker, RouteInfo } from './TransportationMap.tsx';
import { LocationSearchInput, SelectedLocation } from './LocationSearchInput.tsx';
import { GoogleMapsLocationPickerModal } from './GoogleMapsLocationPickerModal.tsx';
import { isLocationInPakistan, PAKISTAN_LOCATION_ERROR_MSG } from '../utils/pakistanBoundary.ts';
import {
  CLASS_START_TIMES,
  POPULAR_CAMPUS_DESTINATIONS,
  calculateSmartPickupSchedule,
} from '../utils/rideScheduleHelper.ts';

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
  const [selectedPickupTiming, setSelectedPickupTiming] = useState<string>('8:00 AM');
  const [selectedDropoffTiming, setSelectedDropoffTiming] = useState<string>('3:00 PM');

  // Route points & metrics for Live Transportation Route Map
  const [routePoints, setRoutePoints] = useState<[number, number][]>([]);
  const [routeInfo, setRouteInfo] = useState<RouteInfo | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState<boolean>(false);
  const hasManuallySelectedLocationRef = useRef<boolean>(false);

  // Pickup Location & Precision
  const [pickupAddress, setPickupAddress] = useState<string>('');
  const [pickupArea, setPickupArea] = useState<string>('Islamabad');
  const [pickupLat, setPickupLat] = useState<number>(33.693);
  const [pickupLng, setPickupLng] = useState<number>(73.008);
  const [isLocationConfirmed, setIsLocationConfirmed] = useState<boolean>(false);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [isLocatingQuick, setIsLocatingQuick] = useState<boolean>(false);

  // Destination Location
  const [destinationAddress, setDestinationAddress] = useState<string>('Main University Campus Gate');
  const [destinationLat, setDestinationLat] = useState<number>(33.6844);
  const [destinationLng, setDestinationLng] = useState<number>(73.0479);
  const [isDestinationModalOpen, setIsDestinationModalOpen] = useState<boolean>(false);
  const [destinationSaveAsDefault, setDestinationSaveAsDefault] = useState<boolean>(true);

  const [assignedPickupTrip, setAssignedPickupTrip] = useState<AssignedTrip | null>(null);
  const [assignedDropoffTrip, setAssignedDropoffTrip] = useState<AssignedTrip | null>(null);
  const [recentRides, setRecentRides] = useState<any[]>([]);

  const [campusCoords, setCampusCoords] = useState<{ lat: number; lng: number }>({
    lat: 33.6844,
    lng: 73.0479,
  });

  const [isMapPickerOpen, setIsMapPickerOpen] = useState<boolean>(false);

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
        fetchDrivingRoute(lat, lng, destinationLat, destinationLng);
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

  // Fetch real road driving route between pickup and campus destination
  const fetchDrivingRoute = async (pLat: number, pLng: number, dLat: number, dLng: number) => {
    if (!isLocationInPakistan(pLat, pLng) || !isLocationInPakistan(dLat, dLng)) {
      return;
    }
    setIsLoadingRoute(true);
    try {
      const res = await fetch(
        `/api/routes/directions?originLat=${pLat}&originLng=${pLng}&destLat=${dLat}&destLng=${dLng}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.points && data.points.length > 0) {
          setRoutePoints(data.points);
          setRouteInfo({
            distanceKm: data.distanceKm,
            durationMinutes: data.durationMinutes,
            formattedDistance: data.formattedDistance,
            formattedDuration: data.formattedDuration,
            summary: data.summary,
          });
        }
      }
    } catch (err) {
      console.warn('Failed to load driving route directions:', err);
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
      fetchDrivingRoute(loc.latitude, loc.longitude, destinationLat, destinationLng);
    } catch (err: any) {
      console.error('Error confirming pickup location:', err);
      throw err;
    }
  };

  // Select destination (campus gate or building)
  const handleSelectDestination = async (dest: {
    address: string;
    lat: number;
    lng: number;
    saveAsDefault?: boolean;
  }) => {
    setDestinationAddress(dest.address);
    setDestinationLat(dest.lat);
    setDestinationLng(dest.lng);
    setIsDestinationModalOpen(false);

    try {
      await fetch('/api/student/update-destination', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify({
          destinationAddress: dest.address,
          destinationLat: dest.lat,
          destinationLng: dest.lng,
          saveAsDefault: dest.saveAsDefault ?? true,
          scheduleDate: selectedDate,
        }),
      });

      if (dest.saveAsDefault && studentProfile) {
        setStudentProfile({
          ...studentProfile,
          defaultDestinationAddress: dest.address,
          defaultDestinationLat: dest.lat,
          defaultDestinationLng: dest.lng,
        });
      }

      setSaveSuccess(`Destination updated to "${dest.address}".`);
      setTimeout(() => setSaveSuccess(null), 3000);
    } catch (err) {
      console.warn('Failed to update destination:', err);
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

        if (data.schedule) {
          setSelectedClassStartTime(data.schedule.classStartTime || '8:00 AM');
          setSelectedPickupTiming(data.schedule.pickupTiming);
          setSelectedDropoffTiming(data.schedule.dropoffTiming);

          // Respect manually selected coordinates in current session, else load from schedule/student
          if (!hasManuallySelectedLocationRef.current || !pickupAddress) {
            const chosenAddress = data.schedule.pickupAddress || data.student?.homeAddress || '';
            const chosenArea = data.schedule.pickupArea || data.student?.pickupArea || 'Islamabad';
            const chosenLat = data.schedule.pickupLat || data.student?.latitude || 33.693;
            const chosenLng = data.schedule.pickupLng || data.student?.longitude || 73.008;

            if (chosenAddress) setPickupAddress(chosenAddress);
            if (chosenArea) setPickupArea(chosenArea);
            if (isLocationInPakistan(chosenLat, chosenLng)) {
              setPickupLat(chosenLat);
              setPickupLng(chosenLng);
            }
            setIsLocationConfirmed(Boolean(data.schedule.isLocationConfirmed || data.student?.isLocationConfirmed));
          }

          if (data.schedule.destinationAddress) {
            setDestinationAddress(data.schedule.destinationAddress);
            setDestinationLat(data.schedule.destinationLat || 33.6844);
            setDestinationLng(data.schedule.destinationLng || 73.0479);
          }
        } else if (data.student) {
          if (!hasManuallySelectedLocationRef.current || !pickupAddress) {
            if (data.student.homeAddress) {
              setPickupAddress(data.student.homeAddress);
            }
            if (data.student.pickupArea) {
              setPickupArea(data.student.pickupArea);
            }
            if (isLocationInPakistan(data.student.latitude, data.student.longitude)) {
              setPickupLat(data.student.latitude);
              setPickupLng(data.student.longitude);
            }
            setIsLocationConfirmed(Boolean(data.student.isLocationConfirmed));
          }

          if (data.student.defaultDestinationAddress) {
            setDestinationAddress(data.student.defaultDestinationAddress);
            setDestinationLat(data.student.defaultDestinationLat || 33.6844);
            setDestinationLng(data.student.defaultDestinationLng || 73.0479);
          }
        }

        setAssignedPickupTrip(data.assignedPickupTrip);
        setAssignedDropoffTrip(data.assignedDropoffTrip);
        if (data.universityCampus) {
          setCampusCoords(data.universityCampus);
        }
      }
    } catch (err) {
      console.error('Failed to load student schedule:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSchedule(selectedDate);
    // Poll driver live tracking updates every 5 seconds
    const interval = setInterval(() => {
      fetchSchedule(selectedDate);
    }, 5000);
    return () => clearInterval(interval);
  }, [selectedDate, currentUser.uid]);

  // Dynamic Journey Schedule Calculation
  const scheduleCalc = calculateSmartPickupSchedule(
    pickupLat,
    pickupLng,
    destinationLat,
    destinationLng,
    selectedClassStartTime
  );

  // 1-Click Ride Booking with strict location validation
  const handleSaveSchedule = async () => {
    if (saving) return;
    setBookingError(null);

    // Validate location existence: either in state or saved in profile
    const effectiveLat = pickupLat || studentProfile?.latitude;
    const effectiveLng = pickupLng || studentProfile?.longitude;
    const effectiveAddress = pickupAddress?.trim() || studentProfile?.homeAddress?.trim() || (effectiveLat && effectiveLng ? `Pickup Location (${effectiveLat.toFixed(5)}, ${effectiveLng.toFixed(5)})` : '');

    if (!effectiveAddress || !effectiveLat || !effectiveLng) {
      setBookingError('Please select location');
      return;
    }

    if (!isLocationInPakistan(effectiveLat, effectiveLng)) {
      setBookingError(PAKISTAN_LOCATION_ERROR_MSG);
      return;
    }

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
          pickupTiming: scheduleCalc.suggestedPickupTime,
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
          saveAsDefaultDestination: true,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to book ride');
      }

      setSaveSuccess(`Ride booked successfully for your ${selectedClassStartTime} class! Suggested pickup: ${scheduleCalc.suggestedPickupTime} (Arrival target: ${scheduleCalc.targetArrivalTime}).`);
      await fetchSchedule(selectedDate);
      fetchDrivingRoute(effectiveLat, effectiveLng, destinationLat, destinationLng);
      setTimeout(() => setSaveSuccess(null), 5000);
    } catch (err: any) {
      console.error('Failed to save schedule:', err);
      setBookingError(err.message || 'Failed to book ride');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelRide = async (scheduleId: number) => {
    if (!confirm('Are you sure you want to cancel this ride request?')) return;
    try {
      const res = await fetch(`/api/student/ride/${scheduleId}`, {
        method: 'DELETE',
        headers: { 'x-uniride-user': currentUser.uid },
      });
      if (res.ok) {
        fetchSchedule(selectedDate);
      }
    } catch (err) {
      console.error('Cancel ride error:', err);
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

  // Determine active trip for live tracking
  const activeTrip = assignedPickupTrip || assignedDropoffTrip;
  const isDriverSharing = Boolean(activeTrip?.liveTracking?.isSharing);

  // Map markers for live tracking
  const mapMarkers: MapMarker[] = [
    {
      id: 'student-pickup',
      lat: pickupLat,
      lng: pickupLng,
      type: 'student',
      title: `Pickup: ${currentUser.fullName}`,
      subtitle: pickupAddress || pickupArea,
      badge: selectedPickupTiming,
    },
    {
      id: 'destination',
      lat: destinationLat,
      lng: destinationLng,
      type: 'campus',
      title: 'Destination',
      subtitle: destinationAddress,
      badge: 'Drop-off Hub',
    },
  ];

  if (activeTrip?.liveTracking && isDriverSharing) {
    mapMarkers.push({
      id: 'driver-car',
      lat: activeTrip.liveTracking.latitude,
      lng: activeTrip.liveTracking.longitude,
      type: 'driver',
      title: `Driver: ${activeTrip.driver.name}`,
      subtitle: 'University Transport Van',
      badge: `${activeTrip.liveTracking.etaMinutes || 12} min ETA`,
      isSharing: true,
      heading: activeTrip.liveTracking.heading,
    });
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-12">
      {/* Top Banner / Student Identity */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-6 sm:p-8 shadow-xl border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-indigo-500/20 text-indigo-300 rounded-full text-xs font-semibold uppercase tracking-wider mb-3 border border-indigo-500/30">
            <ShieldCheck className="w-4 h-4 text-indigo-400" />
            Student Transportation Dashboard
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Welcome, {currentUser.fullName}
          </h1>
          <p className="text-slate-300 text-sm mt-1 flex flex-wrap items-center gap-3">
            <span>
              Student ID:{' '}
              <strong className="text-white font-mono">
                {studentProfile?.studentIdNumber || 'Registered'}
              </strong>
            </span>
            <span>•</span>
            <span>
              Gender:{' '}
              <strong className="text-white capitalize">
                {studentProfile?.gender || 'Female'}
              </strong>
            </span>
            <span>•</span>
            <span>
              Area: <strong className="text-white">{pickupArea}</strong>
            </span>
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
                {isLocationConfirmed ? (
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
                        {pickupAddress || 'No pickup location set'}
                      </div>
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
                  <span>2. Drop-Off Destination</span>
                </label>
                <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                  Auto-Selected Default
                </span>
              </div>

              <div className="w-full bg-white border border-slate-300 rounded-2xl p-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0 shadow-2xs">
                      <Building className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm sm:text-base font-bold text-slate-900 truncate">
                        {destinationAddress}
                      </div>
                      <div className="text-xs text-slate-500 mt-1 font-mono">
                        Coordinates: {destinationLat.toFixed(5)}, {destinationLng.toFixed(5)}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsDestinationModalOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 border border-slate-300 hover:border-indigo-300 rounded-xl text-xs font-bold transition shadow-2xs shrink-0 cursor-pointer"
                    title="Change to another campus gate, building, or address"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Change Destination</span>
                  </button>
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
              <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-2xl p-4 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-600 animate-pulse" />
                    <span className="text-xs font-bold uppercase tracking-wider text-blue-900">
                      Rove Smart Scheduling Engine
                    </span>
                  </div>

                  {scheduleCalc.trafficMultiplier > 1.0 && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                      <span>Morning Rush Factor (+25% buffer)</span>
                    </span>
                  )}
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
                    <div className="text-[10px] text-slate-400">Traffic-adjusted</div>
                  </div>

                  <div className="bg-white/80 backdrop-blur-xs p-2.5 rounded-xl border border-blue-100">
                    <div className="text-[10px] text-slate-500 font-semibold uppercase">Campus Arrival</div>
                    <div className="font-extrabold text-blue-700 text-sm mt-0.5">{scheduleCalc.targetArrivalTime}</div>
                    <div className="text-[10px] text-blue-600 font-medium">15m before class</div>
                  </div>
                </div>

                <div className="pt-2 border-t border-blue-200/60 flex items-center justify-between text-xs font-semibold text-blue-900">
                  <span>Calculated Suggested Pickup Time:</span>
                  <span className="text-base font-extrabold text-blue-700 bg-white px-3 py-1 rounded-lg border border-blue-200 shadow-2xs">
                    {scheduleCalc.suggestedPickupTime}
                  </span>
                </div>
              </div>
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
                  Book My Ride for {selectedClassStartTime} Class (Pickup at {scheduleCalc.suggestedPickupTime})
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

            {recentRides.length > 0 ? (
              <div className="space-y-2.5 max-h-56 overflow-y-auto">
                {recentRides.map((ride) => (
                  <div
                    key={ride.id}
                    className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-900 flex items-center gap-2">
                        <span>{ride.scheduleDate}</span>
                        <span className="bg-blue-50 text-blue-700 px-1.5 py-0.2 rounded text-[10px] font-bold">
                          {ride.pickupTiming} / {ride.dropoffTiming}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-xs mt-0.5">
                        {ride.pickupAddress} → {ride.destinationAddress || 'Campus Gate'}
                      </div>
                    </div>

                    <button
                      onClick={() => handleCancelRide(ride.id)}
                      className="text-slate-400 hover:text-rose-600 p-1.5 transition"
                      title="Cancel Ride"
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
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Car className="w-5 h-5 text-emerald-600" />
                Assigned Van & Driver
              </h2>

              {isDriverSharing ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-xs font-bold">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                  Driver Live On Road
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 text-slate-600 rounded-full text-xs font-medium">
                  {activeTrip ? 'Assigned & Scheduled' : 'Awaiting Assignment'}
                </span>
              )}
            </div>

            {activeTrip ? (
              <div className="space-y-4">
                {/* Driver & Van details */}
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 bg-slate-900 text-white rounded-full flex items-center justify-center font-bold text-lg shadow-sm">
                      {activeTrip.driver.name.charAt(0)}
                    </div>
                    <div>
                      <div className="font-bold text-slate-900 text-base">{activeTrip.driver.name}</div>
                      <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                        <span>License: {activeTrip.driver.license}</span>
                        <span>•</span>
                        <span className="text-blue-600 font-semibold">Stop #{activeTrip.stopOrder}</span>
                      </div>
                    </div>
                  </div>

                  <a
                    href={`tel:${activeTrip.driver.phone}`}
                    className="inline-flex items-center gap-2 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition shadow-sm"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    Call Driver
                  </a>
                </div>

                {/* Vehicle Specs */}
                {activeTrip.vehicle && (
                  <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="p-2.5 bg-white border border-slate-200 rounded-xl">
                      <span className="text-[10px] text-slate-400 block font-medium">Service</span>
                      <strong className="text-xs text-slate-800 block truncate">University Shuttle</strong>
                    </div>
                    <div className="p-2.5 bg-white border border-slate-200 rounded-xl">
                      <span className="text-[10px] text-slate-400 block font-medium">Van Color</span>
                      <strong className="text-xs text-slate-800 block">{activeTrip.vehicle.color || 'White'}</strong>
                    </div>
                  </div>
                )}

                {/* Real-Time ETA Card (When Sharing) */}
                {isDriverSharing && activeTrip.liveTracking ? (
                  <div className="p-4 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 rounded-xl flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow">
                        <Navigation className="w-5 h-5 animate-pulse" />
                      </div>
                      <div>
                        <div className="text-xs font-bold text-emerald-900">Driver En Route</div>
                        <div className="text-xs text-emerald-700">
                          {activeTrip.liveTracking.lastAddress || 'Heading toward your pickup stop'}
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-xl font-black text-emerald-800">
                        ~{activeTrip.liveTracking.etaMinutes || 12} mins
                      </div>
                      <div className="text-[11px] text-emerald-600 font-medium">
                        {activeTrip.liveTracking.distanceKm || 3.2} km away
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl flex items-start gap-3 text-xs text-amber-800">
                    <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="font-bold block text-amber-900">Live GPS tracking standby</strong>
                      Your assigned driver has this trip scheduled for {activeTrip.timing}. Real-time GPS location will appear live on the map as soon as your driver starts the trip.
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                <Car className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-700">No driver assigned yet for {selectedDate}.</p>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  Click "Confirm & Request Daily Ride" to request transportation and be assigned to an available van.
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
                {isDriverSharing ? 'Driver Live On Road' : 'Live GPS Sync'}
              </span>
            </div>

            <TransportationMap
              markers={mapMarkers}
              routePoints={routePoints}
              routeInfo={routeInfo}
              showRouteLine={true}
              isActiveRide={Boolean(
                activeTrip ||
                (recentRides && recentRides.some((r) => r.scheduleDate === selectedDate && r.status !== 'cancelled'))
              )}
              emptyMessage={`No active ride scheduled for ${selectedDate}. Book your daily ride above to view your confirmed pickup location, driving route to campus, and real-time assigned driver tracking.`}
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

      {/* GOOGLE MAPS PRECISE LOCATION PICKER MODAL */}
      <GoogleMapsLocationPickerModal
        isOpen={isMapPickerOpen}
        onClose={() => setIsMapPickerOpen(false)}
        initialLat={pickupLat}
        initialLng={pickupLng}
        initialAddress={pickupAddress}
        initialArea={pickupArea}
        onConfirmLocation={handleConfirmExactPickupLocation}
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
                  <h3 className="text-base font-bold text-slate-900">Select Campus Destination</h3>
                  <p className="text-xs text-slate-500">Pick a popular campus gate or search any university building</p>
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

            {/* Popular Campus Gates 1-Click Options */}
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                Popular Campus Gates & Hubs
              </label>
              <div className="space-y-2">
                {POPULAR_CAMPUS_DESTINATIONS.map((dest) => {
                  const isSelected = destinationAddress === dest.name;
                  return (
                    <button
                      key={dest.id}
                      type="button"
                      onClick={() =>
                        handleSelectDestination({
                          address: dest.name,
                          lat: dest.lat,
                          lng: dest.lng,
                          saveAsDefault: destinationSaveAsDefault,
                        })
                      }
                      className={`w-full p-3 rounded-xl border text-left transition flex items-start gap-3 ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950 ring-2 ring-indigo-500/20'
                          : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <Building className={`w-4 h-4 mt-0.5 shrink-0 ${isSelected ? 'text-indigo-600' : 'text-slate-400'}`} />
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-xs sm:text-sm truncate">{dest.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{dest.description}</div>
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Location Search */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                Or Search Specific University Building
              </label>
              <LocationSearchInput
                label=""
                placeholder="Type campus department, hall, or gate..."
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

            {/* Save as default toggle */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={destinationSaveAsDefault}
                  onChange={(e) => setDestinationSaveAsDefault(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 border-slate-300"
                />
                <span>Save as my default campus destination</span>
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
    </div>
  );
};
