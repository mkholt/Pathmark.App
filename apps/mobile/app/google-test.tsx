import { Action } from '@/components/ui';
import { useSession } from '@/api/session';
import { tokens } from '@/theme';
import { useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import Constants from 'expo-constants';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { checkGoogleCompatibility } from '@/google-compatibility';
import { googleClientDiagnostics } from '@/google-check';
import type { GoogleDiagnosticEvent } from '@/google-check';
import { useTrackingStatus } from '@/hooks/use-tracking-status';
import packageInfo from '../package.json';
const config = googleClientDiagnostics(process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID);
export default function GoogleTestRoute() {
  const { session } = useSession();
  const insets = useSafeAreaInsets();
  const { status } = useTrackingStatus();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('No sign-in attempt yet.');
  const [events, setEvents] = useState<GoogleDiagnosticEvent[]>([]);
  const [copyMessage, setCopyMessage] = useState('');
  const [copying, setCopying] = useState(false);
  const active =
    status?.providerActive ||
    status?.phase === 'starting' ||
    status?.phase === 'tracking' ||
    status?.phase === 'stopping';
  const context = {
    applicationId: Constants.expoConfig?.android?.package ?? 'unknown',
    appVersion: packageInfo.version,
    buildRevision: process.env.EXPO_PUBLIC_BUILD_REVISION ?? 'unversioned-local',
    expo: packageInfo.dependencies.expo,
    googleSignInLibrary: packageInfo.dependencies['@react-native-google-signin/google-signin'],
    apiLevel: Number(Platform.Version),
    executionEnvironment: Constants.executionEnvironment,
    developmentBuild: __DEV__,
    ...config,
    requestedAdditionalScopes: [],
    sdkDefaultScopes: ['email', 'profile'],
    requestProfile: 'sdk-default-scopes-with-id-token-v2',
    offlineAccess: false,
    tokenAudience: 'public Web OAuth client above',
    serverValidationPerformed: false,
  };
  const report = JSON.stringify({ context, events }, null, 2);
  async function copyReport() {
    setCopying(true);
    try {
      const copied = await Clipboard.setStringAsync(report);
      setCopyMessage(
        copied ? 'Diagnostic report copied.' : 'Could not copy the report. Try again.',
      );
    } catch {
      setCopyMessage('Could not copy the report. Try again.');
    } finally {
      setCopying(false);
    }
  }
  async function test() {
    setBusy(true);
    setCopyMessage('');
    setEvents([]);
    setMessage('Starting Google compatibility probe…');
    const observed: GoogleDiagnosticEvent[] = [];
    try {
      const result = await checkGoogleCompatibility((event) => {
        observed.push(event);
        setEvents([...observed]);
      });
      setMessage(
        'Google compatibility: ' +
          result.outcome +
          (result.code ? ' (' + result.code + ')' : '') +
          '. No Pathmark account or server authentication is created.',
      );
    } catch {
      setMessage('Unexpected probe failure. No raw exception or identity was retained.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 24, gap: 16 }}
    >
      <Text selectable>
        Diagnostic sign-in test for your own account. Google sign-in contacts Google. External
        audience was confirmed by the operator; this app cannot verify Google Cloud client
        registration settings.
      </Text>
      <Text selectable>
        The Web client ID below is the actual value read by this running JavaScript bundle, not a
        reread of .env. It is public configuration, not a client secret. Compare it exactly with the
        Web application OAuth client in Google Cloud.
      </Text>
      <View
        style={{
          padding: 12,
          backgroundColor: tokens.color.surfaceSubtle,
          borderRadius: 8,
          borderCurve: 'continuous',
        }}
      >
        <Text selectable style={{ fontVariant: ['tabular-nums'] }}>
          Runtime Web client ID: {config.publicWebClientId}
        </Text>
        <Text selectable>
          Format valid: {String(config.validFormat)} • project number:{' '}
          {config.clientProjectNumber ?? 'unknown'}
        </Text>
        <Text selectable>
          Package: {context.applicationId} • app {context.appVersion} • Google SDK wrapper{' '}
          {context.googleSignInLibrary} • API {context.apiLevel}
        </Text>
      </View>
      <Text selectable>
        Current installed debug certificate was independently verified as SHA-1
        5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25. This reference is NOT a runtime
        certificate measurement; use the actual APK certificate if your build/key changes.
      </Text>
      <Text selectable>
        Default email/profile sign-in with an ID-token request; no extra API scopes or refresh
        token. The probe reports token presence as a boolean, never token contents. Cleanup clears
        this app's SDK sign-in, not the device account.
      </Text>
      <Action
        title={session ? 'Sign out before provider diagnostics' : 'Run diagnostic Google sign-in'}
        disabled={busy || active || !status || !!session}
        onPress={() => {
          void test();
        }}
      />
      <Text selectable accessibilityLiveRegion="polite">
        {message}
      </Text>
      <Text selectable>
        Configuration completion means the SDK configure method returned. The library may defer
        native configuration validation until sign-in; a failure there is not proof the account is
        blocked.
      </Text>
      <Text selectable>
        Copyable diagnostic report (no account names, email, subject IDs, tokens, raw messages or
        raw stacks):
      </Text>
      <Action
        title="Copy diagnostic report"
        disabled={busy || copying}
        onPress={() => {
          void copyReport();
        }}
      />
      <Text selectable accessibilityLiveRegion="polite">
        {copyMessage}
      </Text>
      <Text selectable style={{ fontFamily: 'monospace', fontSize: 12 }}>
        {report}
      </Text>
    </ScrollView>
  );
}
