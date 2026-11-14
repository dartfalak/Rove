import { useEffect, useRef, useState } from 'react';

export interface RealtimeSyncEvent {
  type: 'ws:connected' | 'sync:refresh';
  tripId?: number;
  reason?: string;
  timestamp?: number;
}

/**
 * Connects to the backend /ws WebSocket server with automatic reconnection
 * and triggers onSync whenever server pushes state changes for this user.
 */
export function useRealtimeSync(uid: string | undefined, onSync: () => void) {
  const [wsConnected, setWsConnected] = useState(false);
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  useEffect(() => {
    if (!uid) return;

    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closedByCleanup = false;
    let retryMs = 1500;

    const connect = () => {
      if (closedByCleanup) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token =
        localStorage.getItem('rove_auth_token') ||
        localStorage.getItem('uniride_auth_token') ||
        '';
      const params = new URLSearchParams();
      if (token) params.set('token', token);
      params.set('uid', uid);

      const wsUrl = `${protocol}//${window.location.host}/ws?${params.toString()}`;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        setWsConnected(true);
        retryMs = 1500;
        // Request latest authoritative state on (re)connect
        onSyncRef.current();
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as RealtimeSyncEvent;
          if (msg.type === 'sync:refresh') {
            onSyncRef.current();
          }
        } catch {
          // ignore malformed messages
        }
      };

      socket.onerror = () => {
        setWsConnected(false);
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (!closedByCleanup) {
          scheduleReconnect();
        }
      };
    };

    const scheduleReconnect = () => {
      if (closedByCleanup || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        retryMs = Math.min(10000, retryMs * 1.5);
        connect();
      }, retryMs);
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
        socket.close();
      }
      setWsConnected(false);
    };
  }, [uid]);

  return { wsConnected };
}
