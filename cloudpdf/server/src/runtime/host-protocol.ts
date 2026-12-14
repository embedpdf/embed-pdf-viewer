import type {
  SerializedEngineError,
  WorkerRequest,
  WorkerResultPayload,
} from '@embedpdf/engine-core/runtime';

import type { ServerFontDescriptor } from './WorkerThreadPool';

/**
 * The parent↔engine-host IPC protocol. Version-checked at `ready`: a
 * mismatched host (stale dist beside a newer parent) is a deploy bug and
 * is refused, never negotiated.
 *
 * Correlation model: the client allocates `callId`s; `payload.jobId` is
 * only a correlation hint across the boundary — the pool inside the host
 * allocates its own jobIds (`dispatchToSlot`), so the host rewrites the
 * payload's jobId before dispatch. Forwarding the client's id verbatim
 * would silently orphan every response.
 */
// The version covers the end-to-end contract a child must speak — the
// envelope, the engine ops riding inside it (such as the
// `*.renderEncoded` kinds) and the `memory` heartbeat — so bump it on any
// change there. A custom `engineHostEntry` pointing at an older dist then
// fails the handshake loudly instead of rejecting new kinds one call at a time.
export const HOST_PROTOCOL_VERSION = 3;

/** Parent → host. */
export type HostRequest =
  | {
      t: 'dispatch';
      callId: number;
      op: 'runOpen' | 'run' | 'runAdHoc';
      docId?: string;
      baseSha?: string;
      payload: WorkerRequest;
    }
  | { t: 'close'; callId: number; docId: string }
  | { t: 'abort'; callId: number }
  | { t: 'inspect'; callId: number }
  | { t: 'shutdown'; callId: number };

/** Typed control results (close/shutdown/inspect are not worker jobs). */
export type HostControlResult =
  | { tag: 'closed'; result: WorkerResultPayload | null }
  | { tag: 'shutdown' }
  | { tag: 'inspect'; slots: Array<{ slot: number; docIds: string[]; baseShas: string[] }> };

/** Host → parent. */
export type HostMessage =
  | { t: 'ready'; protocol: number; pid: number; engineBuild: string }
  | { t: 'init-error'; error: string }
  | { t: 'result'; callId: number; result: WorkerResultPayload }
  | { t: 'control'; callId: number; control: HostControlResult }
  | { t: 'error'; callId: number; error: SerializedEngineError }
  | { t: 'evict'; docId: string; baseSha: string; slot: number }
  | { t: 'memory'; rssBytes: number; heapUsedBytes: number };

/**
 * Host boot configuration, passed as one env var (JSON) — no argv
 * escaping games, and the whitelist (`hostEnvWhitelist`) stays the only
 * thing that decides what the child may see.
 */
export interface HostBootConfig {
  /** Worker-thread entry (file URL string or path) — the same worker-entry the inline pool uses. */
  workerEntry: string;
  poolSize?: number;
  maxDocsPerSlot?: number;
  fonts: ReadonlyArray<ServerFontDescriptor>;
  /** Signing candidate root (the API process derives the same paths). */
  signingRoot?: string;
  /** Memory-heartbeat interval (ms). Default 5000; tests shrink it. */
  memoryHeartbeatMs?: number;
}

export const HOST_CONFIG_ENV = 'CLOUDPDF_ENGINE_HOST_CONFIG';

/**
 * The child is a lower trust domain — that is the entire point of host
 * mode. It must never see database credentials, the JWT secret, the
 * license key, or object-store credentials. Whitelist, never spread:
 * only process/runtime basics plus fontconfig cache locations cross.
 * `NODE_OPTIONS` is deliberately excluded (an inherited `--inspect`
 * would open a port in the engine process);
 * `CLOUDPDF_ENGINE_HOST_NODE_OPTIONS` is the explicit escape hatch.
 *
 * The result has no prototype. `fork` passes the child every key it can
 * enumerate on its `env`, inherited ones included, so on a plain object a
 * `NODE_OPTIONS` found on `Object.prototype` would cross with the allowlist.
 */
export function hostEnvWhitelist(boot: HostBootConfig): NodeJS.ProcessEnv {
  const keep = [
    'PATH',
    'HOME',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'XDG_CACHE_HOME',
    'FONTCONFIG_PATH',
    'FONTCONFIG_FILE',
  ];
  const env = Object.create(null) as NodeJS.ProcessEnv;
  for (const key of keep) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  if (process.env['CLOUDPDF_ENGINE_HOST_NODE_OPTIONS'] !== undefined) {
    env['NODE_OPTIONS'] = process.env['CLOUDPDF_ENGINE_HOST_NODE_OPTIONS'];
  }
  env[HOST_CONFIG_ENV] = JSON.stringify(boot);
  return env;
}
