/**
 * Whether this is an iPhone or iPad: every browser there uses Safari's engine, whatever its name.
 * iPadOS presents itself as a Mac with touch.
 */
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}
