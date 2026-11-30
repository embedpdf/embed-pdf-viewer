import { formPlugin } from '@embedpdf/svelte/form';
import { signaturePlugin } from '@embedpdf/svelte/signature';
import { signingKey } from './keys';

export const plugins = [
  /* … */
  formPlugin(),
  // A mark placed in a signature field is drawn in: nothing is sealed until finish().
  signaturePlugin({ signingKey, mode: 'finish' }),
];
