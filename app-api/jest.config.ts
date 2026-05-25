import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {}],
    // Transform ESM-only JS packages (e.g. @paralleldrive/cuid2) using ts-jest
    '^.+\\.js$': ['ts-jest', { diagnostics: false }],
  },
  // Allow cuid2 and its ESM deps to be transformed
  transformIgnorePatterns: [
    '/node_modules/(?!(@paralleldrive/cuid2|@noble/hashes|bignumber\\.js|error-causes)/)',
  ],
};

export default config;
