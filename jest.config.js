// Unit tests: `npm test`. No database needed.
/** @type {import('jest').Config} */
module.exports = {
  rootDir: '.',
  testMatch: ['<rootDir>/src/**/*.spec.ts'],
  // Nest 12 and some other packages ship only ES modules, which Jest can't load
  // as they are; compile those to CommonJS too.
  transformIgnorePatterns: [],
  transform: { '^.+\\.(t|j|mj)s$': ['@swc/jest', require('./test/swc.config.js')] },
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  testEnvironment: 'node',
};
