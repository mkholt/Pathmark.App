# Mobile matching and state compatibility

The application uses the bounded rolling HMM implementation in `packages/offline-matcher/src/rolling.ts` through
`apps/mobile/src/matching/live-hmm.ts`. Full-walk HMM/replay tools are diagnostic comparators, not a second installed
collector. Services, SDK tasks and persistence stay outside Router screens.

## Current contract

- Validate immutable graph, coverage-policy, settings and walk identity before accepting observations.
- Raw fixes/windows are transient. Persist confirmed intervals/IDs, bounded counters and non-coordinate status only.
- Preserve directed graph connectivity, context-only paths and reviewed adjacent path-to-road interval associations.
- Route evidence and roadway relevance coverage remain separate; stationary/proximity/selection alone proves nothing.
- Confirm mature supported traversal across plausible routes, not every Viterbi best-route piece.
- Stop writes the local barrier and unregisters SDK collection before bounded final-tail work. Provider Stop failure
  is not finalized. Tail loss/abstention/retry is visible; process loss cannot resurrect volatile GPS history.
- A valid post-gap fix can close supported pre-gap observed traversal but cannot bridge the unobserved gap.
- Share only sealed, finalized original-owner confirmed roadway claims through the inferred tRPC contract.

See [current validation gaps](../status.md) and the shared package's [algorithm/API documentation](../../packages/offline-matcher/README.md).

## Deliberately retained compatibility

The new package uses `pathmark-location-v2` and `pathmark-walks-v2.db`. Because `dk.pathmark.app` is a separate installation namespace, these product-scoped names do not rename/delete the old app's database or task registration. No automatic cross-package transfer is claimed.

Versioned `m0-*` checkpoint/generator identifiers remain machine/schema identities, not product branding. Keep them stable until an explicit migration is implemented; changing an algorithm/graph identifier for appearance would invalidate historical evidence.

The app has no bundled walking map. Removing the standalone test walk does not change saved map packets, checkpoint identifiers, or private recording files.
