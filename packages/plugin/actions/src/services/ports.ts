/**
 * The registration slots: every port a sibling or the embedder installs, but
 * the UI adapters (`ui.ts`). One owner: the slots live here; areas read them at call time (never captured),
 * and every disposer is identity-safe (it clears a slot only while the
 * registrant is still current). Executors are last-wins. No capability read
 * exposes a slot, so installing one wakes no reader.
 */
import type { Unsubscribe } from '@embedpdf/core';
import type { PdfActionNode, PdfActionType } from '@embedpdf/engine-core/runtime';

import type { ActionDiagnostic, ActionSubmitHandler } from '../contract';
import type {
  ActionsHostCapability,
  AnnotationCommitSink,
  AnnotationReader,
  FormCommitSink,
  FormFocus,
  FormReader,
  HostActionContext,
  HostActionExecutor,
  PageNavigator,
  SubmitAnnouncer,
  SubmitResolver,
} from '../host-contract';
import type { ActionsEvents } from './events';

/**
 * An executor as the runner calls it. What it tells `diagnose` is reported, and is in the result
 * of the run: that is how the scripts' own executor says what its rules stopped.
 */
export type ActionPortExecutor = (
  node: PdfActionNode,
  actionContext: HostActionContext,
  diagnose: (diagnostic: ActionDiagnostic) => void,
) => ReturnType<HostActionExecutor>;

export interface ActionPorts {
  readonly executors: Map<PdfActionType, ActionPortExecutor>;
  annotCommitSink: AnnotationCommitSink | null;
  /** The annotation plugin's annotations, as the user sees them. */
  annotReader: AnnotationReader | null;
  formCommitSink: FormCommitSink | null;
  /** The form plugin's form, as the user sees it. */
  formReader: FormReader | null;
  /** The form plugin's cursor, for `field.setFocus()`. */
  formFocus: FormFocus | null;
  /** The Stage, for a script's `this.pageNum = n`. */
  pageNavigator: PageNavigator | null;
  /** The app's handler for submits, before anyone else. */
  submitHandler: ActionSubmitHandler | null;
  /** The form plugin's `onSubmitted`. */
  submitAnnouncer: SubmitAnnouncer | null;
  /** The form plugin's dataset resolver: the one door every submit resolves through. */
  submitResolver: SubmitResolver | null;
}

export function createPorts({ reportDiagnostic }: Pick<ActionsEvents, 'reportDiagnostic'>) {
  const ports: ActionPorts = {
    executors: new Map(),
    annotCommitSink: null,
    annotReader: null,
    formCommitSink: null,
    formReader: null,
    formFocus: null,
    pageNavigator: null,
    submitHandler: null,
    submitAnnouncer: null,
    submitResolver: null,
  };
  const api = {
    registerExecutor: (type, executor): Unsubscribe => {
      if (ports.executors.has(type)) {
        reportDiagnostic(
          { code: 'duplicate-executor', message: `executor for '${type}' replaced (last-wins)` },
          { action: type },
        );
      }
      // Someone else's executor says what went wrong in what it returns.
      const registered: ActionPortExecutor = (node, actionContext) => executor(node, actionContext);
      ports.executors.set(type, registered);
      return () => {
        if (ports.executors.get(type) === registered) ports.executors.delete(type);
      };
    },
    registerAnnotCommitSink: (sink): Unsubscribe => {
      ports.annotCommitSink = sink;
      return () => {
        if (ports.annotCommitSink === sink) ports.annotCommitSink = null;
      };
    },
    registerAnnotReader: (reader): Unsubscribe => {
      ports.annotReader = reader;
      return () => {
        if (ports.annotReader === reader) ports.annotReader = null;
      };
    },
    registerFormCommitSink: (sink): Unsubscribe => {
      ports.formCommitSink = sink;
      return () => {
        if (ports.formCommitSink === sink) ports.formCommitSink = null;
      };
    },
    registerFormReader: (reader): Unsubscribe => {
      ports.formReader = reader;
      return () => {
        if (ports.formReader === reader) ports.formReader = null;
      };
    },
    registerFormFocus: (focus): Unsubscribe => {
      ports.formFocus = focus;
      return () => {
        if (ports.formFocus === focus) ports.formFocus = null;
      };
    },
    registerPageNavigator: (navigator): Unsubscribe => {
      ports.pageNavigator = navigator;
      return () => {
        if (ports.pageNavigator === navigator) ports.pageNavigator = null;
      };
    },
    setSubmitHandler: (handler): Unsubscribe => {
      ports.submitHandler = handler;
      // Not a sign that someone is looking: only a UI adapter starts the opening actions.
      return () => {
        if (ports.submitHandler === handler) ports.submitHandler = null;
      };
    },
    registerSubmitAnnouncer: (announcer): Unsubscribe => {
      ports.submitAnnouncer = announcer;
      return () => {
        if (ports.submitAnnouncer === announcer) ports.submitAnnouncer = null;
      };
    },
    registerSubmitResolver: (resolver): Unsubscribe => {
      ports.submitResolver = resolver;
      return () => {
        if (ports.submitResolver === resolver) ports.submitResolver = null;
      };
    },
  } satisfies Partial<ActionsHostCapability>;
  return { slots: ports, api };
}
