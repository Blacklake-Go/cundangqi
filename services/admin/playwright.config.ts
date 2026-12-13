import { defineConfig } from '@playwright/test'
export default defineConfig({
  build: { external: ['**/scripts/**/*.mjs', '**/scripts/*.mjs'] },
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  globalSetup: './tests/setup.ts',
  timeout: 90000,
  use: {
    baseURL: 'http://localhost:3117',
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    screenshot: 'only-on-failure',
  },
})
