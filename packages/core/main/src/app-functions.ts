/**
 * What an app gives its viewer in place of the viewer's own way: how it opens a link (`openUri`),
 * saves a file (`saveFile`), asks the user for one (`pickFile`), shows a document's messages
 * (`alert`), prints (`printer`) and downloads a document (`fetch`). They are settings of the viewer,
 * so any framework's viewer takes them as props and any code can change them
 * (`kernel.updateSettings()`).
 */
import type { Alert, OpenUri, PickFile, SaveFile } from './platform';
import type { HostFetch, HostPrinter } from './types';

/** The app's functions as its props give them; one left out or null is the viewer's own way. */
export interface AppFunctionsInput {
  readonly openUri?: OpenUri | null;
  readonly saveFile?: SaveFile | null;
  readonly pickFile?: PickFile | null;
  readonly alert?: Alert | null;
  readonly printer?: HostPrinter | null;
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
   * How the viewer saves a file: the document, or something out of it, such as an attachment.
   * Its `kind` says which. Null for the host's way (a browser downloads it).
   */
  readonly saveFile: SaveFile | null;
  /**
   * How the viewer asks the user for a file: a document to open, or something to put into one,
   * such as a picture or an attachment. Its `kind` says which. Null for the host's way (a browser's
   * file dialog).
   */
  readonly pickFile: PickFile | null;
  /**
   * How the viewer shows a message of a document's: what its scripts say, and why its form refuses
   * a value. Not for what the viewer itself tells the user. Null for the host's way (a browser's
   * `alert()`).
   */
  readonly alert: Alert | null;
  /**
   * Where prints go. Null for the host's (`createKernel({ printer })`), which in a browser is its
   * print dialog. A print that is ready stays with the printer it was made for.
   */
  readonly printer: HostPrinter | null;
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
  let latestSaveFile: SaveFile;
  let latestPickFile: PickFile;
  let latestAlert: Alert;
  let latestFetch: HostFetch;
  // Each is called on its own, without a `this`: the browser's `fetch` refuses any other.
  const openUri: OpenUri = (uri, context) => latestOpenUri(uri, context);
  const saveFile: SaveFile = (file, context) => latestSaveFile(file, context);
  const pickFile: PickFile = (request) => latestPickFile(request);
  const alert: Alert = (message, context) => latestAlert(message, context);
  const fetch: HostFetch = (url, init) => latestFetch(url, init);
  const followPrinter = createPrinterFollower();
  return (given) => {
    if (given.openUri) latestOpenUri = given.openUri;
    if (given.saveFile) latestSaveFile = given.saveFile;
    if (given.pickFile) latestPickFile = given.pickFile;
    if (given.alert) latestAlert = given.alert;
    if (given.fetch) latestFetch = given.fetch;
    return {
      openUri: given.openUri ? openUri : null,
      saveFile: given.saveFile ? saveFile : null,
      pickFile: given.pickFile ? pickFile : null,
      alert: given.alert ? alert : null,
      printer: given.printer ? followPrinter(given.printer) : null,
      fetch: given.fetch ? fetch : null,
    };
  };
}

/**
 * The same for a printer, written inline too: one object that prints with the latest one given.
 * What a printer can do is part of how a print comes out (`stagePdf`) and is asked for
 * (`needsTap`), so one that can do something else is a new object, and wakes who reads it.
 */
function createPrinterFollower(): (given: HostPrinter) => HostPrinter {
  let followed: { readonly printer: HostPrinter; follow(given: HostPrinter): void } | null = null;
  return (given) => {
    const same =
      followed !== null &&
      (followed.printer.needsTap ?? false) === (given.needsTap ?? false) &&
      (followed.printer.stagePdf === undefined) === (given.stagePdf === undefined);
    if (!same) followed = followedPrinter(given);
    followed!.follow(given);
    return followed!.printer;
  };
}

/** The printer each followed one hands its prints to now. */
const printersFollowed = new WeakMap<HostPrinter, () => HostPrinter>();

/**
 * The app's own printer behind `printer` now, through every one that follows another (a viewer
 * inside a viewer): a print takes it when it starts, and keeps it to its end.
 */
export function printerNow(printer: HostPrinter): HostPrinter {
  const followed = printersFollowed.get(printer);
  return followed ? printerNow(followed()) : printer;
}

/** A printer that hands each print to the latest one it follows. */
function followedPrinter(given: HostPrinter) {
  let latest = given;
  const printer: HostPrinter = {
    needsTap: given.needsTap ?? false,
    stage: (sheets, options) => latest.stage(sheets, options),
    ...(given.stagePdf ? { stagePdf: (pdf, options) => latest.stagePdf!(pdf, options) } : {}),
  };
  printersFollowed.set(printer, () => latest);
  return {
    printer,
    follow: (next: HostPrinter) => {
      latest = next;
    },
  };
}
