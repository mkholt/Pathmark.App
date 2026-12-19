import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { getLastKnownPositionAsync } from 'expo-location';

type DisplayFix = { coordinate: [number, number]; accuracy: number };
export function useWalkLocation(walkId?: string, startedAt = 0) {
  const [display, setDisplay] = useState<{ walkId: string; fix: DisplayFix | null }>();
  useEffect(() => {
    if (!walkId || !startedAt) return;
    let stopped = false,
      reading = false;
    const refresh = async () => {
      if (reading || AppState.currentState !== 'active') return;
      reading = true;
      try {
        // Read the OS cache only; this does not start another location registration.
        const value = await getLastKnownPositionAsync({ maxAge: 15_000, requiredAccuracy: 30 });
        if (stopped || AppState.currentState !== 'active') return;
        const c = value?.coords;
        const fix: DisplayFix | null =
          value &&
          c &&
          !value.mocked &&
          value.timestamp >= startedAt &&
          Date.now() - value.timestamp <= 15_000 &&
          c.accuracy !== null &&
          c.accuracy >= 0 &&
          c.accuracy <= 30 &&
          Number.isFinite(c.longitude) &&
          Number.isFinite(c.latitude)
            ? { coordinate: [c.longitude, c.latitude], accuracy: c.accuracy }
            : null;
        setDisplay((previous) =>
          previous?.walkId === walkId &&
          previous.fix?.coordinate[0] === fix?.coordinate[0] &&
          previous.fix?.coordinate[1] === fix?.coordinate[1] &&
          previous.fix?.accuracy === fix?.accuracy
            ? previous
            : { walkId, fix },
        );
      } catch {
        if (!stopped) setDisplay({ walkId, fix: null });
      } finally {
        reading = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
      else setDisplay({ walkId, fix: null });
    });
    return () => {
      stopped = true;
      clearInterval(timer);
      listener.remove();
      setDisplay(undefined);
    };
  }, [walkId, startedAt]);
  return walkId && display?.walkId === walkId ? display.fix : null;
}
