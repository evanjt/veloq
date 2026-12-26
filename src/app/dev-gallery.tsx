import React from 'react';
import '@/composition/gallery';
import { DevGalleryScreen } from '@/features/settings/screens/DevGalleryScreen';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <DevGalleryScreen />;
export default withScreenBoundary(Content, 'DevGallery');
