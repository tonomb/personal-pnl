import "@testing-library/jest-dom";

// Node 25+ defines its own global localStorage/sessionStorage, which are
// undefined unless --localstorage-file is set, and they hide jsdom's.
// Point them back at jsdom's storage (vitest exposes the JSDOM instance as `jsdom`).
const { window: jsdomWindow } = (globalThis as unknown as { jsdom: { window: Window } }).jsdom;
for (const key of ["localStorage", "sessionStorage"] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    get: () => jsdomWindow[key]
  });
}
