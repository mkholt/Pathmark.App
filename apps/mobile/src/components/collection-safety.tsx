import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { participantStore } from '@/participant';
import { useSession } from '@/api/session';
import { useTrackingStatus } from '@/hooks/use-tracking-status';
import { tracking } from '@/tracking';
import { stopFailureMessage } from '@/tracking-controller';
import { Action, Notice } from '@/components/ui';
import { styles, tokens } from '@/theme';
import { coverageWarningBody, coverageWarningTitle } from '@/shared-coverage-alert';
import { getSharedCoverageWarningStore } from '@/tracking-store';
import type { SharedCoverageWarning } from '@/shared-coverage-warning-store';
export function CollectionSafety() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [stopError, setStopError] = useState('');
  const [saveError, setSaveError] = useState('');
  const { session, origin } = useSession();
  const { status, setStatus, progress, error, needsStopRecovery } = useTrackingStatus(busy);
  const [binding, setBinding] = useState<{
    id: string;
    owner?: string;
    own: boolean;
    warning: SharedCoverageWarning | null;
  }>();
  const insets = useSafeAreaInsets();
  const active =
    status?.providerActive || ['starting', 'tracking', 'stopping'].includes(status?.phase ?? '');
  useEffect(() => {
    if (!status || !progress) return;
    let mounted = true;
    void participantStore()
      .then(async (store) => {
        await store.observe(status, progress);
        const own =
          session && origin
            ? (await (await participantStore(origin)).walks(session.id)).some(
                (walk) => walk.localId === status.sessionId,
              )
            : false;
        const warning =
          own && status.phase === 'tracking'
            ? await getSharedCoverageWarningStore()
                .then((store) => store.visible(status.sessionId))
                .catch(() => null)
            : null;
        if (mounted) {
          setBinding({ id: status.sessionId, owner: session?.id, own, warning });
          setSaveError('');
        }
      })
      .catch(() => {
        if (mounted)
          setSaveError('Local sharing record needs a retry. Do not start another walk yet.');
      });
    return () => {
      mounted = false;
    };
  }, [status, progress, session, origin]);
  async function stop() {
    if (busy) return;
    setBusy(true);
    setStopError('');
    setMessage('');
    try {
      setStatus(await tracking.stopTracking());
      setMessage('Collection stopped.');
    } catch (failure) {
      setStopError(stopFailureMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  if (!active && !error && !message && !saveError && !stopError) return null;
  const own = binding?.id === status?.sessionId && binding?.owner === session?.id && binding?.own;
  const warning = own && status?.phase === 'tracking' ? binding.warning : null;
  const current = active
    ? status?.phase === 'starting'
      ? 'Starting walk…'
      : status?.phase === 'stopping'
        ? 'Stopping collection…'
        : status?.providerActive
          ? own && progress
            ? progress.confirmedLengthM.toFixed(0) + ' m confirmed locally · not shared'
            : 'Collection active · saved locally, not shared'
          : 'Collection registration needs recovery. Use Stop.'
    : message;
  return (
    <View
      style={{
        padding: tokens.space.lg,
        paddingBottom: insets.bottom + tokens.space.md,
        gap: tokens.space.sm,
        backgroundColor: tokens.color.surface,
        borderTopWidth: 1,
        borderColor: tokens.color.border,
      }}
    >
      <Notice error={!!error || !!saveError || !!stopError}>
        {stopError ||
          saveError ||
          (message && error && !active ? `${message} ${error}` : error || current)}
      </Notice>
      {(active || needsStopRecovery || !!stopError) && (
        <Action
          danger
          title={busy ? 'Stopping…' : 'Stop'}
          disabled={busy}
          onPress={() => {
            void stop();
          }}
        />
      )}
      {warning && (
        <View
          style={[
            styles.card,
            { borderStartWidth: tokens.space.xs, borderStartColor: tokens.color.focus },
          ]}
        >
          <Text selectable accessibilityLiveRegion="polite" style={styles.text}>
            <Text style={{ fontWeight: '600' }}>{coverageWarningTitle}. </Text>
            {coverageWarningBody(warning)}
          </Text>
          <Action
            secondary
            title="Dismiss warning"
            onPress={() => {
              const walkId = binding?.id;
              if (!walkId) return;
              void getSharedCoverageWarningStore()
                .then((store) => store.dismiss(walkId))
                .then(() => {
                  setBinding((current) =>
                    current?.id === walkId ? { ...current, warning: null } : current,
                  );
                })
                .catch(() => undefined);
            }}
          />
        </View>
      )}
      <Action secondary title="Open local walk" onPress={() => router.push('/walk')} />
      {!active && !error && !stopError && (
        <Action secondary title="Dismiss" onPress={() => setMessage('')} />
      )}
    </View>
  );
}
