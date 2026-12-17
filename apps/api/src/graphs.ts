import { z } from 'zod';
import type { MapPacket } from '../../../packages/maps/src/index.ts';
export const graphIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
export const coverageInput = z
  .object({
    mapId: z.uuid(),
    graphId: graphIdSchema,
    graphFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    policyFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    settingsFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    localWalkId: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/),
    startedAtMs: z.number().int().nonnegative(),
    stoppedAtMs: z.number().int().nonnegative(),
    confirmedChunkIds: z.array(z.number().int().positive()).max(5000),
  })
  .strict()
  .refine(
    (v) => v.stoppedAtMs >= v.startedAtMs && v.stoppedAtMs <= Date.now() + 60_000,
    'Invalid walk times.',
  );
export const manualCoverageInput = z
  .object({
    mapId: z.uuid(),
    entryId: z.uuid(),
    graphId: graphIdSchema,
    chunkIds: z.array(z.number().int().positive()).min(1).max(5000),
  })
  .strict();
export type ManualCoverageInput = z.infer<typeof manualCoverageInput>;
export type CoverageInput = z.infer<typeof coverageInput>;
export type CoverageMismatch =
  'graph_mismatch' | 'policy_mismatch' | 'settings_mismatch' | 'invalid_sections';

export function coverageMismatch(input: CoverageInput, packet: MapPacket): CoverageMismatch | null {
  const d = packet.descriptor;
  if (input.graphId !== d.id || input.graphFingerprint !== d.graphFingerprint)
    return 'graph_mismatch';
  if (input.policyFingerprint !== d.policyFingerprint) return 'policy_mismatch';
  if (input.settingsFingerprint !== d.settingsFingerprint) return 'settings_mismatch';
  if (!validCoverageSections(input.confirmedChunkIds, packet)) return 'invalid_sections';
  return null;
}
export function validCoverageSections(ids: readonly number[], packet: MapPacket) {
  const required = new Set(packet.matcher.requiredChunkIds);
  return new Set(ids).size === ids.length && ids.every((id) => required.has(id));
}
export function coveredLength(ids: readonly number[], packet: MapPacket) {
  const selected = new Set(ids);
  return packet.matcher.graph.chunks
    .filter((c) => c.required && selected.has(c.id))
    .reduce((n, c) => n + c.endM - c.startM, 0);
}
