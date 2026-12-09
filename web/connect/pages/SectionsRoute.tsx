// The sections list, or one section: the address says which.

import { SectionDetailPage } from './SectionDetailPage';
import { SectionsPage } from './SectionsPage';
import type { PageProps } from './types';

export function SectionsRoute(props: PageProps) {
  return props.route.screen === 'section' ? (
    <SectionDetailPage key={props.route.id} route={props.route} />
  ) : (
    <SectionsPage route={props.route} />
  );
}
