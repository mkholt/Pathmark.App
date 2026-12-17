import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  testIgnore: '**/atlas.spec.ts',
  outputDir: '../../artifacts/web-ui/results',
  reporter: [['list']],
  use: {
    baseURL: 'https://localhost:5174',
    ignoreHTTPSErrors: true,
    browserName: 'chromium',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'vite --host localhost --port 5174',
      url: 'https://localhost:5174/app',
      ignoreHTTPSErrors: true,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node ../api/src/main.ts',
      url: 'http://127.0.0.1:7241/health',
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'test',
        WEB_ORIGIN: 'https://site.example.invalid',
        OPERATOR_NAME: 'Synthetic & operator',
        CONTACT_EMAIL: 'contact+test@example.invalid',
        PORT: '7241',
        HOST: '127.0.0.1',
        DATABASE_PATH: ':memory:',
        GOOGLE_CLIENT_ID: '',
        BOOTSTRAP_ADMIN_SUBJECT: '',
      },
    },
  ],
});
