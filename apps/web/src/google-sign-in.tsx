import { useEffect, useRef, useState } from 'react';
import { TRPCClientError } from '@trpc/client';
import { Button, Stack, Text } from '@mantine/core';
import { designTokens } from '@pathmark/brand/tokens';
import {
  anonymousApi,
  createApi,
  apiErrorMessage,
  type RouterOutputs,
  type SessionView,
} from './client';
import { loadGoogleIdentity } from './google-identity';

// React StrictMode/remounts share the in-flight challenge, avoiding competing Set-Cookie responses.
let preparing: Promise<RouterOutputs['getWebSignInOptions']> | undefined;
function prepare() {
  preparing ??= anonymousApi.getWebSignInOptions.query().finally(() => {
    preparing = undefined;
  });
  return preparing;
}
export function GoogleSignIn({ signedIn }: { signedIn: (session: SessionView) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'saving' | 'unavailable' | 'failed'>(
    'loading',
  );
  const [message, setMessage] = useState('');
  useEffect(() => {
    void revision; // Explicit retry obtains a fresh one-use sign-in challenge.
    let active = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const container = host.current;
    async function start() {
      try {
        const options = await prepare();
        if (!active) return;
        if (!options.enabled) {
          setStatus('unavailable');
          setMessage(
            'Google sign-in is not configured. Ask the operator to set the public Google client ID.',
          );
          return;
        }
        const sdk = await loadGoogleIdentity();
        if (!active || !container) return;
        sdk.initialize({
          client_id: options.clientId,
          nonce: options.nonce,
          auto_select: false,
          ux_mode: 'popup',
          // Google returned a 400 in Edge during the FedCM button flow.
          use_fedcm_for_button: false,
          callback: (result) => {
            if (!active || submitting.current) return;
            submitting.current = true;
            setStatus('saving');
            if (timer) clearTimeout(timer);
            void createApi(options.nonce)
              .signInWithGoogle.mutate(
                { credential: result.credential },
                { signal: controller.signal },
              )
              .then((session) => {
                if (active) signedIn(session);
              })
              .catch((error) => {
                if (!active) return;
                setStatus('failed');
                // Sign-in's forbidden responses contain only safe, actionable server messages.
                setMessage(
                  error instanceof TRPCClientError && error.data?.code === 'FORBIDDEN'
                    ? error.message
                    : apiErrorMessage(error),
                );
                container.replaceChildren();
              })
              .finally(() => {
                submitting.current = false;
              });
          },
        });
        container.replaceChildren();
        sdk.renderButton(container, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          locale: 'en',
          width: Math.max(200, Math.min(400, container.clientWidth)),
        });
        setStatus('ready');
        timer = setTimeout(
          () => {
            if (!active || submitting.current) return;
            container.replaceChildren();
            setStatus('failed');
            setMessage('Sign-in expired. Retry to get a fresh sign-in button.');
          },
          Math.max(0, options.expiresAt - Date.now()),
        );
      } catch {
        if (active) {
          setStatus('failed');
          setMessage(
            'Google sign-in could not load. Check your connection or browser settings, then retry.',
          );
        }
      }
    }
    void start();
    return () => {
      active = false;
      controller.abort();
      if (timer) clearTimeout(timer);
      container?.replaceChildren();
    };
  }, [revision, signedIn]);
  return (
    <Stack gap="sm">
      <div
        ref={host}
        aria-label="Google sign-in"
        aria-busy={status === 'saving'}
        style={{
          minHeight: designTokens.target.web,
          pointerEvents: status === 'saving' ? 'none' : undefined,
        }}
      />
      {(status === 'loading' || status === 'saving') && (
        <Text role="status">{status === 'saving' ? 'Signing in…' : 'Loading Google sign-in…'}</Text>
      )}
      {!!message && (
        <Text role="alert" c={status === 'unavailable' ? 'dimmed' : 'red'}>
          {message}
        </Text>
      )}
      {(status === 'failed' || status === 'unavailable') && (
        <Button
          variant="default"
          onClick={() => {
            setStatus('loading');
            setMessage('');
            setRevision((n) => n + 1);
          }}
          style={{ minHeight: designTokens.target.web }}
        >
          Retry sign-in
        </Button>
      )}
    </Stack>
  );
}
