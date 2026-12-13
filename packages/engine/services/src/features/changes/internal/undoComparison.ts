/**
 * A checked receiver credits the sender for an undo. The sender restores the
 * earlier editor. That difference alone must leave the same undo available
 * on both devices. Keep the annotation property and its /EMBD_Metadata
 * string together. Raw captures still restore every key.
 */
const NOT_A_CHANGE = { modifiedBy: 'UpdatedBy' };

export const IGNORED_ANNOTATION_KEYS: ReadonlySet<string> = new Set(Object.keys(NOT_A_CHANGE));
export const IGNORED_METADATA_STRINGS = Object.values(NOT_A_CHANGE).join(' ');
