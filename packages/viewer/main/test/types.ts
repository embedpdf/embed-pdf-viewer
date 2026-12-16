/**
 * What `EmbedPDF.init()` takes for annotation sync, checked by `pnpm typecheck`: every line marked
 * `@ts-expect-error` must fail to compile, or the check fails with an unused directive. The
 * framework wrappers' props are this config too.
 */
import { clientSync, serverSync, type InitOptions } from '../src/doors/local';

const target = '#viewer';
const src = '/contract.pdf';

export const options: InitOptions[] = [
  { target, src, sync: 'client' },
  { target, src, sync: 'server' },
  { target, src, sync: null },
  { target, src, annotationNamePrefix: 'dana:' },
  // A connection: its document's sync is the view of its order.
  { target, src, sync: clientSync((document) => document.sync.onChange(() => {})) },
  { target, src, sync: serverSync((document) => document.sync.onPending(() => {})) },
  // A document's own value, next to the viewer's.
  { target, sync: 'client', documents: [{ src, id: 'contract-42', sync: null }] },
  // @ts-expect-error Not an order.
  { target, src, sync: 'peer' },
  // @ts-expect-error In client order nothing waits for an answer.
  { target, src, sync: clientSync((document) => document.sync.onPending(() => {})) },
  // @ts-expect-error In server order the app is handed no changes.
  { target, src, sync: serverSync((document) => document.sync.onChange(() => {})) },
];
