import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { ImageFormat, makeImageFromView } from '@shopify/react-native-skia';
import { useTheme } from '@/shared/app';
import { useThemePreferenceStore } from '@/shared/app/ThemeProvider';
import { changeLanguage, i18n, type SupportedLocale } from '@/i18n';
import { Txt } from '@/shared/ui';
import { TextScaleOverride } from '@/shared/ui/TextScaleOverride';
import { layout, spacing } from '@/theme';
import { AnnotationOverlay } from './AnnotationOverlay';
import { annotationsFor, type Annotation } from './annotations';
import {
  annotatedFileName,
  captureMatrix,
  selectEntries,
  isAnnotatedCell,
  type CaptureCell,
} from './captureMatrix';
import { collectNodes } from './collectNodes';
import { GALLERY_ENTRIES, findVariant } from './registry';

/** One manifest record: a cell and what became of it. */
interface ManifestRecord {
  file: string;
  /** The annotated twin, present when the run annotated this cell. */
  annotatedFile?: string;
  id: string;
  variant: string;
  theme: string;
  scale: number;
  locale: string;
  source: string;
  width?: number;
  height?: number;
  error?: string;
}

interface Manifest {
  run: string;
  done: boolean;
  records: ManifestRecord[];
}

const FRAMES_AFTER_LAYOUT = 2;

/** The longest a cell waits for its layout before it is snapshotted as it stands. */
const LAYOUT_WAIT_MS = 1500;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function settle(): Promise<void> {
  for (let i = 0; i < FRAMES_AFTER_LAYOUT; i += 1) await nextFrame();
}

/** An all-transparent image is what a GL surface that did not snapshot comes back as. */
function isBlank(pixels: Uint8Array | Float32Array | null): boolean {
  if (!pixels) return true;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 0) return false;
  return true;
}

function runName(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * Walks the capture matrix inside the app: each cell is drawn through the live
 * theme and language, snapshotted from its wrapping view, and written as a PNG
 * under the document directory beside a manifest that gains a record per cell
 * and is marked done last.
 */
export function CaptureRun({
  annotate = false,
  entries,
}: {
  annotate?: boolean;
  /** The entry ids to draw, comma-separated; every entry when absent. */
  entries?: string | undefined;
}) {
  const theme = useTheme();
  const stageRef = useRef<React.ComponentRef<typeof View>>(null);
  const [cell, setCell] = useState<CaptureCell | null>(null);
  const [status, setStatus] = useState('starting');
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const cellReady = useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;
    const previousPreference = useThemePreferenceStore.getState().preference;
    const previousLanguage = i18n.language;

    async function run() {
      const name = runName();
      const dir = `${FileSystem.documentDirectory}gallery/${name}/`;
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      const manifest: Manifest = { run: name, done: false, records: [] };
      const writeManifest = () =>
        FileSystem.writeAsStringAsync(`${dir}manifest.json`, JSON.stringify(manifest));
      await writeManifest();

      const cells = captureMatrix(selectEntries(GALLERY_ENTRIES, entries?.split(',')));
      for (const [n, c] of cells.entries()) {
        if (cancelled) break;
        const record: ManifestRecord = {
          file: c.file,
          id: c.id,
          variant: c.variant,
          theme: c.theme,
          scale: c.scale,
          locale: c.locale,
          source: c.source,
        };
        try {
          useThemePreferenceStore.getState().setPreference(c.theme);
          await changeLanguage(c.locale as SupportedLocale);
          // A cell drawn at the size of the one before it fires no layout, so the wait is bounded.
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, LAYOUT_WAIT_MS);
            cellReady.current = () => {
              clearTimeout(timer);
              resolve();
            };
            setCell(c);
          });
          await settle();
          const image = await makeImageFromView(stageRef as unknown as React.RefObject<null>);
          if (!image) throw new Error('snapshot returned no image');
          if (isBlank(image.readPixels())) throw new Error('snapshot is blank');
          record.width = image.width();
          record.height = image.height();
          await FileSystem.writeAsStringAsync(
            `${dir}${c.file}`,
            image.encodeToBase64(ImageFormat.PNG),
            { encoding: FileSystem.EncodingType.Base64 }
          );
          if (annotate && isAnnotatedCell(c)) {
            const nodes = await collectNodes(stageRef.current as never);
            setAnnotations(nodes.flatMap(annotationsFor));
            await settle();
            const overlaid = await makeImageFromView(stageRef as unknown as React.RefObject<null>);
            setAnnotations([]);
            if (!overlaid) throw new Error('annotated snapshot returned no image');
            record.annotatedFile = annotatedFileName(c.file);
            await FileSystem.writeAsStringAsync(
              `${dir}${record.annotatedFile}`,
              overlaid.encodeToBase64(ImageFormat.PNG),
              { encoding: FileSystem.EncodingType.Base64 }
            );
          }
        } catch (e) {
          record.error = e instanceof Error ? e.message : String(e);
        }
        manifest.records.push(record);
        await writeManifest();
        setStatus(`${n + 1}/${cells.length}`);
      }
      manifest.done = !cancelled;
      await writeManifest();
      setStatus(cancelled ? 'stopped' : `done ${dir}`);
    }

    run()
      .catch((e) => setStatus(`failed: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        useThemePreferenceStore.getState().setPreference(previousPreference);
        void changeLanguage(previousLanguage as SupportedLocale);
      });
    return () => {
      cancelled = true;
    };
  }, [annotate, entries]);

  const found = cell ? findVariant(cell.id, cell.variant) : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Txt testID="gallery-capture-status">{status}</Txt>
      <View
        ref={stageRef}
        collapsable={false}
        testID="gallery-capture-stage"
        onLayout={() => cellReady.current?.()}
        style={{
          alignSelf: 'flex-start',
          backgroundColor: theme.colors.background,
          padding: spacing.md,
          maxWidth: layout.maxContentWidth,
        }}
      >
        <TextScaleOverride scale={cell?.scale ?? 1}>
          {found ? found.entry.render(found.variant.props) : null}
        </TextScaleOverride>
        {annotations.length > 0 ? <AnnotationOverlay annotations={annotations} /> : null}
      </View>
    </View>
  );
}
