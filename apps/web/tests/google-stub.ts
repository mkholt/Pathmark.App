import type { Page } from '@playwright/test';
// Browser-only provider stub. Production always loads Google's SDK; there is no server login bypass.
export async function stubGoogle(page: Page) {
  await page.route('https://accounts.google.com/gsi/client', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
      let initialized;
      window.google={accounts:{id:{
        initialize(options){ initialized=options; window.gisOptions={clientId:options.client_id,nonce:options.nonce,autoSelect:options.auto_select,uxMode:options.ux_mode,fedcm:options.use_fedcm_for_button}; },
        renderButton(parent){ const button=document.createElement('button'); button.textContent='Continue with Google'; button.addEventListener('click',()=>initialized.callback({credential:'synthetic-browser-id-token'})); parent.append(button); },
        disableAutoSelect(){ window.gisAutoSelectDisabled=true; }
      }}};
    `,
    }),
  );
}
export async function stubSignInOptions(page: Page) {
  await page.route('**/api/trpc/getWebSignInOptions', (route) =>
    route.fulfill({
      json: {
        result: {
          data: {
            enabled: true,
            clientId: 'synthetic-web-client',
            nonce: 'b'.repeat(64),
            expiresAt: Date.now() + 300_000,
          },
        },
      },
    }),
  );
}
