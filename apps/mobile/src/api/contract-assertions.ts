import type { MobileApi } from '@/api/client';
// Compile-only assertions. Never called by the app; router input/output types remain the contract.
export function mobileContractAssertions(api: MobileApi) {
  // @ts-expect-error Procedure names come from the backend router.
  void api.uploadRawGps.mutate({});
  // @ts-expect-error Names alone cannot identify a graph-bound area.
  void api.getArea.query({ name: 'Area' });
  // @ts-expect-error Raw locations are not part of the sharing contract.
  void api.submitCoverage.mutate({ latitude: 0, longitude: 0 });
}
