import React, { useState, useEffect, useRef } from 'react';
import {
  Car,
  Navigation,
  MapPin,
  Phone,
  Clock,
  Shield,
  Users,
  Compass,
  ArrowRight,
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
  Check,
} from 'lucide-react';
import { User, DriverTrip, Vehicle, DriverProfile } from '../types.ts';
import { TransportationMap, MapMarker } from './TransportationMap.tsx';
import { useRealtimeSync } from '../utils/realtimeClient.ts';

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

  const [isSharing, setIsSharing] = useState<boolean>(false);
  const [locationStatus, setLocationStatus] = useState<string>('Offline');
  const [acceptingId, setAcceptingId] = useState<number | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isLocatingGps, setIsLocatingGps] = useState<boolean>(false);
  const watchIdRef = useRef<number | null>(null);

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

  const [currentCoords, setCurrentCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [updatingTripId, setUpdatingTripId] = useState<number | null>(null);
  const [updatingAssignmentId, setUpdatingAssignmentId] = useState<number | null>(null);

  const stopGpsWatch = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  };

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

        if (data.liveLocation && data.liveLocation.isSharing && data.liveLocation.latitude !== 0 && data.liveLocation.longitude !== 0) {
          setIsSharing(true);
          setCurrentCoords({
            lat: data.liveLocation.latitude,
            lng: data.liveLocation.longitude,
          });
          setLocationStatus('Sharing Live GPS');
        } else {
          setIsSharing(false);
          setCurrentCoords(null);
          setLocationStatus('Standby / Stopped');
        }

        if (fetchedTrips.length > 0) {
          setSelectedTripId((prev) =>
            prev && fetchedTrips.some((t) => t.id === prev) ? prev : fetchedTrips[0].id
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

  useEffect(() => {
    return () => stopGpsWatch();
  }, []);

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

  // Toggle Live GPS Location Sharing using real device GPS only
  const handleToggleTracking = async () => {
    setActionError(null);
    if (isSharing) {
      stopGpsWatch();
      try {
        const res = await fetch('/api/driver/toggle-tracking', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-uniride-user': currentUser.uid,
          },
          body: JSON.stringify({
            isSharing: false,
            activeTripId: selectedTripId,
          }),
        });
        if (res.ok) {
          setIsSharing(false);
          setLocationStatus('Standby / Stopped');
          fetchDriverData(selectedDate);
        }
      } catch (err) {
        console.error('Failed to stop tracking:', err);
      }
      return;
    }

    if (!navigator.geolocation) {
      setActionError('Geolocation is not supported by your browser or device.');
      return;
    }

    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        try {
          const res = await fetch('/api/driver/toggle-tracking', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-uniride-user': currentUser.uid,
            },
            body: JSON.stringify({
              isSharing: true,
              activeTripId: selectedTripId,
              latitude: lat,
              longitude: lng,
              heading: pos.coords.heading ?? 0,
              speed: pos.coords.speed ?? 0,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setActionError(data.error || 'Failed to start live GPS sharing.');
            return;
          }

          setCurrentCoords({ lat, lng });
          setIsSharing(true);
          setLocationStatus('Sharing Live GPS');

          stopGpsWatch();
          watchIdRef.current = navigator.geolocation.watchPosition(
            async (watchPos) => {
              const wLat = Number(watchPos.coords.latitude.toFixed(6));
              const wLng = Number(watchPos.coords.longitude.toFixed(6));
              setCurrentCoords({ lat: wLat, lng: wLng });
              await fetch('/api/driver/location', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-uniride-user': currentUser.uid,
                },
                body: JSON.stringify({
                  latitude: wLat,
                  longitude: wLng,
                  heading: watchPos.coords.heading ?? 0,
                  speed: watchPos.coords.speed ?? 0,
                  isSharing: true,
                  lastAddress: 'Live GPS from driver device',
                }),
              }).catch(() => {});
            },
            () => {},
            { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
          );

          fetchDriverData(selectedDate);
        } catch (err) {
          console.error('Failed to start tracking:', err);
          setActionError('Failed to start live GPS sharing.');
        } finally {
          setIsLocatingGps(false);
        }
      },
      (err) => {
        setIsLocatingGps(false);
        setActionError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission denied. Allow device GPS access to share your live location.'
            : 'Unable to acquire device GPS coordinates. Please try again.'
        );
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );
  };

  // Real Device GPS Refresh
  const handleUseDeviceGps = () => {
    setActionError(null);
    if (!navigator.geolocation) {
      setActionError('Geolocation is not supported by your browser or device.');
      return;
    }
    setIsLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        try {
          const res = await fetch('/api/driver/location', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-uniride-user': currentUser.uid,
            },
            body: JSON.stringify({
              latitude: lat,
              longitude: lng,
              heading: pos.coords.heading ?? 0,
              speed: pos.coords.speed ?? 0,
              isSharing: true,
              lastAddress: 'Live GPS from driver device',
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setActionError(data.error || 'Failed to update device GPS coordinates.');
          } else {
            setCurrentCoords({ lat, lng });
            setIsSharing(true);
            setLocationStatus('Sharing Live GPS');
            setActionSuccess(`Live device GPS updated (${lat.toFixed(5)}, ${lng.toFixed(5)}).`);
            setTimeout(() => setActionSuccess(null), 3500);
            fetchDriverData(selectedDate);
          }
        } catch (err) {
          setActionError('Failed to send device GPS coordinates.');
        } finally {
          setIsLocatingGps(false);
        }
      },
      (err) => {
        setIsLocatingGps(false);
        setActionError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission denied. Please grant location permission in browser settings.'
            : 'Unable to acquire device GPS coordinates.'
        );
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
    );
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
          currentCoords
            ? { latitude: currentCoords.lat, longitude: currentCoords.lng, heading: 0, speed: 0 }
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

  const handleUpdateStopStatus = async (
    assignmentId: number,
    status: 'approaching' | 'picked_up' | 'dropped'
  ) => {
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
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || 'Unable to update stop status.');
        await fetchDriverData(selectedDate);
        setTimeout(() => setActionError(null), 5000);
      } else {
        const labelMap = {
          approaching: 'Driver approaching notification sent to student.',
          picked_up: 'Student marked picked up. Shared route & ETAs updated.',
          dropped: 'Student marked dropped off.',
        };
        setActionSuccess(labelMap[status]);
        await fetchDriverData(selectedDate);
        setTimeout(() => setActionSuccess(null), 4000);
      }
    } catch {
      setActionError('Network error updating stop status.');
    } finally {
      setUpdatingAssignmentId(null);
    }
  };

  const activeTrip = trips.find((t) => t.id === selectedTripId) || trips[0];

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

  if (isSharing && currentCoords && currentCoords.lat !== 0 && currentCoords.lng !== 0) {
    mapMarkers.push({
      id: 'driver-pos',
      lat: currentCoords.lat,
      lng: currentCoords.lng,
      type: 'driver',
      title: 'Your Van (Campus Shuttle)',
      subtitle: `${vehicle?.capacity || 14} Seats • Active`,
      badge: 'Live GPS',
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
          title: `Stop #${stop.stopOrder}: ${stop.student.name}`,
          subtitle: `${stop.student.address}${stop.student.area ? ` (${stop.student.area})` : ''}`,
          badge:
            stop.status === 'picked_up'
              ? 'Picked Up'
              : stop.status === 'dropped'
              ? 'Dropped'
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
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white rounded-2xl p-6 sm:p-8 shadow-xl border border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <div className="flex items-center gap-3 flex-wrap mb-3">
            <img
              src="/rove-logo.webp"
              alt="Rove"
              className="h-9 sm:h-10 w-auto object-contain rounded-lg shrink-0"
            />
            <span className="inline-flex items-center gap-2 px-3 py-1 bg-emerald-500/20 text-emerald-300 rounded-full text-xs font-semibold uppercase tracking-wider border border-emerald-500/30">
              Driver Transportation Terminal
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Driver {currentUser.fullName}
          </h1>

          <div className="text-slate-300 text-sm mt-2 flex flex-wrap items-center gap-4">
            <span className="flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-indigo-400" /> License:{' '}
              <strong className="text-white">{driverProfile?.licenseNumber || 'Active'}</strong>
            </span>
            <span>•</span>
            <span className="flex items-center gap-1.5">
              <Phone className="w-4 h-4 text-emerald-400" /> {driverProfile?.phone || currentUser.phone}
            </span>
          </div>
        </div>

        {/* GPS Control Box & Logout */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
          <div className="p-4 bg-slate-950/70 border border-slate-700/80 rounded-2xl flex flex-col gap-3 min-w-[280px]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">Live GPS Location Sharing</span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  isSharing
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isSharing ? 'bg-emerald-400 animate-ping' : 'bg-slate-500'
                  }`}
                />
                {locationStatus}
              </span>
            </div>

            <button
              onClick={handleToggleTracking}
              disabled={isLocatingGps}
              className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 shadow-md disabled:opacity-50 ${
                isSharing
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              {isSharing ? (
                <>
                  <Square className="w-4 h-4" /> Stop Live GPS Sharing
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" /> {isLocatingGps ? 'Acquiring Device GPS...' : 'Start Live GPS Sharing'}
                </>
              )}
            </button>

            {/* Real Device Geolocation Refresh */}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleUseDeviceGps}
                disabled={isLocatingGps}
                title="Acquire fresh coordinates from your device GPS"
                className="w-full py-1.5 px-2 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-lg text-[10px] font-bold transition flex items-center justify-center gap-1 disabled:opacity-50"
              >
                <Navigation className="w-3 h-3 text-emerald-400" />
                {isLocatingGps ? 'Reading Device GPS...' : 'Update Device GPS'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {actionSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold rounded-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          {actionSuccess}
        </div>
      )}

      {actionError && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold rounded-xl flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          {actionError}
        </div>
      )}

      {/* Date Bar & Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-3">
          <Calendar className="w-5 h-5 text-slate-500" />
          <span className="text-sm font-bold text-slate-800">Trip Schedule for:</span>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="px-3 py-1.5 text-xs font-bold border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 bg-slate-50 text-slate-800"
          />
        </div>

        <button
          onClick={() => {
            setRefreshing(true);
            fetchDriverData(selectedDate);
          }}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh Trips & Student Requests
        </button>
      </div>

      {/* INCOMING RIDE REQUESTS SECTION */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Inbox className="w-5 h-5 text-blue-600" />
              Incoming Student Ride Requests ({incomingRequests.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Students who booked transportation for {selectedDate}. Click "Accept Ride" to assign them to your van route.
            </p>
          </div>

          <span className="text-xs font-semibold px-2.5 py-1 bg-blue-50 text-blue-700 rounded-full">
            Van Capacity: {vehicle?.capacity || 14} Seats
          </span>
        </div>

        {incomingRequests.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {incomingRequests.map((req) => (
              <div
                key={req.scheduleId}
                className="p-4 bg-slate-50 hover:bg-slate-100/70 border border-slate-200 rounded-xl transition flex flex-col justify-between gap-3 shadow-2xs"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h4 className="font-bold text-sm text-slate-900 truncate">{req.studentName}</h4>
                      {req.studentId && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 shrink-0">
                          ID: {req.studentId}
                        </span>
                      )}
                    </div>

                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                      Scheduled Ride
                    </span>
                  </div>

                  {/* Confirmed vs Approximate Location Badge */}
                  <div className="flex items-center gap-2">
                    {req.isLocationConfirmed ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                        <span>Doorstep Confirmed Pin</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-200">
                        <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                        <span>Approximate GPS Area</span>
                      </span>
                    )}
                  </div>

                  {/* Pickup Address */}
                  <p className="text-xs text-slate-700 flex items-start gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                    <span className="truncate font-medium">{req.pickupAddress}</span>
                  </p>

                  {/* Destination Address */}
                  {req.destinationAddress && (
                    <p className="text-xs text-slate-600 flex items-start gap-1.5">
                      <Building className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                      <span className="truncate font-medium">{req.destinationAddress}</span>
                    </p>
                  )}

                  {/* Timings */}
                  <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-700">
                    {req.classStartTime && (
                      <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded flex items-center gap-1">
                        <Clock className="w-3 h-3 text-blue-600" />
                        Class: {req.classStartTime}
                      </span>
                    )}
                    <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded">
                      Pickup: {req.pickupTiming}
                    </span>
                    <span className="bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded">
                      Dropoff: {req.dropoffTiming}
                    </span>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleViewStudentLocation(req)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-bold transition shadow-2xs"
                      title="View Student Pickup Location on Map"
                    >
                      <MapPin className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      <span>Location</span>
                    </button>
                    {req.studentPhone && (
                      <a
                        href={`tel:${req.studentPhone}`}
                        className="p-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-xs font-bold transition"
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
          <div className="py-8 text-center text-slate-400 text-xs italic">
            No incoming ride requests.
          </div>
        )}
      </div>

      {/* TRIP SELECTOR PILLS */}
      <div className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
          Your Assigned Trips ({trips.length} Trips)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {trips.map((t) => {
            const isSelected = selectedTripId === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedTripId(t.id)}
                className={`p-4 rounded-xl border text-left transition flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/70 shadow-sm ring-2 ring-blue-500/20'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-xs font-extrabold uppercase px-2 py-0.5 rounded ${
                      t.tripType === 'pickup'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-indigo-100 text-indigo-800'
                    }`}
                  >
                    {t.tripType.toUpperCase()}
                  </span>
                  <span className="text-xs font-bold text-slate-600 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    {t.timing}
                  </span>
                </div>

                <div>
                  <div className="text-base font-bold text-slate-900">
                    {t.stops?.length || 0} Students Assigned
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Van Capacity: {vehicle?.capacity || 14} Seats
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs font-semibold text-blue-600 pt-2 border-t border-slate-100">
                  <span>View Route Details</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* TRIP DETAILS & INTERACTIVE ROUTE MAP */}
      {activeTrip ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* LEFT: Student Stop Manifest in Route Sequence */}
          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <div className="flex items-center justify-between gap-3 flex-wrap mb-4 pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Users className="w-5 h-5 text-blue-600" />
                    Route Stops & Student Manifest
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Optimized shared pickup sequence ({activeTrip.stops?.length || 0} / {vehicle?.capacity || 14} seats).
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase ${
                      activeTrip.status === 'on_the_way'
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : activeTrip.status === 'completed'
                        ? 'bg-slate-200 text-slate-700'
                        : 'bg-blue-100 text-blue-800 border border-blue-200'
                    }`}
                  >
                    {activeTrip.status.replace(/_/g, ' ')}
                  </span>

                  {activeTrip.status === 'scheduled' && (
                    <button
                      type="button"
                      disabled={updatingTripId === activeTrip.id}
                      onClick={() => handleStartTrip(activeTrip.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition disabled:opacity-50 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{updatingTripId === activeTrip.id ? 'Starting...' : 'Start Route'}</span>
                    </button>
                  )}

                  {activeTrip.status !== 'completed' && activeTrip.stops && activeTrip.stops.length > 0 && (
                    <button
                      type="button"
                      disabled={updatingTripId === activeTrip.id}
                      onClick={() => handleCompleteTrip(activeTrip.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold shadow-xs transition disabled:opacity-50 cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>Complete Trip</span>
                    </button>
                  )}
                </div>
              </div>

              {activeTrip.stops && activeTrip.stops.length > 0 ? (
                <div className="space-y-3">
                  {activeTrip.stops.map((stop) => {
                    const isNextStop = stop.assignmentId === activeTrip.nextStopAssignmentId;
                    const isPickedUp = stop.status === 'picked_up';
                    const isDropped = stop.status === 'dropped';
                    const isApproaching = stop.status === 'approaching';
                    const isUpdating = updatingAssignmentId === stop.assignmentId;

                    return (
                      <div
                        key={stop.assignmentId}
                        className={`p-4 rounded-xl border transition space-y-3 ${
                          isNextStop
                            ? 'bg-rose-50/50 border-rose-300 ring-2 ring-rose-500/15'
                            : isPickedUp || isDropped
                            ? 'bg-emerald-50/40 border-emerald-200'
                            : 'bg-slate-50 hover:bg-slate-100/80 border-slate-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-start gap-3 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-full text-white font-black text-xs flex items-center justify-center shrink-0 shadow-xs ${
                                isPickedUp || isDropped
                                  ? 'bg-emerald-600'
                                  : isNextStop
                                  ? 'bg-rose-600'
                                  : 'bg-blue-600'
                              }`}
                            >
                              {isPickedUp || isDropped ? '✓' : `#${stop.stopOrder}`}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="font-bold text-slate-900 text-sm">{stop.student.name}</h4>
                                {isNextStop && !isPickedUp && !isDropped && (
                                  <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-rose-600 text-white">
                                    Next Pickup
                                  </span>
                                )}
                                <span
                                  className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                                    isDropped
                                      ? 'bg-slate-200 text-slate-700'
                                      : isPickedUp
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : isApproaching
                                      ? 'bg-blue-100 text-blue-800'
                                      : 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  {stop.status.replace(/_/g, ' ')}
                                </span>
                                {stop.etaMinutes != null && !isPickedUp && !isDropped && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                                    ETA ~{stop.etaMinutes} min ({stop.distanceKm} km)
                                  </span>
                                )}
                              </div>
                              <p className="text-xs font-medium text-slate-700 mt-1 flex items-start gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                                <span>
                                  {stop.student.address}
                                  {stop.student.area ? ` (${stop.student.area})` : ''}
                                </span>
                              </p>
                              {stop.student.destination && (
                                <p className="text-xs text-indigo-700 font-medium mt-0.5 flex items-start gap-1.5">
                                  <Building className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                                  <span>Drop-off: {stop.student.destination}</span>
                                </p>
                              )}
                              {stop.student.studentIdNumber && (
                                <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                                  ID: {stop.student.studentIdNumber}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleViewStopLocation(stop)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-bold transition shadow-2xs"
                              title={`View ${stop.student.name}'s Pickup Location on Map`}
                            >
                              <MapPin className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                              <span>Location</span>
                            </button>
                            <a
                              href={`tel:${stop.student.phone}`}
                              className="p-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition shadow-xs"
                              title={`Call ${stop.student.name}`}
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </div>

                        {/* Driver Stop Status Action Controls */}
                        {activeTrip.status !== 'completed' && !isDropped && (
                          <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-2 justify-end">
                            {!isApproaching && !isPickedUp && (
                              <button
                                type="button"
                                disabled={updatingAssignmentId !== null}
                                onClick={() => handleUpdateStopStatus(stop.assignmentId, 'approaching')}
                                className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                              >
                                {isUpdating ? 'Updating...' : 'Mark Approaching'}
                              </button>
                            )}
                            {!isPickedUp && (
                              <button
                                type="button"
                                disabled={updatingAssignmentId !== null}
                                onClick={() => handleUpdateStopStatus(stop.assignmentId, 'picked_up')}
                                className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{isUpdating ? 'Updating...' : 'Mark Picked Up'}</span>
                              </button>
                            )}
                            {isPickedUp && (
                              <button
                                type="button"
                                disabled={updatingAssignmentId !== null}
                                onClick={() => handleUpdateStopStatus(stop.assignmentId, 'dropped')}
                                className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{isUpdating ? 'Updating...' : 'Mark Dropped Off'}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Real University / Drop-off Destination End Stops */}
                  {uniqueDestinations.length > 0 ? (
                    uniqueDestinations.map((dest, idx) => (
                      <div key={idx} className="p-4 bg-indigo-50 border border-indigo-200 rounded-xl flex items-center gap-3">
                        <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white font-bold text-xs flex items-center justify-center shrink-0 shadow">
                          <Building className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-bold text-indigo-950 text-sm truncate">{dest.address}</h4>
                          <p className="text-xs text-indigo-700 font-mono">
                            Confirmed Drop-off • {dest.lat.toFixed(5)}, {dest.lng.toFixed(5)}
                          </p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="p-4 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-600">
                      Destination coordinates unavailable for assigned stops.
                    </div>
                  )}
                </div>
              ) : (
                <div className="py-12 text-center text-slate-400 text-sm">
                  No students assigned to this trip yet. Accept incoming requests above.
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Live Continuous Shared Route Map */}
          <div className="lg:col-span-6 space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Compass className="w-5 h-5 text-indigo-600" />
                  Shared Road Route & Van Position
                </h3>
                <span className="text-xs text-slate-500">
                  {isSharing ? 'Live GPS Active' : 'GPS Standby'}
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
                className="h-[460px] w-full rounded-xl overflow-hidden border border-slate-200 relative"
              />

              <div className="mt-4 p-3 bg-slate-50 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-slate-900 border-2 border-emerald-400 inline-block" />
                  <span>Your Van {isSharing ? '(Live)' : '(Offline)'}</span>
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
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
          <Car className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <h3 className="text-base font-bold text-slate-700">No assigned trips.</h3>
        </div>
      )}

      {/* INTERACTIVE STUDENT PICKUP LOCATION MAP MODAL */}
      {selectedStudentLocation && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-5 bg-gradient-to-r from-slate-900 to-indigo-950 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center">
                  <MapPin className="w-5 h-5 text-rose-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    {selectedStudentLocation.studentName}'s Pickup Location
                  </h3>
                  <p className="text-xs text-slate-300">
                    Exact student GPS coordinates on interactive map
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedStudentLocation(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center transition"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Student Location Meta Info */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedStudentLocation.isLocationConfirmed ? (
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

                    {selectedStudentLocation.classStartTime && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                        <Clock className="w-3.5 h-3.5 text-blue-600" />
                        <span>Class: {selectedStudentLocation.classStartTime}</span>
                      </span>
                    )}
                  </div>

                  <div className="font-bold text-slate-900 text-sm flex items-start gap-2">
                    <MapPin className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{selectedStudentLocation.address}</span>
                  </div>

                  {selectedStudentLocation.destinationAddress && (
                    <div className="text-slate-700 font-medium flex items-center gap-1.5">
                      <Building className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                      <span>Drop-Off: {selectedStudentLocation.destinationAddress}</span>
                    </div>
                  )}

                  {selectedStudentLocation.area && (
                    <div className="text-slate-500 font-medium">
                      Sector / Area: {selectedStudentLocation.area}
                    </div>
                  )}

                  {selectedStudentLocation.timing && (
                    <div className="text-blue-700 font-semibold">
                      {selectedStudentLocation.timing}
                    </div>
                  )}

                  <div className="text-[11px] font-mono text-slate-500">
                    Exact Coordinates: {selectedStudentLocation.lat.toFixed(6)}, {selectedStudentLocation.lng.toFixed(6)}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {selectedStudentLocation.phone && (
                    <a
                      href={`tel:${selectedStudentLocation.phone}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl font-bold transition"
                    >
                      <Phone className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Call</span>
                    </a>
                  )}
                  <a
                    href={`https://www.google.com/maps?q=${selectedStudentLocation.lat},${selectedStudentLocation.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl font-bold transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-blue-600" />
                    <span>Google Maps</span>
                  </a>
                </div>
              </div>

              {/* Interactive Map */}
              <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-sm">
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
                    ...(isSharing && currentCoords && currentCoords.lat !== 0 && currentCoords.lng !== 0
                      ? [
                          {
                            id: 'driver-live-van',
                            lat: currentCoords.lat,
                            lng: currentCoords.lng,
                            type: 'driver' as const,
                            title: 'Your Van',
                            badge: 'Live GPS',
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

                <div className="absolute bottom-3 left-3 z-[400] bg-white/95 backdrop-blur-md px-3 py-1.5 rounded-lg border border-slate-200 text-[11px] font-bold text-slate-800 shadow flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block animate-pulse" />
                  <span>Red Pin: Student Exact Pickup Location</span>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setSelectedStudentLocation(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold transition"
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
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition shadow-xs disabled:opacity-50"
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
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4 text-left">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 border border-amber-200 flex items-center justify-center">
                <AlertCircle className="w-5 h-5 text-amber-600" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Location Unavailable
                </h3>
                <p className="text-xs text-slate-500">
                  {locationErrorModal.studentName}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-700 bg-amber-50 p-3.5 rounded-xl border border-amber-200 leading-relaxed">
              {locationErrorModal.message}
            </p>

            <p className="text-xs text-slate-500 leading-relaxed">
              This student has not yet geocoded or saved valid GPS coordinates for their pickup spot. Please contact the student directly or refer to their written street address.
            </p>

            <div className="flex items-center justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setLocationErrorModal(null)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition shadow"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
