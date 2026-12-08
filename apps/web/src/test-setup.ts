import "@testing-library/jest-dom";

// Node 25+ defines its own localStorage/sessionStorage globals, which are
// undefined unless Node runs with --localstorage-file. They hide jsdom's
// Storage, so restore jsdom's (Vitest exposes the JSDOM instance as `jsdom`).
declare const jsdom: { window: Pick<Window, "localStorage" | "sessionStorage"> };
for (const key of ["localStorage", "sessionStorage"] as const) {
  if (globalThis[key] === undefined) {
    Object.defineProperty(globalThis, key, { value: jsdom.window[key], configurable: true, writable: true });
  }
}
