import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, useState } from 'react';
import { renderToString } from 'react-dom/server';
import {
  activeSession,
  createMobileApi,
  type ActiveSession,
  type Session,
} from '../apps/mobile/src/api/client.ts';

const account: Session = {
  id: 'synthetic-account',
  name: 'Synthetic',
  email: 'synthetic@example.invalid',
  isAdmin: false,
  csrfToken: '',
};

// Exercise React's real value-vs-updater behavior without a native renderer, using the
// same tRPC proxy and state payload as the Android provider.
test('React retains the API client after successful Pathmark sign-in and offline restore', async () => {
  let verified = false;
  const api = createMobileApi(
    'https://pathmark.example.invalid',
    async () => 'synthetic-token',
    () => assert.fail('Unexpected session rejection'),
    async () => {
      verified = true;
      return Response.json({ result: { data: account } });
    },
  );
  const session = await api.getSession.query();
  assert.ok(verified);
  for (const offline of [false, true]) {
    function Handoff() {
      const [active, setActive] = useState<ActiveSession | null>(null);
      if (!active) {
        setActive(activeSession(session, api, offline));
        return null;
      }
      assert.equal(active.api, api);
      assert.deepEqual(active.session, account);
      assert.equal(active.offline, offline);
      return createElement('main', null, 'Areas');
    }
    assert.equal(renderToString(createElement(Handoff)), '<main>Areas</main>');
  }
});
