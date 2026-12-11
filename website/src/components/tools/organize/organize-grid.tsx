'use client';

import { Delete02Icon, RotateCwSquareIcon, Tick02Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';

import type { Item } from './arrangement';
import type { GridSpacing, GridView } from '../shared/page-grid';

/** Room for a finger: the pages are big enough to hold, with a button or two on each. */
export const ORGANIZE_SPACING: GridSpacing = {
  minPageWidth: 100,
  gap: 20,
  padding: 20,
  labelHeight: 26,
};

/** How long a finger rests on a page before it picks the page up, in ms. */
const HOLD = 380;
/** How far a mouse moves before a press becomes a drag, in px. */
const MOUSE_SLOP = 5;
/** How far a finger moves before the page is picked up for it to be a scroll instead, in px. */
const TOUCH_SLOP = 10;
/** The band at the top and bottom of the grid that scrolls it while a page is held there, in px. */
const EDGE = 56;
/** The most the grid scrolls in one frame while a page is held at its edge, in px. */
const MAX_SCROLL_STEP = 16;

/** Where the pages being dragged would go: an index among the pages, and the row it's drawn in. */
interface Target {
  readonly index: number;
  readonly row: number;
  readonly column: number;
}

interface Press {
  readonly id: string;
  readonly pointerId: number;
  readonly touch: boolean;
  readonly startX: number;
  readonly startY: number;
  x: number;
  y: number;
  /** Where on the page it was pressed, so the page moves with that spot under the pointer. */
  readonly offsetX: number;
  readonly offsetY: number;
  readonly width: number;
  timer: number;
}

interface Drag {
  readonly ids: ReadonlySet<string>;
  readonly lead: Item;
  readonly x: number;
  readonly y: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly width: number;
  readonly target: Target | null;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * A page as it will be in the new PDF: its picture turned by its turn, or a blank page. A turned
 * picture is laid out sideways first, so it fills the page's box once it's turned.
 */
export function PageFace({ item, picture }: { item: Item; picture: string | undefined }) {
  if (item.kind === 'blank') {
    return (
      <span className="text-ep-faint absolute inset-0 flex items-center justify-center font-sans text-xs font-semibold">
        Blank page
      </span>
    );
  }
  const sideways = item.turn % 180 !== 0;
  const style: CSSProperties = sideways
    ? { width: '133.333%', height: '75%', left: '-16.667%', top: '12.5%' }
    : { inset: 0 };
  return (
    <span
      className="absolute"
      style={{ ...style, transform: item.turn ? `rotate(${item.turn}deg)` : undefined }}
    >
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element -- a blob URL of a page the engine drew
        <img
          src={picture}
          alt=""
          draggable={false}
          className="pointer-events-none h-full w-full object-contain"
        />
      ) : (
        <span className="bg-ep-tint absolute inset-[6%]" />
      )}
    </span>
  );
}

/**
 * The pages of the new PDF, in a grid. A page is dragged to move it (a finger holds it first, so a
 * swipe still scrolls), and the pages selected go with it. A click or tap selects a page; Shift
 * selects every page up to it. Each page has its own buttons to turn and delete it, shown on
 * hover, and always on a touch screen. The grid only makes the pages in view (`grid`).
 */
export function OrganizeGrid({
  grid,
  items,
  selected,
  pictureOf,
  originOf,
  disabled,
  onSelect,
  onMove,
  onTurn,
  onRemove,
}: {
  grid: GridView;
  items: readonly Item[];
  selected: ReadonlySet<string>;
  pictureOf: (item: Item) => string | undefined;
  /** The file an added page is from, under it; `null` for the file being organized. */
  originOf: (item: Item) => string | null;
  disabled: boolean;
  onSelect: (id: string, range: boolean) => void;
  onMove: (ids: ReadonlySet<string>, to: number) => void;
  onTurn: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const { layout, measured, first, end } = grid;
  const { padding, gap } = ORGANIZE_SPACING;
  const pictureHeight = (layout.pageWidth * 4) / 3;
  const [drag, setDrag] = useState<Drag | null>(null);

  // The pointer listeners outlive a render: they read what's current here.
  const latest = useRef({ grid, items, selected, onMove });
  latest.current = { grid, items, selected, onMove };
  const press = useRef<Press | null>(null);
  // The listeners a press added, to take away the same ones: each render makes new functions.
  const listeners = useRef<{
    move: (event: PointerEvent) => void;
    up: (event: PointerEvent) => void;
    cancel: (event: PointerEvent) => void;
  } | null>(null);
  const dragging = useRef<Drag | null>(null);
  dragging.current = drag;
  const clickAfterDrag = useRef(false);

  /** Where the pages would go if let go at (x, y) on screen; `null` off the grid. */
  const targetAt = (x: number, y: number): Target | null => {
    const { grid: view, items: now } = latest.current;
    const scroller = view.scroller.current;
    if (!scroller) return null;
    const box = scroller.getBoundingClientRect();
    if (x < box.left - 24 || x > box.right + 24) return null;
    const { columns, pageWidth, rowStep } = view.layout;
    const left = x - box.left - scroller.clientLeft;
    const top = y - box.top - scroller.clientTop + scroller.scrollTop;
    const rows = Math.max(1, Math.ceil(now.length / columns));
    const row = clamp(Math.floor((top - padding + gap / 2) / rowStep), 0, rows - 1);
    const column = clamp(Math.round((left - padding + gap / 2) / (pageWidth + gap)), 0, columns);
    const index = Math.min(now.length, row * columns + column);
    return { index, row, column: index - row * columns };
  };

  const scrollFrame = useRef(0);
  const autoScroll = () => {
    const held = press.current;
    const scroller = latest.current.grid.scroller.current;
    if (!dragging.current || !held || !scroller) return;
    const box = scroller.getBoundingClientRect();
    const into =
      held.y < box.top + EDGE
        ? -(box.top + EDGE - held.y)
        : held.y > box.bottom - EDGE
          ? held.y - (box.bottom - EDGE)
          : 0;
    if (into !== 0) {
      const before = scroller.scrollTop;
      scroller.scrollTop += Math.round(MAX_SCROLL_STEP * clamp(into / EDGE, -1, 1));
      if (scroller.scrollTop !== before) {
        setDrag((current) => current && { ...current, target: targetAt(held.x, held.y) });
      }
    }
    scrollFrame.current = requestAnimationFrame(autoScroll);
  };

  const removeListeners = () => {
    const added = listeners.current;
    if (!added) return;
    window.removeEventListener('pointermove', added.move);
    window.removeEventListener('pointerup', added.up);
    window.removeEventListener('pointercancel', added.cancel);
    listeners.current = null;
  };

  const stop = () => {
    const held = press.current;
    if (held) window.clearTimeout(held.timer);
    press.current = null;
    cancelAnimationFrame(scrollFrame.current);
    removeListeners();
    dragging.current = null;
    setDrag(null);
  };

  const begin = () => {
    const held = press.current;
    if (!held) return;
    const { items: now, selected: chosen } = latest.current;
    const lead = now.find((item) => item.id === held.id);
    if (!lead) return stop();
    // Dragging a selected page takes the selection along; any other page goes alone.
    const ids = chosen.has(held.id) ? chosen : new Set([held.id]);
    const next: Drag = {
      ids,
      lead,
      x: held.x,
      y: held.y,
      offsetX: held.offsetX,
      offsetY: held.offsetY,
      width: held.width,
      target: targetAt(held.x, held.y),
    };
    dragging.current = next;
    setDrag(next);
    if (held.touch) navigator.vibrate?.(10);
    scrollFrame.current = requestAnimationFrame(autoScroll);
  };

  function onPointerMove(event: PointerEvent) {
    const held = press.current;
    if (!held || event.pointerId !== held.pointerId) return;
    held.x = event.clientX;
    held.y = event.clientY;
    if (!dragging.current) {
      const moved = Math.hypot(held.x - held.startX, held.y - held.startY);
      if (held.touch) {
        // A finger that moves before the page is picked up is scrolling.
        if (moved > TOUCH_SLOP) stop();
      } else if (moved > MOUSE_SLOP) {
        begin();
      }
      return;
    }
    setDrag(
      (current) =>
        current && { ...current, x: held.x, y: held.y, target: targetAt(held.x, held.y) },
    );
  }

  function onPointerUp(event: PointerEvent) {
    const held = press.current;
    if (!held || event.pointerId !== held.pointerId) return;
    const dropped = dragging.current;
    if (dropped) {
      // The click that follows the release isn't a selection.
      clickAfterDrag.current = true;
      window.setTimeout(() => (clickAfterDrag.current = false), 0);
      const target = targetAt(held.x, held.y);
      if (target) latest.current.onMove(dropped.ids, target.index);
    }
    stop();
  }

  function onPointerCancel(event: PointerEvent) {
    if (event.pointerId === press.current?.pointerId) stop();
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, item: Item) => {
    if (disabled || event.button !== 0 || !event.isPrimary || press.current) return;
    const touch = event.pointerType === 'touch';
    const card = event.currentTarget.getBoundingClientRect();
    press.current = {
      id: item.id,
      pointerId: event.pointerId,
      touch,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      offsetX: event.clientX - card.left,
      offsetY: event.clientY - card.top,
      width: card.width,
      timer: touch ? window.setTimeout(begin, HOLD) : 0,
    };
    // They only read refs, so this render's functions stay right for the whole press.
    const added = { move: onPointerMove, up: onPointerUp, cancel: onPointerCancel };
    listeners.current = added;
    window.addEventListener('pointermove', added.move);
    window.addEventListener('pointerup', added.up);
    window.addEventListener('pointercancel', added.cancel);
  };

  // While a page is held, a finger moving it mustn't scroll the page. The listener is there from
  // the start (one added mid-touch can come too late), and only acts while dragging.
  useEffect(() => {
    const scroller = grid.scroller.current;
    if (!scroller) return;
    const hold = (event: TouchEvent) => {
      if (dragging.current && event.cancelable) event.preventDefault();
    };
    scroller.addEventListener('touchmove', hold, { passive: false });
    return () => scroller.removeEventListener('touchmove', hold);
  }, [grid.scroller]);

  // Let go of a drag if the grid goes mid-drag.
  useEffect(
    () => () => {
      const held = press.current;
      if (held) window.clearTimeout(held.timer);
      cancelAnimationFrame(scrollFrame.current);
      removeListeners();
    },
    [],
  );

  const click = (event: MouseEvent, item: Item) => {
    if (clickAfterDrag.current || disabled) return;
    onSelect(item.id, event.shiftKey);
  };

  // The pages in view, and the one being dragged wherever it is: its finger still holds it.
  const shown: number[] = [];
  for (let index = first; index < end; index++) shown.push(index);
  if (drag) {
    const lead = items.findIndex((item) => item.id === drag.lead.id);
    if (lead >= 0 && (lead < first || lead >= end)) shown.push(lead);
  }

  return (
    <div
      ref={grid.scroller}
      onScroll={grid.onScroll}
      className={`border-ep-border h-[min(600px,64svh)] min-h-[340px] overflow-y-auto rounded-2xl border bg-white ${
        drag ? 'cursor-grabbing select-none' : ''
      }`}
    >
      <div className="relative" style={{ height: measured ? layout.height : 0 }}>
        {shown.map((index) => {
          const item = items[index]!;
          const box = grid.cellBox(index);
          const chosen = selected.has(item.id);
          const lifted = drag?.ids.has(item.id) ?? false;
          const origin = originOf(item);
          const turned = item.turn ? `, turned ${item.turn}°` : '';
          return (
            <div
              key={item.id}
              className="group absolute"
              style={{
                top: box.top,
                left: box.left,
                width: box.width,
                transition: drag ? undefined : 'top 180ms ease, left 180ms ease',
              }}
            >
              <div className="relative">
                <button
                  type="button"
                  data-page-id={item.id}
                  aria-pressed={chosen}
                  aria-label={`Page ${index + 1}${item.kind === 'blank' ? ', blank' : ''}${
                    origin ? `, from ${origin}` : ''
                  }${turned}`}
                  disabled={disabled}
                  onPointerDown={(event) => onPointerDown(event, item)}
                  onClick={(event) => click(event, item)}
                  onContextMenu={(event) => event.preventDefault()}
                  style={{ WebkitTouchCallout: 'none' }}
                  className={`focus-visible:outline-ep-blue relative block aspect-[3/4] w-full select-none overflow-hidden rounded-md border-2 bg-white transition-[border-color,box-shadow,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default ${
                    chosen
                      ? 'border-ep-blue shadow-[0_0_0_3px_rgba(8,118,253,0.18)]'
                      : 'border-ep-border hover:border-ep-mistDeep'
                  } ${lifted ? 'opacity-30' : ''} ${drag ? '' : 'cursor-grab'}`}
                >
                  <PageFace item={item} picture={pictureOf(item)} />
                  {chosen && <span className="absolute inset-0 bg-[rgba(8,118,253,0.08)]" />}
                  <span
                    aria-hidden
                    className={`absolute left-1.5 top-1.5 inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 transition-opacity ${
                      chosen
                        ? 'bg-ep-blue border-ep-blue text-white'
                        : 'border-ep-mistDeep bg-white/90 text-transparent opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100'
                    }`}
                  >
                    <HugeiconsIcon icon={Tick02Icon} size={13} strokeWidth={3} />
                  </span>
                </button>
                {!drag && !disabled && (
                  <span className="absolute bottom-1.5 right-1.5 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                    <button
                      type="button"
                      onClick={() => onTurn(item.id)}
                      aria-label={`Rotate page ${index + 1} right`}
                      title="Rotate right"
                      className="border-ep-border text-ep-navy hover:text-ep-blue hover:border-ep-blue focus-visible:outline-ep-blue inline-flex h-7 w-7 items-center justify-center rounded-full border bg-white/95 shadow-[0_2px_6px_-2px_rgba(7,32,76,0.25)] focus-visible:outline-2 focus-visible:outline-offset-1"
                    >
                      <HugeiconsIcon icon={RotateCwSquareIcon} size={15} strokeWidth={2.2} />
                    </button>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onRemove(item.id)}
                        aria-label={`Delete page ${index + 1}`}
                        title="Delete"
                        className="border-ep-border text-ep-navy focus-visible:outline-ep-blue inline-flex h-7 w-7 items-center justify-center rounded-full border bg-white/95 shadow-[0_2px_6px_-2px_rgba(7,32,76,0.25)] hover:border-[#B42318] hover:text-[#B42318] focus-visible:outline-2 focus-visible:outline-offset-1"
                      >
                        <HugeiconsIcon icon={Delete02Icon} size={15} strokeWidth={2.2} />
                      </button>
                    )}
                  </span>
                )}
              </div>
              <span className="text-ep-navy mt-1.5 block truncate text-center font-sans text-xs font-semibold leading-[18px]">
                {index + 1}
                {origin && <span className="text-ep-soft font-medium"> · {origin}</span>}
              </span>
            </div>
          );
        })}
        {drag?.target && (
          <span
            aria-hidden
            className="bg-ep-blue pointer-events-none absolute z-[2] w-[3px] rounded-full"
            style={{
              left: padding + drag.target.column * (layout.pageWidth + gap) - gap / 2 - 1.5,
              top: padding + drag.target.row * layout.rowStep - 6,
              height: pictureHeight + 12,
            }}
          />
        )}
      </div>
      {drag &&
        createPortal(
          <div
            aria-hidden
            className="pointer-events-none fixed z-[70]"
            style={{
              left: drag.x - drag.offsetX,
              top: drag.y - drag.offsetY,
              width: drag.width,
            }}
          >
            <span className="border-ep-blue relative block aspect-[3/4] w-full rotate-[-3deg] overflow-hidden rounded-md border-2 bg-white shadow-[0_18px_40px_-12px_rgba(7,32,76,0.45)]">
              <PageFace item={drag.lead} picture={pictureOf(drag.lead)} />
            </span>
            {drag.ids.size > 1 && (
              <span className="bg-ep-blue absolute -right-2 -top-2 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 font-sans text-xs font-bold text-white">
                {drag.ids.size}
              </span>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
