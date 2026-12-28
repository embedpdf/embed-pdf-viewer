/**
 * The image-encoder worker, as source text — one definition serving both
 * deliveries so they can never drift:
 *
 *   - at runtime, `BrowserImageEncoder` spawns it from a blob URL (default);
 *   - at build time, `scripts/build-workers.mjs` writes it verbatim to
 *     `workers/encoder-worker.js`, the same-origin static file strict-CSP
 *     users point `encoderWorker` at.
 *
 * Deliberately dependency-free classic-worker code: it must run identically
 * as a blob and as a plain file.
 */
export const encoderWorkerSource = `
// The pixels live outside the JavaScript heap, so dropping the last reference
// frees nothing until a garbage collection. Posted to a port, they are freed as
// the ports close. A closed port does not take them, so the post comes first.
function releasePixels(bytes) {
  const { port1, port2 } = new MessageChannel();
  port1.postMessage(null, [bytes]);
  port1.close();
  port2.close();
}

self.onmessage = async (event) => {
  const { id, raster, format, quality } = event.data;
  let bytes;
  let canvas;
  try {
    bytes = raster.data;
    if (typeof OffscreenCanvas === 'undefined') {
      throw new Error('OffscreenCanvas is not available in this worker');
    }
    const image = new ImageData(new Uint8ClampedArray(bytes), raster.width, raster.height);
    canvas = new OffscreenCanvas(raster.width, raster.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context is unavailable');
    ctx.putImageData(image, 0, 0);
    releasePixels(bytes);
    bytes = null;
    const blob = await canvas.convertToBlob({ type: 'image/' + format, quality });
    const encoded = await blob.arrayBuffer();
    self.postMessage({ id, ok: true, bytes: encoded }, [encoded]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  } finally {
    if (bytes) releasePixels(bytes);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
`;
