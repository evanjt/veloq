import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';

import { goBack } from '@/shared/app/navigation';
import type { LayoutSheetInput } from '@/shared/app/layoutSheet';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import {
  BlockListEditor,
  Button,
  SheetActions,
  SheetHeader,
  type BlockListChoice,
} from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';

/**
 * The editor of a screen's blocks: which show and in what order. Done stores the arrangement
 * through the engine and answers the caller, Cancel leaves the layout as it was, and Reset to
 * default stores nothing, so the screen returns to the engine's default.
 */
function EditLayoutSheetContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<LayoutSheetInput, true>();
  const [draft, setDraft] = useState<BlockListChoice[] | null>(null);
  if (!input) return null;

  const current: BlockListChoice[] = draft ?? input.blocks.map(({ id, shown }) => ({ id, shown }));
  const anchored = new Set(input.blocks.filter((b) => b.anchor).map((b) => b.id));
  const items = current.map(({ id, shown }) => ({
    id,
    shown,
    anchor: anchored.has(id),
    label: input.labels[id] ?? id,
  }));

  const save = () => {
    if (draft) settings.setScreenLayout(input.screen, draft);
    resolve(true);
  };
  const reset = () => {
    settings.resetScreenLayout(input.screen);
    resolve(true);
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'edit-layout-cancel',
    confirm: {
      label: t('common.done'),
      onPress: save,
      testID: 'edit-layout-save',
    },
  };

  return (
    <SheetScrollView
      testID="edit-layout-sheet"
      contentContainerStyle={styles.body}
      footer={<SheetActions {...actions} />}
    >
      <SheetHeader title={input.title} {...actions} />
      <BlockListEditor
        testID="edit-layout"
        items={items}
        onChange={setDraft}
        reorder={input.reorder ?? true}
      />
      <Button
        testID="edit-layout-reset"
        label={t('layout.reset')}
        variant="ghost"
        onPress={reset}
        style={styles.reset}
      />
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding },
  reset: { marginTop: spacing.md, alignSelf: 'flex-start' },
});

export default withScreenBoundary(EditLayoutSheetContent, 'EditLayout');
