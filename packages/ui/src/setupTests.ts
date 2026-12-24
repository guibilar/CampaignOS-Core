import "@testing-library/jest-dom/vitest";

// jsdom implements no ResizeObserver. Tabs uses one to notice when its strip
// stops fitting the window it lives in, so without a stub every test that
// renders Tabs throws on construction. Mirrors the stub in apps/web's
// setupTests. jsdom also does no layout, so scrollWidth/clientWidth are both
// 0 and the strip reads as non-overflowing unless a test says otherwise —
// see Tabs.test.tsx's stubOverflow.
if (!("ResizeObserver" in globalThis)) {
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    configurable: true,
    writable: true,
  });
}

// jsdom has no blob URLs. ImageCropper hands one to react-easy-crop for the
// lifetime of the modal, so without these every render throws — and the
// revoke half is what its "no leak on cancel" test asserts against.
if (typeof URL.createObjectURL !== "function") {
  URL.createObjectURL = () => "blob:stub";
  URL.revokeObjectURL = () => {};
}

// jsdom ships <canvas> as a element but no 2D rendering context and no
// toBlob, which is the entire cropImageToFile pipeline. A recording no-op
// context is enough for it: the tests that care about the *output* drive
// toBlob directly (see cropImageToFile.test.ts), and the ones that don't just
// need drawImage not to throw.
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = function getContext() {
    return {
      drawImage() {},
      translate() {},
      rotate() {},
      scale() {},
      save() {},
      restore() {},
    };
    // Through `unknown` because the stub implements the handful of methods
    // the crop pipeline calls, not all 60-odd of CanvasRenderingContext2D.
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;

  HTMLCanvasElement.prototype.toBlob = function toBlob(callback, type) {
    callback(new Blob(["stub"], { type: type ?? "image/png" }));
  };
}
