/**
 * The live inputs: `src`, `theme`, `locale`, `features`, `disable`, `readOnly`, `openUri`,
 * `saveFile`, `pickFile`, `printer` and `alert` change on a running viewer without mounting a new
 * one, `(panelResize)` runs the handler as the template has it now, and a changed input of any
 * other key is ignored with one warning in development. `live-props.test.ts` drives it.
 */
import { boot } from './boot';

import { Component, computed, signal } from '@angular/core';
import { clientSync, EpdfPdfViewer } from '@embedpdf/viewer-angular';
import type {
  CommandDefinition,
  DocumentSrc,
  HostPrinter,
  PanelResizeEvent,
  PickFileRequest,
  ThemePreference,
  Viewer,
} from '@embedpdf/viewer-angular';

import { checkRecord } from './check';

export interface LiveProps {
  src: DocumentSrc | null;
  theme: ThemePreference;
  locale: string;
  features: Record<string, boolean>;
  disable: string[];
  readOnly: boolean;
  /** Whether the page gives an `openUri`. */
  opensLinks: boolean;
  /** Whether the page gives a `saveFile`, a `pickFile`, a `printer` and an `alert`. */
  saves: boolean;
}

export interface LivePropsRecord {
  /** Every viewer `(ready)` gave, in order: one, while nothing mounts again. */
  readonly viewers: Viewer[];
  /** The first viewer's kernel, kept by the test to tell a live change from a new mount. */
  firstKernel: unknown;
  /** What `(panelResize)` heard, as `<tag> <id> <width>`: the tag the template had then. */
  readonly resized: string[];
  /** What `[sync]` connected, as `<tag> <document id>`: the tag of the connection it came from. */
  readonly connected: string[];
  /** What `[openUri]` got, as `<tag> <address>`: the tag of the function it came from. */
  readonly opened: string[];
  /**
   * What `saveFile`, `pickFile`, `printer` and `alert` got, as `<tag> <file>`,
   * `<tag> picks <kind>`, `<tag> print <name>` and `<tag> says <message>`: the tag of the
   * function they came from.
   */
  readonly saved: string[];
  set(next: Partial<LiveProps>): void;
  /** Give `(panelResize)` another tag to say. */
  setTag(tag: string): void;
  /** Give `[commands]` a new array: a key read once. */
  newCommands(): void;
}

const record = checkRecord<LivePropsRecord>({
  viewers: [],
  firstKernel: null,
  resized: [],
  connected: [],
  opened: [],
  saved: [],
  set: () => {},
  setTag: () => {},
  newCommands: () => {},
});

const hello = (): CommandDefinition[] => [{ id: 'acme:hello', label: 'Hello', run: () => {} }];

@Component({
  selector: 'app-root',
  imports: [EpdfPdfViewer],
  template: `
    <epdf-pdf-viewer
      [src]="props().src"
      [theme]="props().theme"
      [locale]="props().locale"
      [features]="props().features"
      [disable]="props().disable"
      [readOnly]="props().readOnly"
      [sync]="sync()"
      [openUri]="openUri()"
      [saveFile]="saveFile()"
      [pickFile]="pickFile()"
      [alert]="alert()"
      [printer]="printer()"
      [commands]="commands()"
      [style.height.vh]="100"
      (ready)="ready($event)"
      (panelResize)="resized($event)"
    />
  `,
})
export class App {
  protected readonly props = signal<LiveProps>({
    src: '/sample.pdf',
    theme: 'light',
    locale: 'en',
    features: {},
    disable: [],
    readOnly: false,
    opensLinks: false,
    saves: false,
  });
  protected readonly commands = signal(hello());
  private readonly tag = signal('first');
  /** A new connection for each tag: each document that opens is connected by the latest one. */
  protected readonly sync = computed(() => {
    const said = this.tag();
    return clientSync(({ id }) => void record.connected.push(`${said} ${id}`));
  });
  /** A new function for each tag: each link calls the latest one. */
  protected readonly openUri = computed(() => {
    const said = this.tag();
    if (!this.props().opensLinks) return undefined;
    return (uri: string) => record.opened.push(`${said} ${uri}`);
  });
  /** A new function for each tag: each save calls the latest one. */
  protected readonly saveFile = computed(() => {
    const said = this.tag();
    if (!this.props().saves) return undefined;
    return (file: File) => record.saved.push(`${said} ${file.name}`);
  });
  /** A new function for each tag, which picks nothing: each time calls the latest one. */
  protected readonly pickFile = computed(() => {
    const said = this.tag();
    if (!this.props().saves) return undefined;
    return ({ kind }: PickFileRequest) => {
      record.saved.push(`${said} picks ${kind}`);
      return null;
    };
  });
  /** A new function for each tag: each message calls the latest one. */
  protected readonly alert = computed(() => {
    const said = this.tag();
    if (!this.props().saves) return undefined;
    return (message: string) => record.saved.push(`${said} says ${message}`);
  });
  /** A new printer for each tag: each print uses the latest one. */
  protected readonly printer = computed((): HostPrinter | undefined => {
    const said = this.tag();
    if (!this.props().saves) return undefined;
    return {
      stage: async (_sheets, { name }) => ({
        print: async () => void record.saved.push(`${said} print ${name}`),
        destroy: () => {},
      }),
    };
  });

  constructor() {
    record.set = (next) => this.props.update((current) => ({ ...current, ...next }));
    record.setTag = (tag) => this.tag.set(tag);
    record.newCommands = () => this.commands.set(hello());
  }

  protected ready(viewer: Viewer): void {
    record.viewers.push(viewer);
  }

  protected resized({ id, width }: PanelResizeEvent): void {
    record.resized.push(`${this.tag()} ${id} ${width}`);
  }
}

boot(App);
