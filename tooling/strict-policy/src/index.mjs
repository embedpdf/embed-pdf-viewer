/**
 * The strict Content-Security-Policy of docs/content/viewer/concepts/security.mdx, for every test
 * that runs our code in a browser. It is read from that page, so the policy the docs give and the
 * policy the tests enforce are the same one.
 *
 * A test server serves its pages through `strictPages()`: the policy goes on every response (a
 * worker runs under the policy of its own file), and the browser reports each violation back to
 * the server, one inside a worker included. The tests then expect none.
 */
import { readFileSync } from 'node:fs';

const SECURITY_PAGE = new URL(
  '../../../docs/content/viewer/concepts/security.mdx',
  import.meta.url,
);

/** Where the browser reports a violation. */
const REPORT_PATH = '/csp-report';

/**
 * What a test page's own inline `<style>` and `<script>` carry, so the policy allows them and
 * still refuses one that our code adds.
 */
export const PAGE_NONCE = 'test-page';

/**
 * What each framework's own code needs beside the policy, as the security page's "What your
 * framework adds" says, and what our test pages need because they compile in the browser.
 */
export const FRAMEWORK_SOURCES = {
  react: {},
  // Vue compiles its templates' fixed parts into HTML, through a Trusted Types policy of its own.
  vue: { 'trusted-types': ['vue'] },
  // Svelte draws its templates from HTML, through a Trusted Types policy of its own.
  svelte: { 'trusted-types': ['svelte-trusted-html'] },
  // An Angular app's engine starts its workers from `blob:` URLs. The rest is for test pages only:
  // they compile their components in the browser, which an app built with the Angular CLI doesn't.
  angular: {
    'worker-src': ['blob:'],
    'script-src': ["'unsafe-eval'"],
    'trusted-types': ['angular#unsafe-jit'],
  },
};

/** The policy on the security page, for the engine in the browser: each directive's sources. */
export function publishedPolicy() {
  const page = readFileSync(SECURITY_PAGE, 'utf8');
  const [, local] = page.match(/<Engine local>([\s\S]*?)<\/Engine>/) ?? [];
  const [, text] = local?.match(/```http\s+Content-Security-Policy:([\s\S]*?)```/) ?? [];
  if (!text) throw new Error(`no Content-Security-Policy found in ${SECURITY_PAGE.pathname}`);
  return Object.fromEntries(
    text
      .split(';')
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name, sources]),
  );
}

/**
 * `policy` with `additions` beside its own sources. A `*-src` directive the policy leaves out
 * starts from `default-src`, which it stops falling back to once it is named.
 */
export function withSources(policy, additions) {
  const merged = { ...policy };
  for (const [name, sources] of Object.entries(additions)) {
    const base = merged[name] ?? (name.endsWith('-src') ? merged['default-src'] : undefined) ?? [];
    merged[name] = [...new Set([...base, ...sources])];
  }
  return merged;
}

/** The header's value. */
export function policyText(policy) {
  return Object.entries(policy)
    .map(([name, sources]) => [name, ...sources].join(' '))
    .join('; ');
}

/** One reported violation, as a line for a failing test. */
function violationText(report) {
  const { 'csp-report': violation = {} } = JSON.parse(report);
  const at = [violation['source-file'], violation['line-number']].filter(Boolean).join(':');
  return [
    `${violation['effective-directive'] ?? violation['violated-directive']} refused`,
    violation['blocked-uri'] || 'inline',
    `on ${violation['document-uri']}`,
    at && `at ${at}`,
    violation['script-sample'] && JSON.stringify(violation['script-sample']),
  ]
    .filter(Boolean)
    .join(' ');
}

/** What a test server needs to serve its pages under the policy, `additions` allowed too. */
export function strictPages(additions = {}) {
  const nonce = `'nonce-${PAGE_NONCE}'`;
  const policy = withSources(
    withSources(publishedPolicy(), { 'script-src': [nonce], 'style-src': [nonce] }),
    additions,
  );
  const heard = [];
  return {
    headers: { 'content-security-policy': `${policyText(policy)}; report-uri ${REPORT_PATH}` },
    html: (body) => body.replace(/<(script|style)(?=[\s>])/g, `<$1 nonce="${PAGE_NONCE}"`),
    hearReport(request, response) {
      if (request.url !== REPORT_PATH) return false;
      let report = '';
      request.on('data', (chunk) => (report += chunk));
      request.on('end', () => {
        heard.push(violationText(report));
        response.writeHead(204).end();
      });
      return true;
    },
    takeViolations: () => heard.splice(0),
  };
}
