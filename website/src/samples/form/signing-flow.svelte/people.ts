import type { PageRef } from '@embedpdf/svelte/runtime';
import type { FormFieldDraft } from '@embedpdf/svelte/form';
import { createTestSigner } from '@embedpdf/svelte/signature';

// A throwaway key for each signer. In your app a signer's page has one key, as the
// `signingKey` setting: `webCryptoSigner`, `remoteSigner` or `personalSigner`.
export const keys = {
  borrower: createTestSigner({ commonName: 'Dana Smith' }),
  approver: createTestSigner({ commonName: 'Ada Lovelace' }),
};

// Who the document's groups are: your app's own list. The PDF holds only each field's group id.
export const signers = [
  { id: 'borrower', label: 'Dana Smith', color: '#2563eb' },
  { id: 'approver', label: 'Ada Lovelace', color: '#0f766e' },
];

// What each person may do, as permissions, and who each signer is. A signer fills in and signs
// the fields of their own group, and nothing else.
const see = ['doc.open', 'doc.render', 'doc.download', 'doc.forms.read'];

export const people = {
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

export type Person = keyof typeof people;
export type Signer = Exclude<Person, 'sender'>;

// The fields the sender placed on the printed form, each in its signer's group. A field has no
// border of its own here: the printed box is its look.
const bare = { color: null, interiorColor: null };

export const fieldsOn = (page: PageRef): FormFieldDraft[] => {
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
