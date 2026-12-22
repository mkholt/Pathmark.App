import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Action } from '@/components/ui';
import type { WalkRouteScope } from '@/participant-store';
import { styles, tokens } from '@/theme';

export function WalkRoutePicker({
  routes,
  selected,
  disabled,
  choose,
}: {
  routes: WalkRouteScope[];
  selected: number | null | undefined;
  disabled: boolean;
  choose: (index: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: tokens.space.sm }}>
      <Action
        secondary
        icon="map"
        disabled={disabled}
        title={open ? 'Hide route choices' : 'Choose a walking route'}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <View accessibilityRole="radiogroup" accessibilityLabel="Walking route" style={styles.card}>
          {[
            { name: 'Whole area', index: null },
            ...routes.map(({ name }, index) => ({ name, index })),
          ].map(({ name, index }) => (
            <Pressable
              key={index ?? 'whole-area'}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected === index, disabled }}
              disabled={disabled}
              style={{
                minHeight: tokens.target.native,
                flexDirection: 'row',
                alignItems: 'center',
                gap: tokens.space.sm,
              }}
              onPress={() => {
                choose(index);
                setOpen(false);
              }}
            >
              <Text importantForAccessibility="no" style={styles.text}>
                {selected === index ? '◉' : '○'}
              </Text>
              <Text style={[styles.text, { flex: 1 }]}>{name}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
