import type { ApiClient, RouterInputs, RouterOutputs } from '../src/client';

// Compile-only contract tests. No duplicate DTO definitions or generated files.
export function checkContract(client: ApiClient) {
  const input: RouterInputs['createMap'] = { name: 'Map', description: 'Details' };
  void client.createMap.mutate(input);
  void client.listMaps.query();
  void client.getWebSignInOptions.query();
  void client.signInWithGoogle.mutate({ credential: 'synthetic-id-token' });
  // @ts-expect-error the server accepts an ID token, not caller-asserted privileges
  void client.signInWithGoogle.mutate({ credential: 'synthetic-id-token', isAdmin: true });
  // @ts-expect-error procedure names are inferred from the actual server router
  void client.unknownProcedure.query();
  // @ts-expect-error name is required by the server input schema
  void client.createMap.mutate({ description: 'No name' });
  // @ts-expect-error system setting is boolean, not string
  void client.updateSettings.mutate({ allowMapCreation: 'true' });
  // @ts-expect-error no public global creator/walker account tier
  const tier: RouterOutputs['getSession']['role'] = 'creator';
  return tier;
}
