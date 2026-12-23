import type { IncomingMessage, ServerResponse } from 'node:http';

/** A Content-Security-Policy: each directive's sources. */
export type Policy = Record<string, readonly string[]>;

/** What a test page's own inline `<style>` and `<script>` carry, so the policy allows them. */
export declare const PAGE_NONCE: string;

/** What each framework's own code, and our test pages for it, need beside the policy. */
export declare const FRAMEWORK_SOURCES: Readonly<
  Record<'react' | 'vue' | 'svelte' | 'angular', Policy>
>;

/** The policy docs/content/viewer/concepts/security.mdx publishes, for the engine in the browser. */
export declare function publishedPolicy(): Record<string, string[]>;

/** `policy` with `additions` beside its own sources. */
export declare function withSources(policy: Policy, additions: Policy): Record<string, string[]>;

/** The header's value. */
export declare function policyText(policy: Policy): string;

/** What a test server needs to serve its pages under the policy. */
export interface StrictPages {
  /** The headers of every response: a worker runs under the policy of its own file. */
  readonly headers: Readonly<Record<string, string>>;
  /** A page's HTML, its own inline styles and scripts allowed. */
  html(body: string): string;
  /** Takes the browser's report of a violation; false when `request` isn't one. */
  hearReport(request: IncomingMessage, response: ServerResponse): boolean;
  /** The violations heard since the last call, a line each. */
  takeViolations(): string[];
}

/** Serve pages under the published policy, with `additions` for what the pages' own code needs. */
export declare function strictPages(additions?: Policy): StrictPages;
