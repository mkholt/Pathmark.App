import Storage from 'expo-sqlite/kv-store';
import { createSharedCoverageAlertPreference } from '@/shared-coverage-alert-preference';

export const sharedCoverageAlertSettings = createSharedCoverageAlertPreference(Storage);
