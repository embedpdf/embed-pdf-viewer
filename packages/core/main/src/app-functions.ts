/**
 * The functions an app gives its viewer in place of the viewer's own way: how it opens a link
 * (`openUri`) and how it downloads a file (`fetch`). They are settings of the viewer, so any
 * framework's viewer takes them as props and any code can change them
 * (`kernel.updateSettings()`).
 */
import type { OpenUri } from './platform';
import type { HostFetch } from './types';

/** The app's functions as its props give them; one left out or null is the viewer's own way. */
export interface AppFunctionsInput {
  readonly openUri?: OpenUri | null;
  readonly fetch?: HostFetch | null;
}

/** The app's functions as the viewer's settings keep them. */
export interface AppFunctions {
  /**
   * How the viewer opens a link to a website, an email address or a phone number: called in
   * place of opening a new tab, in the user's click. Null for a new tab.
   */
  readonly openUri: OpenUri | null;
  /**
   * How a document at a URL downloads: `fetch`'s own shape, to add headers or cookies. Null for
   * the host's (`createKernel({ fetch })`), or the global `fetch`.
   */
  readonly fetch: HostFetch | null;
}

/**
 * For a viewer whose functions are props it follows. A function written inline is a new one at
 * every render, so the follower made here answers with one function per prop for as long as the
 * viewer lives, which calls the latest one given: a render changes no setting, and wakes no
 * reader. A prop left out or null is null.
 */
export function createAppFunctionsFollower(): (given: AppFunctionsInput) => AppFunctions {
  // The last function given, also after its prop went: a call that began with it still ends.
  let latestOpenUri: OpenUri;
  let latestFetch: HostFetch;
  // Each is called on its own, without a `this`: the browser's `fetch` refuses any other.
  const openUri: OpenUri = (uri, context) => latestOpenUri(uri, context);
  const fetch: HostFetch = (url, init) => latestFetch(url, init);
  return (given) => {
    if (given.openUri) latestOpenUri = given.openUri;
    if (given.fetch) latestFetch = given.fetch;
    return {
      openUri: given.openUri ? openUri : null,
      fetch: given.fetch ? fetch : null,
    };
  };
}
