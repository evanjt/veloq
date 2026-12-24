import React, { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { goBack, navigateTo } from '@/shared/app/navigation';
import { layoutBlockPage, layoutOpensPages } from '@/shared/app/layoutBlockLabels';
import { resetScreenLayout, saveScreenLayout } from '@/shared/app/layoutSheet';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useDiscardGuard } from '@/shared/app/useDiscardGuard';
import {
  BlockListEditor,
  Button,
  SheetActions,
  SheetHeader,
  type BlockListChoice,
} from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { spacing } from '@/theme';

/**
 * The editor of a screen's blocks: which show and in what order. Done stores the arrangement
 * through the engine and answers the caller, Cancel leaves the layout as it was, and Reset to
 * default stores nothing, so the screen returns to the engine's default.
 */
function EditLayoutSheetContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/edit-layout'>();
  const [draft, setDraft] = useState<BlockListChoice[] | null>(null);
  // Done and Reset store and then leave. The hold comes off first, because leaving is a go-back.
  const [stored, setStored] = useState(false);
  useDiscardGuard(draft !== null && !stored);
  useEffect(() => {
    if (stored) resolve(true);
  }, [stored, resolve]);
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
    if (draft && !runSettingCommand(() => saveScreenLayout(input.screen, draft))) return;
    setStored(true);
  };
  const reset = () => {
    if (!runSettingCommand(() => resetScreenLayout(input.screen))) return;
    setStored(true);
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
    <SheetScrollView testID="edit-layout-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={input.title} {...actions} />
      <BlockListEditor
        testID="edit-layout"
        items={items}
        onChange={setDraft}
        reorder={input.reorder ?? true}
        onOpen={
          layoutOpensPages(input.screen)
            ? (id) => {
                const page = layoutBlockPage(input.screen, id);
                if (page) navigateTo(page);
              }
            : undefined
        }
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
  reset: { marginTop: spacing.md, alignSelf: 'flex-start' },
});

export default withScreenBoundary(EditLayoutSheetContent, 'EditLayout');
