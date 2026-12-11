'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';

import { ArrowRightIcon, ChevronDown, CodeIcon, ShieldCheckIcon } from './icons';
import { PRIVACY_LINE, TOOLS } from '../tools/content';
import { ToolIcon } from '../tools/tool-icon';

/** A pointer crossing the header on its way elsewhere doesn't open the menu. */
const OPEN_DELAY_MS = 70;
/** Long enough to cross the gap from the button to the panel, or overshoot its edge a little. */
const CLOSE_DELAY_MS = 180;

/** How the panel fades and slides in and out. */
const FADE = 'opacity 200ms ease-out, transform 200ms ease-out';

/**
 * Why the menu is open. One opened by the pointer resting on it closes when the pointer leaves;
 * one opened by a click or the keyboard stays until a click elsewhere, Escape or a choice.
 */
type OpenedBy = 'hover' | 'press';

/** The tool's icon in a tile that fills with the brand gradient while its row is hovered. */
function IconTile({ slug, size }: { slug: (typeof TOOLS)[number]['slug']; size: 'lg' | 'sm' }) {
  return (
    <span
      className={`bg-ep-mist text-ep-blue relative inline-flex flex-shrink-0 items-center justify-center overflow-hidden ${size === 'lg' ? 'h-10 w-10 rounded-[11px]' : 'h-8 w-8 rounded-[9px]'}`}
    >
      <span
        aria-hidden
        className="absolute inset-0 bg-[linear-gradient(135deg,#0876FD_0%,#9747FF_100%)] opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
      />
      <span className="relative transition-colors duration-200 group-hover:text-white group-focus-visible:text-white">
        <ToolIcon slug={slug} size={size === 'lg' ? 20 : 17} />
      </span>
    </span>
  );
}

/**
 * The header's Tools menu on a wide screen: a button that opens a panel of every tool, with a
 * line on what they are built with. The pointer resting on the button opens it and leaving
 * closes it; a click or Enter opens it until a click elsewhere, Escape or a tool is chosen.
 * Down arrow opens it on the first tool. The tool links are in the page while it's closed,
 * hidden, so every page links to every tool.
 */
export function ToolsMenu({ className }: { className: string }) {
  const pathname = usePathname();
  const [openedBy, setOpenedBy] = useState<OpenedBy | null>(null);
  const open = openedBy !== null;
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const timer = useRef<number | undefined>(undefined);
  // After a click closes it, the pointer still resting on the button doesn't open it again.
  const heldShut = useRef(false);

  const setLater = (next: OpenedBy | null, delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpenedBy(next), delay);
  };
  const setNow = (next: OpenedBy | null) => {
    window.clearTimeout(timer.current);
    setOpenedBy(next);
  };

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // A new page closes it, whichever link led there.
  useEffect(() => {
    window.clearTimeout(timer.current);
    setOpenedBy(null);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setNow(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const focusInside = root.current?.contains(document.activeElement) ?? false;
      setNow(null);
      if (focusInside) trigger.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const onTriggerClick = () => {
    if (openedBy === 'press') {
      heldShut.current = true;
      setNow(null);
    } else {
      // A click on a menu the pointer opened keeps it open, as if it had been clicked open.
      setNow('press');
    }
  };

  const onTriggerKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    setNow('press');
    requestAnimationFrame(() => firstLink.current?.focus());
  };

  // Focus moving on to something else (Tab past the last tool) closes it. Focus going nowhere is
  // left to the click that caused it: Safari doesn't focus a link it clicks.
  const onBlur = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (next && !root.current?.contains(next)) setNow(null);
  };

  return (
    <div
      ref={root}
      className="relative"
      onBlur={onBlur}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'mouse' || heldShut.current) return;
        if (openedBy === 'hover') setLater('hover', 0);
        else if (!open) setLater('hover', OPEN_DELAY_MS);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'mouse') return;
        heldShut.current = false;
        if (openedBy === 'press') return;
        setLater(null, CLOSE_DELAY_MS);
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onTriggerClick}
        onKeyDown={onTriggerKeyDown}
        className={`${className} inline-flex items-center gap-1.5 ${open ? 'bg-ep-mist !text-ep-blue' : ''}`}
      >
        Tools
        <ChevronDown
          size={14}
          aria-hidden
          className={`transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {/* The top padding bridges the gap to the panel, so the pointer can cross it. It shows at
          once, so a key can move focus into it, and hides only once it has faded out. */}
      <div
        id={panelId}
        className={`absolute left-1/2 top-full z-50 -translate-x-1/2 pt-[22px] motion-reduce:!transition-none ${open ? 'visible translate-y-0 opacity-100' : 'pointer-events-none invisible -translate-y-1.5 opacity-0'}`}
        style={{ transition: open ? FADE : `${FADE}, visibility 0s linear 200ms` }}
      >
        <div className="border-ep-borderSoft w-[min(840px,calc(100vw-48px))] overflow-hidden rounded-[20px] border bg-white shadow-[0_32px_80px_-32px_rgba(7,32,76,0.38),0_10px_28px_-14px_rgba(7,32,76,0.16)]">
          <div className="grid grid-cols-[minmax(0,1fr)_236px]">
            <div className="p-3">
              <p className="text-ep-subtle m-0 px-3 pb-2 pt-2 font-sans text-[12px] font-bold uppercase tracking-[0.08em]">
                Free PDF tools
              </p>
              <ul className="m-0 grid list-none grid-cols-2 gap-0.5 p-0">
                {TOOLS.map((tool, index) => {
                  const current = pathname === tool.href;
                  return (
                    <li key={tool.slug}>
                      <Link
                        ref={index === 0 ? firstLink : undefined}
                        href={tool.href}
                        aria-current={current ? 'page' : undefined}
                        onClick={() => setNow(null)}
                        className={`focus-visible:outline-ep-blue hover:bg-ep-tint focus-visible:bg-ep-tint group flex items-center gap-3 rounded-[14px] p-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 ${current ? 'bg-ep-tint' : ''}`}
                      >
                        <IconTile slug={tool.slug} size="lg" />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="font-display text-ep-navy group-hover:text-ep-blue text-[15px] font-bold leading-tight transition-colors duration-150">
                            {tool.name}
                          </span>
                          <span className="text-ep-muted truncate font-sans text-[13px] leading-snug">
                            {tool.tagline}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="relative m-2 flex flex-col overflow-hidden rounded-[14px] bg-[linear-gradient(160deg,#07204C_0%,#0A3C8F_100%)] p-5">
              <span
                aria-hidden
                className="bg-ep-blue pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full opacity-50 blur-3xl"
              />
              <span
                aria-hidden
                className="bg-ep-purple pointer-events-none absolute -bottom-16 -left-10 h-36 w-36 rounded-full opacity-30 blur-3xl"
              />
              <span className="relative inline-flex h-9 w-9 items-center justify-center rounded-[10px] bg-white/10 text-white ring-1 ring-white/15">
                <CodeIcon size={18} />
              </span>
              <p className="font-display relative m-0 mt-4 text-[17px] font-extrabold leading-snug text-white">
                Build these into your app
              </p>
              <p className="relative m-0 mt-2 font-sans text-[13px] leading-[1.55] text-[#C7D3EE]">
                Every tool here is made with EmbedPDF, the open source PDF viewer and engine for
                JavaScript.
              </p>
              <Link
                href="/docs"
                onClick={() => setNow(null)}
                className="group/docs relative mt-auto inline-flex items-center gap-1.5 self-start pt-5 font-sans text-sm font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Read the docs
                <ArrowRightIcon
                  size={16}
                  className="transition-transform duration-150 group-hover/docs:translate-x-0.5"
                />
              </Link>
            </div>
          </div>

          <div className="border-ep-borderSoft bg-ep-bg flex items-center justify-between gap-4 border-t px-5 py-3">
            <span className="text-ep-soft flex items-center gap-2 font-sans text-[13px]">
              <ShieldCheckIcon size={15} className="text-ep-blue flex-shrink-0" />
              {PRIVACY_LINE}
            </span>
            <Link
              href="/tools"
              onClick={() => setNow(null)}
              className="text-ep-blue hover:text-ep-blue600 group/all inline-flex flex-shrink-0 items-center gap-1 font-sans text-[13px] font-bold"
            >
              All tools
              <ArrowRightIcon
                size={14}
                className="transition-transform duration-150 group-hover/all:translate-x-0.5"
              />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The Tools entry of the header's menu on a narrow screen: a row that folds out a grid of every
 * tool. It starts open on a tool's own pages, where the tools are what the visitor came for.
 */
export function MobileToolsMenu({ className }: { className: string }) {
  const pathname = usePathname();
  const onToolPage = pathname === '/tools' || pathname.startsWith('/tools/');
  const [expanded, setExpanded] = useState(onToolPage);
  const listId = useId();

  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded(!expanded)}
        className={`${className} flex w-full items-center justify-between text-left`}
      >
        Tools
        <ChevronDown
          size={18}
          aria-hidden
          className={`text-ep-subtle transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {/* Grid rows from 0fr to 1fr: the list folds out to its own height. */}
      <div
        id={listId}
        className={`grid transition-[grid-template-rows,visibility] duration-200 ease-out motion-reduce:transition-none ${expanded ? 'visible grid-rows-[1fr]' : 'invisible grid-rows-[0fr]'}`}
      >
        <div className="overflow-hidden">
          <ul className="m-0 grid list-none grid-cols-2 gap-2 px-1 pb-2 pt-1 min-[600px]:grid-cols-3">
            {TOOLS.map((tool) => {
              const current = pathname === tool.href;
              return (
                <li key={tool.slug}>
                  <Link
                    href={tool.href}
                    aria-current={current ? 'page' : undefined}
                    className={`focus-visible:outline-ep-blue group flex h-full items-center gap-2.5 rounded-[14px] border p-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 ${current ? 'border-ep-mistDeep bg-ep-mist' : 'border-ep-border active:bg-ep-tint bg-white'}`}
                  >
                    <IconTile slug={tool.slug} size="sm" />
                    <span className="font-display text-ep-navy text-[14px] font-bold leading-tight">
                      {tool.name}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Link
            href="/tools"
            className="text-ep-blue mb-2 ml-1 inline-flex items-center gap-1 px-2 py-2 font-sans text-sm font-bold"
          >
            All tools
            <ArrowRightIcon size={15} />
          </Link>
        </div>
      </div>
    </div>
  );
}
