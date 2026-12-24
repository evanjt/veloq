import { registerGalleryEntries } from '@/shared/gallery/registry';
import { FEATURE_GALLERY_ENTRIES } from './featureEntries';
import { SECTION_GALLERY_ENTRIES } from './sectionEntries';
import { SOURCES_GALLERY_ENTRIES } from './sourcesEntries';
import { STRENGTH_GALLERY_ENTRIES } from './strengthEntries';

/**
 * Adds the entries for feature components to the gallery. Importing this module registers them;
 * the shared registry holds the shared components' own entries and names no feature.
 */
registerGalleryEntries([
  ...FEATURE_GALLERY_ENTRIES,
  ...SECTION_GALLERY_ENTRIES,
  ...SOURCES_GALLERY_ENTRIES,
  ...STRENGTH_GALLERY_ENTRIES,
]);
