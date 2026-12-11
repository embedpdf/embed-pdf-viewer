/**
 * Every word the open source PDF tools show, in one place: the tool list (footer, /tools, "Other
 * tools"), and each tool page's search title, heading, steps, questions and code. The URLs are
 * the ones the old site ranked with, so they never change.
 *
 * Page copy has no em-dashes and names no release version.
 */

export type ToolSlug =
  | 'pdf-merge'
  | 'pdf-split'
  | 'pdf-organize'
  | 'pdf-annotate'
  | 'pdf-redact'
  | 'pdf-metadata-editor'
  | 'pdf-outline-editor'
  | 'pdf-attachment-editor';

export interface ToolInfo {
  readonly slug: ToolSlug;
  readonly href: `/tools/${ToolSlug}`;
  /** What links call it. */
  readonly name: string;
  /** One line on the card: what you'd use it for. */
  readonly summary: string;
  /** A few words under its name in the header's Tools menu. */
  readonly tagline: string;
  /** The link another tool offers to carry on with the same file. */
  readonly next: string;
}

export const TOOLS: readonly ToolInfo[] = [
  {
    slug: 'pdf-merge',
    href: '/tools/pdf-merge',
    name: 'Merge PDF',
    summary: 'Put several PDFs together into one file, in the order you choose.',
    tagline: 'Combine PDFs into one file',
    next: 'Merge it with other PDFs',
  },
  {
    slug: 'pdf-split',
    href: '/tools/pdf-split',
    name: 'Split PDF',
    summary: 'Separate a PDF into several files: every page, every few pages, or where you choose.',
    tagline: 'Separate pages into new files',
    next: 'Split it',
  },
  {
    slug: 'pdf-organize',
    href: '/tools/pdf-organize',
    name: 'Organize PDF',
    summary: 'Put the pages in a new order, rotate or delete them, or add pages from another PDF.',
    tagline: 'Reorder, rotate and delete pages',
    next: 'Rearrange its pages',
  },
  {
    slug: 'pdf-annotate',
    href: '/tools/pdf-annotate',
    name: 'Annotate PDF',
    summary: 'Highlight text, draw, write on the page, and add notes, shapes and stamps.',
    tagline: 'Highlight, draw and add notes',
    next: 'Annotate it',
  },
  {
    slug: 'pdf-redact',
    href: '/tools/pdf-redact',
    name: 'Redact PDF',
    summary:
      'Black out names, numbers and other private details, so nobody can copy or recover them.',
    tagline: 'Remove private details for good',
    next: 'Redact it',
  },
  {
    slug: 'pdf-metadata-editor',
    href: '/tools/pdf-metadata-editor',
    name: 'Edit PDF metadata',
    summary: 'Change the title and author stored in a PDF, or remove them before you share it.',
    tagline: 'Change the title and author',
    next: 'Edit its metadata',
  },
  {
    slug: 'pdf-outline-editor',
    href: '/tools/pdf-outline-editor',
    name: 'Edit PDF bookmarks',
    summary: 'Add, rename and organize the bookmarks readers use to jump through a PDF.',
    tagline: 'Add and rename bookmarks',
    next: 'Edit its bookmarks',
  },
  {
    slug: 'pdf-attachment-editor',
    href: '/tools/pdf-attachment-editor',
    name: 'PDF attachments',
    summary: 'See the files inside a PDF, save them, or attach new ones.',
    tagline: 'Save or attach files',
    next: 'Add or save attachments',
  },
];

export const toolInfo = (slug: ToolSlug): ToolInfo => TOOLS.find((tool) => tool.slug === slug)!;

export interface ToolQuestion {
  readonly question: string;
  /** Plain text: it is also the page's structured data. */
  readonly answer: string;
}

export interface ToolPageCopy {
  readonly slug: ToolSlug;
  /** The search result's title and description. */
  readonly metaTitle: string;
  readonly metaDescription: string;
  /** The H1, with the part drawn in the brand gradient. */
  readonly heading: { readonly lead: string; readonly accent: string };
  readonly lede: string;
  /** The empty tool: what to drop, the button, and what happens next. */
  readonly drop: { readonly title: string; readonly button: string; readonly hint: string };
  readonly steps: readonly { readonly title: string; readonly body: string }[];
  readonly questions: readonly ToolQuestion[];
  /** "Build this into your app": the calls the tool makes, and where the docs explain them. */
  readonly developer: {
    readonly title: string;
    readonly body: string;
    readonly filename: string;
    readonly code: string;
    readonly docs: { readonly label: string; readonly href: string };
  };
}

export const TOOLS_INDEX = {
  metaTitle: 'Free, Open Source PDF Tools in Your Browser | EmbedPDF',
  metaDescription:
    'Free, open source PDF tools that run in your browser: merge, split, organize, annotate and redact PDFs, edit metadata and bookmarks, and manage attachments. No upload and no sign-up: your files never leave your device.',
  heading: { lead: 'Open source PDF tools,', accent: 'free in your browser' },
  lede: 'Merge, split, organize, annotate and redact PDFs, edit their details and bookmarks, and manage attachments. No upload, no account and no watermark.',
} as const;

/** Said once under every tool, and true: the engine runs on the visitor's device. */
export const PRIVACY_LINE = 'Your files stay on your device. Nothing is uploaded.';

/** The questions every tool shares, after its own. */
const SHARED_QUESTIONS: readonly ToolQuestion[] = [
  {
    question: 'Are my files uploaded anywhere?',
    answer:
      'No. The tool runs in your browser, on your device, with the open source EmbedPDF engine. Your files are never sent to a server, and the tool keeps working if you go offline after the page has loaded.',
  },
  {
    question: 'Is it free and open source?',
    answer:
      'Yes. There is no account, no watermark and no limit on how often you use it. The tools and the EmbedPDF library they are built on are open source under the Apache-2.0 license, and the code is on GitHub.',
  },
  {
    question: 'Which browsers does it work in?',
    answer:
      'Any current version of Chrome, Edge, Firefox or Safari, on a computer, tablet or phone.',
  },
];

export const MERGE_COPY: ToolPageCopy = {
  slug: 'pdf-merge',
  metaTitle: 'Merge PDF Files: Combine PDFs Free in Your Browser | EmbedPDF',
  metaDescription:
    'Combine PDF files into one in your browser. Put them in order, choose pages if you like, press Merge, and download. Free, no upload and no sign-up: your files never leave your device.',
  heading: { lead: 'Merge', accent: 'PDF files' },
  lede: 'Put PDFs together in the order you choose, whole or just the pages you need. Free, and your files never leave your device.',
  drop: {
    title: 'Drop your PDFs here',
    button: 'Choose PDF files',
    hint: 'Add as many as you like. Next, put them in order and, if you want, choose pages.',
  },
  steps: [
    {
      title: 'Add your PDFs',
      body: 'Drop them on the page or choose them. Add as many as you need.',
    },
    {
      title: 'Put them in order',
      body: 'Drag the files, or use the arrows. To use only some pages of a file, press Choose pages on its row.',
    },
    { title: 'Merge and download', body: 'Press Merge. The merged PDF downloads straight away.' },
  ],
  questions: [
    {
      question: 'How do I merge PDF files?',
      answer:
        'Drop your PDFs on this page, or press Choose PDF files. Put them in order by dragging them or with the arrows, then press Merge. The merged PDF downloads straight away.',
    },
    {
      question: 'Do I have to pick pages?',
      answer:
        'No. Every page of every file goes into the merged PDF unless you choose otherwise. To use only some pages of a file, press Choose pages on its row and tap the pages to leave out, or type the ones you want, like 1-3, 8. To move or rotate single pages, press Rearrange pages once the merge is done.',
    },
    {
      question: 'Can I take a few pages out of one PDF?',
      answer:
        'Yes. Add the PDF, press Choose pages and keep only the pages you need. The tool saves them as a new PDF.',
    },
    {
      question: 'Can I merge password-protected PDFs?',
      answer:
        'Yes. A file with a password asks for it in its own row. The password is only used on your device to open the file, and the merged PDF has no password.',
    },
    {
      question: 'What happens to bookmarks, links, comments and form fields?',
      answer:
        'They come along. Each file keeps its bookmarks, gathered under a bookmark with the file name (you can turn that off under Options); bookmarks to pages you left out are dropped. Links, comments and form fields stay on their pages, and the fields can still be filled in. When two files have fields with the same name, the second file’s fields get a new name, so each one is filled in on its own.',
    },
    {
      question: 'Can I merge signed PDFs?',
      answer:
        'Yes, and the pages look the same, but a digital signature only covers the file it was made in. In the merged PDF it no longer counts as valid. The tool tells you which files are signed before you merge.',
    },
    {
      question: 'Will the quality of my pages change?',
      answer:
        'No. Pages are copied as they are, with their fonts and images. Nothing is compressed or converted.',
    },
    {
      question: 'Is there a limit to how many files I can merge?',
      answer:
        'No. The only limit is the memory of your device. On a phone, merging several hundred megabytes at once can make the browser reload the page; merge fewer files at a time if that happens.',
    },
    ...SHARED_QUESTIONS,
  ],
  developer: {
    title: 'Merge PDFs in your own app',
    body: 'This tool is a few lines of EmbedPDF. The same engine opens, edits and saves PDFs in the browser or in Node, and the viewer around it is open source too.',
    filename: 'merge.ts',
    code: `import { localEngine } from '@embedpdf/engine';

// first, second: the two PDFs, as bytes
const engine = localEngine();
const doc = await engine.open({ kind: 'bytes', bytes: first });

await doc.pages.insert(second);
const merged = await doc.download();`,
    docs: { label: 'Read about pages', href: '/docs/engine/documents/pages' },
  },
};

export const SPLIT_COPY: ToolPageCopy = {
  slug: 'pdf-split',
  metaTitle: 'Split PDF: Separate or Extract PDF Pages Free | EmbedPDF',
  metaDescription:
    'Split a PDF into several files in your browser: every page, every few pages, at each bookmark, or right where you click. Free, no upload and no sign-up: your file never leaves your device.',
  heading: { lead: 'Split', accent: 'PDF files' },
  lede: 'Split a PDF into separate files: every page, every few pages, at each chapter, or right where you click. Free, and your file never leaves your device.',
  drop: {
    title: 'Drop your PDF here',
    button: 'Choose a PDF',
    hint: 'Its pages show straight away. Press the scissors between two pages to split there.',
  },
  steps: [
    {
      title: 'Add your PDF',
      body: 'Drop it on the page or choose it. Its pages show straight away.',
    },
    {
      title: 'Choose where to split',
      body: 'Press the scissors between two pages to split there, or split at every page, every few pages or each bookmark.',
    },
    {
      title: 'Split and download',
      body: 'Press Split. One new PDF downloads straight away; several come together in one zip file.',
    },
  ],
  questions: [
    {
      question: 'How do I split a PDF?',
      answer:
        'Drop your PDF on this page. Press the scissors between two pages wherever a new PDF should start, then press Split. The new PDFs download together in one zip file.',
    },
    {
      question: 'How do I split a PDF into single pages?',
      answer:
        'Choose Every 1 page above the pages, then press Split. Each page becomes a PDF of its own. To keep pages together in twos or threes, change the 1.',
    },
    {
      question: 'How do I extract pages from a PDF?',
      answer:
        'Type the pages you want in the Pages in each PDF box, like 3-7, and press Save pages 3–7 as a PDF. Pages you don’t type are left out. Each range you type becomes a PDF of its own, so 1-3, 8-10 makes two.',
    },
    {
      question: 'Can I split a PDF into chapters?',
      answer:
        'Yes, when it has bookmarks. Choose At each bookmark, and each top-level bookmark starts a new PDF, named after it. Pages before the first bookmark, such as a cover, become a PDF of their own.',
    },
    {
      question: 'What happens to bookmarks and form fields?',
      answer:
        'Each new PDF keeps the bookmarks that go to its pages. Comments and form fields stay on their pages, with what was filled in.',
    },
    {
      question: 'Can I split a password-protected PDF?',
      answer:
        'Yes. Enter the password when the tool asks for it. It’s only used on your device to open the file, and the new PDFs have no password.',
    },
    {
      question: 'Can I split a signed PDF?',
      answer:
        'Yes, and the pages look the same, but a digital signature only covers the file it was made in. The new PDFs don’t carry it.',
    },
    {
      question: 'Will the quality of my pages change?',
      answer:
        'No. Pages are copied as they are, with their fonts and images. Nothing is compressed or converted.',
    },
    ...SHARED_QUESTIONS,
  ],
  developer: {
    title: 'Split PDFs in your own app',
    body: 'This tool is a few lines of EmbedPDF. The same engine opens, edits and saves PDFs in the browser or in Node, and the viewer around it is open source too.',
    filename: 'split.ts',
    code: `import { localEngine } from '@embedpdf/engine';

const engine = localEngine();
const doc = await engine.open({ kind: 'bytes', bytes });
const { pages } = await doc.pages.list();
const refs = pages.map((page) => page.ref);

// Pages 1 to 3 as one PDF, the rest as another
const first = await doc.pages.extract(refs.slice(0, 3));
const rest = await doc.pages.extract(refs.slice(3));`,
    docs: { label: 'Read about pages', href: '/docs/engine/documents/pages' },
  },
};

export const ORGANIZE_COPY: ToolPageCopy = {
  slug: 'pdf-organize',
  metaTitle: 'Organize PDF Pages: Reorder, Rotate and Delete Free | EmbedPDF',
  metaDescription:
    'Rearrange the pages of a PDF in your browser: drag them into order, rotate or delete them, and add blank pages or pages from another PDF. Free, no upload and no sign-up: your file never leaves your device.',
  heading: { lead: 'Organize', accent: 'PDF pages' },
  lede: 'Drag pages into a new order, rotate them, delete the ones you don’t need, or add pages from another PDF. Free, and your file never leaves your device.',
  drop: {
    title: 'Drop your PDF here',
    button: 'Choose a PDF',
    hint: 'It opens with its pages side by side, ready to drag into order.',
  },
  steps: [
    {
      title: 'Add your PDF',
      body: 'Drop it on the page or choose it. Its pages open side by side.',
    },
    {
      title: 'Arrange the pages',
      body: 'Drag pages into order; on a phone, hold a page first. Turn or delete a page with its own buttons, or select several and use the buttons above. Add blank pages and pages from other PDFs.',
    },
    {
      title: 'Save and download',
      body: 'Press Save and download. You get a new copy, and it keeps your file’s name.',
    },
  ],
  questions: [
    {
      question: 'How do I change the order of pages in a PDF?',
      answer:
        'Drop your PDF on this page and drag a page to where it should go: a blue line shows where it will land. On a phone or tablet, hold the page for a moment, then drag it. To move several pages at once, tap or click each one to select it (Shift-click selects every page in between), then drag any of them and they move together. Then press Save and download.',
    },
    {
      question: 'How do I delete pages from a PDF?',
      answer:
        'Press the bin on a page, or select several pages and press Delete above them. Then press Save and download. The new PDF is written fresh, so the deleted pages aren’t left inside it, and bookmarks to them go too.',
    },
    {
      question: 'How do I rotate pages?',
      answer:
        'Press the turn button on a page to turn it a quarter to the right. To turn several pages, select them and press Left or Right above the pages; with none selected, those turn every page. The turn is saved in the PDF, so the pages show the right way up in every PDF reader.',
    },
    {
      question: 'Can I add pages from another PDF?',
      answer:
        'Yes. Press Add PDF, or drop the other PDF on the page. Its pages go after the pages you selected, or at the end, and stay selected so you can drag them where they belong. Blank page adds an empty page the same way, the size of the page next to it.',
    },
    {
      question: 'Can I undo a change?',
      answer:
        'Yes. Undo and Redo are above the pages, and Ctrl+Z (Cmd+Z on a Mac) works too. Your file only changes when you press Save and download, and then you get a new copy.',
    },
    {
      question: 'Can I organize pages with the keyboard?',
      answer:
        'Yes. Move to a page with Tab and press Space to select it. Alt with an arrow key moves the selected pages, Delete deletes them, and Ctrl+A selects every page.',
    },
    {
      question: 'Do links, comments and form fields stay with their pages?',
      answer:
        'Yes. They move and turn with their pages, and pages from another PDF bring theirs along. Bookmarks keep going to the same pages, wherever those pages end up.',
    },
    ...SHARED_QUESTIONS,
  ],
  developer: {
    title: 'Organize pages in your app',
    body: 'This page runs the open source EmbedPDF engine in your browser: it draws the pages, then makes the new PDF. Moving, turning and deleting pages is one call each, in the browser or in Node.',
    filename: 'organize.ts',
    code: `import { localEngine } from '@embedpdf/engine';

const engine = localEngine();
const doc = await engine.open({ kind: 'bytes', bytes });
const { pages } = await doc.pages.list();

await doc.pages.reorder([pages[4].ref], 'start'); // page 5 first
await doc.pages.rotate([pages[0].ref], 90);
await doc.pages.delete([pages[2].ref]);
// Written whole, so the deleted page is really gone.
const organized = await doc.download({ mode: 'rewrite' });`,
    docs: { label: 'Read about pages', href: '/docs/engine/documents/pages' },
  },
};

export const ANNOTATE_COPY: ToolPageCopy = {
  slug: 'pdf-annotate',
  metaTitle: 'Annotate PDF: Highlight, Draw and Add Notes, Free and Private | EmbedPDF',
  metaDescription:
    'Highlight and underline text, draw, add text, notes, comments, shapes and stamps to a PDF in your browser, then download it. Free, no upload and no sign-up: your file never leaves your device.',
  heading: { lead: 'Annotate', accent: 'PDF files' },
  lede: 'Highlight, underline, draw and write on the pages, and leave notes and comments. Your annotations open in any PDF app, and your file never leaves your device.',
  drop: {
    title: 'Drop your PDF here',
    button: 'Choose a PDF',
    hint: 'It opens ready to annotate, with the tools above the pages.',
  },
  steps: [
    {
      title: 'Add your PDF',
      body: 'Drop it on the page or choose it. It opens with the annotation tools above the pages.',
    },
    {
      title: 'Annotate the pages',
      body: 'Pick a tool, then highlight text, draw, type on the page or add a note. Shapes and Insert have more.',
    },
    {
      title: 'Save and download',
      body: 'Press Save and download. Your annotations are saved in the PDF, where any PDF app shows them.',
    },
  ],
  questions: [
    {
      question: 'How do I annotate a PDF?',
      answer:
        'Drop your PDF on this page. Pick a tool above the pages: Highlight and select text to highlight it, Draw to write by hand, Text to type on the page, or Note to leave a comment. When you are done, press Save and download.',
    },
    {
      question: 'Which annotations can I add?',
      answer:
        'Highlights, underlines, strikeouts and squiggly lines on text; freehand drawing and a highlighter pen; text boxes, callouts and text to insert or replace; notes and links. Shapes has rectangles, circles, lines, arrows and polygons, and Insert has stamps, images and your signature.',
    },
    {
      question: 'Will my annotations show in other PDF apps?',
      answer:
        'Yes. Every annotation is a standard PDF annotation, so Adobe Acrobat, Preview, Edge, Chrome and other PDF apps show it, and people can reply to it, change it or delete it there.',
    },
    {
      question: 'Can I change or delete an annotation?',
      answer:
        'Yes. Select it to move or resize it, change its color, thickness or font, or delete it. Undo takes back your last change. This works for annotations that were already in the file too.',
    },
    {
      question: 'Can I add comments and replies?',
      answer:
        'Yes. Every annotation can have a comment, and anyone can reply to it. The comments panel lists every thread in page order, and selecting one goes to its place in the document.',
    },
    {
      question: 'Can I annotate a signed or password-protected PDF?',
      answer:
        'Yes. A file with a password asks for it first, and the saved file keeps the password. In a signed PDF your annotations are saved after the signature, and the signed version stays in the file as it was. Whether a PDF app still calls the signature valid depends on whether the signer allowed annotations.',
    },
    ...SHARED_QUESTIONS,
  ],
  developer: {
    title: 'Add PDF annotation to your own app',
    body: 'This page is the open source EmbedPDF viewer in its Annotate mode. Behind it, every highlight, note and drawing is a standard PDF annotation that the engine reads and writes, in the browser or in Node.',
    filename: 'annotate.ts',
    code: `import { localEngine } from '@embedpdf/engine';

const engine = localEngine();
const doc = await engine.open({ kind: 'bytes', bytes });

// Highlight every match of a phrase
const { matches } = await doc.search.query({ text: 'total amount' });
for (const match of matches) {
  await doc.page(match.page).annotations.create({
    subtype: 'highlight',
    quadPoints: match.segments.map((segment) => segment.quad),
  });
}

// A note on the first page
const { pages } = await doc.pages.list();
await doc.page(pages[0].ref).annotations.create({
  subtype: 'text',
  rect: { x: 500, y: 72, width: 20, height: 20 },
  contents: 'Is this total right?',
});

const annotated = await doc.download();`,
    docs: { label: 'Read about annotations', href: '/docs/engine/annotations' },
  },
};

export const REDACT_COPY: ToolPageCopy = {
  slug: 'pdf-redact',
  metaTitle: 'Redact PDF: Black Out Text for Good, Free and Private | EmbedPDF',
  metaDescription:
    'Black out text and areas in a PDF, or find every name, email address or phone number at once, and download a copy with that content removed for good. Free, no upload and no sign-up.',
  heading: { lead: 'Redact', accent: 'PDF files' },
  lede: 'Black out names, numbers and anything else private. What you redact is removed from the file for good, not just covered, and your file never leaves your device.',
  drop: {
    title: 'Drop your PDF here',
    button: 'Choose a PDF',
    hint: 'It opens ready to redact: drag over what to hide, or find it by typing it.',
  },
  steps: [
    {
      title: 'Add your PDF',
      body: 'Drop it on the page or choose it. It opens ready to redact.',
    },
    {
      title: 'Mark what to hide',
      body: 'Drag over text, or around any area. To hide a word everywhere, type it and press Mark all.',
    },
    {
      title: 'Redact and download',
      body: 'Press Redact and download. What you marked is removed for good, and a black box takes its place.',
    },
  ],
  questions: [
    {
      question: 'How do I redact a PDF?',
      answer:
        'Drop your PDF on this page. Drag over the text you want to hide, or around any area, such as a photo or a signature. To hide a word everywhere, type it in the box above the pages and press Mark all. Then press Redact and download.',
    },
    {
      question: 'Is the redacted text really gone?',
      answer:
        'Yes. The text, images and drawings under each black box are taken out of the file, so nobody can select, copy, search or recover them. A black shape drawn on top is not enough, because the text is still underneath; this tool removes it. The downloaded PDF is written fresh, so no earlier version of the document is left inside it.',
    },
    {
      question: 'Can I redact every email address or phone number at once?',
      answer:
        'Yes. Above the pages, press Email address or Phone number to mark every one in the document, or type any name, word or number and press Mark all. Check the marks before you download: each one is listed, and you can remove the ones you want to keep.',
    },
    {
      question: 'Can I redact images and scanned pages?',
      answer:
        'Yes. Drag around any part of a page and everything inside the box is removed, including that part of a photo or a scan. A scanned page is a picture of text, so typing a word won’t find it there: drag over it instead.',
    },
    {
      question: 'Can I change my mind?',
      answer:
        'Until you download, yes. A mark only shows what will be removed, and you can remove any mark again. Once you press Redact and download, the content is gone from the new file. Your original file stays as it was.',
    },
    {
      question: 'Does it remove hidden information too?',
      answer:
        'It removes what is on the pages under your marks. A PDF can also keep text elsewhere: in its title and author, its bookmarks and its attachments. After you download, open the redacted file in the other tools on this page to check those.',
    },
    {
      question: 'Can I redact a signed or password-protected PDF?',
      answer:
        'Yes. A file with a password asks for it first, and the redacted file keeps the password. A digital signature covers the content as it was signed, so it can’t stay valid once you remove part of it: the redacted file has no valid signature, and the tool tells you before you start.',
    },
    ...SHARED_QUESTIONS,
  ],
  developer: {
    title: 'Redact PDFs in your own app',
    body: 'This page is the open source EmbedPDF viewer in its Redact mode. Behind it, finding a name, removing it for good and saving a clean file is a few calls to the engine, in the browser or in Node.',
    filename: 'redact.ts',
    code: `import { localEngine } from '@embedpdf/engine';

const engine = localEngine();
const doc = await engine.open({ kind: 'bytes', bytes });

const { matches } = await doc.search.query({ text: 'Jane Doe' });
const marks = [];
for (const match of matches) {
  const { annotation } = await doc.page(match.page).annotations.create({
    subtype: 'redact',
    quadPoints: match.segments.map((segment) => segment.quad),
    interiorColor: '#000000',
  });
  marks.push(annotation.ref);
}

await doc.redaction.apply({ annotations: marks });
const redacted = await doc.download({ mode: 'rewrite' });`,
    docs: { label: 'Read about redaction', href: '/docs/engine/documents/redaction' },
  },
};

export const METADATA_COPY: ToolPageCopy = {
  slug: 'pdf-metadata-editor',
  metaTitle: 'PDF Metadata Editor: Edit Title, Author and More | EmbedPDF',
  metaDescription:
    'Change the title, author, subject and keywords stored in a PDF, or remove personal details before you share it. Free, open source and private: your file never leaves your device.',
  heading: { lead: 'Edit PDF', accent: 'metadata' },
  lede: 'Change the title, author and other details stored in a PDF, or remove them before you share it. Free, and your file never leaves your device.',
  drop: {
    title: 'Drop your PDF here',
    button: 'Choose a PDF',
    hint: 'Its details show straight away, ready to change or remove.',
  },
  steps: [
    {
      title: 'Add your PDF',
      body: 'Drop it on the page or choose it. Its details show straight away.',
    },
    {
      title: 'Change what you need',
      body: 'Edit the title, author or any other field, or press Remove personal details.',
    },
    {
      title: 'Save and download',
      body: 'Press Save and download. The PDF keeps its name and its pages.',
    },
  ],
  questions: [
    {
      question: 'What is PDF metadata?',
      answer:
        'Details stored inside the file, apart from its pages: the title, the author, what it is about, keywords, the apps that made it, and when it was created and changed. PDF readers, file browsers and search engines read them.',
    },
    {
      question: 'Why does my PDF show a different title than its file name?',
      answer:
        'Browsers and PDF readers show the title stored in the file when there is one, instead of the file name. Change the Title field here to fix what they show, or empty it to show the file name.',
    },
    {
      question: 'How do I remove my name from a PDF?',
      answer:
        'Press Remove personal details. It empties the author, the keywords, the names of the apps that made the file, and fields other apps added. Then press Save and download. The new file is written fresh, so the old values are not left inside it. Some PDFs also keep a second copy of these details (XMP metadata); the tool tells you when yours does.',
    },
    {
      question: 'Will editing the metadata change my pages?',
      answer:
        'No. Only the details change. The pages, fonts, images, links and form fields stay exactly as they were.',
    },
    {
      question: 'What is the Trapping setting?',
      answer:
        'A setting for print shops: it says whether the file was prepared for small shifts between ink colors when it is printed. Leave it as it is unless your printer asks for it.',
    },
    {
      question: 'Why does my computer still show the old details?',
      answer:
        'Some file browsers remember what they read before. Open the downloaded file in a PDF reader to check, or give your computer a moment to read it again.',
    },
    ...SHARED_QUESTIONS,
  ],
  developer: {
    title: 'Read and change metadata in your app',
    body: 'Reading and changing a PDF’s details is two calls in EmbedPDF, in the browser or in Node.',
    filename: 'metadata.ts',
    code: `import { localEngine } from '@embedpdf/engine';

const engine = localEngine();
const doc = await engine.open({ kind: 'bytes', bytes });

const { title, author } = await doc.metadata.get();
await doc.metadata.update({ title: 'Q2 report', author: null });
const updated = await doc.download({ mode: 'rewrite' });`,
    docs: { label: 'Read about metadata', href: '/docs/engine/documents/metadata' },
  },
};

export const OUTLINE_COPY: ToolPageCopy = {
  slug: 'pdf-outline-editor',
  metaTitle: 'PDF Outline Editor: Add and Edit PDF Bookmarks Free | EmbedPDF',
  metaDescription:
    'Add, rename and organize the bookmarks (the outline) of a PDF while you see its pages. Free, open source and private: your file never leaves your device.',
  heading: { lead: 'Edit PDF', accent: 'bookmarks' },
  lede: 'Add, rename and organize the bookmarks readers use to jump through your PDF, with its pages right in front of you.',
  drop: {
    title: 'Drop your PDF here',
    button: 'Choose a PDF',
    hint: 'It opens with its bookmarks next to the pages.',
  },
  steps: [
    {
      title: 'Add your PDF',
      body: 'Drop it on the page or choose it. It opens with its bookmarks on the left.',
    },
    {
      title: 'Add and arrange bookmarks',
      body: 'Go to a page and press Add bookmark. Select a heading first to use it as the title. Drag bookmarks to reorder or nest them.',
    },
    { title: 'Download', body: 'Press Download. Your PDF keeps its name and its pages.' },
  ],
  questions: [
    {
      question: 'What are PDF bookmarks?',
      answer:
        'A table of contents in the side panel of a PDF reader, also called the outline. Each bookmark jumps to a place in the document, and bookmarks can sit under others, like chapters and sections.',
    },
    {
      question: 'How do I add a bookmark?',
      answer:
        'Go to the page, scroll to the place the bookmark should open, and press Add bookmark, then type its title. To use a heading as the title, select it on the page before you press Add bookmark.',
    },
    {
      question: 'How do I put a bookmark under another one?',
      answer:
        'Drag it onto the other bookmark. Or open the other bookmark’s menu and choose Add bookmark inside.',
    },
    {
      question: 'Can I change where a bookmark goes?',
      answer:
        'Yes. Go to the place it should open, then open the bookmark’s menu and choose Point it at the current view.',
    },
    {
      question: 'Will the bookmarks my PDF already has stay?',
      answer: 'Yes. The PDF opens with its bookmarks, and only what you change changes.',
    },
    ...SHARED_QUESTIONS,
  ],
  developer: {
    title: 'Edit bookmarks in your app',
    body: 'This page is the open source EmbedPDF viewer with its bookmarks panel open. Behind it, adding a bookmark is one call to the engine, in the browser or in Node.',
    filename: 'bookmarks.ts',
    code: `import { localEngine } from '@embedpdf/engine';

const engine = localEngine();
const doc = await engine.open({ kind: 'bytes', bytes });
const { pages } = await doc.pages.list();

await doc.outline.create({
  title: 'Appendix',
  target: { kind: 'goto', destination: { kind: 'fit', page: pages[11].ref } },
});
const updated = await doc.download();`,
    docs: { label: 'Read about the outline', href: '/docs/engine/documents/outline' },
  },
};

export const ATTACHMENTS_COPY: ToolPageCopy = {
  slug: 'pdf-attachment-editor',
  metaTitle: 'PDF Attachment Editor: Add, View and Extract Files | EmbedPDF',
  metaDescription:
    'See the files attached to a PDF, save them, or attach new ones, right in your browser. Free, open source and private: your file never leaves your device.',
  heading: { lead: 'Add or extract', accent: 'PDF attachments' },
  lede: 'See the files inside a PDF, save them, or attach new ones. Free, and your files never leave your device.',
  drop: {
    title: 'Drop your PDF here',
    button: 'Choose a PDF',
    hint: 'The files inside it are listed straight away.',
  },
  steps: [
    {
      title: 'Add your PDF',
      body: 'Drop it on the page or choose it. The files inside it are listed straight away.',
    },
    {
      title: 'Save or attach files',
      body: 'Save any file, or all of them at once. Drop other files on the page to attach them.',
    },
    {
      title: 'Download the PDF',
      body: 'Changed something? Press Download PDF to get it with its new attachments.',
    },
  ],
  questions: [
    {
      question: 'What are PDF attachments?',
      answer:
        'Files carried inside a PDF, like the spreadsheet behind a report or the XML of an e-invoice. PDF readers list them in an attachments panel. Some are pinned to a spot on a page instead; this tool shows both kinds.',
    },
    {
      question: 'How do I get the files out of a PDF?',
      answer:
        'Drop the PDF on this page. Press Save next to a file, or Save all files to get them together in one zip file.',
    },
    {
      question: 'How do I attach a file to a PDF?',
      answer:
        'Open the PDF here, then drop the files you want to attach on the page, or press Attach files. Press Download PDF to get the PDF with the files inside.',
    },
    {
      question: 'Can I attach any kind of file?',
      answer:
        'Yes: spreadsheets, images, XML, other PDFs, any file. PDF readers show them in their attachments panel.',
    },
    {
      question: 'Are files I remove really gone?',
      answer:
        'Yes. The downloaded PDF is written fresh, so a file you removed is not left inside it. A signed PDF is the exception: to keep its signature, it keeps its signed version, with the files it had then.',
    },
    ...SHARED_QUESTIONS,
  ],
  developer: {
    title: 'Work with attachments in your app',
    body: 'Listing, saving and attaching files is a few calls in EmbedPDF, in the browser or in Node.',
    filename: 'attachments.ts',
    code: `import { localEngine } from '@embedpdf/engine';

const engine = localEngine();
const doc = await engine.open({ kind: 'bytes', bytes });

const { attachments } = await doc.attachments.list();
const data = await doc.attachments.download(attachments[0].ref);
await doc.attachments.create({ data: file }); // a File the user picked`,
    docs: { label: 'Read about attachments', href: '/docs/engine/documents/attachments' },
  },
};
