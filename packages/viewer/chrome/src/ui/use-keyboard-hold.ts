/**
 * The on-screen keyboard for everything the viewer puts the cursor in: a panel asked to open with
 * the cursor in its field (search, a note's text) and a text box on the page. Both draw their
 * field a moment after the press, too late for iOS to raise its keyboard, so it's held for them
 * (`attachKeyboardHold`).
 */
import { useEffect, useRef, type RefObject } from 'react';
import { useAnnotationEvent } from '@embedpdf/react/annotation';
import { useKernel, useOptionalCapability } from '@embedpdf/react/runtime';
import { ShellToken } from '@embedpdf/react/shell';
import { attachKeyboardHold, type KeyboardHold } from '@embedpdf/web';

export function useKeyboardHold(root: RefObject<HTMLElement | null>): void {
  const kernel = useKernel();
  const shell = useOptionalCapability(ShellToken);
  const keyboard = useRef<KeyboardHold | null>(null);
  useEffect(() => {
    if (!root.current) return;
    const attached = attachKeyboardHold(root.current);
    keyboard.current = attached;
    return () => {
      keyboard.current = null;
      attached.stop();
    };
  }, [root]);
  // Not a selector: the panel's own render comes after the press.
  useEffect(() => {
    if (!shell) return;
    let before = shell.listOpenSurfaces();
    return kernel.subscribe(() => {
      const open = shell.listOpenSurfaces();
      if (open === before) return;
      const asked = open.some(
        ({ id, focusRequest }) =>
          focusRequest > (before.find((surface) => surface.id === id)?.focusRequest ?? 0),
      );
      before = open;
      if (asked) keyboard.current?.hold();
    });
  }, [kernel, shell]);
  useAnnotationEvent(
    (annotation) => annotation.onEditingChanged,
    ({ ref }) => {
      if (ref) keyboard.current?.hold();
    },
  );
}
