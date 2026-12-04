import { describe, expect, it, vi } from 'vitest';
import { AbortablePromise, EngineError } from '@embedpdf/engine-core/runtime';
import { createKernel } from '../src/kernel';
import { createCapabilityToken } from '../src/index';
import type { AnyPlugin, PluginContext } from '../src/types';
import { immediateEngine } from './helpers';

/** `ctx.cancellable`: an engine call the caller can cancel with its signal. */

/** An engine call that waits until the test settles it, and records an abort. */
function engineCall<T>() {
  const aborted = vi.fn();
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const task = new AbortablePromise<T>((settle, fail, _progress, signal) => {
    resolve = settle;
    reject = fail;
    signal.addEventListener('abort', () => aborted());
  });
  return { task, resolve, reject, aborted };
}

async function workspaceContext() {
  let captured: PluginContext<unknown> | null = null;
  const plugin: AnyPlugin = {
    id: 'probe',
    token: createCapabilityToken<unknown>('probe'),
    create: (ctx: PluginContext<unknown>) => {
      captured = ctx;
      return { api: {} };
    },
  };
  const kernel = createKernel({ engine: immediateEngine(), plugins: [plugin] });
  await kernel.start();
  return { kernel, ctx: captured! as PluginContext<unknown> };
}

const cancelled = expect.objectContaining({ code: 'operation-cancelled', capability: 'probe' });

describe('ctx.cancellable', () => {
  it('a signal that already fired rejects at once and aborts the call', async () => {
    const { kernel, ctx } = await workspaceContext();
    const call = engineCall<number>();
    const controller = new AbortController();
    controller.abort();
    await expect(ctx.cancellable(controller.signal, call.task)).rejects.toEqual(cancelled);
    expect(call.aborted).toHaveBeenCalledOnce();
    await kernel.destroy();
  });

  it('a signal that fires during the call rejects without waiting for the engine', async () => {
    const { kernel, ctx } = await workspaceContext();
    const call = engineCall<number>();
    const controller = new AbortController();
    const running = ctx.cancellable(controller.signal, call.task);
    controller.abort();
    await expect(running).rejects.toEqual(cancelled);
    expect(call.aborted).toHaveBeenCalledOnce();
    call.resolve(42); // a late value goes nowhere
    await kernel.destroy();
  });

  it('a signal that fires after the call settled changes nothing', async () => {
    const { kernel, ctx } = await workspaceContext();
    const call = engineCall<number>();
    const controller = new AbortController();
    const running = ctx.cancellable(controller.signal, call.task);
    call.resolve(42);
    await expect(running).resolves.toBe(42);
    controller.abort();
    expect(call.aborted).not.toHaveBeenCalled();
    await kernel.destroy();
  });

  it('a failing call rejects in the plugin vocabulary', async () => {
    const { kernel, ctx } = await workspaceContext();
    const call = engineCall<number>();
    const running = ctx.cancellable(new AbortController().signal, call.task);
    call.reject(new EngineError('NotFound', 'gone'));
    await expect(running).rejects.toMatchObject({ code: 'not-found', capability: 'probe' });
    await kernel.destroy();
  });

  it('without a signal the call is returned as it is', async () => {
    const { kernel, ctx } = await workspaceContext();
    const call = engineCall<number>();
    expect(ctx.cancellable(undefined, call.task)).toBe(call.task);
    call.resolve(1);
    await kernel.destroy();
  });
});

/** `ctx.whileOpen`: a wait the instance's close ends, for work that isn't the engine's. */
describe('ctx.whileOpen', () => {
  const closed = expect.objectContaining({ code: 'instance-closed', capability: 'probe' });

  it('settles as the task does while the instance is open', async () => {
    const { kernel, ctx } = await workspaceContext();
    const resolving = engineCall<number>();
    const failing = engineCall<number>();
    const running = [ctx.whileOpen(resolving.task), ctx.whileOpen(failing.task)];
    resolving.resolve(42);
    failing.reject(new EngineError('NotFound', 'gone'));
    await expect(running[0]).resolves.toBe(42);
    await expect(running[1]).rejects.toMatchObject({ code: 'not-found', capability: 'probe' });
    await kernel.destroy();
  });

  it('the close rejects instance-closed at once and aborts the task', async () => {
    const { kernel, ctx } = await workspaceContext();
    const call = engineCall<number>();
    // An app's callback that never answers: the close can't abort it, only stop waiting for it.
    const callback = new Promise<number>(() => {});
    const running = [ctx.whileOpen(call.task), ctx.whileOpen(callback)];
    const destroying = kernel.destroy();
    for (const waiting of running) await expect(waiting).rejects.toEqual(closed);
    expect(call.aborted).toHaveBeenCalledOnce();
    call.resolve(42); // a late value goes nowhere
    await destroying;
  });

  it('an instance already closed rejects at once', async () => {
    const { kernel, ctx } = await workspaceContext();
    await kernel.destroy();
    const call = engineCall<number>();
    await expect(ctx.whileOpen(call.task)).rejects.toEqual(closed);
    expect(call.aborted).toHaveBeenCalledOnce();
  });

  it("nested in ctx.cancellable, the caller's cancel reaches the task and lets go of the close", async () => {
    const { kernel, ctx } = await workspaceContext();
    // A task that never settles and counts what aborts it.
    const task = Object.assign(new Promise<number>(() => {}), { abort: vi.fn() });
    const controller = new AbortController();
    const running = ctx.cancellable(controller.signal, ctx.whileOpen(task));
    controller.abort();
    await expect(running).rejects.toEqual(cancelled);
    expect(task.abort).toHaveBeenCalledOnce();
    // The inner wait no longer listens for the close: the close doesn't reach the task again.
    await kernel.destroy();
    expect(task.abort).toHaveBeenCalledOnce();
  });

  it.each([
    ['the close, then the cancel', ['close', 'cancel']],
    ['the cancel, then the close', ['cancel', 'close']],
  ])('nested in ctx.cancellable, %s in one turn abort the task once', async (_, order) => {
    const { kernel, ctx } = await workspaceContext();
    const task = Object.assign(new Promise<number>(() => {}), { abort: vi.fn() });
    const controller = new AbortController();
    const running = ctx.cancellable(controller.signal, ctx.whileOpen(task));
    let destroying: Promise<void> | null = null;
    for (const step of order) {
      if (step === 'close') destroying = kernel.destroy();
      else controller.abort();
    }
    await expect(running).rejects.toMatchObject({ capability: 'probe' });
    expect(task.abort).toHaveBeenCalledOnce();
    await destroying;
  });
});
