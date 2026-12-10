import { useCallback, useEffect, useRef, useState } from 'react';
import { api, describeError } from '../lib/api';
import type { SeatMapResponse } from '../types';

/** Polling cada 3 s + refresh manual. Solo se aplica la respuesta de la última petición emitida. */
export function useSeatMap(eventId: string | null, intervalMs = 3000) {
  const [data, setData] = useState<SeatMapResponse | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const seq = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    if (!eventId) return;
    const mine = ++seq.current;
    setSyncing(true);
    try {
      const res = await api.getSeatMap(eventId);
      if (mine !== seq.current) return;
      setData(res);
      setFetchedAt(Date.now());
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError(describeError(e));
    } finally {
      if (mine === seq.current) setSyncing(false);
    }
  }, [eventId]);

  useEffect(() => {
    if (!eventId) return;
    void refresh();
    const timer = setInterval(() => void refresh(), intervalMs);
    return () => clearInterval(timer);
  }, [eventId, intervalMs, refresh]);

  return { data, fetchedAt, error, syncing, refresh };
}
