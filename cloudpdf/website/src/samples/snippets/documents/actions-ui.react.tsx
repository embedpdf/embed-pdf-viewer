import { useState } from 'react';
import { Viewer } from '@embedpdf/react/runtime';
import { engine, plugins } from './pdf';
import { MessageDialog } from './message-dialog';

export function Reader() {
  const [messages, setMessages] = useState<string[]>([]);
  return (
    <>
      <Viewer
        engine={engine}
        plugins={plugins}
        alert={(message) => setMessages((waiting) => [...waiting, message])}
      >
        {/* your pages */}
      </Viewer>
      {messages.length > 0 && (
        <MessageDialog
          message={messages[0]}
          onClose={() => setMessages((waiting) => waiting.slice(1))}
        />
      )}
    </>
  );
}
