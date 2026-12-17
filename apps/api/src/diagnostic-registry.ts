// Keep codes and event names stable: operators use them in journal queries and alerts.
export type AreaImportStage = 'fetch_source' | 'build_draft' | 'save_draft';
export type DiagnosticSeverity = 'info' | 'warn' | 'error';
export type DiagnosticEvent =
  'api_request_failed' | 'area_import_failed' | 'area_publish_failed' | 'operation_counts';

function define<
  const E extends DiagnosticEvent,
  const S extends AreaImportStage | undefined = undefined,
>(event: E, severity: DiagnosticSeverity, meaning: string, operatorCheck: string, stage?: S) {
  return {
    event,
    severity,
    delivery: event === 'operation_counts' ? 'counter' : 'event',
    meaning,
    operatorCheck,
    stage,
  } as const;
}

const importFailure = <const S extends AreaImportStage>(
  stage: S,
  severity: DiagnosticSeverity,
  meaning: string,
  operatorCheck: string,
) => define('area_import_failed', severity, meaning, operatorCheck, stage);
const publishFailure = (meaning: string, operatorCheck: string) =>
  define('area_publish_failed', 'error', meaning, operatorCheck);
const counter = (severity: DiagnosticSeverity, meaning: string, operatorCheck: string) =>
  define('operation_counts', severity, meaning, operatorCheck);

export const diagnosticRegistry = {
  api_request_failed: define(
    'api_request_failed',
    'error',
    'The API returned a 5xx response not already reported as a publication failure.',
    'Find the affected procedure or registered route and compare the timestamp with service and storage health.',
  ),

  fetch_source_failed: importFailure(
    'fetch_source',
    'error',
    'Road-data retrieval failed without a more specific classification.',
    'Check the configured fetcher and retry once.',
  ),
  source_not_configured: importFailure(
    'fetch_source',
    'error',
    'No local regional road index reader was configured.',
    'Enable the regional snapshot refresh and check its configured path.',
  ),
  snapshot_outside_coverage: importFailure(
    'fetch_source',
    'warn',
    'The requested boundary is outside the outer extent declared by the snapshot.',
    'Check that the installed snapshot covers the requested area.',
  ),
  snapshot_stale: importFailure(
    'fetch_source',
    'warn',
    'The local regional road index has no acceptable OSM data timestamp.',
    'Check that the snapshot refresh job succeeds and its data is no more than 48 hours old.',
  ),
  snapshot_index_missing: importFailure(
    'fetch_source',
    'warn',
    'The regional road index is missing.',
    'Run the snapshot refresh job and check that it published the index next to the PBF.',
  ),
  snapshot_index_failed: importFailure(
    'fetch_source',
    'warn',
    'The server could not query its regional road index.',
    'Check the index file permissions and rebuild it from a fresh snapshot.',
  ),
  source_response_too_large: importFailure(
    'fetch_source',
    'warn',
    'The index lookup exceeded the candidate or source byte limit.',
    'Try a smaller map boundary and compare sourceBytes if present.',
  ),
  build_draft_failed: importFailure(
    'build_draft',
    'error',
    'Draft preparation failed without a more specific classification.',
    'Reproduce with a synthetic area and check the deployed build.',
  ),
  source_invalid: importFailure(
    'build_draft',
    'warn',
    'The XML was invalid, oversized, or included a disallowed declaration.',
    'Check source format and sourceBytes; never paste the raw source into the journal.',
  ),
  source_geometry_budget: importFailure(
    'build_draft',
    'warn',
    'The source contained too many nodes, ways, or way references.',
    'Reduce the boundary or use a smaller source extract.',
  ),
  source_parse_failed: importFailure(
    'build_draft',
    'warn',
    'The source could not be read as usable OSM roadway data.',
    'Verify the XML contains the expected OSM nodes, ways and tags.',
  ),
  no_eligible_roads: importFailure(
    'build_draft',
    'info',
    'No eligible roadways were found in the source.',
    'Check that the source includes public or otherwise eligible roadways; paths are not coverage targets.',
  ),
  no_roadway_in_boundary: importFailure(
    'build_draft',
    'info',
    'No selected roadway length lies inside the usable boundary.',
    'Check the outer ring and exclusions against the intended road alignment.',
  ),
  too_many_candidate_roads: importFailure(
    'build_draft',
    'warn',
    'The draft exceeded the candidate-road limit.',
    'Reduce the area and compare candidateRoadCount.',
  ),
  graph_build_failed: importFailure(
    'build_draft',
    'error',
    'The roadway graph could not be built from the source and boundary.',
    'Check for reproducibility with a known-good source and a synthetic boundary.',
  ),
  geometry_limit: importFailure(
    'build_draft',
    'warn',
    'Draft geometry exceeded the edge or section budget.',
    'Reduce the area rather than changing the roadway selection rules.',
  ),
  save_draft_failed: importFailure(
    'save_draft',
    'error',
    'The draft could not be saved or returned.',
    'Check SQLite availability, disk space and service write permissions.',
  ),

  conversion_failed: publishFailure(
    'A reviewed draft could not be converted into a publishable graph.',
    'Compare against a fresh draft and look for a repeatable conversion problem.',
  ),
  save_failed: publishFailure(
    'Saving the published graph failed.',
    'Check SQLite availability, disk space and write permissions; confirm the prior map version is still current.',
  ),
  area_publish_invalid_selection: counter(
    'info',
    'Publication rejected an ineligible or duplicate roadway selection.',
    'Reload the draft and check that only eligible interior roadways are selected.',
  ),
  area_publish_stale_draft: counter(
    'info',
    'The requested draft was missing, replaced, or based on an older map version.',
    'Reload and review the current draft; check for concurrent editors if counts rise.',
  ),

  coverage_map_version_unavailable: counter(
    'warn',
    'The requested graph was missing or not available for the map.',
    'Check that the intended version is still available to the map and ask the client to refresh.',
  ),
  coverage_graph_mismatch: counter(
    'warn',
    'The submitted graph did not match the stored graph.',
    'Check API and app release compatibility and refresh the area data.',
  ),
  coverage_policy_mismatch: counter(
    'warn',
    'The submitted coverage policy did not match the stored policy.',
    'Check rollout timing and whether installed clients are using older area bundles.',
  ),
  coverage_settings_mismatch: counter(
    'warn',
    'The submitted matcher settings did not match the stored settings.',
    'Check that the client used the settings from the map bundle it is submitting against.',
  ),
  coverage_invalid_sections: counter(
    'info',
    'The submission contained duplicate or non-required roadway sections.',
    'Check client compatibility; reproduce with synthetic section IDs.',
  ),
  coverage_payload_conflict: counter(
    'info',
    'A previously accepted walk was retried with different data.',
    'Check that pending submissions retry the same finalized payload.',
  ),

  auth_origin_rejected: counter(
    'warn',
    'A browser origin was not allowed for the request or a bearer request included a browser origin.',
    'Check the deployed web origin and reverse-proxy configuration if legitimate users are affected.',
  ),
  auth_csrf_rejected: counter(
    'warn',
    'The CSRF value for sign-in or an authenticated mutation did not match.',
    'Check cookie and header forwarding and reproduce with a fresh browser session.',
  ),
  auth_challenge_expired_or_used: counter(
    'info',
    'A sign-in challenge was missing, expired, or already used.',
    'Retry with a new challenge; investigate repeated failures across users.',
  ),
  auth_google_verification_failed: counter(
    'warn',
    'The server could not verify a Google credential.',
    'Check client ID configuration and provider reachability. This count alone does not indicate an outage.',
  ),
  auth_nonce_mismatch: counter(
    'warn',
    'The verified web credential did not match the sign-in challenge.',
    'Check challenge renewal and ensure the browser obtains a fresh credential after retrying.',
  ),
  auth_beta_access_denied: counter(
    'info',
    'The verified account did not have beta access.',
    'Check the approved enrollment flow without exposing the account identity in logs.',
  ),
  http_rate_limited: counter(
    'warn',
    'The server request limiter rejected a request.',
    'Check request volume and proxy configuration before changing the limit.',
  ),
} as const;

type Registry = typeof diagnosticRegistry;
export type DiagnosticCode = keyof Registry;
export type DiagnosticCodeFor<E extends DiagnosticEvent> = {
  [C in DiagnosticCode]: Registry[C]['event'] extends E ? C : never;
}[DiagnosticCode];
export type AreaImportCode<S extends AreaImportStage> = {
  [C in DiagnosticCode]: Extract<Registry[C]['stage'], S> extends never ? never : C;
}[DiagnosticCode];
