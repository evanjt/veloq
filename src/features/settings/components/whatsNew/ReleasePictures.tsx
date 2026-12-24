import React from 'react';
import type { IconName } from '@/shared/ui/Icon';
import { TourRowsPicture } from './TourRowsPicture';

/** A picture of one feature: its icon and the title the slide carries. */
function picture(titleKey: string, icon: IconName) {
  return function ReleasePicture() {
    return <TourRowsPicture rows={[{ icon, labelKey: titleKey }]} testID="tour-release-picture" />;
  };
}

export const SourcesPicture = picture('whatsNew.v050.sourcesTitle', 'database-plus-outline');
export const GarminSignInPicture = picture('whatsNew.v050.garminSignInTitle', 'watch-variant');
export const StrengthPicture = picture('whatsNew.v050.strengthTitle', 'arm-flex-outline');
export const LibraryPicture = picture('whatsNew.v050.libraryTitle', 'database-export-outline');
export const LinkedBrowserPicture = picture(
  'whatsNew.v050.linkedBrowserTitle',
  'monitor-cellphone'
);
export const PointSheetPicture = picture('whatsNew.v050.pointSheetTitle', 'gesture-tap');
export const CoursePicture = picture('whatsNew.v050.courseTitle', 'map-marker-path');
export const BackupKeyPicture = picture('whatsNew.v050.backupKeyTitle', 'key-variant');
