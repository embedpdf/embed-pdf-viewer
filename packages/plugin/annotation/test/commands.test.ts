import { createTestCommandContext } from '@embedpdf/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { createAnnotationCommands } from '../src/commands';
import { AnnotationToken } from '../src/contract';

const command = (id: string) => createAnnotationCommands().find((item) => item.id === id)!;

describe('createAnnotationCommands', () => {
  it('deletes a selection only when every annotation in it may be deleted, by hand', () => {
    const refs = [{ id: 1 }, { id: 2 }];
    const annotation = {
      selection: { getSelected: () => refs.map((ref) => ({ ref })), delete: vi.fn() },
      canDelete: (ref: { id: number }) => ref.id === 1,
      isEditable: (_ref: { id: number }) => true,
    };
    const context = createTestCommandContext(new Map([[AnnotationToken, annotation]]));
    expect(command('annotation:delete').enabled?.(context)).toBe(false);
    annotation.canDelete = () => true;
    expect(command('annotation:delete').enabled?.(context)).toBe(true);
    // One the `editable` setting freezes stays.
    annotation.isEditable = (ref) => ref.id === 1;
    expect(command('annotation:delete').enabled?.(context)).toBe(false);
  });

  it('puts an armed stamp away with Escape, and takes the key only while one is armed', () => {
    let armed = false;
    const annotation = {
      stamps: { isArmed: () => armed, disarm: vi.fn(() => void (armed = false)) },
    };
    const context = createTestCommandContext(new Map([[AnnotationToken, annotation]]));
    const disarm = command('annotation:disarm-stamp');
    expect(disarm.shortcut).toBe('Escape');
    // No category: turning the annotation commands off must not leave Escape taken and refused.
    expect(disarm.categories).toBeUndefined();
    // Nothing armed: the command can't run, so Escape stays whoever else's it is.
    expect(disarm.enabled?.(context)).toBe(false);
    armed = true;
    expect(disarm.enabled?.(context)).toBe(true);
    void disarm.run?.(context);
    expect(annotation.stamps.disarm).toHaveBeenCalledTimes(1);
    expect(disarm.enabled?.(context)).toBe(false);
    // Without the annotation plugin there is nothing to put away.
    expect(disarm.enabled?.(createTestCommandContext(new Map()))).toBe(false);
  });
});
