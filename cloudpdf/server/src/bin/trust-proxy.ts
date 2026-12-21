export function readTrustProxyEnv(
  env: NodeJS.ProcessEnv = process.env,
): boolean | number | string[] | undefined {
  const raw = env['CLOUDPDF_TRUST_PROXY']?.trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  if (lower === 'true') return true;
  if (lower === '0' || lower === 'false') return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
