import { z } from 'zod';

export const roadIndexPath = (snapshotPath: string) => `${snapshotPath}.roads-v1.sqlite`;
const box = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export const roadIndexMetadata = z.object({
  dataAsOf: z.iso.datetime(),
  boxes: z.array(box),
  extent: box.nullable(),
});
export type RoadIndexMetadata = z.infer<typeof roadIndexMetadata>;
export type RoadNode = [id: string, lon: number, lat: number];
export type RoadWay = { nodes: RoadNode[]; tags: [string, string][] };

// The CROSS JOIN keeps SQLite on the R-tree first, then looks up matching ways by rowid.
export const roadIndexQuery = `
  SELECT CAST(ways.id AS TEXT) AS id, ways.payload
  FROM way_bounds AS bounds CROSS JOIN ways ON ways.id = bounds.id
  WHERE bounds.min_lon <= ? AND bounds.max_lon >= ?
    AND bounds.min_lat <= ? AND bounds.max_lat >= ?
  LIMIT ?`;
