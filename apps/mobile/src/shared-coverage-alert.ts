import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getSharedCoverageWarningStore } from '@/tracking-store';
import type { SharedCoverageWarning } from '@/shared-coverage-warning-store';

const channelId = 'pathmark-shared-coverage';
export const coverageWarningTitle = 'Already marked on the map';
export function coverageWarningBody(warning: SharedCoverageWarning) {
  return warning === 'area'
    ? 'All required roadway sections for this walk were already marked when you started.'
    : 'This walk overlaps a roadway section that was already marked when you started.';
}

if (process.env.EXPO_OS === 'android') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

/** Also runs in the module-scope location task. No network or mounted screens required. */
export async function checkSharedCoverageWarning(walkId: string) {
  if (!walkId || process.env.EXPO_OS !== 'android') return;
  try {
    const store = await getSharedCoverageWarningStore();
    if (!(await store.detectAndShouldAlert(walkId))) return;
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    const hasChannels = Number(Platform.Version) >= 26;
    if (hasChannels) {
      const channel = await Notifications.setNotificationChannelAsync(channelId, {
        name: 'Shared coverage warnings',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: 'default',
      });
      if (!channel || channel.importance === Notifications.AndroidImportance.NONE) return;
    }
    const kind = await store.claimPhoneAlert(walkId);
    if (!kind) return;
    await Notifications.scheduleNotificationAsync({
      content: { title: coverageWarningTitle, body: coverageWarningBody(kind), sound: 'default' },
      trigger: hasChannels ? { channelId } : null,
    });
  } catch {
    // Never stop collection or hide a saved in-app warning because a phone alert failed.
  }
}
