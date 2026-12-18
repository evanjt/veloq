// Draws the page on view. While the page's script is on its way the page that was on view stays
// drawn, and a placeholder takes its place only when the script is slow. A script that failed to
// load, after the loader's one fresh fetch, is shown as a page that is out of date. A page that
// throws while drawing is shown as failed inside the frame, until another page is opened.

import { Component, Suspense, type ComponentType, type ReactNode } from 'react';

import { ChunkLoadError } from '../pages/chunk';
import type { PageProps } from '../pages/types';
import { FailedPagePane, ReloadPane } from './StatePanes';

type BoundaryProps = { resetKey: unknown; children: ReactNode };

class FailureBoundary extends Component<BoundaryProps, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  // Only a failure already on view is cleared, so the page that just threw is not drawn again.
  override componentDidUpdate(before: BoundaryProps, was: { error: unknown }) {
    if (was.error === null || was.error instanceof ChunkLoadError) return;
    if (before.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    const reload = () => location.reload();
    if (error instanceof ChunkLoadError) return <ReloadPane onReload={reload} />;
    return <FailedPagePane onReload={reload} />;
  }
}

export function PageBoundary(props: {
  Page: ComponentType<PageProps>;
  pageProps: PageProps;
  /** What the first open shows while the first page's script is fetched. */
  fallback: ReactNode;
}) {
  const { Page, pageProps, fallback } = props;
  return (
    <FailureBoundary resetKey={pageProps.route}>
      <Suspense fallback={fallback}>
        <Page {...pageProps} />
      </Suspense>
    </FailureBoundary>
  );
}
