/**
 * The one ScriptHost per document. The `javascript.enabled` setting, as it is
 * when the document opens, decides whether a realm factory exists; the
 * factory carries the session environment and mints this document's own
 * realm here, and on demand (host lens) detached realms and scratch realms of
 * this document: one environment, any number of isolated realms.
 */
import {
  javaScriptProgramFromActionTree,
  type ScriptOutput,
  type ScriptTransaction,
} from '@embedpdf/core-acrojs';

import type { ActionsScriptEnvironment } from '../contract';
import type { ActionsHostCapability, ScriptRealmTarget } from '../host-contract';
import type { ActionsContext, ActionsServices } from '../services';
import { createScriptRealmFactory, type ScriptRealmFactory } from './environment';

/** A realm minted for `target`, whose lifetime is its caller's. */
function mint(realms: ScriptRealmFactory, target: ScriptRealmTarget) {
  const host = realms.realmFor(target);
  return {
    transaction: <T>(body: (transaction: ScriptTransaction) => Promise<T>) =>
      host.transaction(body),
    budget: realms.budget,
    destroy: () => host.destroy(),
  };
}

/** What a start-up script leaves when it may do nothing: its functions, and what went wrong. */
const withoutEffects = (output: ScriptOutput): ScriptOutput => ({
  ...output,
  formEffects: [],
  annotEffects: [],
  uiEffects: [],
});

export function createRealm(
  ctx: ActionsContext,
  { catalog, policy, settings }: Pick<ActionsServices, 'catalog' | 'policy' | 'settings'>,
  environment: ActionsScriptEnvironment,
) {
  const { readDocumentActions } = catalog;
  const realms = settings.get().javascript.enabled
    ? createScriptRealmFactory(
        environment,
        () => settings.get().javascript.identity ?? undefined,
        ctx.doc,
      )
    : null;
  // What a realm of this document is minted for: its own, and each scratch realm.
  const own: ScriptRealmTarget = {
    doc: ctx.doc,
    document: () => ctx.document(),
    bootSources: async () => {
      const snapshot = await readDocumentActions();
      return (snapshot?.nameTreeScripts ?? []).map(({ action }) =>
        javaScriptProgramFromActionTree(action),
      );
    },
  };
  const host = realms ? realms.realmFor(own) : null;
  if (host) ctx.cleanup(() => host.destroy());
  // The other scripts need the functions the start-up scripts define, so those always run in the
  // realm. What they change and ask for is dropped here, for whichever script starts them, when
  // the document may do nothing by itself.
  const scriptHost = host && {
    transaction: <T>(body: (transaction: ScriptTransaction) => Promise<T>): Promise<T> =>
      host.transaction((transaction) =>
        body({
          ...transaction,
          boot: async (world, budget) => {
            const output = await transaction.boot(world, budget);
            return output && !policy.startsScripts() ? withoutEffects(output) : output;
          },
        }),
      ),
  };

  return {
    scriptHost,
    api: {
      isScriptingEnabled: () => scriptHost !== null,
      ...(scriptHost && realms
        ? {
            scriptRealm: { ...scriptHost, budget: realms.budget },
            createDetachedScriptRealm: (target) => mint(realms, target),
            createScratchScriptRealm: () => mint(realms, own),
          }
        : {}),
    } satisfies Partial<ActionsHostCapability>,
  };
}
export type ActionsRealm = ReturnType<typeof createRealm>;
