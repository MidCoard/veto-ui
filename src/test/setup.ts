import '@testing-library/jest-dom';

// jsdom has no layout engine. Exercise real width changes in the browser.
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
