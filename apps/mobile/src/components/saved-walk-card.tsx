import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import type { LocalAreaWalk } from '@/participant-store';
import { Icon } from '@/components/icon';
import { styles, tokens } from '@/theme';

export function openSavedWalk(localId: string) {
  router.push({ pathname: '/saved-walks/[id]', params: { id: localId } });
}

export function SavedWalkCard({ walk }: { walk: LocalAreaWalk }) {
  if (!walk.payload || walk.state === 'collecting') return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens walk details and coverage"
      onPress={() => openSavedWalk(walk.localId)}
      style={({ pressed }) => [
        styles.card,
        { flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.75 : 1 },
      ]}
    >
      <Icon name="walk" color={tokens.color.primary} />
      <View style={{ flex: 1, gap: tokens.space.xs }}>
        <Text style={styles.heading}>{walk.name}</Text>
        {walk.route && <Text style={styles.detail}>Route: {walk.route.name}</Text>}
        <Text style={styles.detail}>{new Date(walk.payload.stoppedAtMs).toLocaleString()}</Text>
        <Text style={styles.detail}>
          {walk.state === 'shared' ? 'Uploaded' : 'Saved on this device · Not yet uploaded'}
        </Text>
      </View>
      <Icon name="next" color={tokens.color.muted} />
    </Pressable>
  );
}
