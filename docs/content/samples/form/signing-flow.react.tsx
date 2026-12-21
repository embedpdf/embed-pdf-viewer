import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Viewer,
  DocumentGate,
  useDocument,
  useDocuments,
  usePageList,
} from '@embedpdf/react/runtime';
import type { OpenInput, PageRef } from '@embedpdf/react/runtime';
import { Stage, stagePlugin } from '@embedpdf/react/stage';
import { RenderLayer, renderPlugin } from '@embedpdf/react/render';
import { interactionPlugin } from '@embedpdf/react/interaction';
import { Anchored } from '@embedpdf/react/anchored';
import {
  FormLayer,
  formPlugin,
  useForm,
  useFormState,
  useFormWidgetAnchor,
} from '@embedpdf/react/form';
import type { FormField, FormFieldDraft } from '@embedpdf/react/form';
import {
  createTestSigner,
  signaturePlugin,
  useSignature,
  useSignatureState,
} from '@embedpdf/react/signature';
import type { SignatureVerdict } from '@embedpdf/react/signature';
import { localEngine } from '@embedpdf/engine';

import './signing-flow.css';

const engine = localEngine();

// A throwaway key for each signer. In your app a signer's page has one key, as the
// `signingKey` setting: `webCryptoSigner`, `remoteSigner` or `personalSigner`.
const keys = {
  borrower: createTestSigner({ commonName: 'Dana Smith' }),
  approver: createTestSigner({ commonName: 'Ada Lovelace' }),
};

const plugins = [
  stagePlugin(),
  renderPlugin(),
  interactionPlugin(),
  formPlugin(),
  signaturePlugin({
    // A mark placed in a signature field is only drawn in: `finish()` seals, as the last step.
    mode: 'finish',
    // Trust the demo keys themselves, so their signatures check out as 'valid'.
    trust: {
      anchors: async () =>
        (await Promise.all([keys.borrower, keys.approver])).map((key) => key.certificate),
    },
  }),
];

// [!doc-source loan]
const loan = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/loan.pdf');
  return { kind: 'bytes', id: 'loan', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

// Who the document's groups are: your app's own list. The PDF holds only each field's group id.
const signers = [
  { id: 'borrower', label: 'Dana Smith', color: '#2563eb' },
  { id: 'approver', label: 'Ada Lovelace', color: '#0f766e' },
];

// What each person may do, as permissions, and who each signer is. A signer fills in and signs
// the fields of their own group, and nothing else.
const see = ['doc.open', 'doc.render', 'doc.download', 'doc.forms.read'];
const people = {
  sender: {
    name: 'The sender',
    scope: [...see, 'doc.forms.modify', 'fields:set-group:all'],
    identity: null,
  },
  borrower: {
    name: 'Dana Smith',
    scope: [...see, 'fields:fill:group=borrower', 'fields:sign:group=borrower'],
    identity: { userId: 'u_381', displayName: 'Dana Smith', email: 'dana@fernquill.example' },
  },
  approver: {
    name: 'Ada Lovelace',
    scope: [...see, 'fields:fill:group=approver', 'fields:sign:group=approver'],
    identity: { userId: 'u_412', displayName: 'Ada Lovelace', email: 'ada@fernquill.example' },
  },
};
type Person = keyof typeof people;
type Signer = Exclude<Person, 'sender'>;

// The fields the sender placed on the printed form, each in its signer's group. A field has no
// border of its own here: the printed box is its look.
const bare = { color: null, interiorColor: null };
const fieldsOn = (page: PageRef): FormFieldDraft[] => {
  const box = (x: number, y: number, width = 229, height = 22) => ({
    widgets: [{ page, rect: { x, y, width, height }, ...bare, fontSize: 11 }],
  });
  const tick = (name: string, alternateName: string, x: number): FormFieldDraft => ({
    kind: 'checkbox',
    name,
    alternateName,
    groupId: 'borrower',
    widgets: [{ page, rect: { x, y: 254.96, width: 16, height: 16 }, ...bare }],
  });
  const partOf = (groupId: Signer, x: number): FormFieldDraft[] => [
    {
      kind: 'text',
      name: `${groupId}.name`,
      alternateName: 'Name',
      groupId,
      purpose: 'name',
      required: true,
      ...box(x, 341.8),
    },
    {
      kind: 'text',
      name: `${groupId}.date`,
      alternateName: 'Date',
      groupId,
      purpose: 'date-signed',
      format: { kind: 'date', pattern: 'yyyy-mm-dd' },
      readOnly: true,
      ...box(x, 390.55),
    },
    {
      kind: 'signature',
      name: `${groupId}.signature`,
      alternateName: 'Signature',
      groupId,
      purpose: 'signature',
      required: true,
      ...box(x, 439.3, 229, 61),
    },
  ];
  return [
    {
      kind: 'text',
      name: 'loan.item',
      alternateName: 'Item',
      groupId: 'borrower',
      required: true,
      ...box(61, 201.71),
    },
    {
      kind: 'text',
      name: 'loan.serial',
      alternateName: 'Serial number',
      groupId: 'borrower',
      ...box(322, 201.71),
    },
    {
      kind: 'text',
      name: 'loan.return',
      alternateName: 'Return by',
      groupId: 'borrower',
      required: true,
      ...box(61, 251.96),
    },
    tick('loan.charger', 'Charger', 322),
    tick('loan.case', 'Carrying case', 404.89),
    ...partOf('borrower', 61),
    ...partOf('approver', 322),
  ];
};

/**
 * The sender's part, done in code so the example starts with the signers: the fields go onto
 * the printed form, each in its signer's group. Building forms shows a sender doing it by hand.
 */
function Prepare({ onDone }: { onDone: () => void }) {
  const form = useForm();
  const page = usePageList()[0]?.ref;
  const started = useRef(false);

  useEffect(() => {
    if (!page || started.current) return;
    started.current = true;
    void (async () => {
      for (const draft of fieldsOn(page)) await form.create(draft);
      onDone();
    })();
  }, [form, page, onDone]);

  return (
    <div className="toolbar">
      <output className="readout">The sender is placing the fields…</output>
    </div>
  );
}

// A document keeps who it opened for, so the next person opens the saved form again.
function HandOver({ person }: { person: Person }) {
  const documents = useDocuments();
  const { id } = useDocument();
  const opened = useRef(person);

  useEffect(() => {
    if (person === opened.current || !id) return;
    opened.current = person;
    void (async () => {
      const bytes = await documents.download();
      await documents.close(id);
      await documents.open({ kind: 'bytes', bytes }, { name: 'equipment-loan.pdf' });
    })();
  }, [person, id, documents]);
  return null;
}

/** What a person reads a field as: its tooltip. */
const nameOf = (field: FormField) => field.alternateName ?? field.name;

// Who signed is the name in the certificate. It is "Signed by" only when the signature is valid
// in the file as it was opened and in the file a download would give.
const whoSigned = (verdict: SignatureVerdict | null) => {
  if (!verdict) return 'Signed, checking…';
  const valid = verdict.summary === 'valid' && verdict.persistedSummary === 'valid';
  const label = valid ? 'Signed by' : 'Certificate holder';
  const status = verdict.invalidationPredicted ? 'Invalid on save' : verdict.shownSummary;
  return `${label} ${verdict.signerName ?? 'unknown'}: ${status}`;
};

/**
 * The guide: how much is left, the way to the next field, and Finish. It is drawn from what
 * the plugins say: `validate()`, `focusNext()`, `canFinish()` and `finish()`.
 */
function Guide({ person, onHandOver }: { person: Signer; onHandOver: (() => void) | null }) {
  const form = useForm();
  const signature = useSignature();
  const fields = useFormState((state) => state.fields); // again when a field is filled in
  const { busy, signatures } = useSignatureState();
  const [agreed, setAgreed] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  // The signer starts: the app fills in what it knows, their name and today's date.
  useEffect(() => {
    void form.prefill();
  }, [form]);

  // What Finish said is left stands until the form changes.
  useEffect(() => setProblems([]), [fields]);

  const { required, missing } = form.validate();

  // Consent is your app's: ask before you call `finish()`. It checks the signer's fields,
  // writes the day of signing, and signs with the mark that is in the signature field.
  const finish = async () => {
    const result = await signature.finish({
      signingKey: () => keys[person],
      signer: { reason: 'I agree to the terms of this loan' },
    });
    if (result.status === 'signed') return setProblems([]);
    setProblems([
      ...result.missing.map(nameOf),
      ...result.invalid.map(({ field, message }) => `${nameOf(field)}: ${message ?? 'not valid'}`),
    ]);
    form.focus((result.missing[0] ?? result.invalid[0]!.field).ref);
  };

  // Nothing left for this person to sign: they finished, and their fields are final.
  if (!signature.canFinish()) {
    return (
      <div className="toolbar">
        <output className="readout">
          {signatures.map((each) => whoSigned(each.verdict)).join(' · ')}
        </output>
        {onHandOver && (
          <button type="button" className="button" onClick={onHandOver}>
            Hand over to Ada Lovelace
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="toolbar">
      <span className="legend">
        <i
          className="swatch"
          style={{ background: signers.find((each) => each.id === person)?.color }}
        />
        {people[person].name}
      </span>
      <output className="readout">
        {required.length - missing.length} of {required.length} filled in
      </output>
      <button
        type="button"
        className="button"
        disabled={missing.length === 0}
        onClick={() => form.focusNext({ required: true, empty: true, wrap: true })}
      >
        Next
      </button>
      <span className="divider" />
      <label className="consent">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(event) => setAgreed(event.target.checked)}
        />
        I agree to sign electronically
      </label>
      <button type="button" className="button" disabled={!agreed || busy} onClick={finish}>
        Finish
      </button>
      {problems.length > 0 && (
        <output className="problems">Still to do: {problems.join(', ')}</output>
      )}
    </div>
  );
}

const INK = '#1d2b53';
type Point = { x: number; y: number };

/**
 * A signer pressed their signature field, with a click or with Tab and Space: the field is the
 * signature plugin's target, and this card opens next to it. What they draw goes into the field,
 * in place of a mark it holds, and nothing is sealed until they finish.
 */
function SignCard() {
  const form = useForm();
  const signature = useSignature();
  const { target } = useSignatureState();
  const row = target ? form.getWidgets(target)[0] : undefined;
  const anchor = useFormWidgetAnchor(row?.ref ?? null);
  const card = useRef<HTMLDivElement>(null);
  const pad = useRef<HTMLCanvasElement>(null);
  const last = useRef<Point | null>(null);
  const [drawn, setDrawn] = useState(false);

  // Each field starts with an empty pad, and the card takes the cursor, so Escape closes it.
  useEffect(() => {
    last.current = null;
    setDrawn(false);
    pad.current?.getContext('2d')?.clearRect(0, 0, pad.current.width, pad.current.height);
    if (target) card.current?.focus();
  }, [target]);

  if (!target) return null;

  const pointOf = (event: React.PointerEvent<HTMLCanvasElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    last.current = pointOf(event);
  };

  const draw = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const from = last.current;
    const ink = event.currentTarget.getContext('2d');
    if (!from || !ink || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const to = pointOf(event);
    last.current = to;
    ink.strokeStyle = INK;
    ink.lineWidth = 2;
    ink.lineCap = 'round';
    ink.beginPath();
    ink.moveTo(from.x, from.y);
    ink.lineTo(to.x, to.y);
    ink.stroke();
    setDrawn(true);
  };

  // Close without a change, and put the cursor back on the field.
  const close = () => {
    signature.setTarget(null);
    form.focus(target);
  };

  // The drawing goes into the field as a picture, in place of the one it holds.
  const place = () =>
    pad.current?.toBlob(async (png) => {
      if (!png) return;
      await signature.placeMark({ source: png }, { field: target });
      form.focus(target);
    });

  // Take the mark out again: the field is empty, and still theirs to sign.
  const remove = async () => {
    await signature.clearField(target);
    close();
  };

  return (
    <Anchored anchor={anchor} placement="bottom-start" gap={8}>
      <div
        ref={card}
        className="sign-card"
        role="dialog"
        aria-label="Draw your signature"
        tabIndex={-1}
        onKeyDown={(event) => event.key === 'Escape' && close()}
      >
        {/* Anchored UI keeps a press from reaching the page under it, before React hears it:
            the pad listens while the press is on its way down. */}
        <canvas
          ref={pad}
          className="sign-pad"
          width={240}
          height={100}
          onPointerDownCapture={start}
          onPointerMove={draw}
        />
        <div className="sign-actions">
          {row?.hasMark && (
            <button type="button" className="button" onClick={remove}>
              Remove
            </button>
          )}
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button type="button" className="button" disabled={!drawn} onClick={place}>
            {row?.hasMark ? 'Replace' : 'Place'}
          </button>
        </div>
      </div>
    </Anchored>
  );
}

function Toolbar({ person, onNext }: { person: Person; onNext: () => void }) {
  const form = useForm();

  // Tell the open document who its groups are, before the first paint.
  useLayoutEffect(() => {
    form.setGroups(signers);
  }, [form]);

  // The open document says what its user may do: it is the sender's while they may design it.
  if (form.canDesign()) return <Prepare onDone={onNext} />;
  if (person === 'sender') return null;
  return <Guide person={person} onHandOver={person === 'borrower' ? onNext : null} />;
}

export default function App() {
  const [person, setPerson] = useState<Person>('sender');
  const next = () => setPerson((current) => (current === 'sender' ? 'borrower' : 'approver'));

  return (
    <Viewer
      engine={engine}
      plugins={plugins}
      scope={people[person].scope}
      identity={people[person].identity}
      initialDocuments={[{ source: loan, name: 'equipment-loan.pdf' }]}
    >
      <HandOver person={person} />
      <DocumentGate fallback={<p className="loading">Opening…</p>}>
        <Toolbar person={person} onNext={next} />
        <Stage className="stage" overlay={<SignCard />}>
          {() => (
            <>
              <RenderLayer />
              <FormLayer />
            </>
          )}
        </Stage>
      </DocumentGate>
    </Viewer>
  );
}
