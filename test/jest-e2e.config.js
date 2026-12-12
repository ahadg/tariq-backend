// End-to-end tests: `npm run test:e2e`. Needs Postgres and Redis running
// (docker compose -f docker-compose.dev.yml up -d) and the migrations applied.
/** @type {import('jest').Config} */
module.exports = {
  rootDir: '..',
  testMatch: ['<rootDir>/test/**/*.e2e-spec.ts'],
  // Nest 12 and some other packages ship only ES modules, which Jest can't load
  // as they are; compile those to CommonJS too.
  transformIgnorePatterns: [],
  transform: { '^.+\\.(t|j|mj)s$': ['@swc/jest', require('./swc.config.js')] },
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  testEnvironment: 'node',
  testTimeout: 20000,
  // If Postgres or Redis is down, stop instead of retrying forever.
  forceExit: true,
};
