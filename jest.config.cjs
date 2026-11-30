// CommonJS config (avoids needing ts-node just to read the config file).
// The generated Prisma client is ESM-only (uses import.meta), so tests run
// under ts-jest's ESM preset (see package.json "test" script for the
// --experimental-vm-modules flag this requires).
// ts-jest needs the CLASSIC TypeScript JS compiler API. The app is on TypeScript 7, whose package
// exposes only the native compiler, so ts-jest refused to start and EVERY suite failed to run
// ("does not expose the JavaScript compiler API required by ts-jest") — 0 tests, not 0 failures.
//
// `typescript-for-jest` is an alias for typescript@5, installed for this purpose alone. ts-jest's
// own `compiler` option is not enough on its own: it still `require('typescript')` internally for
// things like `ModuleKind.Node16`, which then blew up as "Cannot read properties of undefined".
// So the redirect goes in at the resolver, BEFORE ts-jest is loaded.
//
// Scope: this file only. The app build, `npm run typecheck` and the editor all still use
// TypeScript 7. Delete both this shim and the alias dependency once ts-jest supports TS 7.
const Module = require('node:module');
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  return resolveFilename.call(
    this,
    request === 'typescript' ? 'typescript-for-jest' : request,
    ...args,
  );
};

const { createDefaultEsmPreset } = require('ts-jest');

/** @type {import('jest').Config} */
module.exports = {
  ...createDefaultEsmPreset({ tsconfig: 'tsconfig.json' }),
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // env.setup runs BEFORE modules load (so config/env validation sees test vars);
  // setup.ts runs after the framework is ready.
  setupFiles: ['<rootDir>/tests/env.setup.ts'],
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
  clearMocks: true,
  // External connections (Redis/BullMQ) can keep handles open; guarantee a clean exit.
  forceExit: true,
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/**/*.types.ts',
    '!src/server.ts',
    '!src/worker.ts',
  ],
  coverageDirectory: '<rootDir>/coverage',
  coverageThreshold: {
    global: { branches: 40, functions: 45, lines: 45, statements: 45 },
  },
  testTimeout: 20000,
};
