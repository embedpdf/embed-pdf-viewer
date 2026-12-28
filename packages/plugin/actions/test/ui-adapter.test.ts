/**
 * Who opens a website, shows a message or moves the view when an action asks for it: the app's
 * own handler for the document when it installed one, else the viewer, with the function the app
 * gave it or its own way. Nothing has to be installed first, and `setUiAdapter(null)` turns the
 * viewer's own way off.
 */
import { PlatformToken, type PlatformCapability } from '@embedpdf/core';
import type { ScriptDiagnostic } from '@embedpdf/core-acrojs';
import type { PdfActionTree } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import type { ActionContext, ActionOrigin, ActionUiAdapter } from '../src/contract';
import { createActionsController } from '../src/controller';
import type { PageNavigator, StartedBy } from '../src/host-contract';
import { createActionsTestContext } from './helpers/context';

const USER: ActionContext = {
  origin: 'user',
  source: { kind: 'api' },
  event: { type: 'activate' },
};
const OPENING: ActionContext = {
  origin: 'lifecycle',
  source: { kind: 'document' },
  event: { type: 'document', event: 'open' },
};
const uriTree = (uri: string): PdfActionTree => ({
  root: { type: 'uri', subtype: 'URI', uri, isMap: false, next: [] },
  incomplete: false,
  warnings: [],
});
const ALLOWED = /^(https?|mailto|tel):/;

/**
 * The platform of a viewer whose app gave its own functions, or none; `opened` and `shown` name
 * who got an address or a message.
 */
function harness({ replaced = false }: { replaced?: boolean } = {}) {
  const opened: string[] = [];
  const shown: string[] = [];
  const viewer = { replaced };
  const who = () => (viewer.replaced ? 'app' : 'browser');
  const platform: PlatformCapability = {
    addressOf: (uri) =>
      uri.startsWith('www.') ? `https://${uri}` : ALLOWED.test(uri) ? uri : null,
    openUri: (uri) => {
      const address = platform.addressOf(uri);
      if (address === null) return false;
      opened.push(`${who()} ${address}`);
      return true;
    },
    saveFile: async () => ({ status: 'saved' }),
    alert: (message, { title }) => void shown.push(`${who()} ${title ?? '-'}: ${message}`),
    isReplaced: () => viewer.replaced,
  };
  const ctx = createActionsTestContext({
    id: 'actions',
    capabilities: [[PlatformToken, platform]],
  });
  const actions = ctx.connect(createActionsController(ctx));
  const withheld: ScriptDiagnostic[] = [];
  actions.onScriptDiagnosticReported((diagnostic) => withheld.push(diagnostic));
  const problems: string[] = [];
  actions.onDiagnosticReported(({ code }) => problems.push(code));
  /** An app's adapter that says it got the address. */
  const opens = (name: string): ActionUiAdapter => ({
    openUri: (uri) => void opened.push(`${name} ${uri}`),
  });
  const open = async (uri = 'https://a.test') => {
    const result = await actions.execute(uriTree(uri), USER);
    return {
      status: result.nodes[0]?.status,
      codes: result.diagnostics.map((diagnostic) => diagnostic.code),
    };
  };
  /** What a script asks for, as the script engine hands it over. */
  const surface = (
    effect:
      | { type: 'alert'; message: string; title?: string }
      | { type: 'goToPage'; pageIndex: number },
    {
      origin = 'user',
      phase = 'user',
      event = USER.event,
      view,
    }: {
      origin?: ActionOrigin;
      phase?: 'boot' | 'user';
      event?: ActionContext['event'];
      view?: StartedBy['view'];
    } = {},
  ) =>
    actions.surfaceScriptResult({
      uiEffects: [effect.type === 'alert' ? { icon: 0, ...effect } : effect],
      diagnostics: [],
      origin,
      phase,
      realm: 'document',
      event,
      view,
    });
  return { actions, opened, shown, withheld, problems, opens, open, surface, viewer };
}

describe('who opens a website', () => {
  it('is the browser, with nothing installed', async () => {
    const { opened, open } = harness();
    expect(await open()).toEqual({ status: 'executed', codes: [] });
    expect(opened).toEqual(['browser https://a.test']);
  });

  it("is the app's openUri when the viewer has one", async () => {
    const { opened, open } = harness({ replaced: true });
    expect((await open()).status).toBe('executed');
    expect(opened).toEqual(['app https://a.test']);
  });

  it("is the app's adapter for the document before the viewer's openUri", async () => {
    const { actions, opened, opens, open } = harness({ replaced: true });
    const remove = actions.setUiAdapter(opens('adapter'));
    await open();
    remove();
    await open();
    expect(opened).toEqual(['adapter https://a.test', 'app https://a.test']);
  });

  it('is the viewer when the adapter has no openUri', async () => {
    const { actions, opened, open } = harness();
    actions.setUiAdapter({ alert: vi.fn() });
    await open();
    expect(opened).toEqual(['browser https://a.test']);
  });

  it('is the newest of several adapters that has an openUri, and the one before once it goes', async () => {
    const { actions, opened, opens, open } = harness();
    actions.setUiAdapter(opens('first'));
    const removeSecond = actions.setUiAdapter(opens('second'));
    actions.setUiAdapter({ alert: vi.fn() });
    await open();
    removeSecond();
    await open();
    expect(opened).toEqual(['second https://a.test', 'first https://a.test']);
  });
});

describe('an address that must not open', () => {
  const REFUSED = ['javascript:alert(1)', 'file:///etc/passwd', 'acme:open', '/account', ''];

  it('reaches no adapter, no function and no browser, and the action says blocked', async () => {
    for (const replaced of [false, true]) {
      for (const install of [false, true]) {
        const { actions, opened, opens, open } = harness({ replaced });
        if (install) actions.setUiAdapter(opens('adapter'));
        for (const uri of REFUSED) {
          expect(await open(uri), uri).toEqual({ status: 'blocked', codes: ['blocked'] });
        }
        expect(opened).toEqual([]);
      }
    }
  });

  it('is said in full to the adapter when it may open', async () => {
    const { actions, opened, opens, open } = harness();
    actions.setUiAdapter(opens('adapter'));
    await open('www.acme.com');
    expect(opened).toEqual(['adapter https://www.acme.com']);
  });
});

describe('a message of the PDF', () => {
  const HELLO = { type: 'alert', message: 'Hello', title: 'Form' } as const;
  /** The ways a document says something nobody asked for. */
  const UNASKED = [
    { origin: 'lifecycle', phase: 'user', event: OPENING.event },
    { origin: 'lifecycle', phase: 'boot', event: OPENING.event },
    // The document's own scripts run before the first script a click starts.
    { origin: 'user', phase: 'boot' },
  ] as const;

  it("shows in the browser, or in the app's alert, with nothing installed", () => {
    for (const replaced of [false, true]) {
      const { shown, surface } = harness({ replaced });
      surface(HELLO);
      surface({ type: 'alert', message: 'No title' });
      const who = replaced ? 'app' : 'browser';
      expect(shown).toEqual([`${who} Form: Hello`, `${who} -: No title`]);
    }
  });

  it("shows in the document's handler alone when it has one", () => {
    const { actions, shown, surface } = harness({ replaced: true });
    const alert = vi.fn();
    actions.setUiAdapter({ alert });
    surface(HELLO);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(shown).toEqual([]);
  });

  it('is left out when nobody asked for it, and says so', () => {
    for (const replaced of [false, true]) {
      for (const when of UNASKED) {
        const { shown, withheld, problems, surface } = harness({ replaced });
        surface(HELLO, when);
        expect(shown).toEqual([]);
        expect(withheld.map(({ code }) => code)).toEqual(['ui-effect-suppressed']);
        expect(problems).toEqual([]);
      }
    }
  });

  it("still reaches the document's handler when nobody asked for it, as it always did", () => {
    const { actions, surface } = harness();
    const alert = vi.fn();
    actions.setUiAdapter({ alert });
    for (const when of UNASKED) surface(HELLO, when);
    expect(alert.mock.calls.map(([, { origin, phase }]) => `${origin} ${phase}`)).toEqual([
      'lifecycle user',
      'lifecycle boot',
      'user boot',
    ]);
  });
});

describe('a page a script goes to', () => {
  /** The Stage's side: it says where it went, and refuses a move that may not move the view. */
  const stageOf = (actions: ReturnType<typeof harness>['actions'], { chosen = false } = {}) => {
    const went: string[] = [];
    const navigator: PageNavigator = (pageIndex, { view }) => {
      if (view === 'stays' || (view === 'opening' && chosen)) return false;
      went.push(`${view ?? 'later'} ${pageIndex}`);
      return true;
    };
    actions.registerPageNavigator(navigator);
    return went;
  };
  const PAGE = { type: 'goToPage', pageIndex: 2 } as const;

  it('is where the Stage goes, with nothing installed', () => {
    const { actions, problems, surface } = harness();
    const went = stageOf(actions);
    surface(PAGE);
    surface(PAGE, { origin: 'lifecycle', view: 'opening' });
    expect(went).toEqual(['later 2', 'opening 2']);
    expect(problems).toEqual([]);
  });

  it('says it was left alone when the Stage shows a page someone chose', () => {
    const { actions, withheld, surface } = harness();
    stageOf(actions, { chosen: true });
    surface(PAGE, { origin: 'lifecycle', view: 'opening' });
    expect(withheld).toEqual([
      {
        code: 'ui-effect-suppressed',
        message: 'script goToPage withheld: the app or the user already chose a page',
      },
    ]);
  });

  it("is not where a document's start-up script goes once a click started it", () => {
    // The document's own scripts run before the first script a click runs, long after it opened.
    const { actions, withheld, surface } = harness();
    const went = stageOf(actions);
    surface(PAGE, { phase: 'boot' });
    expect(went).toEqual([]);
    expect(withheld).toHaveLength(1);
  });

  it("is the document's handler's when it has one, and nobody's without a Stage", () => {
    const { actions, problems, surface } = harness();
    surface(PAGE);
    expect(problems).toEqual(['no-adapter']);
    const went = stageOf(actions);
    const goToPage = vi.fn();
    actions.setUiAdapter({ goToPage });
    surface(PAGE);
    expect(goToPage).toHaveBeenCalledTimes(1);
    expect(went).toEqual([]);
  });
});

describe('setUiAdapter(null)', () => {
  it("turns the viewer's own way off, and on again with what it returns", async () => {
    const { actions, opened, shown, problems, opens, open, surface } = harness();
    const went = vi.fn(() => true);
    actions.registerPageNavigator(went);
    actions.setUiAdapter(opens('adapter'));
    const turnOn = actions.setUiAdapter(null);

    expect((await open()).status).toBe('no-executor');
    surface({ type: 'alert', message: 'Hello' });
    surface({ type: 'goToPage', pageIndex: 1 });
    expect([opened, shown, went.mock.calls]).toEqual([[], [], []]);
    expect(problems).toEqual(['no-adapter', 'no-adapter', 'no-adapter']);

    turnOn();
    await open();
    surface({ type: 'alert', message: 'Hello' });
    expect(opened).toEqual(['browser https://a.test']);
    expect(shown).toEqual(['browser -: Hello']);
  });

  it('leaves the functions the app gave the viewer', async () => {
    const { actions, opened, shown, open, surface } = harness({ replaced: true });
    actions.setUiAdapter(null);
    await open();
    surface({ type: 'alert', message: 'Hello' });
    expect(opened).toEqual(['app https://a.test']);
    expect(shown).toEqual(['app -: Hello']);
  });

  it('lets a handler installed after it run', async () => {
    const { actions, opened, opens, open } = harness();
    actions.setUiAdapter(null);
    actions.setUiAdapter(opens('adapter'));
    await open();
    expect(opened).toEqual(['adapter https://a.test']);
  });
});

describe("a document's opening actions", () => {
  /** How often they ran, once everything queued before has. */
  const runs = async (
    actions: ReturnType<typeof harness>['actions'],
    act: () => void | Promise<unknown>,
  ) => {
    const completed = vi.fn();
    actions.onOpenSequenceCompleted(completed);
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    await act();
    await actions.execute(uriTree('https://a.test'), OPENING); // behind them, in the same queue
    return completed.mock.calls.length;
  };
  const SHOWN = {
    currentPage: null,
    visiblePages: [],
    placed: true,
    cause: 'programmatic',
  } as const;

  it('wait until the Stage shows a page', async () => {
    const { actions } = harness();
    expect(await runs(actions, () => actions.reportPageState({ ...SHOWN, placed: false }))).toBe(0);
    expect(await runs(actions, () => actions.reportPageState(SHOWN))).toBe(1);
  });

  it('run once, whatever says it first: a page, a click or an adapter', async () => {
    const { actions, open } = harness();
    const ran = await runs(actions, async () => {
      actions.reportPageState(SHOWN);
      actions.setUiAdapter({});
      await open();
      actions.reportPageState(SHOWN);
    });
    expect(ran).toBe(1);
  });

  it("run at a user's first action when there is no Stage", async () => {
    const { actions, open } = harness();
    expect(await runs(actions, open)).toBe(1);
  });
});
