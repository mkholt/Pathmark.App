const key = 'shared-coverage-phone-alert';

type PreferenceStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
};

export function createSharedCoverageAlertPreference(storage: PreferenceStorage) {
  const isEnabled = async () => (await storage.getItemAsync(key)) !== 'off';
  return {
    isEnabled,
    setEnabled: (enabled: boolean) => storage.setItemAsync(key, enabled ? 'on' : 'off'),
    // If the setting cannot be read, do not risk overriding a saved opt-out.
    forWalk: async (mutedForWalk: boolean) =>
      !mutedForWalk && (await isEnabled().catch(() => false)),
  };
}
