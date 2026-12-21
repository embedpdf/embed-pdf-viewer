/**
 * The default layout: every bar, menu and panel the viewer ships, as plain
 * data. Structure only: no breakpoints, no show/hide lists, no locale
 * overrides, no dividers or spacers, no hand-written overflow menus. What fits
 * is measured and solved at runtime (@embedpdf/core-ui); the "More" menu is
 * derived, and so are the mode tabs (the `modes` group lists one per bar with
 * a `mode`).
 *
 * `importance` (1 makes room first … 5 never leaves the bar) is the only
 * responsive knob; a group's is its items' unless they have their own. The
 * bar, group and menu ids are API: they don't change between minor versions.
 */
import { createLayout, type LayoutData, type LayoutGroupObject } from '@embedpdf/core-ui';

// Shared by the mode bars: plain values, so composition is just a const. Both are dependent:
// they show beside a mode's tools, and a bar left with only them shows nothing, nor its tab.
const style: LayoutGroupObject = {
  id: 'style',
  items: ['panel:style'],
  importance: 4,
  dependent: true,
};
const history: LayoutGroupObject = {
  id: 'history',
  items: ['history:undo', 'history:redo'],
  importance: 3,
  dependent: true,
};

export const DEFAULT_LAYOUT: LayoutData = {
  bars: {
    main: {
      place: 'top',
      // The start section sits left-aligned: document menu, view, the zoom
      // field, pan and pointer. Only the mode tabs are truly centered.
      // On a phone, after pan and pointer, the View menu and zoom make room
      // (a finger pinches to zoom) before the folded mode tabs.
      start: [
        { id: 'document', items: ['menu:document'], importance: 5 },
        {
          id: 'view',
          items: [{ command: 'panel:thumbnails', importance: 5 }, 'menu:view'],
          importance: 3,
        },
        // The zoom field; when it can't fit it draws its 'button' variant,
        // and in the "More" menu it stands in as menu:zoom.
        {
          id: 'zoom',
          items: [{ custom: 'zoom', command: 'menu:zoom', variants: ['inline', 'button'] }],
          importance: 3,
        },
        { id: 'tools', items: ['tool:pan', 'tool:pointer'], importance: 2 },
      ],
      center: [
        {
          // The tabs: View, then one per mode bar. The group ladder: full strip
          // → trailing tabs shed behind a chevron → select → the "More" menu.
          // The tabs sit at importance 1 so the strip compacts first; the group
          // at 4 so its compact forms last.
          id: 'modes',
          items: [],
          shed: true,
          collapse: 'select',
          importance: 4,
          titleKey: 'commands.mode.group',
        },
      ],
      end: [
        {
          id: 'panels',
          items: ['panel:search', 'panel:comments'],
          importance: 5,
        },
      ],
    },

    // ── the mode bars: along main, one at a time ──────────────────────────────
    annotate: {
      place: { with: 'main' },
      mode: 'annotate',
      titleKey: 'commands.mode.annotate',
      center: [
        { id: 'comment', items: ['tool:note', 'tool:link'], importance: 4 },
        {
          id: 'markup',
          items: ['tool:highlight', 'tool:strikeout', 'tool:underline', 'tool:squiggly'],
          importance: 4,
        },
        { id: 'draw', items: ['tool:ink', 'tool:ink-highlight'], importance: 3 },
        {
          id: 'text',
          items: ['tool:free-text', 'tool:insert-text', 'tool:replace-text', 'tool:callout'],
          importance: 2,
        },
        style,
        history,
      ],
    },
    shapes: {
      place: { with: 'main' },
      mode: 'shapes',
      titleKey: 'commands.mode.shapes',
      center: [
        {
          id: 'shapes',
          items: ['tool:square', 'tool:circle', 'tool:line', 'tool:arrow'],
          importance: 4,
        },
        { id: 'polygons', items: ['tool:polygon', 'tool:polyline'], importance: 2 },
        style,
        history,
      ],
    },
    insert: {
      place: { with: 'main' },
      mode: 'insert',
      titleKey: 'commands.mode.insert',
      center: [
        {
          id: 'stamps',
          items: [
            'tool:stamp',
            // Quick marks (`plugins.stamp.quick`): thumbnails that arm on click; in
            // a menu the stamps panel stands in for them.
            { custom: 'quick-stamps', command: 'tool:stamp', importance: 3 },
            'tool:attachment',
            'tool:signature',
            'tool:image',
          ],
          importance: 4,
        },
        style,
        history,
      ],
    },
    form: {
      place: { with: 'main' },
      mode: 'form',
      titleKey: 'commands.mode.form',
      center: [
        // The design switch first: what a field is, in its sidebar; how it looks is Style's.
        { id: 'design', items: ['form:design'], importance: 5 },
        { id: 'fields', items: ['tool:text-field', 'tool:checkbox', 'tool:radio'], importance: 4 },
        { id: 'choices', items: ['tool:combo-box', 'tool:list-box'], importance: 2 },
        { id: 'buttons', items: ['tool:button'], importance: 2 },
        { id: 'signatures', items: ['tool:signature-field'], importance: 2 },
        style,
        history,
      ],
    },
    redact: {
      place: { with: 'main' },
      mode: 'redact',
      titleKey: 'commands.mode.redact',
      center: [
        { id: 'redact', items: ['tool:redact', 'panel:redaction'], importance: 4 },
        style,
        history,
      ],
    },
    measure: {
      place: { with: 'main' },
      mode: 'measure',
      titleKey: 'commands.mode.measure',
      center: [
        {
          id: 'measure',
          items: ['tool:distance', 'tool:perimeter', 'tool:area', 'measurement:calibrate'],
          importance: 5,
        },
        {
          id: 'scale',
          items: [
            { custom: 'measurement-scale', command: 'panel:measurement', variants: ['inline'] },
          ],
          importance: 4,
        },
        style,
      ],
    },
    // What the document's signatures add up to, as Acrobat's bar above the page: along main,
    // after the mode bars, while the document has signatures.
    signatures: {
      place: { with: 'main' },
      start: [
        {
          id: 'status',
          items: [{ custom: 'signature-status', command: 'signature:status', grow: true }],
          importance: 5,
        },
      ],
    },
    // ── over the pages ────────────────────────────────────────────────────────
    // The page number and its arrows are one: none of them moves into "More".
    pager: {
      place: { float: 'bottom' },
      center: [
        {
          id: 'pages',
          items: ['page:previous', { custom: 'page-number' }, 'page:next'],
          importance: 5,
        },
      ],
    },
    // Which actions show is each command's `visible` (group only when
    // groupable, style only when the kind has editable properties…), so one
    // bar serves a single and a multiple selection.
    selection: {
      place: { at: 'selection' },
      center: [
        {
          id: 'selection',
          items: [
            'selection:copy',
            'selection:highlight',
            'selection:underline',
            'selection:strikeout',
          ],
          importance: 4,
        },
      ],
    },
    // Under the box the snapshot tool holds: copy it, or save it as a PNG.
    snapshot: {
      place: { at: 'snapshot' },
      center: [{ id: 'snapshot', items: ['snapshot:copy', 'snapshot:save'], importance: 4 }],
    },
    annotation: {
      place: { at: 'annotation' },
      center: [
        {
          id: 'actions',
          items: [
            'annotation:comment',
            'annotation:style',
            'annotation:stamp-from-selection',
            'annotation:link',
            'annotation:goto-link',
            'annotation:save-file',
            'annotation:remove-link',
            'annotation:duplicate',
            // One direction keeps the menu short; the other is a command too
            // (`annotation:rotate-counterclockwise`), for an app's own menu.
            'annotation:rotate-clockwise',
            'annotation:group',
            'annotation:ungroup',
          ],
          importance: 4,
        },
        // Its own group, so a line sets apart what removes: applying a redaction, and delete.
        { id: 'danger', items: ['annotation:apply-redaction', 'annotation:delete'], importance: 5 },
      ],
    },

    // ── the bars at the top of a panel, under its title, named after it ──────
    thumbnails: {
      place: { panel: 'thumbnails' },
      start: [
        {
          id: 'edit',
          items: [
            'page:insert-blank',
            'page:rotate-counterclockwise',
            'page:rotate-clockwise',
            'page:delete',
          ],
          importance: 4,
        },
        // The page menu's other actions: buttons with room to spare, else the "More" menu.
        {
          id: 'more',
          items: ['page:insert-file', 'page:duplicate', 'page:extract'],
          importance: 1,
        },
      ],
      end: [history],
    },
    outline: {
      place: { panel: 'outline' },
      start: [
        {
          id: 'filter',
          items: [{ custom: 'outline-filter', variants: ['wide', 'narrow'] }],
        },
      ],
      end: [{ id: 'items', items: ['outline:add', 'outline:expand-all', 'outline:collapse-all'] }],
    },
    attachments: {
      place: { panel: 'attachments' },
      // Dependent: the count shows beside the button that adds a file, never on its own.
      start: [{ id: 'count', items: [{ custom: 'attachments-count' }], dependent: true }],
      end: [{ id: 'files', items: ['attachment:add'] }],
    },
  },

  menus: {
    document: [
      ['document:open', 'document:download', 'document:print', 'tool:snapshot'],
      ['view:fullscreen'],
    ],
    view: [
      {
        titleKey: 'commands.spread.group',
        items: ['view:single-page', 'view:two-pages', 'view:cover-page'],
      },
      {
        titleKey: 'commands.scroll.group',
        items: ['view:scroll-vertical', 'view:scroll-horizontal', 'view:scroll-paged'],
      },
      {
        titleKey: 'commands.rotate.group',
        items: ['view:rotate-clockwise', 'view:rotate-counterclockwise'],
      },
      ['view:fullscreen'],
    ],
    zoom: [
      {
        titleKey: 'commands.zoom.level',
        items: ['zoom:50', 'zoom:100', 'zoom:150', 'zoom:200', 'zoom:400'],
      },
      ['zoom:in', 'zoom:out', 'tool:zoom'],
      ['zoom:fit-page', 'zoom:fit-width', 'zoom:automatic'],
    ],
    // A row of the outline panel: its menu button and a right-click on it open this.
    'outline-item': [
      ['outline:add', 'outline:add-child'],
      ['outline:rename', 'outline:set-destination', 'outline:properties'],
      ['outline:delete'],
    ],
    // A file of the attachments panel: its menu button and a right-click on it open this.
    'attachment-item': [['attachment:save', 'attachment:go-to'], ['attachment:delete']],
    // A card of the comments panel: its menu button and a right-click on it open this.
    'comment-item': [
      {
        titleKey: 'comments.status',
        items: [
          'comment:status-accepted',
          'comment:status-rejected',
          'comment:status-cancelled',
          'comment:status-completed',
          'comment:status-none',
        ],
      },
      ['comment:delete-thread'],
    ],
    // A page of the thumbnails panel: its menu button, a right-click and a long-press open this.
    page: [
      ['page:rotate-clockwise', 'page:rotate-counterclockwise'],
      ['page:insert-blank', 'page:insert-file', 'page:duplicate'],
      ['page:extract'],
      ['page:delete'],
    ],
  },

  // Each panel's button is its `panel:<id>` command; a built-in panel brings its title and icon
  // wherever its id is (config/panels.ts). The panels on one side take turns.
  panels: {
    thumbnails: { side: 'start' },
    outline: { side: 'start' },
    attachments: { side: 'start' },
    search: { side: 'end' },
    comments: { side: 'end' },
    style: { side: 'end' },
    stamps: { side: 'end' },
    signatures: { side: 'end' },
    redaction: { side: 'end' },
    measurement: { side: 'end' },
    // The form designer's sidebar: the document's fields, and what the selected one is.
    'form-design': { side: 'end' },
  },
};

/** The default layout, which the `layout` function gets. */
export const defaultLayout = createLayout(DEFAULT_LAYOUT);
