<!-- Generated from docs/content/headless/documents/actions.mdx by docs/content/scripts/readmes.mjs. Edit there, then run `pnpm readme:sync`. -->

# @embedpdf/plugin-actions

PDF actions for EmbedPDF: runs what a document does by itself, such as its buttons, its scripts and printing.

This plugin comes with each EmbedPDF framework package. Import it from the one you use:

| Framework | Import from | Docs |
| :-------- | :---------- | :--- |
| React   | `@embedpdf/react/actions`   | [Actions & scripts](https://www.embedpdf.com/docs/headless/react/documents/actions)   |
| Vue     | `@embedpdf/vue/actions`     | [Actions & scripts](https://www.embedpdf.com/docs/headless/vue/documents/actions)     |
| Svelte  | `@embedpdf/svelte/actions`  | [Actions & scripts](https://www.embedpdf.com/docs/headless/svelte/documents/actions)  |
| Angular | `@embedpdf/angular/actions` | [Actions & scripts](https://www.embedpdf.com/docs/headless/angular/documents/actions) |

## In React

A PDF can do things by itself: a button that resets a form, a field that adds up others, a link that
opens a website, a script that runs when the document opens. The actions plugin runs them, with
rules you choose. Register it:

**`actions-setup.ts`**

```ts
import { actionsPlugin } from '@embedpdf/react/actions';

export const plugins = [/* … */ actionsPlugin()];
```

Websites then open in a new tab, a script's message shows in the browser's alert, and a document
opens on the page its author chose. You can change each one, or turn it off:

| What the viewer does                | Your own way                                                                                                     | Off                               |
| :---------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :-------------------------------- |
| Opens a website in a new tab        | [`openUri`](https://www.embedpdf.com/docs/headless/react/viewing/links#open-websites-your-own-way)               | An `openUri` that does nothing    |
| Shows a script's message            | [`alert`](https://www.embedpdf.com/docs/headless/react/documents/actions#show-messages-your-own-way)             | An `alert` that does nothing      |
| Runs the document's opening actions | [Go to a page yourself](https://www.embedpdf.com/docs/headless/react/documents/actions#when-opening-actions-run) | The setting `openSequence: 'off'` |

## License

Apache-2.0
