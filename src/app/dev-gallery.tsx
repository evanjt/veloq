import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { Row, ScreenScrollView, SectionTitle, Txt } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { navigateTo } from '@/shared/app/navigation';
import { useTheme } from '@/shared/app';
import '@/composition/gallery';
import { GALLERY_ENTRIES, findVariant, galleryEnabled } from '@/shared/gallery';
import { AnnotationOverlay } from '@/shared/gallery/AnnotationOverlay';
import { annotationsFor, type Annotation } from '@/shared/gallery/annotations';
import { collectNodes } from '@/shared/gallery/collectNodes';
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
              onPress={() => navigateTo(`/dev-gallery?entry=${entry.id}&variant=${variant.name}`)}
            >
              <Txt>{variant.name}</Txt>
            </Row>
          ))}
        </View>
      ))}
    </ScreenScrollView>
  );
}

function GalleryVariantView({
  entryId,
  variantName,
  annotate,
}: {
  entryId: string;
  variantName: string;
  annotate: boolean;
}) {
  const theme = useTheme();
  const contentRef = useRef<React.ComponentRef<typeof View>>(null);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  useEffect(() => {
    if (!annotate) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      if (contentRef.current) {
        void collectNodes(contentRef.current as never).then((nodes) => {
          if (live) setAnnotations(nodes.flatMap(annotationsFor));
        });
      }
    }, 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [annotate, entryId, variantName]);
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
      <View
        ref={contentRef}
        collapsable={false}
        style={{ width: '100%', maxWidth: layout.maxContentWidth, alignItems: 'flex-start' }}
      >
        {found ? (
          found.entry.render(found.variant.props)
        ) : (
          <Txt>{`No variant ${entryId}/${variantName}`}</Txt>
        )}
        {annotations.length > 0 ? <AnnotationOverlay annotations={annotations} /> : null}
      </View>
    </View>
  );
}

function DevGalleryScreenContent() {
  const params = useLocalSearchParams<{
    entry?: string;
    variant?: string;
    capture?: string;
    annotate?: string;
    entries?: string | undefined;
  }>();
  if (!galleryEnabled(__DEV__)) return <Redirect href="/" />;
  if (params.capture === '1')
    return <CaptureRun annotate={params.annotate === '1'} entries={params.entries} />;
  if (params.entry && params.variant) {
    return (
      <GalleryVariantView
        entryId={params.entry}
        variantName={params.variant}
        annotate={params.annotate === '1'}
      />
    );
  }
  return <GalleryIndex />;
}

export default withScreenBoundary(DevGalleryScreenContent, 'DevGallery');
