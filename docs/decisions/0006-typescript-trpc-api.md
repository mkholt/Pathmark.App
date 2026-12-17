# ADR 0006 — TypeScript tRPC contract

## Decision

Use Node 24, Fastify, tRPC and Zod. `apps/api/src/router.ts` is the executable API contract. Browser and mobile clients use the standard tRPC client and infer procedure inputs/outputs from the router through type-only imports. Do not maintain parallel DTOs or handwritten URL clients.

Zod validates runtime input. Shared types do not replace server authentication or authorization. Frontends must not import backend runtime modules, credentials or storage.

Web authentication uses Google Identity Services with server ID-token verification, a one-use nonce and login-CSRF protection. Pathmark sessions are Secure/HttpOnly cookies with exact-origin and normal mutation-CSRF checks. Native requests use server-verified Google ID tokens. Account levels and map/private-walk permissions remain server-authoritative.

SQLite stores account/map/access metadata, opaque session/invitation/challenge hashes and confirmed-ID receipts. Raw GPS recording is separate, device-local and subject to explicit personal-adult per-walk consent. Raw coordinates are not API contribution fields.

## Validation and deployment

Run API/frontend typechecks, API integration tests and browser workflow tests after contract changes. Compile-only client checks cover invalid procedure names, inputs and privileges. Runtime tests cover schema validation, mixed map access, private walks, invitations, web/native authentication, CSRF, nonce and session lifecycle.

Deploy compatible server/frontend versions together. Installed clients require a compatibility plan for breaking changes. Production database migrations, account lifecycle, audit, retention and deployment/privacy acceptance remain separate work.
