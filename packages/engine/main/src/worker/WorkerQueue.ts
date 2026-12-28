import {
  AbortablePromise,
  AbortError,
  EngineError,
  EngineErrorCode,
  clearlyOutranks,
  deserializeError,
  placeFor,
  rank,
  wirePack,
  type CallFacts,
  type CallPriority,
  type JobTarget,
  type PageBox,
  type PageRef,
  type RequestEffect,
  type SyncOpenRequest,
  type ViewSets,
  type WirePack,
  type WorkerJobRequest,
  type WorkingSetPage,
} from '@embedpdf/engine-core/runtime';

import type { StorageBinding } from './StorageBinding';
import { nextJobId } from './jobIds';
import { nextJob, ranksInLine } from './jobOrder';
import type { JobId, WorkerRequest, WorkerResponse, WorkerResultPayload } from './protocol';
import { NOT_CLONEABLE_REASON, type Transport } from '../transport/Transport';

export interface JobSpec {
  /** Only on open. The writer stays on this thread and belongs to the accepted session. */
  recovery?: {
    readonly request: NonNullable<SyncOpenRequest['recovery']>;
    readonly writer: StorageBinding;
  };
  /** Only an explicit recovery copy may save a stopped document. Recheck its grant at dispatch. */
  checkRecoveryCopy?: () => void;
  /** A successful worker response that arrived after the caller cancelled. */
  onAbandoned?: (payload: WorkerResultPayload) => void;
  /**
   * Producer-supplied factory: given a freshly allocated `jobId`, return
   * the typed request plus its transfer manifest. For non-binary kinds
   * use `wirePack(req)`; for kinds that move buffers use
   * `wirePack(req, [buffer])`. It runs when the job is queued: the request
   * states the job's effect and page, which decide when it runs.
   *
   * It may return a promise when the request needs bytes read first (a
   * Blob's). The job still takes its place in line when queued, as `line`
   * describes it, so every call made after it waits for it as for any other
   * job of its document; it is sent once its request is built.
   */
  buildPack: (jobId: JobId) => WirePack<WorkerJobRequest> | Promise<WirePack<WorkerJobRequest>>;
  /**
   * The job's place in line while its request is being built: required when
   * `buildPack` returns a promise, and must match the request it builds.
   */
  line?: JobLine;
  /** The part of the request's page the job is about (a tile), in page space. */
  region?: PageBox;
}

/** What decides a job's place in line: its effect, its document and its page. */
interface JobPlace {
  readonly effect: RequestEffect;
  readonly docId: string | undefined;
  readonly page?: PageRef;
}

/** A job's place in line before its request exists: always of a document. */
export interface JobLine extends JobPlace {
  readonly docId: string;
}

/** Where a document's calls queue: the worker queue, with the facts of the handle they're made through. */
export interface JobQueue {
  enqueue<R extends WorkerResultPayload>(spec: JobSpec): AbortablePromise<R>;
  /**
   * {@link enqueue} for a job whose answer its caller has to give back
   * ({@link releaseOf}): an open document, a prepared signing. The call
   * resolves with what `take` makes of the answer, in the step that finishes
   * the job, so an abort comes either before it, and the queue gives the
   * answer back, or after it, and does nothing: the caller has it. That also
   * holds while a promise `take` returned is still on its way. Hand out this
   * promise itself: around one that awaits it, an abort could fall in between.
   */
  acquire<T>(
    spec: JobSpec,
    take: (payload: WorkerResultPayload) => T | PromiseLike<T>,
  ): AbortablePromise<T>;
}

interface Job {
  opening?: StorageBinding;
  checkRecoveryCopy?: JobSpec['checkRecoveryCopy'];
  endCopy?: () => void;
  restoring?: AbortController;
  waitsForReads?: boolean;
  replyTimer?: ReturnType<typeof setTimeout>;
  /** The worker has answered. Keep the write in line until the store decides. */
  saving?: Promise<void>;
  onAbandoned?: JobSpec['onAbandoned'];
  readonly jobId: JobId;
  /** Null while an async `buildPack` builds it. */
  pack: WirePack<WorkerJobRequest> | null;
  built: boolean;
  readonly effect: RequestEffect;
  readonly docId: string | undefined;
  readonly target: JobTarget;
  readonly priority: CallPriority;
  /** Recomputed before each pick, from the document's working sets as they are then. */
  rank: number;
  sent: boolean;
  /**
   * Told to stop for a more urgent job (see {@link WorkerQueue.preemptFor}):
   * when the worker answers that it stopped, the job goes back in line.
   */
  preempted: boolean;
  /** Throws what the call's `take` throws (see {@link JobQueue.acquire}). */
  resolve: (payload: WorkerResultPayload) => void;
  reject: (err: unknown) => void;
  /**
   * Once true, any subsequent response from the worker is ignored and the
   * caller sees AbortError instead. This makes the abort contract hold
   * even when the host completes the work faster than the abort message
   * can propagate. A document the worker opened anyway is closed, and a
   * signing it prepared is cancelled ({@link WorkerQueue.giveBack}).
   */
  aborted: boolean;
  abortReason: unknown;
}

/**
 * The line of jobs to the worker: every document's calls, sent one at a time
 * (or `concurrency` at a time) in the order {@link nextJob} picks.
 *
 * - A job's request states its effect, which keeps its document's order
 *   (`jobOrder.ts`); among the jobs that may run, the highest rank goes first.
 * - A job's rank is its call's priority, then its place: where its page is in
 *   the views' working sets ({@link setWorkingSet}), worked out again before
 *   every pick, so a job follows the camera with no caller involved.
 * - A running read gives way to a job that clearly outranks it in line (a
 *   higher priority, or a better place; {@link preemptFor}): the queue tells
 *   the worker to stop it, and puts it back in line where it was. Its caller
 *   never sees that. The worker stops a read at its next slice, and keeps the
 *   page it half loaded.
 * - `abort()` before the job is sent removes it: it never reaches the worker.
 *   After, it sends an AbortRequest; the worker rejects when it next checks
 *   its signal, and the caller sees an AbortError either way. Opening a
 *   document and preparing a signing can't stop part way: when the worker did
 *   it anyway, the queue gives it back ({@link giveBack}).
 */
export class WorkerQueue implements JobQueue {
  /** Every job not done yet, sent or not, in call order. */
  private readonly jobs: Job[] = [];
  private readonly byId = new Map<JobId, Job>();
  /** Per document, per view: what the view shows (see {@link setWorkingSet}). */
  private readonly workingSets = new Map<string, Map<string, Map<number, WorkingSetPage>>>();
  private readonly writers = new Map<string, StorageBinding>();
  private readonly unsubscribe: () => void;
  private readonly maxConcurrency: number;
  private inFlight = 0;

  private destroyed = false;

  constructor(
    private readonly transport: Transport,
    options: { concurrency?: number } = {},
  ) {
    this.maxConcurrency = Math.max(1, options.concurrency ?? 1);
    this.unsubscribe = transport.onMessage((msg) => this.handleResponse(msg));
  }

  /** A shared close must wait for this document's storage, even if a caller aborts. */
  checkpointWriter(docId: string): StorageBinding | undefined {
    return this.writers.get(docId);
  }

  /** The same queue, every job queued through it carrying `facts` (see `DocumentHandle.with`). */
  withFacts(facts: CallFacts): JobQueue {
    return {
      enqueue: (spec) => this.enqueue(spec, facts),
      acquire: (spec, take) => this.acquire(spec, take, facts),
    };
  }

  enqueue<R extends WorkerResultPayload>(
    spec: JobSpec,
    facts: CallFacts = {},
  ): AbortablePromise<R> {
    return this.enqueueAt(this.jobs.length, spec, (payload) => payload as R, facts);
  }

  acquire<T>(
    spec: JobSpec,
    take: (payload: WorkerResultPayload) => T | PromiseLike<T>,
    facts: CallFacts = {},
  ): AbortablePromise<T> {
    return this.enqueueAt(this.jobs.length, spec, take, facts);
  }

  /** {@link acquire}, with the job at `place` in line instead of last. */
  private enqueueAt<R>(
    place: number,
    spec: JobSpec,
    take: (payload: WorkerResultPayload) => R | PromiseLike<R>,
    facts: CallFacts = {},
  ): AbortablePromise<R> {
    if (this.destroyed) {
      return AbortablePromise.rejectReason<R>(
        new EngineError(EngineErrorCode.RuntimeUnavailable, 'engine has been destroyed'),
      );
    }
    const jobId = nextJobId();
    let built: WirePack<WorkerJobRequest> | Promise<WirePack<WorkerJobRequest>>;
    try {
      built = spec.buildPack(jobId);
    } catch (err) {
      return AbortablePromise.rejectReason<R>(err);
    }
    const pack = built instanceof Promise ? null : built;
    const line: JobPlace | undefined = pack ? lineOf(pack.payload) : spec.line;
    if (!line) {
      return AbortablePromise.rejectReason<R>(
        new EngineError(EngineErrorCode.Unknown, 'a job built later must state its line'),
      );
    }

    const writer = line.docId === undefined ? undefined : this.writers.get(line.docId);
    if (writer?.callingStore) {
      if (built instanceof Promise) void built.catch(() => {});
      return AbortablePromise.rejectReason<R>(
        new EngineError(EngineErrorCode.Conflict, 'sync: storage cannot call its own document'),
      );
    }
    if (spec.checkRecoveryCopy && !writer?.canDownloadCopy) {
      return AbortablePromise.rejectReason<R>(noRecoveryCopy());
    }
    if (line.effect === 'close') writer?.beginClose();
    if (spec.recovery) {
      const req = pack?.payload;
      if (
        !req ||
        (req.kind !== 'open.fatMem' &&
          req.kind !== 'open.layerMemBase' &&
          req.kind !== 'open.layerFileBase') ||
        req.sync?.order !== 'server'
      ) {
        if (built instanceof Promise) void built.catch(() => {});
        return AbortablePromise.rejectReason<R>(
          new EngineError(
            EngineErrorCode.InvalidArg,
            'sync: recovery requires a server-ordered open',
          ),
        );
      }
      req.sync.recovery = spec.recovery.request;
    }

    return new AbortablePromise<R>((resolve, reject, _progress, signal) => {
      const job: Job = {
        jobId,
        pack,
        built: pack !== null,
        effect: line.effect,
        opening: spec.recovery?.writer,
        checkRecoveryCopy: spec.checkRecoveryCopy,
        waitsForReads:
          !!writer &&
          (line.effect === 'write' ||
            line.effect === 'contentWrite' ||
            pack?.payload.kind === 'sync.restore' ||
            pack?.payload.kind === 'document.checkPasswordPermissions'),
        docId: line.docId,
        target: {
          ...(line.page ? { page: line.page } : {}),
          ...(spec.region ? { region: spec.region } : {}),
          ...(facts.view !== undefined ? { view: facts.view } : {}),
        },
        priority: facts.priority ?? 'auto',
        rank: 0,
        sent: false,
        preempted: false,
        onAbandoned: spec.onAbandoned,
        resolve: (payload) => resolve(take(payload)),
        reject,
        aborted: false,
        abortReason: undefined,
      };
      this.jobs.splice(place, 0, job);
      this.byId.set(jobId, job);

      const onAbort = () => {
        if (!this.byId.has(jobId)) return;
        if (!job.sent) {
          this.remove(job);
          job.reject(new AbortError(signal.reason));
          // A job it held back may run now.
          this.tick();
          return;
        }
        job.aborted = true;
        job.abortReason = signal.reason;
        // A committed write must still be stored even if its caller stopped waiting.
        job.restoring?.abort();
        if (job.saving) return;
        // Abort messages never carry buffers — pack with EMPTY_TRANSFER.
        this.transport.send(wirePack({ kind: 'abort', jobId }));
      };

      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      if (built instanceof Promise) {
        built.then(
          (later) => this.built(job, later, line),
          (err: unknown) => this.failedToBuild(job, err),
        );
      }
      this.tick();
    });
  }

  /** An async request is ready: the job may be sent when its turn comes. */
  private built(job: Job, pack: WirePack<WorkerJobRequest>, line: JobPlace): void {
    if (!this.byId.has(job.jobId)) return; // aborted, or the queue shut down
    const actual = lineOf(pack.payload);
    if (
      actual.effect !== line.effect ||
      actual.docId !== line.docId ||
      actual.page?.objectNumber !== line.page?.objectNumber
    ) {
      this.failedToBuild(
        job,
        new EngineError(EngineErrorCode.Unknown, `job ${job.jobId} left the line it took`),
      );
      return;
    }
    job.pack = pack;
    job.built = true;
    this.tick();
  }

  /** Building the request failed: the job leaves the line and its caller sees why. */
  private failedToBuild(job: Job, err: unknown): void {
    if (!this.byId.has(job.jobId)) return;
    this.remove(job);
    job.reject(err);
    this.tick();
  }

  /**
   * What `view` shows of a document, replacing its last set; an empty set
   * withdraws it. The jobs waiting for the document take their new places at
   * the next pick, and the worker hears it at once, for the order its parsed
   * pages close in.
   */
  setWorkingSet(docId: string, view: string, pages: readonly WorkingSetPage[]): void {
    if (this.destroyed) return;
    let views = this.workingSets.get(docId);
    if (pages.length > 0) {
      if (!views) {
        views = new Map();
        this.workingSets.set(docId, views);
      }
      views.set(view, new Map(pages.map((entry) => [entry.page.objectNumber, entry])));
    } else {
      views?.delete(view);
      if (views?.size === 0) this.workingSets.delete(docId);
    }
    this.tell((jobId) =>
      wirePack({ kind: 'pages.workingSet', jobId, docId, view, pages: [...pages] }),
    );
    // A running read may now give way to work that moved on screen.
    this.tick();
  }

  /** A document closed: its views say nothing any more. */
  forgetWorkingSets(docId: string): void {
    this.workingSets.delete(docId);
  }

  /**
   * Sends a message the worker takes on arrival and never answers (a working
   * set): past every job waiting here, with no slot and no reply.
   */
  tell(buildPack: (jobId: JobId) => WirePack<WorkerRequest>): void {
    if (this.destroyed) return;
    this.transport.send(buildPack(nextJobId()));
  }

  private tick(): void {
    if (this.destroyed) return;
    for (;;) {
      const job = this.pick();
      if (!job) return;
      const writer = job.docId === undefined ? undefined : this.writers.get(job.docId);
      const failure = writer?.failure;
      if (failure && job.effect !== 'close' && !job.checkRecoveryCopy) {
        this.remove(job);
        job.reject(failure);
        continue;
      }
      if (this.inFlight >= this.maxConcurrency) {
        this.preemptFor(job);
        return;
      }
      if (job.checkRecoveryCopy) {
        const req = job.pack?.payload;
        try {
          if (
            !writer?.canDownloadCopy ||
            req?.kind !== 'document.saveBuffer' ||
            req.mode !== 'incremental'
          )
            throw noRecoveryCopy();
          job.checkRecoveryCopy();
          job.endCopy = writer.beginCopy();
        } catch (error) {
          this.remove(job);
          job.reject(error);
          continue;
        }
      }
      job.sent = true;
      this.inFlight += 1;
      if ((job.waitsForReads || job.endCopy) && writer) {
        job.replyTimer = setTimeout(() => {
          this.inFlight--;
          this.remove(job);
          job.reject(workerTimeout(job, writer));
          this.tick();
        }, writer.timeouts.workerTimeoutMs);
      }
      try {
        this.transport.send(job.pack!);
      } catch (error) {
        if (!this.byId.has(job.jobId) || job.saving) continue;
        this.inFlight--;
        this.remove(job);
        // A clone error happens before delivery. Only an uncertain write needs recovery.
        const cloneFailed =
          EngineError.is(error, EngineErrorCode.InvalidArg) &&
          error.details?.reason === NOT_CLONEABLE_REASON;
        job.reject(job.waitsForReads && writer && !cloneFailed ? writer.stop() : error);
      }
    }
  }

  /**
   * Tells the worker to stop the running read `next` clearly outranks, the
   * least urgent one if several run. Only reads give way: a read must never
   * see half a write, and saves and opens can't stop part way. A read with
   * buffers to move can't be sent twice, so it runs on.
   *
   * `next` and the running reads compare at their ranks in line, the ranks the
   * pick goes by, so a read gives way only to a job sent before it. A read that
   * a job behind it waits for runs at that job's rank: stopping it for another
   * job of that rank would send it first again, to be stopped again, and
   * nothing would run.
   */
  private preemptFor(next: Job): void {
    const ranks = ranksInLine(this.jobs);
    const nextRank = ranks[this.jobs.indexOf(next)]!;
    let victim: Job | undefined;
    let victimRank = 0;
    for (let index = 0; index < this.jobs.length; index++) {
      const running = this.jobs[index]!;
      if (!running.sent || running.preempted || running.aborted) continue;
      if (running.effect !== 'read' || running.pack!.transfer.length > 0) continue;
      const now = ranks[index]!;
      if (!clearlyOutranks(nextRank, now)) continue;
      if (!victim || now < victimRank) {
        victim = running;
        victimRank = now;
      }
    }
    if (!victim) return;
    victim.preempted = true;
    this.transport.send(wirePack({ kind: 'abort', jobId: victim.jobId }));
  }

  /** The job to send next, every job ranked by where it is now, the running ones too. */
  private pick(): Job | undefined {
    for (const job of this.jobs) job.rank = this.rankNow(job);
    return nextJob(this.jobs);
  }

  /** The job's rank with the working sets as they are now. */
  private rankNow(job: Job): number {
    return rank(
      { priority: job.priority, ...(job.target.region ? { region: job.target.region } : {}) },
      placeFor(job.target, this.viewsOf(job.docId)),
    );
  }

  private viewsOf(docId: string | undefined): ViewSets {
    return (docId === undefined ? undefined : this.workingSets.get(docId)) ?? NO_VIEWS;
  }

  private remove(job: Job): void {
    job.endCopy?.();
    if (job.replyTimer !== undefined) clearTimeout(job.replyTimer);
    this.byId.delete(job.jobId);
    const index = this.jobs.indexOf(job);
    if (index >= 0) this.jobs.splice(index, 1);
  }

  private handleResponse(msg: WorkerResponse): void {
    const job = this.byId.get(msg.jobId);
    if (!job?.sent || job.saving) return; // stale, or not one of ours
    if (job.replyTimer !== undefined) {
      clearTimeout(job.replyTimer);
      job.replyTimer = undefined;
    }
    this.inFlight -= 1;
    if (job.preempted && !job.aborted && stoppedBy(msg)) {
      // Stopped for a more urgent job, not by its caller: back in line where it
      // was in call order, under the same id, to be sent again when its turn
      // comes. Nothing else is in flight for that id.
      job.sent = false;
      job.preempted = false;
      this.tick();
      return;
    }
    const writer = job.docId === undefined ? undefined : this.writers.get(job.docId);
    if (
      msg.kind === 'resolve' &&
      (msg.result.tag === 'open' || msg.result.tag === 'document.checkPasswordPermissions')
    ) {
      const binding = msg.result.tag === 'open' ? job.opening : writer;
      if (binding && job.docId !== undefined) {
        this.writers.set(job.docId, binding);
        const locked =
          msg.result.security.encryptionRequiresPassword &&
          msg.result.security.pdfOpenedAs === null;
        if (!locked && binding.state === 'opening') {
          const result = msg.result;
          job.restoring = new AbortController();
          if (job.aborted || this.destroyed) job.restoring.abort();
          job.saving = Promise.resolve().then(() => this.recover(job, binding, result, msg));
          this.tick();
          return;
        }
      }
    }
    if (msg.kind === 'resolve' && msg.checkpoint === null && writer) writer.release('reopen');
    if (msg.kind === 'resolve' && msg.checkpoint) {
      if (!writer) {
        this.remove(job);
        job.reject(new EngineError(EngineErrorCode.WireFormat, 'sync: unexpected checkpoint'));
      } else {
        const batch = msg.checkpoint;
        // Keep the sent job as an ordering barrier, but return the slot immediately.
        job.saving = Promise.resolve()
          .then(() => writer.write(batch))
          .then(
            () => this.finish(job, msg),
            () => {
              this.remove(job);
              job.reject(writer.stop());
              this.tick();
            },
          );
      }
      this.tick();
      return;
    }
    // A worker reporting a queue change without its checkpoint must never wake a sender.
    if (
      writer &&
      msg.kind === 'resolve' &&
      (('sync' in msg.result && msg.result.sync?.enqueued) ||
        (msg.result.tag === 'sync.answer' && msg.result.status === 'settled'))
    ) {
      this.remove(job);
      job.reject(writer.stop());
      this.tick();
      return;
    }
    if (msg.kind === 'reject' && msg.error.details?.reason === 'recovery-required') writer?.stop();
    if (writer && job.effect === 'close' && job.docId !== undefined) {
      this.writers.delete(job.docId);
      job.saving = writer.close().then(
        () => this.finish(job, msg),
        (error) => {
          this.remove(job);
          job.reject(error);
          this.tick();
        },
      );
      this.tick();
      return;
    }
    this.finish(job, msg);
  }

  /** Keep the open in line while the worker is free to serve other documents.
   * Insert only its restore immediately before it, ahead of any waiting reads. */
  private async recover(
    job: Job,
    binding: StorageBinding,
    result: Extract<WorkerResultPayload, { tag: 'open' | 'document.checkPasswordPermissions' }>,
    msg: WorkerResponse,
  ): Promise<void> {
    const docId = job.docId!;
    const signal = job.restoring!.signal;
    try {
      if (!result.recoveryBase)
        throw new EngineError(
          EngineErrorCode.WireFormat,
          'sync: worker did not identify the opening base',
        );
      result.hasPending = await binding.open(result.recoveryBase, signal, async (checkpoint) => {
        if (signal.aborted) throw new AbortError();
        const restored = await this.enqueueAt(
          this.jobs.indexOf(job),
          {
            buildPack: (jobId) =>
              wirePack({ kind: 'sync.restore', effect: 'open', jobId, docId, checkpoint }),
          },
          (payload) => payload,
        );
        if (restored.tag !== 'sync.restore')
          throw new EngineError(EngineErrorCode.WireFormat, 'sync: unexpected restore result');
        return restored.hasPending;
      });
      if (signal.aborted) throw new AbortError();
      this.finish(job, msg);
    } catch (error) {
      const place = this.jobs.indexOf(job);
      this.remove(job);
      binding.abandon();
      if (result.tag === 'open') {
        this.writers.delete(docId);
        this.giveBack(place, job, result);
      }
      job.reject(error);
      this.tick();
    }
  }

  private finish(job: Job, msg: WorkerResponse): void {
    const place = this.jobs.indexOf(job);
    this.remove(job);

    if (job.aborted) {
      job.reject(new AbortError(job.abortReason));
      if (msg.kind === 'resolve' && job.onAbandoned) {
        const payload = msg.result;
        queueMicrotask(() => job.onAbandoned?.(payload));
      }
      if (msg.kind === 'resolve') this.giveBack(place, job, msg.result);
    } else if (msg.kind === 'resolve') {
      try {
        job.resolve(msg.result);
      } catch (error) {
        job.reject(error);
        this.giveBack(place, job, msg.result);
      }
    } else {
      const err = deserializeError(msg.error);
      if (err.code === EngineErrorCode.Aborted) {
        job.reject(new AbortError(err.message));
      } else {
        job.reject(err);
      }
    }

    this.tick();
  }

  /**
   * Gives back an answer its caller never got: it aborted the call, or `take`
   * threw. Nobody else could, and the worker would refuse what comes after it:
   * opening the document's id again, or any write while a signing is pending.
   * This takes the job's `place` in line, so whatever was asked after the job
   * waits for it.
   */
  private giveBack(place: number, job: Job, answer: WorkerResultPayload): void {
    const buildPack = releaseOf(job, answer);
    if (!buildPack) return;
    // Rejected only after a shutdown or on a stopped document, where nothing comes after it.
    void this.enqueueAt(place, { buildPack }, () => undefined).catch(() => {});
  }

  async shutdown(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;

    for (const writer of this.writers.values()) writer.beginClose();
    for (const job of this.jobs) job.restoring?.abort();
    // Reject anything not sent yet.
    for (const job of [...this.jobs]) {
      if (job.sent) continue;
      this.remove(job);
      job.reject(new EngineError(EngineErrorCode.RuntimeUnavailable, 'engine destroyed'));
    }

    // In-flight: best-effort send shutdown then settle.
    try {
      const id = nextJobId();
      const settle = new Promise<void>((resolveSettle) => {
        const off = this.transport.onMessage((m) => {
          if (m.jobId === id) {
            off();
            resolveSettle();
          }
        });
        // Shutdown carries no buffers.
        this.transport.send(wirePack({ kind: 'shutdown', jobId: id }));
      });
      await Promise.race([settle, new Promise<void>((r) => setTimeout(r, 50))]);
    } catch {
      // ignore
    }

    this.unsubscribe();
    // The shutdown reply follows all earlier worker replies. A missing reply
    // leaves any sent write uncertain. Store calls have their own deadline.
    await Promise.all(this.jobs.map((job) => job.saving));
    for (const job of [...this.jobs]) {
      this.remove(job);
      const writer = job.docId === undefined ? undefined : this.writers.get(job.docId);
      const failure = job.waitsForReads && writer ? writer.stop() : undefined;
      job.reject(
        failure ?? new EngineError(EngineErrorCode.RuntimeUnavailable, 'engine destroyed'),
      );
    }
    this.inFlight = 0;
    const releases = await Promise.allSettled(
      [...this.writers.values()].map((writer) => writer.close()),
    );
    const failure = releases.find((r) => r.status === 'rejected');
    this.writers.clear();
    await this.transport.terminate();
    if (failure) throw failure.reason;
  }
}

function workerTimeout(job: Job, writer: StorageBinding): EngineError {
  if (job.endCopy)
    return new EngineError(EngineErrorCode.Conflict, 'sync: recovery copy timed out', {
      details: { reason: 'recovery-copy-timeout' },
    });
  // Restore precedes the claim, so abandoning that open leaves storage untouched.
  if (job.pack?.payload.kind === 'sync.restore')
    return new EngineError(EngineErrorCode.Conflict, 'sync: timed out restoring the checkpoint', {
      details: { reason: 'restore-timeout' },
    });
  // A missing mutation reply may mean the worker committed. Fence the live handle.
  return writer.stop();
}

function noRecoveryCopy() {
  return new EngineError(EngineErrorCode.Conflict, 'sync: no recovery copy available', {
    details: { reason: 'no-recovery-copy' },
  });
}

const NO_VIEWS: ViewSets = new Map();

/** The place a built request states. */
function lineOf(request: WorkerJobRequest): JobPlace {
  return {
    effect: request.effect,
    docId: 'docId' in request ? request.docId : undefined,
    ...('page' in request && request.page ? { page: request.page } : {}),
  };
}

/** The request that gives a job's answer back to the worker; null when there is nothing to. */
function releaseOf({ docId }: Job, answer: WorkerResultPayload): JobSpec['buildPack'] | null {
  if (docId === undefined) return null;
  switch (answer.tag) {
    case 'open':
      return (jobId) => wirePack({ kind: 'close', effect: 'close', jobId, docId });
    case 'signatures.prepare': {
      const { signingId } = answer.result;
      return (jobId) =>
        wirePack({ kind: 'signatures.cancel', effect: 'session', jobId, docId, signingId });
    }
    default:
      return null;
  }
}

/** Whether the worker answered that the job stopped on an abort. */
function stoppedBy(msg: WorkerResponse): boolean {
  return msg.kind === 'reject' && msg.error.code === EngineErrorCode.Aborted;
}
