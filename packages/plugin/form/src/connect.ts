/**
 * The form plugin's wiring to its siblings, run once every capability exists:
 * its tools and place handler on the interaction hub, its widgets lent to the
 * annotation plugin for design, and the reset executor, commit sink, form
 * reader, submit resolver and `onSubmitted` on the actions plugin. Every registration is
 * released with the document.
 */
import { toFieldRef } from '@embedpdf/engine-core/runtime';
import { ActionsToken as ActionsHostToken } from '@embedpdf/plugin-actions/contract/host';
import {
  AnnotationToken as AnnotationHostToken,
  type AnnotationLender,
} from '@embedpdf/plugin-annotation/contract/host';
import { InteractionToken } from '@embedpdf/plugin-interaction/contract/host';

import type { FormHostCapability } from './host-contract';
import type { FormContext, FormServices } from './services';
import { FORM_DESIGN_TAG, PLACE_TAGS } from './tools/definitions';
import { createPlaceHandler } from './tools/handlers';

export function connectForm(
  ctx: FormContext,
  form: FormHostCapability,
  lender: AnnotationLender,
  { events, tools }: Pick<FormServices, 'events' | 'tools'>,
): void {
  const interaction = ctx.get(InteractionToken);
  const annotation = ctx.tryGet(AnnotationHostToken);

  // Fill-only mode: forms are fillable and annotations are not editable. The
  // default fill experience does not need this tool, because the built-in
  // pointer and pan tools carry the 'form-fill' tag themselves. 'link-nav'
  // keeps links navigable while filling, as in Acrobat.
  ctx.cleanup(
    interaction.registerTool({
      id: 'form-fill',
      cursor: 'default',
      enables: new Set(['form-fill', 'link-nav']),
    }),
  );
  // Design mode's resting tool: it carries 'form-design', so the widgets are
  // lent, and without 'form-fill' they select, move and resize like any
  // annotation. Palette tools add drag-to-place on top of it.
  ctx.cleanup(
    interaction.registerTool({
      id: 'form-edit',
      cursor: 'default',
      enables: new Set(['annotation-edit', 'annotation-marquee', FORM_DESIGN_TAG]),
    }),
  );

  // The field palette is one tool table with two registration paths. With the
  // annotation plugin, the tools join its registry and gain live defaults,
  // the style panel and click-to-create. Without it they are plain hub tools:
  // placement still works; only interactive styling needs the annotation
  // plugin, and so does the ghost. Either way the form place handler commits
  // them: these tools enable 'form-place', never 'annotation-draw'.
  for (const tool of tools.values()) {
    ctx.cleanup(
      annotation
        ? annotation.tools.register({
            id: tool.id,
            subtype: tool.visualKind,
            cursor: tool.cursor,
            enables: [...PLACE_TAGS],
            clickCreate: tool.clickCreate,
            upright: tool.upright,
            defaults: tool.defaults,
            // Click-first: the field a click places follows the pointer.
            ghost: true,
          })
        : interaction.registerTool({
            id: tool.id,
            cursor: tool.cursor,
            enables: new Set(PLACE_TAGS),
          }),
    );
  }
  ctx.cleanup(
    interaction.registerHandler(createPlaceHandler(form, interaction, annotation, tools)),
  );

  // Design mode: under the form's design tools the widgets are lent to the annotation
  // plugin, which selects, moves, restyles and deletes them with its own tools
  // (write/lending.ts, services/design.ts).
  if (annotation && ctx.allows('doc.forms.modify')) {
    ctx.cleanup(annotation.lend(lender));
  }

  const actions = ctx.tryGet(ActionsHostToken);
  if (!actions) return;
  // Script form effects are written through this plugin, which owns the fields, and scripts
  // read the form as the user sees it, with the fills still on their way.
  ctx.cleanup(
    actions.registerFormCommitSink((effects, startedBy) =>
      form.commitScriptFormEffects(effects, startedBy),
    ),
  );
  ctx.cleanup(actions.registerFormReader(() => form.getSnapshot()));
  // A script's `field.setFocus()` puts the cursor in the field, as `focus()` does, for what
  // started the script.
  ctx.cleanup(
    actions.registerFormFocus((name, startedBy, rules) =>
      form.focusForScript(toFieldRef(name), startedBy, rules),
    ),
  );
  ctx.cleanup(
    actions.registerSubmitResolver((intent, actionContext, diagnose) =>
      form.resolveSubmitDataset(intent, actionContext, diagnose),
    ),
  );
  ctx.cleanup(
    actions.registerSubmitAnnouncer(({ entries, url, method, format }) => {
      if (!events.submitted.hasListeners()) return false;
      events.submitted.emit({ entries, url, method, format });
      return true;
    }),
  );
  // The executor passes its action context through, so the calculations after a ResetForm
  // count for what ran it: a page, the document, a click.
  ctx.cleanup(
    actions.registerExecutor('reset-form', async (node, actionContext) => {
      if (node.type !== 'reset-form') return { status: 'inert', reason: 'not a reset-form node' };
      const result = await form.resetFormAction(node.fields, node.exclude, actionContext);
      if (result.status === 'failed') {
        return { status: 'failed', error: result.error?.message ?? 'reset failed' };
      }
      if (result.status === 'unchanged') {
        return {
          status: 'inert',
          reason: result.diagnostics[0]?.message ?? 'reset-form resolved no fields',
        };
      }
      return { status: 'executed' };
    }),
  );
}
