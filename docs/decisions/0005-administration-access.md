# ADR 0005 — Administration and map-scoped access

## Decision

Use TypeScript, Vite/Vike and React with Mantine and maintained Lucide icons for the private web workspace. The public website and local geometry-review tool remain separate applications.

The Fastify/tRPC backend identifies users by the server-verified Google subject. There are exactly two account levels: **admin** and **non-admin**. Creator and walker are independent map capabilities; neither is a global account tier. Creating a map grants creator access. Adding walker access is explicit, either through an invitation or the native area's explicit create-and-join action.

Creators can manage their maps and invitations, but cannot read or maintain another person's private walk records. Walkers can contribute to their authorized maps and maintain their own records. Admins have the explicit map/private-walk override and system-setting access. Never infer admin from email, first-account order or a client-supplied role.

## Scope and limits

The web workspace manages map details, reviewed graph selection, invitations, manual walk records, uploaded walk history and system settings. Admins use System settings to grant closed-beta sign-in by Google account email. After the first verified sign-in, the grant is tied to the Google subject. Beta access is separate from map membership. Plain walk records do not contribute coverage. Walkers and admins can add manual coverage on a reviewed map by selecting required roadway sections. These map-version-bound entries record no GPS fixes and contribute to the same shared coverage summary as mobile submissions. Owners and admins can remove manual entries without removing GPS receipts or another entry’s coverage. A reviewed map lists the viewer’s own contributing walks, or all contributing walks for admins, except those hidden by the viewer. Undone walks do not contribute. Shared coverage remains visible to map members without exposing other walkers’ individual receipts. Neither source represents delivery completion or individually proven postbox visits.

SQLite is the current single-instance store. Production-scale geographic import QA, access/account administration, broader account-level withdrawal, production migrations/audits and deployment hardening remain open. Live Google, device and field acceptance are separate from software tests.

Current implementation supports reviewed small-area import/publication. See [current status](../status.md) for unresolved release/operations questions; earlier scope statements are not a second task list.
