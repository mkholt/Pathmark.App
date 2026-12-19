import { router } from 'expo-router';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import roadmark from '@pathmark/brand/roadmark.svg';
import { styles, tokens } from '@/theme';
import { useSession } from '@/api/session';

export function Screen({
  children,
  scrollEnabled = true,
  keepAboveBottomBar = false,
}: {
  children: ReactNode;
  scrollEnabled?: boolean;
  keepAboveBottomBar?: boolean;
}) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      scrollEnabled={scrollEnabled}
      disableScrollViewPanResponder={!scrollEnabled}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
      style={keepAboveBottomBar ? { marginBottom: insets.bottom } : undefined}
      contentContainerStyle={[
        styles.page,
        { paddingBottom: tokens.space.xl + (keepAboveBottomBar ? 0 : insets.bottom) },
      ]}
    >
      {children}
    </ScrollView>
  );
}
export function Action({
  title,
  onPress,
  disabled = false,
  secondary = false,
  danger = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  danger?: boolean;
}) {
  const color = danger ? tokens.color.danger : tokens.color.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: tokens.target.native,
        padding: tokens.space.md,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: tokens.radius.control,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: color,
        backgroundColor: secondary ? tokens.color.surface : color,
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
      })}
    >
      <Text
        style={{
          fontSize: tokens.type.body.size,
          fontWeight: '600',
          color: secondary ? color : tokens.color.surface,
        }}
      >
        {title}
      </Text>
    </Pressable>
  );
}
export function Notice({ children, error = false }: { children?: ReactNode; error?: boolean }) {
  return children ? (
    <Text
      selectable
      accessibilityLiveRegion="polite"
      style={[styles.text, error && { color: tokens.color.danger }]}
    >
      {children}
    </Text>
  ) : null;
}
export function Field({
  label,
  value,
  onChangeText,
  multiline = false,
  maxLength = 120,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  multiline?: boolean;
  maxLength?: number;
}) {
  return (
    <View style={{ gap: tokens.space.sm }}>
      <Text style={styles.text}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        multiline={multiline}
        maxLength={maxLength}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}
export function Loading() {
  return <ActivityIndicator accessibilityLabel="Loading" color={tokens.color.primary} />;
}
export function ConnectionLoading() {
  const { setupError, loadConnection } = useSession();
  return (
    <Screen>
      {setupError ? (
        <>
          <Notice error>{setupError}</Notice>
          <Action title="Try again" onPress={() => void loadConnection()} />
        </>
      ) : (
        <Loading />
      )}
    </Screen>
  );
}
export function PrivateScreen({ children }: { children: ReactNode }) {
  const auth = useSession();
  const siteOrigin = auth.origin;
  if (siteOrigin === undefined) return <ConnectionLoading />;
  if (!siteOrigin)
    return (
      <Screen>
        <Action title="Connect to Pathmark" onPress={() => router.replace('/connect')} />
      </Screen>
    );
  if (auth.session && auth.api) return children;
  return (
    <Screen>
      <View style={styles.card}>
        <Image source={roadmark} style={{ width: 40, height: 40 }} accessibilityLabel="Pathmark" />
        <Text style={styles.heading}>Sign in to Pathmark</Text>
        <Text style={styles.text}>Use your Pathmark Google account.</Text>
        <Text selectable style={styles.detail}>
          {siteOrigin}
        </Text>
        {auth.loading ? (
          <Loading />
        ) : (
          <Action
            title="Continue with Google"
            onPress={() => {
              void auth.signIn();
            }}
          />
        )}
        <Notice error>{auth.error}</Notice>
        {auth.signInReport && (
          <Action
            secondary
            title="Sign-in diagnostics"
            onPress={() => router.push('/sign-in-diagnostics')}
          />
        )}
        <Action
          secondary
          title="Privacy"
          disabled={!siteOrigin}
          onPress={() => {
            void Linking.openURL(siteOrigin + '/privacy/').catch(() => undefined);
          }}
        />
        <Action
          secondary
          title="Use and limitations"
          disabled={!siteOrigin}
          onPress={() => {
            void Linking.openURL(siteOrigin + '/terms/').catch(() => undefined);
          }}
        />
        <Action
          secondary
          title="Reset server address"
          disabled={auth.loading}
          onPress={() =>
            Alert.alert(
              'Reset server address?',
              'Saved walks stay on this device and can only be shared with their original server.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Reset address', onPress: () => void auth.resetConnection() },
              ],
            )
          }
        />
      </View>
    </Screen>
  );
}
