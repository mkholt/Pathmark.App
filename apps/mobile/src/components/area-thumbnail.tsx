import { Image } from 'expo-image';
import { View } from 'react-native';
import { Icon } from '@/components/icon';
import { previewImage } from '@/maps/preview-image';
import { tokens } from '@/theme';

export function AreaThumbnail({ path }: { path?: string | null }) {
  const uri = previewImage(path, tokens.color.surface, tokens.color.accent);
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 76,
        height: 64,
        borderRadius: tokens.radius.control,
        backgroundColor: tokens.color.surfaceSubtle,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {uri ? (
        <Image
          accessible={false}
          source={{ uri }}
          contentFit="contain"
          style={{ width: '100%', height: '100%' }}
        />
      ) : (
        <Icon name="map" color={tokens.color.muted} />
      )}
    </View>
  );
}
