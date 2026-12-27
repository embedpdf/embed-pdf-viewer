/** Bytes the viewer made or took out of a document, as the `File` that `PlatformToken` saves. */
export const fileOf = (bytes: Uint8Array, name: string, type: string | null): File =>
  new File([bytes as BlobPart], name, { type: type ?? 'application/octet-stream' });
