# Roadway-alignment HMM matching

**Shared sequence-matching core.** The Expo app imports the bounded `rolling.ts` wrapper for new walks; full-walk/replay tools are comparators. Current lifecycle and compatibility rules are in [mobile matching](../../docs/mobile/matching.md), and unresolved accuracy/field questions are in [current status](../../docs/status.md).

## Pipeline

1. Validate metric fixes and generate candidate projections on the unsimplified graph, including context. Each valid observation supplies Gaussian position evidence; no stationary fix is skipped merely because it cannot prove travel by itself.
2. Route between candidates using metric shortest paths over actual directed OSM node connectivity. No coordinate-coincident connections, same-edge endpoint out/back guesses, or new GPS-derived links are created. Equal shortest graph routes are retained as competing alternatives; saturation is explicit routing-budget abstention.
3. Decode a whole contiguous observation sequence with **Viterbi dynamic programming**, minimizing total emission and transition cost. Later observations resolve earlier junction states. No arbitrary ten-second hypothesis timeout resets the route.
4. Run backward minimum-cost dynamic programming. For every transition, inspect arcs that can occur in a globally near-optimal sequence. Intersect their traversed intervals (including equal shortest-route alternatives), rather than unioning competing roads.
5. Keep the complete most-likely path separate from movement-supported and conservative-consensus coverage. Union traversed offsets per edge, then derive required roadway chunk IDs from >=90% interval overlap. Context paths can explain a route but never count as required coverage.

Emission negative log cost: `0.5 * (distanceM / max(accuracyM, sigmaFloorM))^2`. State-independent Gaussian constants cancel within a layer. Transition cost: `abs(shortestNetworkDistanceM - observedDisplacementM) / transitionScaleM`. The exponential/Gaussian forms follow the HMM approach described in the reference below; constants here are **pedestrian-model assumptions**, not fitted/validated probabilities or a production implementation of Meili.

Primary methodology references:

- _Hidden Markov Map Matching Through Noise and Sparseness_, Microsoft Research: https://www.microsoft.com/en-us/research/publication/hidden-markov-map-matching-noise-sparseness/
- Valhalla Meili architecture/algorithms: https://valhalla.github.io/valhalla/contributing/architecture/meili/algorithms/

## Outputs and limits

- `segments[].positions` / `steps`: ordered best candidate route with physical intervals and input indices. Not confirmed truth.
- `bestRouteChunkIds`: pieces overlapping the best-route interval union, irrespective of movement qualification.
- `supportedChunkIds`: best-route pieces supported by a coherent movement excursion (window and distance uncertainty heuristic). Stationary observations influence the route but do not automatically create covered roads.
- `confidentChunkIds`: conservative interval agreement across globally near-optimal transition arcs, restricted to movement-supported observations. The configurable cost margin is **not a calibrated posterior probability**. Per-transition intersections are a conservative lower bound and can undercount a piece traversed at different times in alternative sequences; the trajectory-level proof described below supplies the stronger complete-route comparison.
- `breaks`: invalid/mock/poor-accuracy fixes, stale timestamps, genuine time gaps, missing candidates, candidate/routing limits and no feasible network transition. Stale duplicates are skipped, not extra probability votes. Physical breaks never get bridged merely to remove visual holes.
- Budget saturation rejects/splits at a labelled boundary or throws before any result is returned. No silent candidate truncation. Default limits: 10,000 observations, 32 candidates/layer, two million lattice arcs/movement-pair calculations, bounded per-query routing work and equal-route alternative counts.

Motion support uses a 30-second observation window, at least three observations and spatial diameter >=max(6 m, 1.5 times mean reported accuracy). The initial twelve-second window could not support normal seven-second GPX cadence; sparse-cadence regressions now cover this explicitly. This is a **test heuristic**, not independent motion truth; correlated GPS drift, stops near moving-window boundaries and off-road ambiguity need further evaluation.

The transition model assumes shortest feasible network travel for each state pair. Equal shortest alternatives are considered; arbitrary longer alternative routes/reversals between two observations are not exhaustively probabilistic states. Sample spacing and observed signed-offset changes must support those motions. Turn restrictions beyond existing walking direction flags are not yet encoded. Candidate radius, sigma interpretation, correlated observations, speed/route limits and confidence/motion parameters require held-out evaluation.

The offline terminal policy is **roadway-interval traversal**, not a separate physical dead-end-arrival gate. No endpoint radius is snapped into coverage; no coordinates near a terminal automatically claim it. A covered roadway is still not an observed postbox visit. The rolling implementation uses the same roadway-relevance semantics while preserving local Stop, persistence and immutable required-roadway definitions.

From repository root:

```powershell
pnpm match:offline <matcher-bundle.json> <private-phone-export.jsonl> my-offline-test --consenting-adult
# Explicit changed-graph experiment; original recording metadata is never rewritten:
pnpm match:offline <alternate-matcher-bundle.json> <private-phone-export.jsonl> my-roadway-test --consenting-adult --relink-graph
```

The CLI only creates **new** output directories under ignored `.data/`. It refuses incomplete capture/footer/counts, unexpected raw fields, invalid batch order and graph mismatch unless relinking is explicit. It writes `summary.json`, detailed `match.json`, `best-route.geojson`, and `coverage.geojson`. Geometry remains private. Console output is counts/profile/status only, with bounded failure messages (no coordinates, identities or parser payloads).

The pure API `matchOffline(graph, fixes, options)` also accepts synthetic/privately prepared GPX metric fix sequences. GPX track segments must be matched separately; never bridge a GPX break. GPX accuracy is an assumption, not recovered from HDOP as metres. Full-walk offline raw observations deliberately survive JavaScript owner changes; physical gaps/invalid samples still split. Existing exact live replay remains available as `pnpm replay:phone`, with its different runtime/context/cap behavior.

## Runtime and validation boundaries

The installed application uses the rolling wrapper; CLI experiments must not change Start/Stop, consent, graph identities or required coverage implicitly. Raw observations and detailed geometry remain private. Code/replay results are not device or field acceptance. A maintained-matcher comparison remains useful for the open accuracy/model questions.

## Trajectory confidence (v2)

See `trajectory-confidence.ts`. V2 retains the original Viterbi route and per-transition consensus and adds **complete-trajectory spatial coverage**. Each path unions traversed interval atoms across observation times; the proof intersects those unions across all complete paths in the conservative near-optimal-arc DAG. An atom need not be crossed at the same timestamp on all trajectories.

Read `trajectoryConfidentChunkIds` / `trajectoryConfidentIntervals` / `trajectoryPieceEvidence` for the new layer; existing `confidentChunkIds` still means per-transition consensus. CLI coverage GeoJSON exposes both `confident` and `trajectoryConfident`. This is model-relative guaranteed spatial coverage, not calibrated posterior probability or independent truth. The arc DAG includes some higher-total-cost recombinations, so the guarantee is conservative; zero lower bound does not prove a piece wasn't visited.

Required chunk atom boundaries come from actual route endpoints, no snapping/bins/filling. Work/atom budgets fail explicitly before emitting a result. Repeated traversal is unioned once, context never contributes expected coverage, stationary/motion/physical break rules remain. V2 is not imported by live Expo.

## Complete avoiding-route diagnostics

Optional fourth argument: `matchOffline(graph, fixes, options, inspectChunkIds)` (up to 16 unique required pieces). `segments[].avoidingWitnesses` contains the minimum-cost complete trajectory that has zero motion-supported overlap with each selected piece. Full-lattice witness costs distinguish actual near-optimal alternatives from high-cost paths included by the conservative proof DAG.

`pnpm match:offline ... --consenting-adult [--relink-graph] --inspect-pieces=ID,ID` writes private `avoiding-routes.geojson` and bounded witness summaries. Best-route/coverage results are unchanged. Near-optimal avoidance disproves mandatory traversal under the model; no/high-cost zero-overlap avoider is NOT proof of 90% coverage because partially traversed alternatives can still exist. The separate `maxWitnessWork` budget fails explicitly; no automatic confidence promotion or live import is added.

## Reviewed pathway relevance (offline v3)

A visited adjacent pavement/cyclepath can represent its reviewed roadway alignment without changing where HMM says the walker was. `coverage-relevance.ts` validates an exact graph-bound `ReviewedPathCoverage` policy with source/target provenance keys and monotone metric interval anchors. It does not discover associations from GPS proximity or names. Source paths remain context-only; target roadways remain required coverage units. Unknown paths, transverse crossings and unrelated road branches cannot gain coverage automatically.

Use `matchOffline(graph, fixes, options, inspectChunkIds, coveragePolicy)` or `pnpm match:offline ... --consenting-adult [--relink-graph] --coverage-policy=<reviewed-policy.json>`. Without a policy, direct-roadway results are unchanged. With one, each route alternative's intervals are mapped **before** confidence intersection, so roadway and associated path hypotheses support the same visited alignment. Existing physical `bestRoute*`/`trajectoryConfident*` fields retain direct semantics; new `relevance*` fields and `coveragePolicy` identify the changed interpretation. Direct avoiding-route diagnostics are labelled physical-overlap only and cannot be mistaken for avoiding a represented alignment.

A policy covers only its explicitly reviewed associations. It uses declared full-corridor arc-length correspondence, not measured per-point frontage or walking-distance inference; partial path traversal maps partial road intervals. Crossings and unrelated roadway intervals remain unassociated. More road/path correspondence requires explicit review. This tracks roadway/pathway visitation, **not houses, mailboxes, mail delivery or restrictions at individual properties**. Physical HMM scoring/routes and live Expo imports remain unchanged.

## Live rolling-window integration

`rolling.ts` wraps bounded HMM windows (default 180 s / <=160 fixes, 30 s confirmation lag, 10 s analysis cadence). The sixth `matchOffline` argument restricts trajectory-confidence coverage to mature transitions without removing future-in-window observations from route inference. Recent best route is tentative; confirmed intervals/IDs and graph/policy/settings/watermark persist. Windows/lattices never persist. Final-tail reconciliation requires a durable Stop seal and confirmed SDK unregistration; an absent window is reported lost, not recovered by raw-position replay.

### Sampling gaps

A valid fix after a sampling gap can close the previous segment using only observations that arrived before the gap. The matcher never bridges the gap. Invalid, mocked, or inaccurate fixes and explicit interruptions do not finalize that observed tail.
