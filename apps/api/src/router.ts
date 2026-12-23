import { areaPreview } from './area-preview.ts';
import { decodePolygon } from '../../../packages/maps/src/boundary.ts';
import {
  areaBounds,
  boundarySchema,
  prepareAreaDraft,
  draftView,
  convertAreaDraft,
  InvalidRoadwaySelection,
} from './areas.ts';
import { OsmFetchError, type OsmFetcher } from './osm-source.ts';
import { logAreaImportFailure } from './area-import-log.ts';
import {
  graphIdSchema,
  coverageInput,
  coverageMismatch,
  coveredLength,
  manualCoverageInput,
  validCoverageSections,
} from './graphs.ts';
import {
  autoSplitRoutes,
  maxMapRoutes,
  routeCount,
  routesSchema,
  validRoutePartition,
} from './map-routes.ts';
import { initTRPC, TRPCError } from '@trpc/server';
import { z } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import type { Store, Account } from './store.ts';
import type { RequestDiagnostics } from './operation-log.ts';
import type { AreaImportStage } from './diagnostic-registry.ts';

export interface Context {
  store: Store;
  user: Account | null;
  transport: 'session' | 'bearer' | 'anonymous';
  csrf: string | null;
  betaAccessDenied?: boolean;
  csrfHeader?: string;
  origin?: string;
  webOrigin: string;
  sessionToken?: string;
  clearSession: () => void;
  fetchOsm?: OsmFetcher;
  readSnapshotExtent?: () => Promise<[number, number, number, number] | null>;
  diagnostics?: RequestDiagnostics;
  webLogin?: {
    prepare: () =>
      { enabled: false } | { enabled: true; clientId: string; nonce: string; expiresAt: number };
    signIn: (credential: string) => Promise<Account & { csrfToken: string }>;
  };
}
const t = initTRPC.context<Context>().create({
  errorFormatter({ shape, error }) {
    // Never expose provider errors, SQL, account identity or stack traces.
    return {
      ...shape,
      message:
        error.code === 'INTERNAL_SERVER_ERROR'
          ? 'The request could not be completed.'
          : shape.message,
      data: { code: shape.data.code, httpStatus: shape.data.httpStatus, path: shape.data.path },
    };
  },
});
const denied = () => {
  throw new TRPCError({ code: 'NOT_FOUND', message: 'This item is unavailable.' });
};
export const betaAccessMessage =
  'This Google account does not have beta access. Ask a Pathmark admin to add your Google account email.';
const authenticated = t.procedure.use(({ ctx, next }) => {
  if (ctx.betaAccessDenied) throw new TRPCError({ code: 'FORBIDDEN', message: betaAccessMessage });
  if (ctx.transport === 'bearer' && ctx.origin !== undefined) {
    ctx.diagnostics?.count('auth_origin_rejected');
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Browser bearer requests are not allowed.' });
  }
  if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Sign in to continue.' });
  return next({ ctx: { ...ctx, user: ctx.user } });
});
const mutation = authenticated.use(({ ctx, next }) => {
  if (ctx.transport === 'bearer') {
    if (ctx.origin !== undefined)
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Browser bearer requests are not allowed.',
      });
  } else {
    const a = Buffer.from(ctx.csrf ?? ''),
      b = Buffer.from(ctx.csrfHeader ?? '');
    if (
      ctx.origin !== ctx.webOrigin ||
      !a.length ||
      a.length !== b.length ||
      !timingSafeEqual(a, b)
    ) {
      ctx.diagnostics?.count(
        ctx.origin !== ctx.webOrigin ? 'auth_origin_rejected' : 'auth_csrf_rejected',
      );
      throw new TRPCError({ code: 'FORBIDDEN', message: 'Invalid request origin or CSRF token.' });
    }
  }
  return next();
});
const name = z.string().trim().min(1).max(120);
const id = z.uuid();
const mapInput = z.object({ name, description: z.string().trim().max(1000).optional() }).strict();
const inviteInput = z.object({ token: z.string().regex(/^[a-fA-F0-9]{64}$/) }).strict();

const routeMapInput = z.object({ mapId: id, graphId: graphIdSchema });
const staleRoutePlan = () =>
  new TRPCError({
    code: 'CONFLICT',
    message: 'The map or its routes changed. Reload the routes before saving again.',
  });
function currentRouteGraph(store: Store, { mapId, graphId }: z.infer<typeof routeMapInput>) {
  const packet = store.mapGraph(mapId) === graphId ? store.graph(graphId) : null;
  if (!packet) throw staleRoutePlan();
  return packet;
}

const areaImports = new Set<string>();
export const appRouter = t.router({
  getWebSignInOptions: t.procedure.query(
    ({ ctx }) => ctx.webLogin?.prepare() ?? { enabled: false as const },
  ),
  signInWithGoogle: t.procedure
    .input(z.object({ credential: z.string().min(1).max(8192) }).strict())
    .mutation(async ({ ctx, input }) => {
      if (!ctx.webLogin)
        throw new TRPCError({
          code: 'SERVICE_UNAVAILABLE',
          message: 'Google sign-in has not been configured.',
        });
      const session = await ctx.webLogin.signIn(input.credential);
      return { ...session, email: ctx.store.accountEmail(session.id) };
    }),
  getSession: authenticated.query(({ ctx }) => ({
    ...ctx.user,
    email: ctx.store.accountEmail(ctx.user.id),
    csrfToken: ctx.csrf ?? '',
  })),
  logout: mutation.mutation(({ ctx }) => {
    if (ctx.sessionToken) ctx.store.deleteSession(ctx.sessionToken);
    ctx.clearSession();
    return null;
  }),
  listGraphs: authenticated.query(({ ctx }) => ctx.store.listGraphs(ctx.user)),
  assignMapGraph: mutation
    .input(z.object({ id, graphId: graphIdSchema }).strict())
    .mutation(({ ctx, input }) => {
      if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
      if (!ctx.store.canUseGraph(ctx.user, input.graphId)) return denied();
      ctx.store.assignGraph(input.id, input.graphId);
      return ctx.store.graph(input.graphId)!.descriptor;
    }),
  getArea: authenticated.input(z.object({ id }).strict()).query(({ ctx, input }) => {
    const map = ctx.store.listMaps(ctx.user).find((m) => m.id === input.id);
    if (!map) return denied();
    const packet = map.graphId ? ctx.store.graph(map.graphId) : null;
    const graph = packet?.descriptor ?? null;
    const sharedChunkIds = graph ? ctx.store.coverage(map.id, graph) : [];
    return {
      ...map,
      graph,
      sharedChunkIds,
      routePlan: packet ? ctx.store.routePlan(map.id, packet.descriptor.id) : null,
      preview: packet ? areaPreview(packet.overlay) : null,
      sharedLengthM: packet ? coveredLength(sharedChunkIds, packet) : 0,
      fetchedAt: new Date().toISOString(),
    };
  }),
  getMapCoverage: authenticated.input(z.object({ id }).strict()).query(({ ctx, input }) => {
    if (!ctx.store.canEdit(ctx.user, input.id) && !ctx.store.canWalk(ctx.user, input.id))
      return denied();
    const graphId = ctx.store.mapGraph(input.id);
    const packet = graphId ? ctx.store.graph(graphId) : null;
    if (!packet) return null;
    return {
      bounds: packet.overlay.bounds,
      pieces: packet.overlay.pieces,
      requiredChunkCount: packet.overlay.requiredChunkCount,
      sharedChunkIds: ctx.store.coverage(input.id, packet.descriptor),
      walks: ctx.store.mapCoverageWalks(ctx.user, input.id, packet),
    };
  }),
  getMapRoutes: authenticated.input(z.object({ id }).strict()).query(({ ctx, input }) => {
    const canEdit = ctx.store.canEdit(ctx.user, input.id);
    if (!canEdit && !ctx.store.canWalk(ctx.user, input.id)) return denied();
    const graphId = ctx.store.mapGraph(input.id);
    const packet = graphId ? ctx.store.graph(graphId) : null;
    if (!packet) return denied();
    return {
      graphId: packet.descriptor.id,
      plan: ctx.store.routePlan(input.id, packet.descriptor.id),
      maxRoutes: Math.min(maxMapRoutes, packet.matcher.requiredChunkIds.length),
      bounds: packet.overlay.bounds,
      pieces: packet.overlay.pieces,
      canEdit,
    };
  }),
  previewMapRouteSplit: authenticated
    .input(routeMapInput.extend({ count: routeCount }).strict())
    .query(({ ctx, input }) => {
      if (!ctx.store.canEdit(ctx.user, input.mapId)) return denied();
      const packet = currentRouteGraph(ctx.store, input);
      if (input.count > packet.matcher.requiredChunkIds.length)
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'There are not enough roadway sections for that many routes.',
        });
      return autoSplitRoutes(packet, input.count);
    }),
  saveMapRoutes: mutation
    .input(routeMapInput.extend({ expectedRevision: id.nullable(), routes: routesSchema }).strict())
    .mutation(({ ctx, input }) => {
      if (!ctx.store.canEdit(ctx.user, input.mapId)) return denied();
      const packet = currentRouteGraph(ctx.store, input);
      if (!validRoutePartition(input.routes, packet))
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            'Use a different name for each route and assign every required roadway section exactly once.',
        });
      const plan = ctx.store.saveRoutePlan(
        input.mapId,
        input.graphId,
        input.expectedRevision,
        input.routes,
      );
      if (!plan) throw staleRoutePlan();
      return plan;
    }),
  getManualCoverage: authenticated.input(z.object({ id }).strict()).query(({ ctx, input }) => {
    if (!ctx.store.canWalk(ctx.user, input.id)) return denied();
    const graphId = ctx.store.mapGraph(input.id);
    const packet = graphId ? ctx.store.graph(graphId) : null;
    if (!packet) return denied();
    return {
      graphId: packet.descriptor.id,
      bounds: packet.overlay.bounds,
      pieces: packet.overlay.pieces,
      sharedChunkIds: ctx.store.coverage(input.id, packet.descriptor),
      entries: ctx.store.manualCoverageEntries(ctx.user, input.id),
    };
  }),
  addManualCoverage: mutation.input(manualCoverageInput).mutation(({ ctx, input }) => {
    if (!ctx.store.canWalk(ctx.user, input.mapId)) return denied();
    const packet = ctx.store.graph(input.graphId);
    if (!packet || ctx.store.mapGraph(input.mapId) !== input.graphId)
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'The roadway map changed. Reload it and select the sections again.',
      });
    if (!validCoverageSections(input.chunkIds, packet))
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Select only required roadway sections.',
      });
    if (!ctx.store.addManualCoverage(ctx.user, input))
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'This manual entry was already saved with a different selection.',
      });
    return null;
  }),
  removeManualCoverage: mutation
    .input(z.object({ mapId: id, entryId: id }).strict())
    .mutation(({ ctx, input }) => {
      if (!ctx.store.canWalk(ctx.user, input.mapId)) return denied();
      ctx.store.removeManualCoverage(ctx.user, input.mapId, input.entryId);
      return null;
    }),
  submitCoverage: mutation.input(coverageInput).mutation(({ ctx, input }) => {
    if (!ctx.store.canWalk(ctx.user, input.mapId)) return denied();
    const packet = ctx.store.graph(input.graphId);
    const rejection =
      !packet || !ctx.store.hasMapVersion(input.mapId, input.graphId)
        ? 'map_version_unavailable'
        : coverageMismatch(input, packet);
    if (!packet || rejection) {
      ctx.diagnostics?.count(`coverage_${rejection ?? 'map_version_unavailable'}`);
      throw new TRPCError({
        code: 'CONFLICT',
        message:
          'The roadway graph or coverage policy has changed. Keep the local walk and refresh the area.',
      });
    }
    const receipt = ctx.store.submitCoverage(ctx.user, input);
    if (receipt === 'deleted')
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'This walk was deleted and cannot be uploaded again.',
      });
    if (!receipt) {
      ctx.diagnostics?.count('coverage_payload_conflict');
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'This walk was already shared with different data.',
      });
    }
    return { ...receipt, confirmedLengthM: coveredLength(input.confirmedChunkIds, packet) };
  }),
  listCoverageWalks: authenticated.query(({ ctx }) => ctx.store.listCoverageWalks(ctx.user)),
  setCoverageWalkHidden: mutation
    .input(z.object({ id, hidden: z.boolean() }).strict())
    .mutation(({ ctx, input }) => {
      if (!ctx.store.setCoverageWalkHidden(ctx.user, input.id, input.hidden)) return denied();
      return null;
    }),
  undoCoverageWalk: mutation.input(z.object({ id }).strict()).mutation(({ ctx, input }) => {
    if (!ctx.store.undoCoverageWalk(ctx.user, input.id)) return denied();
    return null;
  }),
  getCoverageWalk: authenticated.input(z.object({ id }).strict()).query(({ ctx, input }) => {
    const walk = ctx.store.listCoverageWalks(ctx.user, input.id).at(0) ?? null;
    return { walk, deleted: !walk && ctx.store.wasCoverageWalkDeleted(ctx.user, input.id) };
  }),
  restoreCoverageWalk: mutation.input(z.object({ id }).strict()).mutation(({ ctx, input }) => {
    if (!ctx.store.restoreCoverageWalk(ctx.user, input.id)) return denied();
    return null;
  }),
  deleteUndoneCoverageWalk: mutation.input(z.object({ id }).strict()).mutation(({ ctx, input }) => {
    const result = ctx.store.deleteUndoneCoverageWalk(ctx.user, input.id);
    if (result === 'missing') return denied();
    if (result === 'active')
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'Undo this walk’s coverage before deleting it.',
      });
    return null;
  }),
  getMapBundle: authenticated
    .input(z.object({ id, graphId: graphIdSchema.optional() }).strict())
    .query(({ ctx, input }) => {
      if (!ctx.store.listMaps(ctx.user).some((map) => map.id === input.id)) return denied();
      const graphId = input.graphId ?? ctx.store.mapGraph(input.id);
      if (!graphId || !ctx.store.hasMapVersion(input.id, graphId)) return denied();
      return ctx.store.graph(graphId) ?? denied();
    }),
  getMapDraft: authenticated.input(z.object({ id }).strict()).query(({ ctx, input }) => {
    if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
    const draft = ctx.store.draft(input.id);
    return draft ? draftView(draft) : null;
  }),
  getMapEditorArea: authenticated.input(z.object({ id }).strict()).query(({ ctx, input }) => {
    if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
    const graphId = ctx.store.mapGraph(input.id);
    const draft = ctx.store.draft(input.id);
    if (draft && draft.baseGraphId === graphId)
      return {
        draft: draftView(draft),
        rings: decodePolygon(draft.boundary.geometry.coordinates),
      };
    const packet = graphId ? ctx.store.graph(graphId) : null;
    return {
      draft: null,
      rings: packet
        ? decodePolygon(packet.overlay.boundary.features[0].geometry.coordinates)
        : null,
    };
  }),
  getMapImportExtent: authenticated
    .input(z.object({ id }).strict())
    .query(async ({ ctx, input }) => {
      if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
      return (await ctx.readSnapshotExtent?.()) ?? null;
    }),
  importMapArea: mutation
    .input(
      z
        .object({ id, boundary: boundarySchema, osmXml: z.string().max(10_000_000).optional() })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
      if (areaImports.has(input.id) || areaImports.size >= 2)
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: 'Another map import is running. Wait and retry.',
        });
      let bounds: ReturnType<typeof areaBounds>;
      try {
        bounds = areaBounds(input.boundary);
      } catch (error) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: error instanceof Error ? error.message : 'Invalid area boundary.',
        });
      }
      const baseGraphId = ctx.store.mapGraph(input.id);
      const sourceKind = input.osmXml === undefined ? 'snapshot' : 'upload';
      const started = performance.now();
      let stage: AreaImportStage = 'fetch_source';
      let sourceBytes: number | undefined;
      let reviewRoadCount: number | undefined;
      areaImports.add(input.id);
      try {
        const source =
          input.osmXml !== undefined
            ? {
                xml: input.osmXml,
                url: 'uploaded-public-osm-source',
                retrievedAt: new Date().toISOString(),
              }
            : await ctx.fetchOsm?.(bounds);
        if (!source) throw new OsmFetchError('source_not_configured');
        stage = 'build_draft';
        sourceBytes = Buffer.byteLength(source.xml);
        if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
        const draft = prepareAreaDraft(
          input.id,
          ctx.store.map(input.id)!.name,
          input.boundary,
          source,
          baseGraphId,
        );
        reviewRoadCount = draft.roads.length;
        stage = 'save_draft';
        ctx.store.saveDraft(draft);
        return draftView(draft);
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        logAreaImportFailure(stage, sourceKind, started, error, sourceBytes, reviewRoadCount);
        if (stage === 'fetch_source') {
          if (error instanceof OsmFetchError && error.reason === 'snapshot_outside_coverage')
            throw new TRPCError({
              code: 'UNPROCESSABLE_CONTENT',
              message:
                'This boundary is outside the area covered by the server’s regional road data.',
            });
          if (error instanceof OsmFetchError && error.reason === 'source_response_too_large')
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'Choose a smaller area and try again.',
            });
          throw new TRPCError({
            code: 'SERVICE_UNAVAILABLE',
            message: 'The server’s regional road data is unavailable. Try again later.',
          });
        }
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            'Area import failed. Check the polygon/source or choose a smaller area and retry.',
        });
      } finally {
        areaImports.delete(input.id);
      }
    }),
  publishMapArea: mutation
    .input(
      z
        .object({
          id,
          draftId: id,
          requiredWayIds: z
            .array(z.string().regex(/^[0-9]+$/))
            .min(1)
            .max(2000),
          reviewed: z.literal(true),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => {
      if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
      const draft = ctx.store.draft(input.id);
      if (!draft || draft.id !== input.draftId) {
        ctx.diagnostics?.count('area_publish_stale_draft');
        return denied();
      }
      let packet;
      try {
        packet = convertAreaDraft(draft, ctx.store.map(input.id)!.name, input.requiredWayIds);
      } catch (error) {
        if (error instanceof InvalidRoadwaySelection)
          ctx.diagnostics?.count('area_publish_invalid_selection');
        else ctx.diagnostics?.publishFailure('conversion_failed');
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            'Select eligible interior roadways only. Context paths are not coverage targets.',
        });
      }
      let saved: boolean;
      try {
        saved = ctx.store.publishDraft(input.id, input.draftId, packet);
      } catch (error) {
        ctx.diagnostics?.publishFailure('save_failed');
        throw error;
      }
      if (!saved) {
        ctx.diagnostics?.count('area_publish_stale_draft');
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'The map or draft changed. Reload and review it again.',
        });
      }
      return packet.descriptor;
    }),
  listMaps: authenticated
    .input(z.object({ includePreviews: z.boolean() }).strict().optional())
    .query(({ ctx, input }) => {
      const maps = ctx.store.listMaps(ctx.user);
      return maps.map((map) => {
        const packet = input?.includePreviews && map.graphId ? ctx.store.graph(map.graphId) : null;
        return {
          ...map,
          ...(input?.includePreviews && { preview: packet ? areaPreview(packet.overlay) : null }),
        };
      });
    }),
  createMap: mutation
    .input(
      mapInput.extend({ graphId: graphIdSchema.optional(), joinAsWalker: z.boolean().optional() }),
    )
    .mutation(({ ctx, input }) => {
      if (!ctx.user.isAdmin && !ctx.store.settings().allowMapCreation)
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Map creation is disabled.' });
      if (input.graphId && !ctx.store.canUseGraph(ctx.user, input.graphId)) return denied();
      return ctx.store.createMap(ctx.user, input);
    }),
  updateMap: mutation.input(mapInput.extend({ id })).mutation(({ ctx, input }) => {
    if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
    ctx.store.updateMap(input.id, input);
    return null;
  }),
  deleteMap: mutation.input(z.object({ id }).strict()).mutation(({ ctx, input }) => {
    if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
    ctx.store.deleteMap(input.id);
    return null;
  }),
  exportMapCoverage: authenticated.input(z.object({ id }).strict()).query(({ ctx, input }) => {
    if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
    return ctx.store.exportCoverage(ctx.store.map(input.id)!);
  }),
  createInvite: mutation.input(z.object({ id }).strict()).mutation(({ ctx, input }) => {
    if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
    return ctx.store.createInvite(input.id);
  }),
  revokeInvite: mutation
    .input(z.object({ id, inviteId: id }).strict())
    .mutation(({ ctx, input }) => {
      if (!ctx.store.canEdit(ctx.user, input.id)) return denied();
      ctx.store.revokeInvite(input.id, input.inviteId);
      return null;
    }),
  // Preview is a mutation so the bearer invitation code never enters GET URLs/access logs.
  previewInvite: mutation
    .input(inviteInput)
    .mutation(({ ctx, input }) => ctx.store.preview(input.token, ctx.user.id) ?? denied()),
  joinMap: mutation
    .input(inviteInput)
    .mutation(({ ctx, input }) => ctx.store.join(input.token, ctx.user.id) ?? denied()),
  listWalks: authenticated.query(({ ctx }) => ctx.store.listWalks(ctx.user)),
  createWalk: mutation.input(z.object({ id, name }).strict()).mutation(({ ctx, input }) => {
    if (!ctx.store.canWalk(ctx.user, input.id)) return denied();
    return ctx.store.createWalk(input.id, ctx.user.id, input.name);
  }),
  updateWalk: mutation.input(z.object({ id, name }).strict()).mutation(({ ctx, input }) => {
    if (!ctx.store.ownWalk(ctx.user, input.id)) return denied();
    ctx.store.updateWalk(input.id, input.name);
    return null;
  }),
  deleteWalk: mutation.input(z.object({ id }).strict()).mutation(({ ctx, input }) => {
    if (!ctx.store.ownWalk(ctx.user, input.id)) return denied();
    ctx.store.deleteWalk(input.id);
    return null;
  }),
  grantBetaAccess: mutation
    .input(z.object({ email: z.string().trim().max(254).pipe(z.email()) }).strict())
    .mutation(({ ctx, input }) => {
      if (!ctx.user.isAdmin)
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Admin access required.' });
      return ctx.store.grantBetaAccess(input.email);
    }),
  getSettings: authenticated.query(({ ctx }) => {
    if (!ctx.user.isAdmin)
      throw new TRPCError({ code: 'FORBIDDEN', message: 'Admin access required.' });
    return ctx.store.settings();
  }),
  updateSettings: mutation
    .input(z.object({ allowMapCreation: z.boolean() }).strict())
    .mutation(({ ctx, input }) => {
      if (!ctx.user.isAdmin)
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Admin access required.' });
      ctx.store.setSettings(input.allowMapCreation);
      return null;
    }),
});
export type AppRouter = typeof appRouter;
