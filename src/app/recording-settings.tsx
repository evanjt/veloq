import React from 'react';
import { RecordingSettingsScreen } from '@/features/recording/screens/RecordingSettingsScreen';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <RecordingSettingsScreen />;
export default withScreenBoundary(Content, 'RecordingSettings');
