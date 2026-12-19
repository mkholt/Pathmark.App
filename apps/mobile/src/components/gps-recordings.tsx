import { Action } from '@/components/ui';
import { gpsExportFailureMessage } from '@/gps/export-recovery';
import { useEffect, useState } from 'react';
import { AppState, Alert, Text, View } from 'react-native';
import { getGpsStore } from '@/tracking-store';
import { exportGpsRecording } from '@/gps/export';
import type { GpsRecording } from '@/gps/model';
export function GpsRecordings() {
  const [recordings, setRecordings] = useState<GpsRecording[]>([]),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [limit, setLimit] = useState(20);
  useEffect(() => {
    let mounted = true,
      reading = false;
    const refresh = async () => {
      if (reading || AppState.currentState !== 'active') return;
      reading = true;
      try {
        const list = await (await getGpsStore()).list(limit);
        if (mounted) setRecordings(list);
      } catch {
        if (mounted) setMessage('GPS storage unavailable.');
      } finally {
        reading = false;
      }
    };
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 3000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [limit]);
  async function exportFile(id: string) {
    setBusy(true);
    try {
      setMessage(
        (await exportGpsRecording(id))
          ? 'GPS exported and byte-verified. Keep it private.'
          : 'Export cancelled.',
      );
    } catch (error) {
      setMessage(gpsExportFailureMessage(error));
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setBusy(true);
    try {
      await (await getGpsStore()).delete(id);
      setRecordings(await (await getGpsStore()).list());
      setMessage('Local GPS deleted. Exported copies are not deleted.');
    } catch {
      setMessage('Deletion failed. Stop the walk first.');
    } finally {
      setBusy(false);
    }
  }
  if (!recordings.length && !message) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text selectable>Saved GPS</Text>
      {recordings.map((recording) => (
        <View key={recording.walkId} style={{ gap: 4 }}>
          <Text selectable>
            {new Date(recording.startedAtMs).toLocaleString()} · {recording.eventCount} events ·{' '}
            {recording.captureError
              ? 'capture error — partial'
              : recording.sealed
                ? 'stopped'
                : 'recording'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Action
              icon="share"
              title="Export GPS"
              disabled={busy || !recording.sealed}
              onPress={() => {
                void exportFile(recording.walkId);
              }}
            />
            <Action
              icon="trash"
              title="Delete GPS"
              danger
              disabled={busy || !recording.sealed}
              onPress={() =>
                Alert.alert(
                  'Delete saved GPS?',
                  'Local raw events will be removed. Exported files are separate.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: () => {
                        void remove(recording.walkId);
                      },
                    },
                  ],
                )
              }
            />
          </View>
        </View>
      ))}
      {recordings.length >= limit && limit < 10000 && (
        <Action
          icon="folder"
          title="Show older recordings"
          disabled={busy}
          onPress={() => setLimit(Math.min(10000, limit + 20))}
        />
      )}
      {!!message && (
        <Text selectable accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
    </View>
  );
}
