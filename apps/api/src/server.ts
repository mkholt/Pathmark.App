import type { OsmFetcher } from './osm-source.ts';
import {
  regionalSnapshotExtentReader,
  regionalSnapshotFetcher,
  type SnapshotOptions,
} from './osm-snapshot.ts';
import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import staticFiles from '@fastify/static';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { TRPCError } from '@trpc/server';
import { OAuth2Client } from 'google-auth-library';
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PublicPages } from './public-pages.ts';
import { appRouter, betaAccessMessage, type Context } from './router.ts';
import { Store, type VerifiedIdentity } from './store.ts';
import { logRequestOutcome, operationCounts, type PublishFailure } from './operation-log.ts';

export const sessionCookie = '__Host-Pathmark-Session';
export const loginCookie = '__Host-Pathmark-Login';
const cookieOptions = { path: '/', secure: true, httpOnly: true, sameSite: 'lax' as const };
const loginCookieOptions = { ...cookieOptions, sameSite: 'strict' as const };
const equal = (a: string | undefined, b: string | undefined) => {
  const left = Buffer.from(a ?? ''),
    right = Buffer.from(b ?? '');
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
};
export interface ServerOptions {
  store: Store;
  webOrigin: string;
  googleClientId?: string;
  osmSnapshot?: SnapshotOptions;
  fetchOsm?: OsmFetcher;
  readSnapshotExtent?: Context['readSnapshotExtent'];
  bootstrapAdminSubject?: string;
  distPath?: string;
  publicPages?: PublicPages;
  production?: boolean;
  closeStoreOnShutdown?: boolean;
  // Injectable provider boundary for tests, never an HTTP login bypass.
  verifyIdentity?: (token: string) => Promise<VerifiedIdentity>;
}

export async function createServer(options: ServerOptions) {
  const { store } = options;
  const fetchOsm =
    options.fetchOsm ??
    (options.osmSnapshot ? regionalSnapshotFetcher(options.osmSnapshot) : undefined);
  const readSnapshotExtent =
    options.readSnapshotExtent ??
    (options.osmSnapshot ? regionalSnapshotExtentReader(options.osmSnapshot) : undefined);
  const origin = new URL(options.webOrigin);
  if (origin.protocol !== 'https:' || origin.origin !== options.webOrigin)
    throw new Error('WEB_ORIGIN must be an exact HTTPS origin.');
  const app = Fastify({ logger: false, bodyLimit: 24 * 1024 * 1024, trustProxy: false });
  const operations = operationCounts();
  const publishFailures = new WeakMap<FastifyRequest, PublishFailure>();
  app.addHook('onResponse', async (request, reply) => {
    const publishFailure = publishFailures.get(request);
    if (reply.statusCode < 500 && !publishFailure) return;
    const route = request.routeOptions.url;
    const path =
      route === '/api/trpc/:path'
        ? (request.params as { path?: unknown } | undefined)?.path
        : undefined;
    const procedure =
      typeof path === 'string' && Object.hasOwn(appRouter._def.procedures, path) ? path : undefined;
    logRequestOutcome(reply.statusCode, reply.elapsedTime, route, procedure, publishFailure);
  });
  app.addHook('onClose', () => operations.close());
  const google = new OAuth2Client(options.googleClientId);
  const verifyIdentity =
    options.verifyIdentity ??
    (async (token: string): Promise<VerifiedIdentity> => {
      if (!options.googleClientId || token.length > 8192) throw new Error('Sign-in unavailable.');
      const ticket = await google.verifyIdToken({
        idToken: token,
        audience: options.googleClientId,
      });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email || !payload.email_verified)
        throw new Error('Invalid sign-in.');
      return {
        subject: payload.sub,
        name: payload.name ?? '',
        email: payload.email,
        // For non-Gmail addresses, only managed Google accounts prove current email ownership.
        emailIsAuthoritative:
          payload.email.toLowerCase().endsWith('@gmail.com') || Boolean(payload.hd),
        nonce: payload.nonce,
      };
    });
  await app.register(cookie);
  app.addHook('onRequest', async (_request, reply) => {
    // Only Google's documented GIS endpoints are added. No wildcard script/connection origins.
    reply
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: blob: https://tiles.openfreemap.org; font-src 'self'; connect-src 'self' https://accounts.google.com/gsi/ https://tiles.openfreemap.org; frame-src https://accounts.google.com/gsi/; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    if (options.production) reply.header('Strict-Transport-Security', 'max-age=31536000');
  });
  await app.register(rateLimit, {
    max: 180,
    timeWindow: '1 minute',
    onExceeded: () => operations.count('http_rate_limited'),
    keyGenerator: (request) => {
      const credential = request.headers.authorization ?? request.cookies[sessionCookie];
      return credential ? createHash('sha256').update(credential).digest('hex') : request.ip;
    },
  });
  app.setErrorHandler((error, _request, reply) => {
    const status = (error as { statusCode?: number }).statusCode;
    return reply
      .code(status && [400, 413, 429].includes(status) ? status : 500)
      .send({ error: 'The request could not be completed.' });
  });
  const context = async ({
    req,
    res,
  }: {
    req: import('fastify').FastifyRequest;
    res: import('fastify').FastifyReply;
  }): Promise<Context> => {
    let user = null,
      csrf: string | null = null;
    let transport: Context['transport'] = 'anonymous';
    let betaAccessDenied = false;
    const header = req.headers.authorization;
    const token = req.cookies[sessionCookie];
    if (header) {
      // Invalid Authorization never falls back to cookies. Native remains ID-token verified.
      if (header.startsWith('Bearer ')) {
        let identity: VerifiedIdentity | undefined;
        try {
          identity = await verifyIdentity(header.slice(7));
        } catch {
          operations.count('auth_google_verification_failed');
        }
        if (identity) {
          transport = 'bearer';
          if (req.headers.origin === undefined) {
            user = store.verifiedAccount(identity, options.bootstrapAdminSubject);
            betaAccessDenied = !user;
            if (betaAccessDenied) operations.count('auth_beta_access_denied');
          }
        }
      }
    } else if (token) {
      const session = store.session(token);
      if (session) {
        user = session.account;
        csrf = session.csrf;
        transport = 'session';
      }
    }
    const csrfHeader = req.headers['x-csrf-token'];
    const rejectWebLogin = () => {
      if (header !== undefined || user !== null)
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'Sign out before signing in with another account.',
        });
      if (req.headers.origin !== undefined && req.headers.origin !== options.webOrigin) {
        operations.count('auth_origin_rejected');
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Invalid sign-in origin.' });
      }
    };
    return {
      store,
      fetchOsm,
      readSnapshotExtent,
      diagnostics: {
        count: operations.count,
        publishFailure: (reason) => {
          publishFailures.set(req, reason);
        },
      },
      user,
      csrf,
      transport,
      betaAccessDenied,
      webOrigin: options.webOrigin,
      origin: req.headers.origin,
      csrfHeader: typeof csrfHeader === 'string' ? csrfHeader : undefined,
      sessionToken: transport === 'session' ? token : undefined,
      clearSession: () => {
        res.clearCookie(sessionCookie, cookieOptions);
      },
      webLogin: {
        prepare: () => {
          rejectWebLogin();
          if (!options.googleClientId) return { enabled: false as const };
          const challenge =
            store.loginChallenge(req.cookies[loginCookie]) ?? store.newLoginChallenge();
          res.setCookie(loginCookie, challenge.nonce, {
            ...loginCookieOptions,
            maxAge: Math.max(1, Math.ceil((challenge.expiresAt - Date.now()) / 1000)),
          });
          return {
            enabled: true as const,
            clientId: options.googleClientId,
            nonce: challenge.nonce,
            expiresAt: challenge.expiresAt,
          };
        },
        signIn: async (credential: string) => {
          rejectWebLogin();
          if (!options.googleClientId)
            throw new TRPCError({
              code: 'SERVICE_UNAVAILABLE',
              message: 'Google sign-in has not been configured.',
            });
          const challenge = req.cookies[loginCookie];
          if (
            req.headers.origin !== options.webOrigin ||
            !equal(challenge, typeof csrfHeader === 'string' ? csrfHeader : undefined)
          ) {
            operations.count(
              req.headers.origin !== options.webOrigin
                ? 'auth_origin_rejected'
                : !challenge
                  ? 'auth_challenge_expired_or_used'
                  : 'auth_csrf_rejected',
            );
            throw new TRPCError({
              code: 'FORBIDDEN',
              message: 'Sign-in expired or could not be verified. Retry sign-in.',
            });
          }
          // Burn this server-held challenge on the first attempt, before asynchronous verification.
          res.clearCookie(loginCookie, loginCookieOptions);
          if (!challenge || !store.consumeLoginChallenge(challenge)) {
            operations.count('auth_challenge_expired_or_used');
            throw new TRPCError({
              code: 'FORBIDDEN',
              message: 'Sign-in expired or was already used. Retry sign-in.',
            });
          }
          const verificationError = () =>
            new TRPCError({
              code: 'UNAUTHORIZED',
              message: 'Google sign-in could not be verified. Retry sign-in.',
            });
          let identity: VerifiedIdentity;
          try {
            identity = await verifyIdentity(credential);
          } catch {
            operations.count('auth_google_verification_failed');
            throw verificationError();
          }
          if (!equal(identity.nonce, challenge)) {
            operations.count('auth_nonce_mismatch');
            throw verificationError();
          }
          const account = store.verifiedAccount(identity, options.bootstrapAdminSubject);
          if (!account) {
            operations.count('auth_beta_access_denied');
            throw new TRPCError({ code: 'FORBIDDEN', message: betaAccessMessage });
          }
          if (token) store.deleteSession(token);
          const session = store.newSession(account.id);
          res.setCookie(sessionCookie, session.token, { ...cookieOptions, maxAge: 8 * 60 * 60 });
          return { ...account, csrfToken: session.csrf };
        },
      },
    };
  };
  await app.register(fastifyTRPCPlugin, {
    prefix: '/api/trpc',
    trpcOptions: { router: appRouter, createContext: context, allowBatching: false },
  });
  app.get('/health', () => ({ status: 'ok' }));
  const dist = options.distPath ? resolve(options.distPath) : undefined;
  if (dist && existsSync(dist)) {
    await app.register(staticFiles, {
      root: dist,
      serve: false,
      dotfiles: 'deny',
      cacheControl: false,
    });
    app.get<{ Params: { '*': string } }>('/assets/*', (request, reply) => {
      const path = request.params['*'];
      if (path.includes('\\') || path.split('/').some((part) => part.startsWith('.')))
        return reply.code(404).send({ error: 'Not found.' });
      return reply.sendFile(`assets/${path}`);
    });
    const publicPages = options.publicPages;
    if (publicPages) {
      for (const [path, html] of publicPages.pages) {
        const urls = path === '/' ? [path] : [path, path.slice(0, -1)];
        for (const url of urls)
          app.get(url, (_request, reply) =>
            reply
              .header('Referrer-Policy', 'strict-origin-when-cross-origin')
              .type('text/html; charset=utf-8')
              .send(html),
          );
      }
      app.get('/sitemap.xml', (_request, reply) =>
        reply.type('application/xml; charset=utf-8').send(publicPages.sitemap),
      );
    }
    // Explicit allowlist: never expose the build root, source, or private API data.
    for (const page of [
      ...(publicPages ? [] : ['', 'privacy', 'terms']),
      'app',
      'app/maps',
      'app/walks',
      'app/settings',
    ]) {
      const folder = page ? page + '/' : '';
      if (existsSync(resolve(dist, folder + 'index.html'))) {
        const urls = page ? ['/' + page, '/' + page + '/'] : ['/'];
        for (const url of urls)
          app.get(url, (_request, reply) => {
            if (page.startsWith('app')) reply.header('X-Robots-Tag', 'noindex, nofollow');
            return reply
              .header('Referrer-Policy', 'strict-origin-when-cross-origin')
              .sendFile(folder + 'index.html');
          });
      }
      if (existsSync(resolve(dist, folder + 'index.pageContext.json')))
        app.get('/' + folder + 'index.pageContext.json', (_request, reply) =>
          reply.sendFile(folder + 'index.pageContext.json'),
        );
    }
    for (const file of publicPages ? ['robots.txt'] : ['robots.txt', 'sitemap.xml'])
      if (existsSync(resolve(dist, file)))
        app.get('/' + file, (_request, reply) => reply.sendFile(file));
    app.setNotFoundHandler((request, reply) => {
      if (
        request.method === 'GET' &&
        request.headers.accept?.includes('text/html') &&
        !request.url.startsWith('/api/') &&
        !request.url.startsWith('/assets/') &&
        (publicPages || existsSync(resolve(dist, '404.html')))
      )
        return publicPages
          ? reply.code(404).type('text/html; charset=utf-8').send(publicPages.notFound)
          : reply.code(404).sendFile('404.html');
      return reply.code(404).send({ error: 'Not found.' });
    });
  }
  if (options.closeStoreOnShutdown) app.addHook('onClose', () => store.close());
  await app.ready();
  return app;
}
