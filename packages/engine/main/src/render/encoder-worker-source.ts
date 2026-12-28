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
function releasePixels(bytes) {
  if (typeof MessageChannel === 'undefined' || !bytes || !bytes.byteLength ||
      Object.prototype.toString.call(bytes) !== '[object ArrayBuffer]') return;

  // Chromium takes the backing store only while the port is open.
  // Transferring to a zero-length buffer can leave the memory resident.
  let channel;
  try {
    channel = new MessageChannel();
    channel.port1.postMessage(null, [bytes]);
  } catch {
    // Garbage collection can reclaim the pixels if the transfer fails.
  } finally {
    channel?.port1.close();
    channel?.port2.close();
  }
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
    releasePixels(bytes);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
`;
