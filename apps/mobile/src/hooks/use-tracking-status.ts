import type { MapPacket } from '@pathmark/maps';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { tracking } from '@/tracking';
import { StopPersistenceError, stopFailureMessage } from '@/tracking-controller';
import type { TrackingStatus } from '@/tracking-model';
import type { LocalProgress } from '@/matching/local-progress';
export function useTrackingStatus(paused = false) {
  const [status, setStatus] = useState<TrackingStatus | null>(null);
  const [progress, setProgress] = useState<LocalProgress | null>(null);
  const [error, setError] = useState('');
  const [needsStopRecovery, setNeedsStopRecovery] = useState(false);
  const [mapPacket, setMapPacket] = useState<MapPacket | null>(null);
  useEffect(() => {
    let active = true,
      refreshing = false;
    const refresh = async (reconcile = false) => {
      if (paused || refreshing || AppState.currentState !== 'active') return;
      refreshing = true;
      let current: TrackingStatus | undefined;
      try {
        current = await (reconcile ? tracking.reconcileOnOpen() : tracking.getStatus());
        const {
          status: value,
          progress: local,
          mapPacket: packet,
        } = await tracking.getDisplayState();
        if (active && (!local || value.sessionId === local.walkId)) {
          setStatus(value);
          setProgress(local);
          setMapPacket(packet);
          setError('');
          setNeedsStopRecovery(false);
        }
      } catch (failure) {
        if (active) {
          if (current) setStatus(current);
          setNeedsStopRecovery(!current);
          setProgress(null);
          setMapPacket(null);
          setError(
            failure instanceof StopPersistenceError
              ? stopFailureMessage(failure)
              : current
                ? 'Local progress could not be read. Reopen the walk to retry.'
                : 'Collection status could not be read. Use Stop to confirm collection is off.',
          );
        }
      } finally {
        refreshing = false;
      }
    };
    void refresh(true);
    const timer = setInterval(() => {
      void refresh();
    }, 1000);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh(true);
    });
    return () => {
      active = false;
      clearInterval(timer);
      listener.remove();
    };
  }, [paused]);
  return { status, setStatus, progress, setProgress, error, needsStopRecovery, mapPacket };
}
