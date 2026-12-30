'use client';
// A static import, as an app writes it. Next builds a client component for the server too, so
// the engine's Node entry, which loads the native package, is part of this build.
import { useEffect, useRef } from 'react';
import { runProbe } from '@embedpdf/bundler-probe';

export default function Page() {
  const ref = useRef(null);
  useEffect(() => {
    runProbe(ref.current);
  }, []);
  return (
    <pre id="probe" ref={ref}>
      running…
    </pre>
  );
}
