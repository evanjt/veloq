// A saved workout and a new one are different drafts, so the builder starts over between them.

import type { PageProps } from './types';
import { WorkoutsPage } from './WorkoutsPage';

export function WorkoutBuilder(props: PageProps) {
  return <WorkoutsPage key={props.route.id ?? 'new'} {...props} />;
}
