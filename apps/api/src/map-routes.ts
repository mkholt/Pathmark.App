import { z } from 'zod';
import { pointAt } from '../../../packages/graph-codec/src/geometry.ts';
import type { MapPacket } from '../../../packages/maps/src/index.ts';

export const maxMapRoutes = 50;
export const routeCount = z.number().int().min(2).max(maxMapRoutes);
export const routesSchema = z
  .array(
    z
      .object({
        name: z.string().trim().min(1).max(120),
        chunkIds: z.array(z.number().int().positive()).min(1).max(10000),
      })
      .strict(),
  )
  .min(2)
  .max(maxMapRoutes);
export type MapRoutes = z.infer<typeof routesSchema>;

export function validRoutePartition(routes: MapRoutes, packet: MapPacket) {
  const unassigned = new Set(packet.matcher.requiredChunkIds);
  const names = new Set(routes.map(({ name }) => name.toLowerCase()));
  return (
    names.size === routes.length &&
    routes.every(({ chunkIds }) => chunkIds.every((id) => unassigned.delete(id))) &&
    unassigned.size === 0
  );
}

type Section = { id: number; length: number; center: readonly [number, number] };

// Cut along the widest axis to group nearby sections. At each cut, aim for
// the fraction of roadway length needed by the routes on that side, without
// splitting a section or leaving too few sections for the remaining routes.
export function partitionSections(sections: Section[], count: number): MapRoutes {
  const parts: MapRoutes = [];
  function split(group: Section[], count: number) {
    if (count === 1) {
      parts.push({ name: `Route ${parts.length + 1}`, chunkIds: group.map(({ id }) => id) });
      return;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity,
      total = 0;
    for (const {
      center: [x, y],
      length,
    } of group) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      total += length;
    }
    const axis = maxX - minX >= maxY - minY ? 0 : 1;
    group.sort((a, b) => a.center[axis] - b.center[axis] || a.id - b.id);
    const left = Math.floor(count / 2),
      right = count - left,
      target = (total * left) / count;
    let cut = left,
      best = Infinity,
      length = 0;
    for (let i = 1; i <= group.length - right; i++) {
      length += group[i - 1].length;
      if (i < left) continue;
      const error = Math.abs(length - target);
      if (error < best) {
        cut = i;
        best = error;
      }
    }
    split(group.slice(0, cut), left);
    split(group.slice(cut), right);
  }
  split([...sections], count);
  return parts;
}

export function autoSplitRoutes(packet: MapPacket, count: number) {
  const { chunks, edges } = packet.matcher.graph;
  return partitionSections(
    chunks
      .filter((chunk) => chunk.required)
      .map((chunk) => ({
        id: chunk.id,
        length: chunk.endM - chunk.startM,
        center: pointAt(edges[chunk.edgeId - 1].geometry, (chunk.startM + chunk.endM) / 2),
      })),
    count,
  );
}
