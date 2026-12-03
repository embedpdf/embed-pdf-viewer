---
'@embedpdf/engine-runtime': patch
---

A signature's or a document timestamp's digest no longer lets anyone confirm a guess at the document. Every save of a signing candidate writes 16 new bytes from the system's secure random source as the second half of the file's `/ID`, encrypted files included, so two candidates of the same document with the same inputs and signing time have different digests. Before, an encrypted file kept its old second half, so two such candidates of an RC4 file were the same bytes, and a plain file's new bytes came from a generator with a 32-bit seed. Every other save draws its new `/ID` bytes from the same source.

In WebAssembly, a save where the host has no `crypto.getRandomValues` now fails, returning nothing, instead of aborting the runtime with the save half done. Every browser (pages on http and workers included), Node 19 and later, and the edge runtimes have it.
