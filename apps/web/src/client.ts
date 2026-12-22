import { createTRPCClient, httpLink, TRPCClientError } from '@trpc/client';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '@pathmark/api/router';

// Type-only server import: no SQLite, credentials or backend runtime in the browser bundle.
export type RouterInputs = inferRouterInputs<AppRouter>;
export type RouterOutputs = inferRouterOutputs<AppRouter>;
export type SessionView = RouterOutputs['getSession'];
export type MapView = RouterOutputs['listMaps'][number];
export type WalkView = RouterOutputs['listWalks'][number];
export type InviteView = RouterOutputs['createInvite'];
export type InvitePreview = RouterOutputs['previewInvite'];
export function createApi(csrfToken?: string, onUnauthorized?: () => void) {
  return createTRPCClient<AppRouter>({
    links: [
      httpLink({
        url: '/api/trpc',
        headers: () => (csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        fetch: async (url, options) => {
          const response = await fetch(url, {
            ...options,
            credentials: 'same-origin',
            cache: 'no-store',
          });
          if (response.status === 401) onUnauthorized?.();
          return response;
        },
      }),
    ],
  });
}
export type ApiClient = ReturnType<typeof createApi>;
export const anonymousApi = createApi();
export function apiErrorMessage(error: unknown) {
  if (error instanceof TRPCClientError) {
    const status = (error as TRPCClientError<AppRouter>).data;
    if (status?.path === 'importMapArea') {
      if (status.code === 'SERVICE_UNAVAILABLE')
        return 'The server’s regional road data is unavailable. Your boundary is still here. Try again later.';
      if (status.code === 'UNPROCESSABLE_CONTENT')
        return 'This boundary is outside the area covered by the server’s regional road data.';
    }
    if (status?.path === 'saveMapRoutes' || status?.path === 'previewMapRouteSplit') {
      if (status.code === 'CONFLICT')
        return 'The map or its routes changed. Reload the routes to continue.';
    }
    if (status?.httpStatus === 401) return 'Sign in to continue.';
    if (status?.httpStatus === 403) return 'You do not have access to this action.';
    if (status?.httpStatus === 404)
      return 'This item is unavailable, or you do not have access to it.';
    if (status?.httpStatus === 400) return 'Check the details and try again.';
    if (status?.httpStatus === 429) return 'Too many requests. Wait a minute and try again.';
  }
  return 'The request failed. Try again.';
}
export function isUnauthorized(error: unknown) {
  return (
    error instanceof TRPCClientError &&
    (error.data as { httpStatus?: number } | undefined)?.httpStatus === 401
  );
}
