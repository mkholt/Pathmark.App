import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useSession } from '@/api/session';
import type { SignInStage } from '@/api/sign-in-diagnostics';
import { Action, Screen } from '@/components/ui';
import { styles } from '@/theme';

const labels: Record<SignInStage, string> = {
  configuration: 'Configure Google sign-in',
  'play-services': 'Check Google Play Services',
  'google-sign-in': 'Sign in with Google',
  'google-session-token': 'Get a Google ID token for Pathmark',
  'pathmark-request': 'Contact the Pathmark server',
  'pathmark-response': 'Verify the session with Pathmark',
  'local-account-save': 'Save the account on this device',
  'local-server-save': 'Mark the server verified on this device',
  'session-active': 'Make the session available to the app',
  'session-ended': 'Keep the session active',
};
const statuses = {
  started: 'In progress',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export default function SignInDiagnosticsRoute() {
  const { signInReport, session, api, loading } = useSession();
  const sessionState = session && api ? 'active' : loading ? 'checking' : 'signed-out';
  const [copyMessage, setCopyMessage] = useState('');
  const [copying, setCopying] = useState(false);

  async function copyReport() {
    if (!signInReport || copying) return;
    setCopying(true);
    setCopyMessage('');
    try {
      const copied = await Clipboard.setStringAsync(
        JSON.stringify({ sessionState, steps: signInReport }, null, 2),
      );
      setCopyMessage(copied ? 'Report copied.' : 'Could not copy the report. Try again.');
    } catch {
      setCopyMessage('Could not copy the report. Try again.');
    } finally {
      setCopying(false);
    }
  }

  return (
    <Screen>
      <Text selectable style={styles.heading} accessibilityLiveRegion="polite">
        {sessionState === 'active'
          ? 'Signed in to Pathmark'
          : sessionState === 'checking'
            ? 'Checking sign-in…'
            : 'Not signed in'}
      </Text>
      {sessionState === 'active' && (
        <Action icon="map" title="Open Areas" onPress={() => router.dismissTo('/')} />
      )}
      {signInReport ? (
        <>
          <Text style={styles.text}>
            This report shows what happened during your latest sign-in attempt. It excludes account
            details, tokens, and the server address. Nothing is sent automatically.
          </Text>
          <View style={styles.card} accessibilityLiveRegion="polite">
            {signInReport.map(({ stage, status, elapsedMs, code, httpStatus }) => (
              <Text key={stage} selectable style={styles.text}>
                {labels[stage]}: {statuses[status]}
                {code ? ` (${code})` : ''}
                {httpStatus !== undefined ? ` · HTTP ${httpStatus}` : ''} · {elapsedMs} ms
              </Text>
            ))}
          </View>
          <Action
            secondary
            icon="copy"
            title="Copy report"
            disabled={copying}
            onPress={() => void copyReport()}
          />
          {copyMessage ? (
            <Text selectable style={styles.detail} accessibilityLiveRegion="polite">
              {copyMessage}
            </Text>
          ) : null}
        </>
      ) : (
        <Text style={styles.text}>No report yet. Go back and tap Continue with Google.</Text>
      )}
    </Screen>
  );
}
