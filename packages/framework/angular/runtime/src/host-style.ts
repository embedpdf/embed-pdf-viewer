/** A component's own fixed style, given in a form every Content-Security-Policy allows. */
import { HostAttributeToken, inject } from '@angular/core';

/**
 * What a component's host binds as its `[style]`: `style`, then what the app wrote in the
 * element's own `style` attribute, so the app's wins. A binding, because Angular writes a fixed
 * `host: { style }` as an attribute, which a policy without `'unsafe-inline'` refuses; and the
 * app's again, because Angular puts a binding above the attribute. Call it in the component's
 * field, where `inject()` works:
 *
 *   host: { '[style]': 'hostStyle' }
 *   protected readonly hostStyle = hostStyle('display: block');
 */
export function hostStyle(style: string): string {
  const own = inject(new HostAttributeToken('style'), { optional: true });
  return own ? `${style}; ${own}` : style;
}
