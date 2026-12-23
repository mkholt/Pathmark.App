import { apiOrigin } from '../site.ts';
import { createTRPCClient, httpLink, TRPCClientError } from '@trpc/client';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '@pathmark/api/router';
import type { WalkShareRejection } from '../participant-store.ts';

export type RouterInputs = inferRouterInputs<AppRouter>;
export type RouterOutputs = inferRouterOutputs<AppRouter>;
export type Session = RouterOutputs['getSession'];
export type Area = RouterOutputs['listMaps'][number];
export type Walk = RouterOutputs['listWalks'][number];

type TrpcFetch = NonNullable<Parameters<typeof httpLink>[0]['fetch']>;
type MobileTransport = (
  input: Parameters<TrpcFetch>[0],
  init?: RequestInit,
) => Promise<Awaited<ReturnType<TrpcFetch>> & { status: number }>;

// Native only: the provider owns saved credentials. No token in app storage, URLs or logs.
export function createMobileApi(
  origin: string,
  token: () => Promise<string>,
  expired: () => void,
  transport: MobileTransport,
) {
  return createTRPCClient<AppRouter>({
    links: [
      httpLink({
        url: `${apiOrigin(origin)}/api/trpc`,
        headers: async () => ({ Authorization: `Bearer ${await token()}` }),
        fetch: async (url, options) => {
          const response = await transport(url, {
            ...options,
            credentials: 'omit',
            redirect: 'error',
          });
          if (response.status === 401) expired();
          return response;
        },
      }),
    ],
  });
}
export type MobileApi = ReturnType<typeof createMobileApi>;

export type ActiveSession = { session: Session; api: MobileApi; offline: boolean };
export function activeSession(session: Session, api: MobileApi, offline = false): ActiveSession {
  // The tRPC client is a callable proxy. Passing it directly to a React state setter
  // invokes it as an updater instead of storing it. Always publish the entire session as data.
  return { session, api, offline };
}
export function mobileError(error: unknown) {
  if (error instanceof TRPCClientError) {
    const status = (error as TRPCClientError<AppRouter>).data;
    if (status?.path === 'importMapArea') {
      if (status.code === 'SERVICE_UNAVAILABLE')
        return 'The server’s regional road data is unavailable. Try again later.';
      if (status.code === 'UNPROCESSABLE_CONTENT')
        return 'This boundary is outside the area covered by the server’s regional road data.';
    }
    switch (status?.httpStatus) {
      case 401:
        return 'Your session expired. Sign in again. Local walks remain on this device.';
      case 403:
        return 'You do not have access to this action.';
      case 404:
        return 'This item is unavailable, or your access has changed.';
      case 400:
        return 'Check the details and try again.';
      case 409:
        return 'The map or walk data differs from the server. Keep the saved walk and check the area for updates.';
      case 429:
        return 'Too many requests. Wait a minute and try again.';
    }
  }
  return 'Could not reach the service. Check your connection and retry. Local collection is unaffected.';
}

// The server uses NOT_FOUND for map-scoped access and FORBIDDEN for account-wide beta denial.
export function walkShareRejection(error: unknown): WalkShareRejection | undefined {
  if (!(error instanceof TRPCClientError)) return;
  switch ((error.data as { code?: string } | undefined)?.code) {
    case 'NOT_FOUND':
      return 'unavailable';
    case 'CONFLICT':
      return 'conflict';
    case 'PRECONDITION_FAILED':
      return 'deleted';
    case 'BAD_REQUEST':
      return 'invalid';
  }
}

export function canUseOfflineCache(error: unknown) {
  const status =
    error instanceof TRPCClientError
      ? (error.data as { httpStatus?: number } | undefined)?.httpStatus
      : undefined;
  return status === undefined || status >= 500;
}

// Coalesce concurrent native SDK calls without retaining credentials after the in-flight request.
export function singleFlight<T>(request: () => Promise<T>) {
  let flight: Promise<T> | undefined;
  return () => {
    flight ??= Promise.resolve()
      .then(request)
      .finally(() => {
        flight = undefined;
      });
    return flight;
  };
}
