// Minimal types for Google's documented browser SDK, not a duplicate of our backend contract.
export interface GoogleIdentity {
  initialize(options: {
    client_id: string;
    nonce: string;
    callback: (result: { credential: string }) => void;
    auto_select: false;
    ux_mode: 'popup';
    use_fedcm_for_button: false;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type: 'standard';
      theme: 'outline';
      size: 'large';
      text: 'continue_with';
      shape: 'rectangular';
      width: number;
      locale: 'en';
    },
  ): void;
  disableAutoSelect(): void;
}
declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdentity } };
  }
}
const source = 'https://accounts.google.com/gsi/client';
let loading: Promise<GoogleIdentity> | undefined;
export function loadGoogleIdentity(): Promise<GoogleIdentity> {
  const ready = window.google?.accounts?.id;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement('script');
    const timer = window.setTimeout(() => fail(), 15_000);
    const fail = () => {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error('Google sign-in could not load.'));
    };
    script.src = source;
    script.async = true;
    script.addEventListener('error', fail, { once: true });
    script.addEventListener(
      'load',
      () => {
        const sdk = window.google?.accounts?.id;
        if (!sdk) {
          fail();
          return;
        }
        window.clearTimeout(timer);
        resolve(sdk);
      },
      { once: true },
    );
    document.head.append(script);
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
