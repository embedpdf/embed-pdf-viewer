/**
 * A dialog: centered in the viewer's box over the dimmed viewer, in the layer
 * over it (`viewer-layer.ts`), so it covers the viewer and never the page
 * around it, and sits above a sheet or a panel it opened from. It takes focus
 * when it opens (its first control), keeps Tab inside it, closes on Escape
 * and gives focus back to what opened it. While the on-screen keyboard is up
 * it's centered in what's above it.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';

import { SCRIM_CLASS } from './sheet';
import { LAYER_CLASS, POPOVER, attachViewerLayer, holdFocus } from './viewer-layer';

export interface DialogProps {
  /** The id of the dialog's title, which names it for assistive technology. */
  readonly labelledBy: string;
  /** What Escape does: close the dialog, or nothing while it's busy. */
  readonly onClose: () => void;
  /** The dialog's own box: its border, background, width and padding. */
  readonly className: string;
  readonly children: ReactNode;
}

/** The room around a dialog in its layer, in px: the layer's `p-4`. */
const LAYER_PADDING_PX = 16;

export function Dialog({ labelledBy, onClose, className, children }: DialogProps) {
  const layer = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const layerElement = layer.current;
    const panelElement = panel.current;
    if (!layerElement || !panelElement) return;
    const stopLayer = attachViewerLayer(layerElement, ({ covered }) => {
      layerElement.style.paddingBottom = covered > 0 ? `${covered + LAYER_PADDING_PX}px` : '';
    });
    const held = holdFocus(panelElement, { onEscape: () => close.current() });
    return () => {
      held.release();
      stopLayer();
    };
    // The dialog opens once; it closes by unmounting.
  }, []);
  return (
    <div
      ref={layer}
      {...POPOVER}
      data-epdf-layer=""
      className={`${LAYER_CLASS} place-items-center p-4 open:grid`}
      style={{ position: 'fixed', inset: 'auto', maxWidth: 'none', maxHeight: 'none' }}
    >
      <div aria-hidden="true" className={`absolute inset-0 ${SCRIM_CLASS}`} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className={`relative max-h-full max-w-full overflow-y-auto ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
