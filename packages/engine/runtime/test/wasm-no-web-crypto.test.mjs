// The wasm runtime draws the secure random bytes a save needs (a new half of
// the trailer's /ID, and the IVs of an AES-encrypted file) from the host's
// crypto.getRandomValues. Where the host has none, a save must fail as a save,
// returning NULL, and the runtime must go on working: no abort, no exception.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const fixture = (name) => resolve('runtime-src/testing/resources', name);
const FIXTURES = ['hello_world.pdf', 'encrypted.pdf'];

test('wasm runtime fails a save without Web Crypto and keeps working', async (t) => {
  const runtime = await import('../dist/index.node.js').catch(() => null);
  if (!runtime || FIXTURES.some((name) => !existsSync(fixture(name)))) {
    t.skip('the runtime dist or the PDFium fixtures are not built');
    return;
  }
  const rt = await runtime.createPdfRuntime({ prefer: 'wasm' });
  const { fn, mem, fileAccess } = rt;
  fn.FPDF_InitLibrary();

  const opened = [];
  const open = (name, password = '') => {
    const access = fileAccess.fromMemory(readFileSync(fixture(name)));
    const doc = fn.FPDF_LoadCustomDocument(access.ptr, password);
    assert.ok(doc, `open ${name}`);
    opened.push({ doc, access });
    return doc;
  };
  const sizePtr = mem.alloc(8);
  const save = (doc) => {
    const output = fn.EPDF_SaveDocumentToOwnedBuffer(doc, 0, sizePtr);
    if (output) fn.EPDF_FreeBuffer(output);
    return Boolean(output);
  };
  const renders = (doc) => {
    const page = fn.FPDF_LoadPage(doc, 0);
    if (!page) return false;
    const bitmap = fn.FPDFBitmap_Create(100, 100, 1);
    fn.FPDFBitmap_FillRect(bitmap, 0, 0, 100, 100, 0xffffffff);
    fn.FPDF_RenderPageBitmap(bitmap, page, 0, 0, 100, 100, 0, 0);
    fn.FPDFBitmap_Destroy(bitmap);
    fn.FPDF_ClosePage(page);
    return true;
  };

  const plain = open('hello_world.pdf');
  // PDFium's: AES-128, user password `1234`. Its save draws an IV for every string and stream.
  const aes = open('encrypted.pdf', '1234');
  assert.ok(save(plain), 'a plain save with Web Crypto');
  assert.ok(save(aes), 'an AES save with Web Crypto');

  const webCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  try {
    assert.equal(save(plain), false, 'a plain save fails without Web Crypto');
    assert.equal(save(aes), false, 'an AES save fails without Web Crypto');
    assert.ok(renders(plain), 'the same document still renders');
    assert.ok(renders(open('hello_world.pdf')), 'another document opens and renders');
  } finally {
    Object.defineProperty(globalThis, 'crypto', webCrypto);
  }
  assert.ok(save(plain), 'a plain save once Web Crypto is back');
  assert.ok(save(aes), 'an AES save once Web Crypto is back');

  mem.free(sizePtr);
  for (const { doc, access } of opened) {
    fn.FPDF_CloseDocument(doc);
    access.close();
  }
  await rt.destroy();
});
