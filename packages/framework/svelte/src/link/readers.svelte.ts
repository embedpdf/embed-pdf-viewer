/**
 * The link plugin's readers: `useLink()` (the API) and `useLinkEvent()`, and the website opener
 * this binding hands the plugin while a link component is mounted.
 */
import { untrack } from 'svelte';
import { PlatformToken } from '@embedpdf/core';
import type { EventHook } from '@embedpdf/core';
import { LinkToken } from '@embedpdf/plugin-link';
import type { LinkCapability } from '@embedpdf/plugin-link';
import { LinkToken as LinkHostToken } from '@embedpdf/plugin-link/contract/host';
import {
  useCapability,
  useCapabilityEvent,
  useOptionalCapability,
} from '../runtime/readers.svelte';

/**
 * Hand the link plugin the viewer's website opener while the component lives: an allowed address
 * opens in a new tab, anything else is refused and the plugin reports it. Registered again for
 * each document.
 */
export function useUriOpener(): void {
  const host = useOptionalCapability(LinkHostToken);
  const platform = useOptionalCapability(PlatformToken);
  $effect(() => {
    const current = host.current;
    const way = platform.current;
    if (!current || !way) return;
    return untrack(() => current.registerUriOpener(way.openUri));
  });
}

/**
 * The link API (`listLinks()`, `activate()`, …) for app code. While a component uses it,
 * `activate()` opens a website in a new tab, or with the viewer's own `openUri`.
 */
export function useLink(): LinkCapability {
  useUriOpener();
  return useCapability(LinkToken);
}

/**
 * Subscribe to one link event while the component lives:
 * `useLinkEvent((link) => link.onActivated, handler)`.
 */
export function useLinkEvent<T>(
  select: (link: LinkCapability) => EventHook<T>,
  handler: (event: T) => void,
): void {
  useCapabilityEvent(LinkToken, select, handler);
}
