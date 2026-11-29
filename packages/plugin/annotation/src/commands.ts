/**
 * @embedpdf/plugin-annotation/commands — the annotation plugin's commands:
 * delete the selected annotations, and put an armed stamp away. The tools have
 * their commands from the interaction plugin (`tool:<id>`). Each framework's
 * `/annotation` has the list ready as `annotationCommands`. The i18n plugin
 * has their labels.
 */
import type { CommandDefinition } from '@embedpdf/core';

import { AnnotationToken } from './contract';

/** The annotation plugin's commands: `annotation:delete` and `annotation:disarm-stamp`. */
export function createAnnotationCommands(): readonly CommandDefinition[] {
  return [
    {
      id: 'annotation:delete',
      labelKey: 'commands.annotation.delete',
      label: 'Delete',
      icon: 'delete',
      shortcut: ['Delete', 'Backspace'],
      categories: ['annotation'],
      run: (context) => context.get(AnnotationToken).selection.delete({ signal: context.signal }),
      enabled: (context) => {
        const annotation = context.tryGet(AnnotationToken);
        if (!annotation) return false;
        const selected = annotation.selection.getSelected();
        // `isEditable`: the annotation plugin's `editable` setting lets people change it by hand.
        return (
          selected.length > 0 &&
          selected.every(({ ref }) => annotation.canDelete(ref) && annotation.isEditable(ref))
        );
      },
    },
    {
      // Escape puts an armed stamp away, a person's signature mark among them, and the tool goes
      // back to the one from before the arm, as it does when the mark goes into a field. It
      // takes the key only while a stamp is armed, so Escape stays every other command's. It
      // has no category: a command that is turned off still takes its key, and Escape belongs
      // to whatever else is open.
      id: 'annotation:disarm-stamp',
      labelKey: 'commands.annotation.disarmStamp',
      label: 'Cancel stamp',
      shortcut: 'Escape',
      run: (context) => context.get(AnnotationToken).stamps.disarm(),
      enabled: (context) => context.tryGet(AnnotationToken)?.stamps.isArmed() ?? false,
    },
  ];
}
