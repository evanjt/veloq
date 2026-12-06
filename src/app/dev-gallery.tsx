import React from 'react';
import { View } from 'react-native';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { Row, ScreenScrollView, SectionTitle, Txt } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { navigateTo } from '@/shared/app/navigation';
import { useTheme } from '@/shared/app';
import { GALLERY_ENTRIES, findVariant, galleryEnabled } from '@/shared/gallery';
import { CaptureRun } from '@/shared/gallery/CaptureRun';
import { layout, spacing } from '@/theme';

function GalleryIndex() {
  return (
    <ScreenScrollView>
      {GALLERY_ENTRIES.map((entry) => (
        <View key={entry.id}>
          <SectionTitle level="group">{entry.title}</SectionTitle>
          {entry.variants.map((variant) => (
            <Row
              key={variant.name}
              behaviour="navigate"
              accessibilityLabel={`${entry.title} ${variant.name}`}
              onPress={() =>
                navigateTo(`/dev-gallery?entry=${entry.id}&variant=${variant.name}` as never)
              }
            >
              <Txt>{variant.name}</Txt>
            </Row>
          ))}
        </View>
      ))}
    </ScreenScrollView>
  );
}

function GalleryVariantView({ entryId, variantName }: { entryId: string; variantName: string }) {
  const theme = useTheme();
  const found = findVariant(entryId, variantName);
  return (
    <View
      testID="gallery-stage"
      style={{
        flex: 1,
        backgroundColor: theme.colors.background,
        alignItems: 'center',
        padding: spacing.md,
      }}
    >
      <View style={{ width: '100%', maxWidth: layout.maxContentWidth, alignItems: 'flex-start' }}>
        {found ? (
          found.entry.render(found.variant.props)
        ) : (
          <Txt>{`No variant ${entryId}/${variantName}`}</Txt>
        )}
      </View>
    </View>
  );
}

function DevGalleryScreenContent() {
  const params = useLocalSearchParams<{ entry?: string; variant?: string; capture?: string }>();
  if (!galleryEnabled(__DEV__)) return <Redirect href="/" />;
  if (params.capture === '1') return <CaptureRun />;
  if (params.entry && params.variant) {
    return <GalleryVariantView entryId={params.entry} variantName={params.variant} />;
  }
  return <GalleryIndex />;
}

export default withScreenBoundary(DevGalleryScreenContent, 'DevGallery');
