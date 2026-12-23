/**
 * Testing Library's cleanup after each test, in the tests that have a window: loading it runs
 * Svelte's client, which reads `window` at once, and a test in node (`dev-build.test.ts`) draws
 * nothing to clean up.
 */
if (typeof window !== 'undefined') await import('@testing-library/svelte/vitest');

export {};
