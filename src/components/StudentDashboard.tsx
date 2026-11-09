import React, { useState, useEffect } from 'react';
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
} from 'lucide-react';
import { User, StudentProfile, AssignedTrip } from '../types.ts';
import { TransportationMap, MapMarker } from './TransportationMap.tsx';
import { LocationSearchInput, SelectedLocation } from './LocationSearchInput.tsx';
import { GoogleMapsLocationPickerModal } from './GoogleMapsLocationPickerModal.tsx';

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

  const [studentProfile, setStudentProfile] = useState<StudentProfile | null>(null);
  const [selectedPickupTiming, setSelectedPickupTiming] = useState<string>('8:00 AM');
  const [selectedDropoffTiming, setSelectedDropoffTiming] = useState<string>('3:00 PM');

  // Pickup Location
  const [pickupAddress, setPickupAddress] = useState<string>('');
  const [pickupArea, setPickupArea] = useState<string>('Islamabad');
  const [pickupLat, setPickupLat] = useState<number>(33.693);
  const [pickupLng, setPickupLng] = useState<number>(73.008);

  // Destination Location
  const [destinationAddress, setDestinationAddress] = useState<string>('Main University Campus Gate');
  const [destinationLat, setDestinationLat] = useState<number>(33.6844);
  const [destinationLng, setDestinationLng] = useState<number>(73.0479);

  const [assignedPickupTrip, setAssignedPickupTrip] = useState<AssignedTrip | null>(null);
  const [assignedDropoffTrip, setAssignedDropoffTrip] = useState<AssignedTrip | null>(null);
  const [recentRides, setRecentRides] = useState<any[]>([]);

  const [campusCoords, setCampusCoords] = useState<{ lat: number; lng: number }>({
    lat: 33.6844,
    lng: 73.0479,
  });

  const [isMapPickerOpen, setIsMapPickerOpen] = useState<boolean>(false);

  // Confirm exact pickup location from Google Maps picker and persist to database
  const handleConfirmExactPickupLocation = async (loc: {
    address: string;
    area: string;
    latitude: number;
    longitude: number;
  }) => {
    try {
      const res = await fetch('/api/student/update-pickup-location', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify({
          address: loc.address,
          area: loc.area,
          latitude: loc.latitude,
          longitude: loc.longitude,
          scheduleDate: selectedDate,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to update pickup location');
      }

      // Automatically update the Student Dashboard state without requiring page refresh
      setPickupAddress(loc.address);
      setPickupArea(loc.area);
      setPickupLat(loc.latitude);
      setPickupLng(loc.longitude);

      if (studentProfile) {
        setStudentProfile({
          ...studentProfile,
          homeAddress: loc.address,
          pickupArea: loc.area,
          latitude: loc.latitude,
          longitude: loc.longitude,
        });
      }

      setSaveSuccess('Exact pickup location confirmed and saved to your profile!');
      setTimeout(() => setSaveSuccess(null), 4000);
    } catch (err: any) {
      console.error('Error confirming pickup location:', err);
      throw err;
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
          setSelectedPickupTiming(data.schedule.pickupTiming);
          setSelectedDropoffTiming(data.schedule.dropoffTiming);
          setPickupAddress(data.schedule.pickupAddress);
          setPickupArea(data.schedule.pickupArea);
          setPickupLat(data.schedule.pickupLat);
          setPickupLng(data.schedule.pickupLng);
          if (data.schedule.destinationAddress) {
            setDestinationAddress(data.schedule.destinationAddress);
            setDestinationLat(data.schedule.destinationLat || 33.6844);
            setDestinationLng(data.schedule.destinationLng || 73.0479);
          }
        } else if (data.student) {
          setPickupAddress(data.student.homeAddress);
          setPickupArea(data.student.pickupArea);
          setPickupLat(data.student.latitude);
          setPickupLng(data.student.longitude);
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

  const handleSaveSchedule = async () => {
    setSaving(true);
    setSaveSuccess(null);
    try {
      const res = await fetch('/api/student/request-ride', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-uniride-user': currentUser.uid,
        },
        body: JSON.stringify({
          scheduleDate: selectedDate,
          pickupTiming: selectedPickupTiming,
          dropoffTiming: selectedDropoffTiming,
          pickupAddress,
          pickupArea,
          pickupLat,
          pickupLng,
          destinationAddress,
          destinationLat,
          destinationLng,
        }),
      });

      if (res.ok) {
        setSaveSuccess('Ride scheduled successfully and van assigned!');
        await fetchSchedule(selectedDate);
        setTimeout(() => setSaveSuccess(null), 4000);
      }
    } catch (err) {
      console.error('Failed to save schedule:', err);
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

            {/* REAL LOCATION SEARCH: PICKUP LOCATION */}
            <div className="mb-5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-rose-500" />
                <span>Pickup Location</span>
              </label>

              {/* Clean Single-Button Pickup Location Card */}
              <div
                onClick={() => setIsMapPickerOpen(true)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setIsMapPickerOpen(true);
                  }
                }}
                className="w-full text-left bg-white hover:bg-slate-50 border border-slate-300 hover:border-blue-500 rounded-2xl p-4 cursor-pointer transition-all shadow-xs hover:shadow-md group focus:outline-none focus:ring-2 focus:ring-blue-500"
                title="Click Choose on Map to select your exact pickup location"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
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
                      </div>
                    </div>
                  </div>

                  {/* ONE Single Interactive Button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsMapPickerOpen(true);
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-xl text-xs sm:text-sm font-bold shadow-md hover:shadow-lg transition-all shrink-0 cursor-pointer"
                    title="Open interactive Google Map to choose exact pickup location"
                  >
                    <MapPin className="w-4 h-4 text-white" />
                    <span>Choose on Map</span>
                  </button>
                </div>
              </div>
            </div>

            {/* REAL LOCATION SEARCH: DESTINATION LOCATION */}
            <div className="mb-6">
              <LocationSearchInput
                label="Drop-Off Destination"
                placeholder="Search destination address..."
                initialValue={destinationAddress}
                showCurrentLocationBtn={false}
                onSelect={(loc: SelectedLocation) => {
                  setDestinationAddress(loc.address);
                  setDestinationLat(loc.latitude);
                  setDestinationLng(loc.longitude);
                }}
              />
            </div>

            {/* PICKUP TIMINGS */}
            <div className="mb-6">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                Morning Pickup Timing
              </label>
              <div className="grid grid-cols-3 gap-3">
                {PICKUP_OPTIONS.map((time) => {
                  const isSelected = selectedPickupTiming === time;
                  return (
                    <button
                      key={time}
                      type="button"
                      onClick={() => setSelectedPickupTiming(time)}
                      className={`p-3.5 rounded-xl border text-center transition flex flex-col items-center justify-center gap-1 ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70 text-blue-900 shadow-sm ring-2 ring-blue-500/20'
                          : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      <Clock className={`w-4 h-4 ${isSelected ? 'text-blue-600' : 'text-slate-400'}`} />
                      <span className="font-bold text-sm">{time}</span>
                      <span className="text-[10px] text-slate-500">To Campus</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* DROPOFF TIMINGS */}
            <div className="mb-6">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                Afternoon Drop-Off Timing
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

            {/* Action Button */}
            <div className="pt-2">
              <button
                type="button"
                onClick={handleSaveSchedule}
                disabled={saving || !pickupAddress}
                className="w-full py-3.5 px-4 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-md shadow-blue-500/20 transition flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {saving ? (
                  <span className="inline-block animate-spin mr-2">⏳</span>
                ) : (
                  <Sparkles className="w-5 h-5 text-blue-200" />
                )}
                Confirm & Request Daily Ride for {selectedDate}
              </button>

              {saveSuccess && (
                <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold rounded-xl flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  {saveSuccess}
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
              <span className="text-xs text-slate-500">Live GPS sync</span>
            </div>

            <TransportationMap
              markers={mapMarkers}
              showRouteLine={true}
              className="h-80 w-full rounded-xl overflow-hidden border border-slate-200"
            />

            <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" /> Pickup Location
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Driver Van
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 inline-block" /> Destination Hub
              </span>
            </div>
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
    </div>
  );
};
