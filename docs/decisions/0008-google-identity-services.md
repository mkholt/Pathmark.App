# ADR 0008 — Google Identity Services web sign-in

## Decision

Use Google's provided GIS sign-in button. The browser submits its ID token through the typed `signInWithGoogle` tRPC procedure. The backend verifies signature, issuer, audience, expiry, verified email and nonce before resolving the stable Google subject and issuing a Pathmark session.

Only the public `GOOGLE_CLIENT_ID` is configured. It matches the web audience used by the native app. Native sign-in, collection, matching, signing and contribution protocols are independent of this web UI.

## Login security

`getWebSignInOptions` returns public SDK configuration and a five-minute nonce. A Secure/HttpOnly/SameSite=Strict `__Host-Pathmark-Login` cookie binds the nonce to the browser; only its hash and expiry are stored server-side. Valid challenges are reused for the same cookie and are consumed atomically on the first verified-CSRF login attempt.

The credential is sent only in the tRPC POST body, with the challenge in `X-CSRF-Token`. Login requires the exact configured web Origin, matching cookie/header, no Authorization header, no existing signed-in account and the same nonce in the verified Google token. Missing/mismatched proof, expiry and replay cannot create a web session.

The resulting `__Host-Pathmark-Session` cookie is opaque, hashed, Secure/HttpOnly/SameSite=Lax and expires after eight hours. Normal mutations still require session CSRF/exact-origin proof and map-scoped authorization. Sign-out deletes the Pathmark session; optional Google UI cleanup cannot block that deletion. It does not sign the browser out of Google.

## Browser integration and setup

Register the exact HTTPS web origin under the existing web client's Authorized JavaScript origins. Load the official GIS SDK only on sign-in views. Use its rendered button and supported styling. Use the GIS popup mode with FedCM disabled for the button after Google returned a 400 during the Edge FedCM flow. No One Tap or automatic account selection is enabled. CSP permits only documented GIS script/style/connection/frame paths; COOP supports popup interoperability. HTML uses an origin-only cross-origin referrer policy, while API responses disable referrers.

The browser callback uses Pathmark's cookie/header/nonce protection. The app keeps Google credentials transient rather than placing them in browser storage or URLs. That does not make XSS or compromised scripts harmless, and the one-use web challenge does not revoke Google's bearer tokens.

GIS adds a Google script/iframe and browser-policy dependency. Blocked scripts, provider/network errors or expired setup expose an explicit retry state. This authentication-only flow does not grant Google API or background refresh-token access. Pathmark owns its session, permission and account lifecycle.

## Validation

API tests cover secure cookies, exact origin, CSRF, nonce, expiry, concurrent/replayed login, token verification and session rotation. Browser tests cover the provider callback, failure/retry, expiry, logout cleanup and served CSP with a provider stub. After deploying the popup change, verify sign-in and sign-out with Google on the deployed HTTPS origin in Edge and Firefox. Browser stubs do not verify the live Google flow.
