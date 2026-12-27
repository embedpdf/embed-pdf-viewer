/**
 * Who opens a website, shows an alert or moves the view when an action asks for it: what the app
 * installed for the document, then the viewer's own setting, then the browser's defaults that a
 * framework binding brings. A default never hides what the app gave.
 */
import { PlatformToken, type PlatformCapability } from '@embedpdf/core';
import type { PdfActionTree } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import type { ActionContext, ActionUiAdapter } from '../src/contract';
import { createActionsController } from '../src/controller';
import { createActionsTestContext } from './helpers/context';

const USER: ActionContext = {
  origin: 'user',
  source: { kind: 'api' },
  event: { type: 'activate' },
};
const uriTree = (uri: string): PdfActionTree => ({
  root: { type: 'uri', subtype: 'URI', uri, isMap: false, next: [] },
  incomplete: false,
  warnings: [],
});
const scriptTree: PdfActionTree = {
  root: { type: 'javascript', subtype: 'JavaScript', script: 'x', next: [] },
  incomplete: false,
  warnings: [],
};
const ALLOWED = /^(https?|mailto|tel):/;

/** The platform of a viewer whose app gave `openUri`, or none; `opened` names who got an address. */
function harness({ option = false }: { option?: boolean } = {}) {
  const opened: string[] = [];
  const viewer = { option };
  const platform: PlatformCapability = {
    addressOf: (uri) =>
      uri.startsWith('www.') ? `https://${uri}` : ALLOWED.test(uri) ? uri : null,
    openUri: (uri) => {
      const address = platform.addressOf(uri);
      if (address === null) return false;
      opened.push(`${viewer.option ? 'option' : 'browser'} ${address}`);
      return true;
    },
    saveFile: async () => ({ status: 'saved' }),
    isReplaced: () => viewer.option,
  };
  const ctx = createActionsTestContext({
    id: 'actions',
    capabilities: [[PlatformToken, platform]],
  });
  const actions = ctx.connect(createActionsController(ctx));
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
  return { actions, opened, opens, open, viewer };
}

describe('who opens a website', () => {
  it('is nobody without an adapter, a default or an option', async () => {
    const { opened, open } = harness();
    expect(await open()).toEqual({ status: 'no-executor', codes: ['no-adapter'] });
    expect(opened).toEqual([]);
  });

  it('is the browser once a binding brings its defaults', async () => {
    const { actions, opened, open } = harness();
    const remove = actions.setDefaultUiAdapter({ alert: vi.fn() });
    expect((await open()).status).toBe('executed');
    remove();
    expect((await open()).status).toBe('no-executor');
    expect(opened).toEqual(['browser https://a.test']);
  });

  it("is the viewer's option, with the defaults and without them", async () => {
    const { actions, opened, open } = harness({ option: true });
    expect((await open()).status).toBe('executed');
    actions.setDefaultUiAdapter({});
    expect((await open()).status).toBe('executed');
    expect(opened).toEqual(['option https://a.test', 'option https://a.test']);
  });

  it("is the app's adapter for the document before the option and the browser", async () => {
    const { actions, opened, opens, open } = harness({ option: true });
    const remove = actions.setUiAdapter(opens('adapter'));
    actions.setDefaultUiAdapter({});
    await open();
    remove();
    await open();
    expect(opened).toEqual(['adapter https://a.test', 'option https://a.test']);
  });

  it('is the option when the adapter has no openUri', async () => {
    const { actions, opened, open } = harness({ option: true });
    actions.setUiAdapter({ alert: vi.fn() });
    await open();
    expect(opened).toEqual(['option https://a.test']);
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

  it('reaches no adapter, no option and no browser, and the action says blocked', async () => {
    for (const option of [false, true]) {
      for (const install of ['adapter', 'default', 'neither'] as const) {
        const { actions, opened, opens, open } = harness({ option });
        if (install === 'adapter') actions.setUiAdapter(opens('adapter'));
        if (install === 'default') actions.setDefaultUiAdapter({});
        // Nobody opens anything here: `no-adapter`, whatever the address.
        if (!option && install === 'neither') continue;
        for (const uri of REFUSED) {
          expect(await open(uri), `${install} ${uri}`).toEqual({
            status: 'blocked',
            codes: ['blocked'],
          });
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

describe('alerts and the rest', () => {
  /** Runs a script whose only effect is `alert('hello')`, as the script engine hands it over. */
  async function alertFrom(actions: ReturnType<typeof harness>['actions']) {
    actions.registerExecutor('javascript', () => {
      actions.surfaceScriptCommit(
        {
          uiEffects: [{ type: 'alert', message: 'hello', icon: 0, phase: 'user' }],
          diagnostics: [],
        },
        { origin: 'user', realm: 'document' },
      );
      return { status: 'executed' };
    });
    await actions.execute(scriptTree, USER);
  }

  it("shows in the browser's default when the app replaced only openUri", async () => {
    const { actions, opens } = harness();
    const alert = vi.fn();
    actions.setUiAdapter(opens('adapter'));
    actions.setDefaultUiAdapter({ alert });
    await alertFrom(actions);
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it("shows in the app's handler, also when the defaults come after it", async () => {
    // A binding installs its defaults again whenever the document in view changes.
    const { actions } = harness();
    const app = vi.fn();
    const browser = vi.fn();
    actions.setUiAdapter({ alert: app });
    actions.setDefaultUiAdapter({ alert: browser });
    await alertFrom(actions);
    expect(app).toHaveBeenCalledTimes(1);
    expect(browser).not.toHaveBeenCalled();
  });

  it('is turned off with null, the defaults too, and the option stays', async () => {
    const { actions, opened, opens, open, viewer } = harness();
    const alert = vi.fn();
    actions.setDefaultUiAdapter({ alert });
    actions.setUiAdapter(opens('adapter'));
    actions.setUiAdapter(null);

    await alertFrom(actions);
    expect(alert).not.toHaveBeenCalled();
    expect((await open()).status).toBe('no-executor');

    viewer.option = true;
    expect((await open()).status).toBe('executed');
    expect(opened).toEqual(['option https://a.test']);
  });
});

describe("a document's opening actions", () => {
  it('start when a binding brings its defaults, and not because of an option', async () => {
    const { actions, open } = harness({ option: true });
    const completed = vi.fn();
    actions.onOpenSequenceCompleted(completed);
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    actions.setDefaultUiAdapter({});
    await open(); // behind the opening actions, in the same queue
    expect(completed).toHaveBeenCalledTimes(1);
  });
});
