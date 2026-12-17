import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotificationPermissionRequest } from '../apps/mobile/src/notification-permission.ts';
test('Android below API 33 does not request notification permission', async () => {
  const request = createNotificationPermissionRequest({
    apiLevel: 32,
    check: async () => {
      throw Error('unexpected');
    },
    request: async () => {
      throw Error('unexpected');
    },
  });
  assert.equal(await request(), 'not-required');
});
test('Already granted notification permission does not prompt', async () => {
  const request = createNotificationPermissionRequest({
    apiLevel: 37,
    check: async () => true,
    request: async () => {
      throw Error('unexpected');
    },
  });
  assert.equal(await request(), 'granted');
});
test('Notification refusal is not repeatedly prompted and detects grant after visiting settings', async () => {
  let granted = false;
  let prompts = 0;
  const request = createNotificationPermissionRequest({
    apiLevel: 37,
    check: async () => granted,
    request: async () => {
      prompts++;
      return 'denied';
    },
  });
  assert.equal(await request(), 'denied');
  assert.equal(await request(), 'denied');
  assert.equal(prompts, 1);
  granted = true;
  assert.equal(await request(), 'granted');
  assert.equal(prompts, 1);
});
test('Blocked permission reports settings-needed outcome', async () => {
  const request = createNotificationPermissionRequest({
    apiLevel: 37,
    check: async () => false,
    request: async () => 'never_ask_again',
  });
  assert.equal(await request(), 'blocked');
});
test('Granting the Android prompt is reported accurately', async () => {
  const request = createNotificationPermissionRequest({
    apiLevel: 37,
    check: async () => false,
    request: async () => 'granted',
  });
  assert.equal(await request(), 'granted');
});
