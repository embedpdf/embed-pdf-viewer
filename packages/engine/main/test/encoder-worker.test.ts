import { Script } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

import { encoderWorkerSource } from '../src/render/encoder-worker-source';

function createWorker() {
  const bytes = new ArrayBuffer(16);
  const encoded = new ArrayBuffer(4);
  const putImageData = vi.fn();
  const canvas = {
    width: 2,
    height: 2,
    getContext: () => ({ putImageData }),
    convertToBlob: vi.fn(async () => ({ arrayBuffer: async () => encoded })),
  };
  const reply = vi.fn();
  const self = {
    postMessage: reply,
    onmessage: null as null | ((event: { data: unknown }) => Promise<void>),
  };
  function encode(globals: Record<string, unknown> = {}) {
    new Script(encoderWorkerSource).runInNewContext({
      self,
      ImageData: class {},
      OffscreenCanvas: vi.fn(() => canvas),
      MessageChannel,
      ...globals,
    });
    return self.onmessage!({
      data: { id: 'img', raster: { width: 2, height: 2, data: bytes }, format: 'png' },
    });
  }
  return { bytes, encoded, putImageData, canvas, reply, encode };
}

function observeChannel() {
  const channel = new MessageChannel();
  return {
    createChannel: vi.fn(() => channel),
    post: vi.spyOn(channel.port1, 'postMessage'),
    closeFirst: vi.spyOn(channel.port1, 'close'),
    closeSecond: vi.spyOn(channel.port2, 'close'),
  };
}

describe('the image encoder worker', () => {
  it('transfers the pixels after copying them and before closing either port or encoding the canvas', async () => {
    const { bytes, encoded, putImageData, canvas, reply, encode } = createWorker();
    const { createChannel, post, closeFirst, closeSecond } = observeChannel();
    await encode({ MessageChannel: createChannel });

    expect(reply).toHaveBeenCalledWith({ id: 'img', ok: true, bytes: encoded }, [encoded]);
    expect(bytes.byteLength).toBe(0);
    expect(createChannel).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith(null, [bytes]);
    const [transfer] = post.mock.invocationCallOrder;
    expect(transfer).toBeGreaterThan(putImageData.mock.invocationCallOrder[0]);
    for (const after of [closeFirst, closeSecond, canvas.convertToBlob]) {
      expect(transfer).toBeLessThan(after.mock.invocationCallOrder[0]);
    }
    expect(canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('releases the pixels and canvas if copying the image fails', async () => {
    const { bytes, putImageData, canvas, reply, encode } = createWorker();
    putImageData.mockImplementation(() => {
      throw new Error('copy failed');
    });
    await encode();
    expect(reply).toHaveBeenCalledWith({ id: 'img', ok: false, error: 'copy failed' });
    expect(bytes.byteLength).toBe(0);
    expect(canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('releases the canvas if conversion fails', async () => {
    const { canvas, reply, encode } = createWorker();
    canvas.convertToBlob.mockRejectedValue(new Error('conversion failed'));
    await encode();
    expect(reply).toHaveBeenCalledWith({ id: 'img', ok: false, error: 'conversion failed' });
    expect(canvas).toMatchObject({ width: 0, height: 0 });
  });

  it('releases the pixels and reports the error when OffscreenCanvas is unavailable', async () => {
    const { bytes, reply, encode } = createWorker();
    await encode({ OffscreenCanvas: undefined });
    expect(reply).toHaveBeenCalledWith({
      id: 'img',
      ok: false,
      error: 'OffscreenCanvas is not available in this worker',
    });
    expect(bytes.byteLength).toBe(0);
  });
});
