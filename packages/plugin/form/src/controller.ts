/**
 * The form controller: the composition root. It builds the plugin's services
 * once, wires each area with the services it declares, and assembles the
 * host capability from the areas' API slices. No behavior lives here: every
 * verb and read has a home in `read/`, `write/` or `sync/`.
 */
import { composeApi } from '@embedpdf/core';
import type { FormFieldRef } from '@embedpdf/engine-core/runtime';

import { connectForm } from './connect';
import type { FormHostCapability } from './host-contract';
import { fieldByRef } from './model';
import { createFieldReads } from './read/fields';
import { createFieldSettings } from './read/settings';
import { createValueChecks } from './read/value-checks';
import { createWidgetReads } from './read/widgets';
import { createServices, type FormContext } from './services';
import { createActivation } from './write/activation';
import { createFieldWrites } from './write/fields';
import { createFill } from './write/fill';
import { createFocus } from './write/focus';
import { createGroupWrites } from './write/groups';
import { createImageWrites } from './write/images';
import { createInterchange } from './write/interchange';
import { createWidgetLender } from './write/lending';
import { createPrefill } from './write/prefill';
import { createResetWrites } from './write/reset';
import { createScriptEffects } from './write/script-effects';
import { createTyping } from './write/typing';
import { createValueWrites } from './write/values';

export function createFormController(ctx: FormContext) {
  const services = createServices(ctx);
  const { events, rights } = services;
  const settings = ctx.settings();

  const fields = createFieldReads(ctx, services);
  const widgets = createWidgetReads(ctx, services);
  const settingsReads = createFieldSettings(services);
  const checks = createValueChecks(ctx, services, {
    validationOf: fields.validationOf,
    inPageOrder: fields.inPageOrder,
  });

  const fills = createFill(ctx, services);
  const values = createValueWrites(ctx, services, fills);
  const typing = createTyping(ctx, services, values.setText);
  const prefill = createPrefill(ctx, services, values.fillPlain);
  const images = createImageWrites(ctx, services);
  const resets = createResetWrites(ctx, services, fills);
  const design = createFieldWrites(ctx, services);
  const groups = createGroupWrites(ctx, services);
  const interchange = createInterchange(ctx, services);
  const activation = createActivation(ctx, services, fills);
  const scripts = createScriptEffects(ctx, services, fills);
  const focus = createFocus(ctx, services, {
    setValue: values.api.setValue,
    activateWidget: activation.api.activateWidget,
  });

  const api: FormHostCapability = composeApi('form', [
    settings.api,
    fields.api,
    widgets.api,
    settingsReads.api,
    checks.api,
    checks.host,
    values.api,
    typing.api,
    prefill.api,
    prefill.host,
    images.api,
    resets.api,
    design.api,
    groups.api,
    interchange.api,
    activation.api,
    scripts.api,
    focus.api,
    {
      canRead: () => ctx.allows('doc.forms.read'),
      canFill: (ref: FormFieldRef) => {
        const field = fieldByRef(services.fields.view(), ref);
        return field !== null && rights.mayFill(field);
      },
      canDesign: () => ctx.allows('doc.forms.modify'),
      isDesigning: services.design.lending,
      getLayerMode: services.design.mode,
      whenSynced: () => services.fields.settled(),
      listPurposes: services.purposes.list,
      canRestoreAttribution: () => ctx.allows('doc.forms.import'),
      canWriteScripts: () => ctx.allows('doc.forms.script'),
      onValueChanged: events.valueChanged.on,
      onFieldCreated: events.fieldCreated.on,
      onFieldUpdated: events.fieldUpdated.on,
      onFieldDeleted: events.fieldDeleted.on,
      onValidationRejected: events.validationRejected.on,
      onSubmitted: events.submitted.on,
      onResynced: events.resynced.on,
      onDesignGroupChanged: events.designGroupChanged.on,
      onGroupsChanged: events.groupsChanged.on,
    },
  ]);

  return {
    api,
    connect: () =>
      connectForm(ctx, api, createWidgetLender(ctx, services, design.copyOps), services),
  };
}
