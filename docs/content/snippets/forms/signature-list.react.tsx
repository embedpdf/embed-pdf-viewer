import { useSignatureState } from '@embedpdf/react/signature';

export function SignatureList() {
  const { signatures, validationFailed, verdictsPending } = useSignatureState();

  return (
    <ul>
      {signatures.map((sig) => (
        <li key={sig.fieldName}>
          {sig.fieldName}:{' '}
          {validationFailed
            ? 'Validation failed'
            : verdictsPending
              ? 'Checking…'
              : sig.verdict?.invalidationPredicted
                ? 'Invalid on save'
                : (sig.verdict?.shownSummary ?? 'Checking…')}
        </li>
      ))}
    </ul>
  );
}
