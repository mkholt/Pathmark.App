import assert from 'node:assert/strict';
import type { Store } from '../src/store.ts';

export const testIdentity = (subject: string, name = '') => ({
  subject,
  name,
  email: `${subject}@example.invalid`,
  emailIsAuthoritative: true,
});

export function approvedTestAccount(store: Store, subject: string, name = '', bootstrap = false) {
  const identity = testIdentity(subject, name);
  if (!bootstrap) store.grantBetaAccess(identity.email);
  const account = store.verifiedAccount(identity, bootstrap ? subject : undefined);
  assert.ok(account);
  return account;
}
