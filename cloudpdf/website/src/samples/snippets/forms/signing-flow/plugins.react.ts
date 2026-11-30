import { formPlugin } from '@embedpdf/react/form';
import { signaturePlugin } from '@embedpdf/react/signature';
import { signingKey } from './keys';

export const plugins = [
  /* … */
  formPlugin(),
  // A mark placed in a signature field is drawn in: nothing is sealed until finish().
  signaturePlugin({ signingKey, mode: 'finish' }),
];
