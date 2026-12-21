# Qualified status against DSS

Offline comparison on 2026-12-21 with DSS 6.5.2 and the default EmbedPDF validation time.
**The results differ.** DSS reported 5 `QESIG` results in 56 signatures and 13 passing
`QTSA` results in 64 timestamps. EmbedPDF gave no qualified labels. It returned 43
`not-qualified` and 12 `unknown` signatures, plus 46 `not-qualified` and 17 `unknown`
timestamps. It returned no qualification for the remaining signature and timestamp
in `Signature-P-HU_NET-2.pdf`.

- All five `QESIG` signatures now have permitted PDF revisions and unknown
  qualification. The three previously rejected changes were a copy of the page
  resources (DE SCI 4), an indirect ESIC declaration (HU MIC 3) and a catalog copy
  with an inserted timestamp field (`pades-ocsp-sign-cert.pdf`).
- DE SCI 4, HU MIC 3, HU POL 3 and the first signature in SK 6 lack an independent
  proof of time before their timestamp certificates expired. The German responder
  also lacks direct delegation from the signer's issuer. The Slovak token predates
  the listed service period. In `pades-ocsp-sign-cert.pdf` the signature is valid,
  but the last timestamp lacks a current revocation answer.
- In `Signature-P-HU_MIC-1.pdf`, DSS could not establish the signer's revocation status
  because the evidence issuer's certificate had expired. EmbedPDF lacks current
  revocation evidence for the timestamp authority that proves the signing time.
  Both answers are inconclusive for different reasons.
- The two `ADESEAL_QC` results in `Signature-P-HU_POL-7.pdf` are seals made with
  qualified certificates. EmbedPDF confirms the certificate use but finds no qualified
  device. A passing `QTSA` result describes the authority. EmbedPDF also requires
  revocation evidence for the token and the timestamps it relies on.

## Additional evidence

In a separate run, supplying the Microsec issuer CRL (`rootca2009.crl`, 2026-12-21)
qualified the signature in `pades-ocsp-sign-cert.pdf`. Saving that CRL in a new revision
and reopening the PDF gave the same result. The other four signatures remained unknown.

DSS qualified only that same signature when we limited timestamp anchors to their certificate
validity periods. The table below keeps the original DSS defaults and embedded evidence.

## Inputs and results

Paths are relative to [DSS's validation fixtures](https://github.com/esig/dss/tree/9f3af8f2ca672b8948e0a3ee8687e53adf9f5c33/dss-pades/src/test/resources/validation).
Counts group results by file. The timestamp ratio counts passing `QTSA` tokens over
all DSS tokens. A dash means there was no result to count. The EmbedPDF columns show
`problem` for each result. No PDFs, names from certificates or trusted lists are stored here.

| PDF                                                                       | DSS signature                     | EmbedPDF signature                | DSS timestamps | EmbedPDF timestamp                            |
| ------------------------------------------------------------------------- | --------------------------------- | --------------------------------- | -------------- | --------------------------------------------- |
| `PAdES-LTA.pdf`                                                           | `INDETERMINATE_ADESIG`            | `times-disagree`                  | 0/1            | `times-disagree`                              |
| `PAdESWithCrossCertificateOCSP.pdf`                                       | `INDETERMINATE_QESIG`             | `times-disagree`                  | 0/1            | `not-listed`                                  |
| `Signature-P-BG_BOR-1.pdf`                                                | `INDETERMINATE_ADESIG`            | `times-disagree`                  | 0/1            | `not-listed`                                  |
| `Signature-P-BG_BOR-2.pdf`                                                | `NA`                              | `not-listed`                      | 0/2            | 2 × `not-listed`                              |
| `Signature-P-DE_SCI-4.pdf`                                                | `QESIG`                           | `times-disagree`                  | 1/2            | 2 × `not-granted`                             |
| `Signature-P-FR_CS-5.pdf`                                                 | `NA`                              | `not-listed`                      | 0/3            | 3 × `not-listed`                              |
| `Signature-P-HU_MIC-1.pdf`                                                | `INDETERMINATE_QESIG`             | `revocation-not-checked`          | 1/1            | `revocation-not-checked`                      |
| `Signature-P-HU_MIC-3.pdf`                                                | `QESIG`                           | `times-disagree`                  | 0/2            | 2 × `not-granted`                             |
| `Signature-P-HU_NET-2.pdf`                                                | `NOT_ADES_QC_QSCD`                | —                                 | 1/1            | —                                             |
| `Signature-P-HU_POL-3.pdf`                                                | `QESIG`                           | `times-disagree`                  | 1/2            | 2 × `not-granted`                             |
| `Signature-P-HU_POL-7.pdf`                                                | 2 × `ADESEAL_QC`                  | 2 × `device-not-qualified`        | 4/4            | 4 × `revocation-not-checked`                  |
| `evidence-record/Signature-P-LT-ef971596-8f2e-407d-a413-aae9cb9b8e4a.pdf` | `INDETERMINATE_QESIG`             | `signature-invalid`               | 1/1            | `revocation-not-checked`                      |
| `Signature-P-SK-6.pdf`                                                    | `INDETERMINATE_ADESIG`, `QESIG`   | 2 × `times-disagree`              | 0/2            | 2 × `times-disagree`                          |
| `dss-PLAIN-ECDSA/TeleSec_PKS_eIDAS_QES_CA_1-baseline-b.pdf`               | `INDETERMINATE_QESIG`             | `not-listed`                      | —              | —                                             |
| `Test.signed_Certipost-2048-SHA512.extended-LTA.pdf`                      | `INDETERMINATE_ADESIG`            | `signature-invalid`               | 0/2            | 2 × `not-listed`                              |
| `belgian_pki_multiple_ocsps_lt.pdf`                                       | `INDETERMINATE_QESIG`             | `provider-name-differs`           | 0/1            | `times-disagree`                              |
| `doc-firmado-LT.pdf`                                                      | `NA`                              | `not-listed`                      | 0/1            | `not-listed`                                  |
| `dss-2058/dss-2058-LTA-test.pdf`                                          | `INDETERMINATE_QESIG`             | `signature-invalid`               | 0/2            | 2 × `not-listed`                              |
| `dss-2058/dss-2058-QC-LTA-test.pdf`                                       | `INDETERMINATE_ADESIG`, `NA`      | `not-listed`, `times-disagree`    | 0/2            | 2 × `times-disagree`                          |
| `lt-short.pdf`                                                            | 24 × `NA`                         | 24 × `not-listed`                 | 0/24           | 24 × `not-listed`                             |
| `pades-5-signatures-and-1-document-timestamp.pdf`                         | 3 × `NOT_ADES`, 2 × `NOT_ADES_QC` | 5 × `signature-invalid`           | 1/3            | `signature-not-checked`, 2 × `times-disagree` |
| `pades-lt-extended-dss.pdf`                                               | `INDETERMINATE_QESIG`, `NA`       | `not-listed`, `signature-invalid` | 1/2            | `not-listed`, `revocation-not-checked`        |
| `pades-ocsp-sign-cert.pdf`                                                | `QESIG`                           | `revocation-not-checked`          | 2/2            | `not-granted`, `times-disagree`               |
| `pdf-self-issued-ocsp.pdf`                                                | `NA`                              | `not-listed`                      | 0/2            | 2 × `not-listed`                              |
| `self-issued-qesig.pdf`                                                   | `INDETERMINATE_QESIG`             | `not-listed`                      | —              | —                                             |

## Repeat locally

1. Use the pinned PDFs and the same verified copies of the EU lists in both validators.
   The list of lists was sequence 399. National list sequences were
   `AT-76 BE-85 BG-66 CY-54 CZ-185 DE-163 DK-46 EE-76 EL-88 ES-191 FI-55 FR-185 HR-70 HU-101 IE-41 IT-226 LT-94 LU-67 LV-54 MT-56 NL-81 NO-91 PL-163 PT-122 RO-86 SE-63 SI-87 SK-148 UK-25`.
   A later run can differ as time and list contents change.
2. Load the verified list of lists and its national lists with DSS `TLValidationJob.offlineRefresh()`.
   Use the resulting `TrustedListsCertificateSource` with `CommonCertificateVerifier`,
   disable external AIA, OCSP and CRL sources and validate each PDF with the default
   policy and PDFBox. Read `SimpleReport.getSignatureQualification(id)` and
   `getSignatureTimestamps(id)`, counting each token ID once per PDF.
3. Open each PDF with the local WASM engine. Call `validateSignatures(doc, { trust })`
   with `euTrustedLists({ fetch })` reading the local XML files. Collect
   `qualification` and `timestamp.qualification`, including document timestamps.
   Match timestamp times within each file, preserving duplicates.
