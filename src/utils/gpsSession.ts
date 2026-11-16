export type GpsMode = 'pickup' | 'dropoff';
export type GpsSessionStatus = 'active' | 'paused' | 'stopped';

export interface GpsSessionSnapshot {
  uid: string | null;
  status: GpsSessionStatus;
  gpsMode: GpsMode | null;
  activeTripId: number | null;
  coords: { lat: number; lng: number } | null;
  lastSyncedAt: number | null;
  pausedReason: string | null;
  errorMessage: string | null;
}

const STORAGE_KEY = 'rove_driver_gps_session';
const MIN_PUSH_INTERVAL_MS = 2500;

type Listener = (snapshot: GpsSessionSnapshot) => void;

class DriverGpsSessionController {
  private watchId: number | null = null;
  private listeners = new Set<Listener>();
  private inFlight = false;
  private lastPushAt = 0;
  private lastPushedCoords: { lat: number; lng: number } | null = null;
  private pendingCoords: { lat: number; lng: number; heading: number; speed: number } | null = null;
  private onlineBound = false;
  private sessionEpoch = 0;
  private loggedOutLock = false;

  private snapshot: GpsSessionSnapshot = {
    uid: null,
    status: 'stopped',
    gpsMode: null,
    activeTripId: null,
    coords: null,
    lastSyncedAt: null,
    pausedReason: null,
    errorMessage: null,
  };

  constructor() {
    if (typeof window !== 'undefined' && !this.onlineBound) {
      this.onlineBound = true;
      window.addEventListener('online', () => {
        if (this.snapshot.uid && this.snapshot.gpsMode && this.snapshot.status === 'paused') {
          this.updateSnapshot({
            status: 'active',
            pausedReason: null,
            errorMessage: null,
          });
          if (this.pendingCoords) {
            const c = this.pendingCoords;
            this.pendingCoords = null;
            this.pushLocation(c.lat, c.lng, c.heading, c.speed, true);
          }
          this.ensureWatcher();
        }
      });

      window.addEventListener('offline', () => {
        if (this.snapshot.status === 'active') {
          this.updateSnapshot({
            status: 'paused',
            pausedReason: 'Network connection interrupted. Live GPS paused and will resume automatically.',
          });
        }
      });
    }
  }

  public getSnapshot(): GpsSessionSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    for (const l of this.listeners) {
      l(this.snapshot);
    }
  }

  private updateSnapshot(partial: Partial<GpsSessionSnapshot>) {
    this.snapshot = { ...this.snapshot, ...partial };
    this.persistLocalIntent();
    this.emit();
  }

  private persistLocalIntent() {
    if (typeof window === 'undefined') return;
    if (this.snapshot.uid && this.snapshot.status !== 'stopped' && this.snapshot.gpsMode) {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          uid: this.snapshot.uid,
          gpsMode: this.snapshot.gpsMode,
          activeTripId: this.snapshot.activeTripId,
        })
      );
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  private getStoredIntent(uid: string): { gpsMode: GpsMode; activeTripId: number | null } | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed?.uid === uid && (parsed.gpsMode === 'pickup' || parsed.gpsMode === 'dropoff')) {
        return {
          gpsMode: parsed.gpsMode,
          activeTripId: parsed.activeTripId ? Number(parsed.activeTripId) : null,
        };
      }
    } catch {
      // ignore invalid storage
    }
    return null;
  }

  private clearNativeWatcher() {
    if (this.watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  private authHeaders(uid: string, explicitToken?: string): Record<string, string> {
    const token =
      explicitToken ||
      (typeof window !== 'undefined' &&
        (localStorage.getItem('rove_auth_token') || localStorage.getItem('uniride_auth_token'))) ||
      '';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-uniride-user': uid,
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  public resetAuthLock(): void {
    this.loggedOutLock = false;
  }

  private ensureWatcher() {
    if (this.loggedOutLock || !this.snapshot.uid || !this.snapshot.gpsMode || this.snapshot.status === 'stopped') {
      return;
    }
    if (this.watchId !== null) {
      // Single watcher already active — prevent duplicate watchers
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      this.updateSnapshot({
        status: 'paused',
        pausedReason: 'Device geolocation API unavailable.',
      });
      return;
    }

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const wLat = Number(pos.coords.latitude.toFixed(6));
        const wLng = Number(pos.coords.longitude.toFixed(6));
        const heading = pos.coords.heading ?? 0;
        const speed = pos.coords.speed ?? 0;
        this.pushLocation(wLat, wLng, heading, speed, false);
      },
      (err) => {
        if (this.snapshot.status === 'stopped') return;
        if (err.code === err.PERMISSION_DENIED) {
          this.updateSnapshot({
            status: 'paused',
            pausedReason: 'Location permission denied. Re-enable permission to resume live GPS.',
            errorMessage: 'Location permission denied.',
          });
        } else {
          this.updateSnapshot({
            status: 'paused',
            pausedReason: 'GPS signal temporarily unavailable. Waiting for valid coordinates...',
          });
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  private async pushLocation(
    lat: number,
    lng: number,
    heading: number,
    speed: number,
    force: boolean
  ) {
    const uid = this.snapshot.uid;
    const gpsMode = this.snapshot.gpsMode;
    if (this.loggedOutLock || !uid || !gpsMode || this.snapshot.status === 'stopped') return;
    const epoch = this.sessionEpoch;

    const now = Date.now();
    const sameCoords =
      this.lastPushedCoords &&
      Math.abs(this.lastPushedCoords.lat - lat) < 0.00001 &&
      Math.abs(this.lastPushedCoords.lng - lng) < 0.00001;

    if (!force && (this.inFlight || (sameCoords && now - this.lastPushAt < 10000) || now - this.lastPushAt < MIN_PUSH_INTERVAL_MS)) {
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.pendingCoords = { lat, lng, heading, speed };
      this.updateSnapshot({
        coords: { lat, lng },
        status: 'paused',
        pausedReason: 'Offline — GPS session paused and queued for reconnect.',
      });
      return;
    }

    this.inFlight = true;
    try {
      const res = await fetch('/api/driver/location', {
        method: 'POST',
        headers: this.authHeaders(uid),
        body: JSON.stringify({
          latitude: lat,
          longitude: lng,
          heading,
          speed,
          isSharing: true,
          gpsMode,
          activeTripId: this.snapshot.activeTripId,
          lastAddress: 'Live GPS from driver device',
        }),
      });

      if (this.loggedOutLock || this.sessionEpoch !== epoch) {
        this.clearNativeWatcher();
        return;
      }

      if (res.status === 401 || res.status === 403) {
        // Authorization lost — stop immediately
        this.clearNativeWatcher();
        this.updateSnapshot({
          status: 'stopped',
          gpsMode: null,
          activeTripId: null,
          pausedReason: null,
          errorMessage: 'Driver authorization lost. GPS sharing stopped.',
        });
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (this.loggedOutLock || this.sessionEpoch !== epoch) {
        this.clearNativeWatcher();
        return;
      }
      if (res.status === 409) {
        this.updateSnapshot({
          errorMessage: data.error || 'Conflicting GPS mode active.',
        });
        return;
      }

      if (!res.ok) {
        this.pendingCoords = { lat, lng, heading, speed };
        this.updateSnapshot({
          status: 'paused',
          pausedReason: data.error || 'Temporary server interruption. Reconnecting...',
        });
        return;
      }

      this.lastPushAt = Date.now();
      this.lastPushedCoords = { lat, lng };

      // If all stops on this trip auto-completed via geofence and backend cleared mode, sync cleanly
      if (data.location && !data.location.isSharing) {
        this.clearNativeWatcher();
        this.updateSnapshot({
          status: 'stopped',
          gpsMode: null,
          activeTripId: null,
          coords: { lat, lng },
          lastSyncedAt: Date.now(),
          pausedReason: null,
          errorMessage: null,
        });
        return;
      }

      this.updateSnapshot({
        status: 'active',
        coords: { lat, lng },
        lastSyncedAt: Date.now(),
        pausedReason: null,
        errorMessage: null,
      });
    } catch {
      this.pendingCoords = { lat, lng, heading, speed };
      this.updateSnapshot({
        status: 'paused',
        pausedReason: 'Temporary network interruption. Live GPS will resume automatically.',
      });
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Called when backend dashboard state is loaded (e.g. on page refresh or portal mount).
   * Resumes a single GPS watcher if the driver has a valid active sharing session on the server.
   */
  public syncWithServerState(
    uid: string,
    liveLocation: {
      isSharing?: boolean;
      gpsMode?: string | null;
      gpsStatus?: string;
      activeTripId?: number | null;
      latitude?: number;
      longitude?: number;
    } | null
  ) {
    if (!uid || this.loggedOutLock) return;
    if (liveLocation?.isSharing) {
      const mode: GpsMode =
        liveLocation.gpsMode === 'dropoff'
          ? 'dropoff'
          : liveLocation.gpsMode === 'pickup'
          ? 'pickup'
          : this.getStoredIntent(uid)?.gpsMode || 'pickup';
      const coords =
        liveLocation.latitude && liveLocation.longitude && liveLocation.latitude !== 0 && liveLocation.longitude !== 0
          ? { lat: liveLocation.latitude, lng: liveLocation.longitude }
          : this.snapshot.coords;
      const derivedStatus: GpsSessionStatus =
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'paused'
          : liveLocation.gpsStatus === 'paused'
          ? 'paused'
          : 'active';

      this.updateSnapshot({
        uid,
        status: derivedStatus,
        gpsMode: mode,
        activeTripId: liveLocation.activeTripId ?? this.snapshot.activeTripId,
        coords,
        pausedReason:
          derivedStatus === 'paused' ? 'GPS signal paused while reconnecting...' : null,
      });
      this.ensureWatcher();
    } else if (this.snapshot.uid === uid && this.snapshot.status !== 'stopped') {
      // Server explicitly marked sharing stopped (e.g. from another tab or trip completion)
      this.clearNativeWatcher();
      this.updateSnapshot({
        uid,
        status: 'stopped',
        gpsMode: null,
        activeTripId: null,
        pausedReason: null,
      });
    } else {
      this.updateSnapshot({ uid });
    }
  }

  /**
   * Starts mutually exclusive Pickup or Drop-Off GPS sharing.
   */
  public async startSharing(
    uid: string,
    gpsMode: GpsMode,
    activeTripId: number | null
  ): Promise<{ ok: boolean; error?: string; coords?: { lat: number; lng: number } }> {
    this.loggedOutLock = false;
    const epoch = this.sessionEpoch;
    if (this.snapshot.status !== 'stopped' && this.snapshot.gpsMode && this.snapshot.gpsMode !== gpsMode) {
      const activeLabel = this.snapshot.gpsMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
      const targetLabel = gpsMode === 'pickup' ? 'Drop-Off GPS' : 'Pickup GPS';
      const msg = `${activeLabel} is currently active. Please stop or complete ${activeLabel} before starting ${targetLabel}.`;
      this.updateSnapshot({ errorMessage: msg });
      return { ok: false, error: msg };
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return { ok: false, error: 'Geolocation is not supported by your browser or device.' };
    }

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          try {
            const res = await fetch('/api/driver/toggle-tracking', {
              method: 'POST',
              headers: this.authHeaders(uid),
              body: JSON.stringify({
                isSharing: true,
                gpsMode,
                activeTripId,
                latitude: lat,
                longitude: lng,
                heading: pos.coords.heading ?? 0,
                speed: pos.coords.speed ?? 0,
              }),
            });
            const data = await res.json().catch(() => ({}));
            if (this.loggedOutLock || this.sessionEpoch !== epoch) {
              this.clearNativeWatcher();
              resolve({ ok: false, error: 'Session ended.' });
              return;
            }
            if (!res.ok) {
              this.updateSnapshot({ errorMessage: data.error || 'Failed to start live GPS sharing.' });
              resolve({ ok: false, error: data.error || 'Failed to start live GPS sharing.' });
              return;
            }

            this.lastPushAt = Date.now();
            this.lastPushedCoords = { lat, lng };
            this.clearNativeWatcher();
            this.updateSnapshot({
              uid,
              status: 'active',
              gpsMode,
              activeTripId: data.location?.activeTripId ?? activeTripId,
              coords: { lat, lng },
              lastSyncedAt: Date.now(),
              pausedReason: null,
              errorMessage: null,
            });
            this.ensureWatcher();
            resolve({ ok: true, coords: { lat, lng } });
          } catch {
            resolve({ ok: false, error: 'Network error while starting live GPS sharing.' });
          }
        },
        (err) => {
          const msg =
            err.code === err.PERMISSION_DENIED
              ? 'Location permission denied. Allow device GPS access to share your live location.'
              : 'Unable to acquire device GPS coordinates. Please try again.';
          resolve({ ok: false, error: msg });
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
      );
    });
  }

  /**
   * Explicitly stops active GPS sharing session on device and backend.
   */
  public async stopSharing(uid: string): Promise<{ ok: boolean; error?: string }> {
    this.clearNativeWatcher();
    this.pendingCoords = null;
    try {
      const res = await fetch('/api/driver/toggle-tracking', {
        method: 'POST',
        headers: this.authHeaders(uid),
        body: JSON.stringify({
          isSharing: false,
          gpsMode: null,
          activeTripId: this.snapshot.activeTripId,
        }),
      });
      this.updateSnapshot({
        uid,
        status: 'stopped',
        gpsMode: null,
        activeTripId: null,
        pausedReason: null,
        errorMessage: null,
      });
      return { ok: res.ok };
    } catch {
      this.updateSnapshot({
        uid,
        status: 'stopped',
        gpsMode: null,
        activeTripId: null,
        pausedReason: null,
      });
      return { ok: false, error: 'Network error stopping GPS sharing.' };
    }
  }

  /**
   * Manual immediate single GPS reading while respecting active mode restrictions.
   */
  public async pushCurrentDeviceGps(
    uid: string,
    requestedMode: GpsMode,
    activeTripId: number | null
  ): Promise<{ ok: boolean; error?: string; coords?: { lat: number; lng: number } }> {
    if (this.snapshot.status !== 'stopped' && this.snapshot.gpsMode && this.snapshot.gpsMode !== requestedMode) {
      const activeLabel = this.snapshot.gpsMode === 'pickup' ? 'Pickup GPS' : 'Drop-Off GPS';
      const msg = `${activeLabel} is currently active. Stop ${activeLabel} before updating with another mode.`;
      return { ok: false, error: msg };
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return { ok: false, error: 'Geolocation is not supported by your browser or device.' };
    }

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          try {
            const res = await fetch('/api/driver/location', {
              method: 'POST',
              headers: this.authHeaders(uid),
              body: JSON.stringify({
                latitude: lat,
                longitude: lng,
                heading: pos.coords.heading ?? 0,
                speed: pos.coords.speed ?? 0,
                isSharing: true,
                gpsMode: requestedMode,
                activeTripId,
                lastAddress: 'Live GPS from driver device',
              }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              resolve({ ok: false, error: data.error || 'Failed to update device GPS coordinates.' });
              return;
            }
            this.lastPushAt = Date.now();
            this.lastPushedCoords = { lat, lng };
            this.updateSnapshot({
              uid,
              status: 'active',
              gpsMode: requestedMode,
              activeTripId: data.location?.activeTripId ?? activeTripId,
              coords: { lat, lng },
              lastSyncedAt: Date.now(),
              pausedReason: null,
              errorMessage: null,
            });
            this.ensureWatcher();
            resolve({ ok: true, coords: { lat, lng } });
          } catch {
            resolve({ ok: false, error: 'Failed to send device GPS coordinates.' });
          }
        },
        (err) => {
          const msg =
            err.code === err.PERMISSION_DENIED
              ? 'Location permission denied. Please grant location permission in browser settings.'
              : 'Unable to acquire device GPS coordinates.';
          resolve({ ok: false, error: msg });
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
      );
    });
  }

  /**
   * Stops all GPS collection immediately on explicit Sign Out and notifies backend.
   */
  public async stopOnLogout(uid?: string, explicitToken?: string): Promise<void> {
    this.sessionEpoch += 1;
    this.loggedOutLock = true;
    this.clearNativeWatcher();
    this.pendingCoords = null;
    const effectiveUid = uid || this.snapshot.uid;
    this.snapshot = {
      uid: null,
      status: 'stopped',
      gpsMode: null,
      activeTripId: null,
      coords: null,
      lastSyncedAt: null,
      pausedReason: null,
      errorMessage: null,
    };
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
    this.emit();

    if (effectiveUid || explicitToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: this.authHeaders(effectiveUid || '', explicitToken),
          keepalive: true,
        });
      } catch {
        // ignore network failures after explicit sign out
      }
    }
  }
}

export const driverGpsSession = new DriverGpsSessionController();
