export type NotificationPermission = 'granted' | 'denied' | 'blocked' | 'not-required';
export interface NotificationPermissionPort {
  apiLevel: number;
  check(): Promise<boolean>;
  request(): Promise<'granted' | 'denied' | 'never_ask_again'>;
}
// A refused prompt is not repeated on every Start within this JS session.
export function createNotificationPermissionRequest(port: NotificationPermissionPort) {
  let attempted = false;
  let lastRefusal: 'denied' | 'blocked' = 'denied';
  return async (): Promise<NotificationPermission> => {
    if (port.apiLevel < 33) return 'not-required';
    if (await port.check()) return 'granted';
    if (attempted) return lastRefusal;
    attempted = true;
    const result = await port.request();
    if (result === 'granted') return 'granted';
    lastRefusal = result === 'never_ask_again' ? 'blocked' : 'denied';
    return lastRefusal;
  };
}
