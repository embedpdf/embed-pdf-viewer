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
  type ScriptWorldInput,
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

/** What the start-up scripts leave when they may do nothing: their functions, and what went wrong. */
const withoutEffects = (output: ScriptOutput): ScriptOutput => ({
  ...output,
  formEffects: [],
  annotEffects: [],
  uiEffects: [],
});

export function createRealm(
  ctx: ActionsContext,
  {
    catalog,
    policy,
    settings,
    shownPage,
  }: Pick<ActionsServices, 'catalog' | 'policy' | 'settings' | 'shownPage'>,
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

  // `this.pageNum` is the page that shows, whichever plugin runs the script. Without a Stage it's
  // the page the script belongs to.
  const atShownPage = ({ boot, run }: ScriptTransaction): ScriptTransaction => {
    const here = (world: ScriptWorldInput): ScriptWorldInput => ({
      ...world,
      pageNumber: shownPage.index() ?? world.pageNumber,
    });
    return {
      boot: (world, budget) => boot(here(world), budget),
      run: (program, world, budget) => run(program, here(world), budget),
    };
  };

  // The start-up scripts always run in the realm, since the other scripts need the functions they
  // define, and they run again in a realm built anew after a script broke it. What they change and
  // ask for counts once: as the document opens, or with the first script when that comes earlier,
  // and only when the document may do something by itself then.
  let startUpCounts = true;
  const scriptHost = host && {
    transaction: <T>(body: (transaction: ScriptTransaction) => Promise<T>): Promise<T> =>
      host.transaction((transaction) => {
        const { boot, run } = atShownPage(transaction);
        return body({
          run,
          boot: async (world, budget) => {
            const output = await boot(world, budget);
            if (!output) return null;
            const counts = startUpCounts && policy.startsScripts();
            startUpCounts = false;
            return counts ? output : withoutEffects(output);
          },
        });
      }),
  };

  return {
    scriptHost,
    /** The document has opened: what its start-up scripts didn't do by now stays out. */
    endStartUp: (): void => {
      startUpCounts = false;
    },
    api: {
      isScriptingEnabled: () => scriptHost !== null,
      ...(scriptHost && realms
        ? {
            scriptRealm: { ...scriptHost, budget: realms.budget },
            createDetachedScriptRealm: (target) => mint(realms, target),
            createScratchScriptRealm: () => {
              const scratch = mint(realms, own);
              return {
                ...scratch,
                transaction: (body) =>
                  scratch.transaction((transaction) => body(atShownPage(transaction))),
              };
            },
          }
        : {}),
    } satisfies Partial<ActionsHostCapability>,
  };
}
export type ActionsRealm = ReturnType<typeof createRealm>;
