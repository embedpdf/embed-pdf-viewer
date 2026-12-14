/** The busy bracket and the engine doors every area needs. */
import { PluginError } from '@embedpdf/core';

import { setBusy } from '../model';
import type { SignatureContext } from './context';

export function createStore(ctx: SignatureContext) {
  /** How many signings and fills are running now: `busy` is true while any of them is. */
  let running = 0;
  const withBusy = async <T>(work: () => Promise<T>): Promise<T> => {
    if (running++ === 0) ctx.state.update(setBusy, true);
    try {
      return await work();
    } finally {
      // One that ends while another still runs, such as a mark replaced while `finish()` waits
      // for its key, leaves `busy` as it is. A document that closed meanwhile has no state left
      // to write.
      if (--running === 0 && ctx.isOpen()) ctx.state.update(setBusy, false);
    }
  };
  const requireSignatures = () => {
    const signatures = ctx.doc.signatures;
    if (!signatures) {
      throw new PluginError(
        'unsupported',
        'signature',
        'this engine does not implement signatures',
      );
    }
    return signatures;
  };
  const documentId = () => {
    const id = ctx.documentId;
    if (!id) throw new PluginError('not-ready', 'signature', 'no document id');
    return id;
  };
  return { withBusy, requireSignatures, documentId };
}
export type SignatureStore = ReturnType<typeof createStore>;
