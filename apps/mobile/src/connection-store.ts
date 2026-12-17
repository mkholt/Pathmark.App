import Storage from 'expo-sqlite/kv-store';
import { apiOrigin } from '@/site';

const serverKey = 'pathmark-server-origin-v1';
const verifiedKey = 'pathmark-verified-origin-v1';
export const connectionStore = {
  async origin() {
    const value = await Storage.getItemAsync(serverKey);
    return value === null ? null : apiOrigin(value);
  },
  async save(origin: string) {
    await Storage.setItemAsync(serverKey, apiOrigin(origin));
  },
  async hasVerified(origin: string) {
    return (await Storage.getItemAsync(verifiedKey)) === origin;
  },
  async markVerified(origin: string) {
    await Storage.setItemAsync(verifiedKey, origin);
  },
  async reset() {
    await Storage.removeItemAsync(verifiedKey);
    await Storage.removeItemAsync(serverKey);
  },
};
