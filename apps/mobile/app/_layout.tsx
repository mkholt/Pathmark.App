import { View } from 'react-native';
import { CollectionSafety } from '@/components/collection-safety';
import Stack from 'expo-router/stack';
import { SessionProvider } from '@/api/session';
import { tokens } from '@/theme';
export default function RootLayout() {
  return (
    <SessionProvider>
      <View style={{ flex: 1 }}>
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: tokens.color.primary },
            headerTintColor: tokens.color.surface,
            contentStyle: { backgroundColor: tokens.color.background },
          }}
        >
          <Stack.Screen name="index" options={{ title: 'Areas' }} />
          <Stack.Screen name="connect" options={{ title: 'Connect to Pathmark' }} />
          <Stack.Screen name="create-area" options={{ title: 'Create area' }} />
          <Stack.Screen name="setup-area" options={{ title: 'Set up area' }} />
          <Stack.Screen name="join" options={{ title: 'Join an area' }} />
          <Stack.Screen name="areas/[id]" options={{ title: 'Area' }} />
          <Stack.Screen name="walk" options={{ title: 'Walk' }} />
          <Stack.Screen name="walks" options={{ title: 'Walks' }} />
          <Stack.Screen name="account" options={{ title: 'Account' }} />
          <Stack.Screen name="debugging" options={{ title: 'Debugging' }} />
          <Stack.Screen name="private-recordings" options={{ title: 'Private recordings' }} />
          <Stack.Screen name="sign-in-diagnostics" options={{ title: 'Sign-in diagnostics' }} />
          <Stack.Screen name="google-test" options={{ title: 'Google compatibility' }} />
          <Stack.Screen name="+not-found" options={{ title: 'Not found' }} />
        </Stack>
        <CollectionSafety />
      </View>
    </SessionProvider>
  );
}
