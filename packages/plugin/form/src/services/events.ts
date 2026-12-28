/**
 * The form plugin's events. Fact events fire from the fields mirror; see `sync/fields.ts`. The
 * submit event fires where the actions plugin hands over a submit; see `connect.ts`. The
 * design group's event (who placed fields are for: a group, anyone or nobody) is derived here, from
 * each committed state change, and the groups' the same way where the groups are worked out
 * (`services/groups.ts`).
 */
import { groupIdOfAssignment } from '@embedpdf/engine-core/runtime';

import type {
  FormDesignGroupChangedEvent,
  FormFieldCreatedEvent,
  FormFieldDeletedEvent,
  FormFieldUpdatedEvent,
  FormFocusChangedEvent,
  FormGroupsChangedEvent,
  FormResyncedEvent,
  FormSubmittedEvent,
  FormValidationRejectedEvent,
  FormValueChangedEvent,
} from '../contract';
import type { FormContext } from './context';

export function createEvents(ctx: FormContext) {
  const events = {
    valueChanged: ctx.events.source<FormValueChangedEvent>(),
    fieldCreated: ctx.events.source<FormFieldCreatedEvent>(),
    fieldUpdated: ctx.events.source<FormFieldUpdatedEvent>(),
    fieldDeleted: ctx.events.source<FormFieldDeletedEvent>(),
    validationRejected: ctx.events.source<FormValidationRejectedEvent>(),
    submitted: ctx.events.source<FormSubmittedEvent>(),
    resynced: ctx.events.source<FormResyncedEvent>(),
    focusChanged: ctx.events.source<FormFocusChangedEvent>(),
    designGroupChanged: ctx.events.source<FormDesignGroupChangedEvent>(),
    groupsChanged: ctx.events.source<FormGroupsChangedEvent>(),
  };

  ctx.state.onChange(({ previous, next }) => {
    if (previous.designAssignment !== next.designAssignment) {
      events.designGroupChanged.emit({
        groupId: groupIdOfAssignment(next.designAssignment),
        assignment: next.designAssignment,
      });
    }
  });

  return events;
}
export type FormEvents = ReturnType<typeof createEvents>;
