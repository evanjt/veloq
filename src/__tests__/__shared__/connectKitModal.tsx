// The component kit's modal, drawn in place for the connect page's react-test-renderer suites. A
// suite that confirms a write through a dialog mocks the kit with this, because the kit's modal
// portals into a document and locks the page's scroll, which the node environment has neither
// of. `connectKitOverlays.dom.test.tsx` covers the real modal under jsdom.

import type { ReactNode } from 'react';

export function withInlineModal(): Record<string, unknown> {
  function InlineModal(props: { opened: boolean; title: string; children: ReactNode }) {
    return props.opened ? (
      <section role="dialog" aria-label={props.title}>
        <h2>{props.title}</h2>
        {props.children}
      </section>
    ) : null;
  }
  return { ...jest.requireActual('@mantine/core'), Modal: InlineModal };
}
