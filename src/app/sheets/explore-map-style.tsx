import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { ExploreMapStyleChoices } from '@/features/settings';

/** The Explore Map's style, a sheet route the Explore map row of the map overrides screen opens. */
function ExploreMapStyleSheetContent() {
  return <ExploreMapStyleChoices />;
}

export default withScreenBoundary(ExploreMapStyleSheetContent, 'Explore map style');
