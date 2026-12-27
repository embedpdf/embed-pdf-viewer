# Permissions — the law for authorization-aware plugins

[`plugins.md`](./plugins.md) is the law for a plugin's shape; this file is the law for how a
plugin answers **"may this session do that?"** — so every viewer built on the
plugins, ours or a host's, renders a truthful UI instead of offering actions
the engine will refuse.

## The four layers, one direction

```
1. Engine / server        enforces   scope + collab grammar + PDF bits (ScopeGuard, routes,
                                     and per-record checks inside the worker's write)
2. Security service       mirrors    doc.security.allows(cap) + the per-record collab mirrors
3. Plugin capability      translates verbs → capabilities; gates; exposes twins
4. Chrome / host UI       renders    from the plugin's twins only
```

Each layer consumes only the layer below. A UI never touches scope strings or
`allows()` directly — what a verb requires is the owning plugin's knowledge
(search `'full'` needs `doc.text.search` **and** `doc.text.copy`; only the
search plugin should know that). Download and print have no plugin of their
own: their verbs live on the kernel's documents capability, and so do their
twins, `documents.canDownload()` and `documents.canPrint()`. How sharp a print
comes out (`doc.print.high`) isn't a yes or no: `documents.getPrintQuality()`
says it.

## The twin law

> **Every verb that can refuse ships a `can` twin: same name, same arguments,
> boolean, answering "would this verb succeed right now for this session?"**
>
> The twin composes everything the verb itself checks — authority (scope),
> document flags (`locked`, `lockedContents`, `/F` states), and structural
> preconditions (selection composition) — and excludes the active tool: twins
> are facts; mode gates whether affordances render at all, orthogonally.
> Verbs that cannot refuse get no twin.

Why twins and not a `permissions()` bag or a generic `can('verb')`:

- **Arity fidelity.** Questions have the same argument shape as their
  operations (`canDelete(ref)`, `canSearch(mode)`). A bag cannot hold
  argument-taking questions; twins cover every case with one rule.
- **Drift resistance.** The twin lives next to its verb and changes in the
  same diff; the 1:1 name/signature mapping admits a mechanical conformance
  test: _calling a gated verb while its twin is false must refuse._
- **Zero-judgment derivation.** The convention is a function, not a style
  guide: verb name → `can` prefix → same signature. Nothing to decide for
  any future plugin — which is how shape drift is prevented, not policed.

Bags may exist only as derived conveniences bundling twins for
one-subscription UIs (`comments.permissionsFor(ref)` is the precedent). They
never define answers of their own.

**The collapse rule.** Twins mirror answers, not method names: when every
verb in a family would compute the identical expression (one authority, no
flags, no argument variance), the family ships one twin named for the family
— `pageEdit.canEdit()` covers rotate/move/delete/insert/addBlank, because
`doc.pages.assemble` is their one shared answer and PDF itself has one
assemble bit. Two twins may never compute the same expression (two names for
one fact is drift surface); the moment an answer diverges — a capability
split, per-argument structure — the twin splits with it, in the same diff.

## Gate the optimistic, hide the rest

A client-side check inside the verb is required only where the verb creates
local/optimistic state or drives a gesture (annotation paint, form fill,
page reorder, redaction marks, render tile fetches): there, a late engine 403
leaves a lying UI or a zombie record, so the verb self-refuses at the
capability entry — gestures go inert; imperative calls reject with the same
`PermissionDenied` shape the engine throws. Pure-request verbs (search, text
read) need no client gate: hiding the affordance is the UX and the engine is
the enforcement — a duplicate check is drift surface.

Failed engine writes must still roll the optimistic state back. The gate makes
refusals rare (races, stale access); rollback keeps the model honest when they
happen anyway.

## Per-record authority (the ownership extension)

Where records carry owners (annotations via the collab grammar — future
entities slot into the same grammar), the doc-level booleans are not enough.
The owning plugin **projects this session's authority onto each record at
ingest** (`authority: { update, delete }`, asked of the security mirrors with
the record's stamped owner — the same inputs the server checks) and **fuses it
into the same predicate that already gates flags** (`annotTransformable`).
Presentation and behavior then agree by construction: a record you may not
edit renders the bare outline `locked` already renders — no handles, no knob,
no drag — and other people's records under an `annotations:update:self` grant
are selectable and commentable but immovable, per record, with no special
code.

Authority is model-owned derived state (like `apVersion`), session-stable, and
re-stamped when security state changes (owner unlock, `/access` refresh).

## A plugin's own permissions

A plugin whose verbs need a permission of its own (`protected-display.view`) declares it, so it's
typed like the core's and a typo stays an error:

```ts
declare module '@embedpdf/core' {
  interface PluginPermissions {
    'protected-display.view': true;
  }
}
```

`PluginPermissions` is engine-core's, re-exported by `@embedpdf/core` straight from it (`export
type { PluginPermissions } from`), which is what lets that augmentation merge. `ctx.allows()`,
`doc.security.allows()` and a command's `requires` then take the word. The engines answer it from
the scope: the cloud engine from the server's `effectiveScope` once `/access` answered (it knows
the installed plugins and expands `*`), else, like the local engine, from whether the scope names
it or holds `*`. The plugin's twins read `ctx.allows('<id>.<action>')`, and its server half
enforces the same word.

## Pictures: one permission each

A permission names one thing the server gives out, and it is enough on its own to get it. Page
pictures follow that: each kind has its own permission and needs no other.

| Picture                            | Its permission                                   |
| ---------------------------------- | ------------------------------------------------ |
| On screen (any size, any area)     | `doc.render`                                     |
| Thumbnail (whole page, fixed size) | `doc.render.thumbnail` (`doc.render` implies it) |
| Print, 150 DPI                     | `doc.print`                                      |
| Print, 300 DPI                     | `doc.print` + `doc.print.high`                   |

What a picture draws besides the page needs the permission to read it, on every kind:
annotations `doc.annotate.read`, form fields `doc.forms.read`. One permission implies another only
where its output contains the other's. The families (`wire/renderFamilies.ts`) build each
picture's `needs` from exactly these two parts, and every guard reads `needs`: the server's route
requirements, CDN coverage, the module host. A new kind of picture adds its own permission there;
it never borrows `doc.render`.

## Reactivity

Twins are pure reads, cheap enough to derive per call; UIs subscribe through
selectors (`useSelector(Token, c => c.canFoo())` — boolean equality is free).
Twins with structural inputs flip on selection changes, not just security
changes: subscribe, don't cache. A security-state change must tick the store
so every twin's subscribers re-render.

## Current twin registry (as built)

| Capability       | Twins                                                                                           | Composes from                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| annotation       | `canRead()` · `canCreate()` · `canEdit(ref)` · `canDelete(ref)` · `canGroup()` · `canUngroup()` | `doc.annotate.read` / collab mirrors + flags + structure                                                                                                                                                                                                                                                                                                                                                                                      |
| comments         | `permissionsFor(ref)` (convenience bag of twins)                                                | the annotation twins                                                                                                                                                                                                                                                                                                                                                                                                                          |
| selection        | `canSelect()` · `canCopy()`                                                                     | `doc.text.select` / `doc.text.copy`                                                                                                                                                                                                                                                                                                                                                                                                           |
| search           | `canSearch(mode?)`                                                                              | `doc.text.search`; `'full'` also `doc.text.copy` (a snippet reproduces text). No verb gate — pure request.                                                                                                                                                                                                                                                                                                                                    |
| render           | `canRender()` · `canRenderThumbnail()`                                                          | `doc.render`; gate case: `renderPage` and tile fetches refuse locally (else a denied viewport 403s per tile, forever). `canRenderThumbnail()`: `doc.render.thumbnail` (which `doc.render` implies), for `renderThumbnail` and `<RenderLayer thumbnail>`                                                                                                                                                                                       |
| page-edit        | `canEdit()` (the collapse rule) · `canExtract()`                                                | `doc.pages.assemble` (rotate/move/delete/insert are one answer; PDF has one assemble bit); `doc.download` for extract and duplicate                                                                                                                                                                                                                                                                                                           |
| metadata         | `canUpdate()`                                                                                   | `doc.metadata.modify` (the standard fields and your own)                                                                                                                                                                                                                                                                                                                                                                                      |
| outline          | `canEdit()`                                                                                     | `doc.outline.modify` (add, change, move and delete items; reading needs only `doc.open`)                                                                                                                                                                                                                                                                                                                                                      |
| form             | `canRead()` · `canFill()` · `canDesign()`                                                       | `doc.forms.read` (hydration gate) / `doc.forms.fill` (fused into `FillItem.disabled` + write/reset gates) / `doc.forms.modify` (place/update/delete/detach; the draw-to-place handler's gate)                                                                                                                                                                                                                                                 |
| redaction        | `canMark()` · `canApply()`                                                                      | marks are annotations ⇒ `canMark` is `annotation.canCreate()`; apply mirrors all three engine assertions: `doc.redact` ∧ `doc.pages.modify` ∧ `doc.annotate.modify` (+ engine support)                                                                                                                                                                                                                                                        |
| kernel documents | `canDownload(id?)` · `canPrint(id?)`                                                            | `doc.download` / `doc.print`: the verbs (`save()`, `download()`, `downloadLayer()`, `preparePrint()`, `print()`) live on the kernel's documents capability, so their twins do too. `canPrint` also needs the host's printer (`createKernel({ printer })`); `getPrintQuality(id?)` reads `doc.print.high` (the PDF copy with `doc.download` or `doc.download.flattened` and a printer that prints PDFs; else 300 DPI pictures; 150 without it) |
| kernel documents | `canOpenFiles()`                                                                                | the engine's own fact, `engine.canOpenFiles`: the local engine opens a file's bytes (or a URL the kernel downloads); the cloud engine only the documents your server holds                                                                                                                                                                                                                                                                    |
