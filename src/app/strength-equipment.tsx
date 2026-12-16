import React, { useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { FfiBarKind, FfiFixedKind, settings, type FfiEquipmentSetup } from 'veloqrs';

import { useMetricSystem, useTheme } from '@/shared/app';
import { useDiscardGuard } from '@/shared/app/useDiscardGuard';
import { engineErrorMessage, engineErrorTag } from '@/shared/native/engineError';
import { shareFile } from '@/shared/native/shareFile';
import { isPickerCopy } from '@/shared/storage/cacheFiles';
import {
  EmptyState,
  Row,
  RowDivider,
  ScreenSafeAreaView,
  SectionTitle,
  Stack,
  TextField,
} from '@/shared/ui';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { informShareFailed } from '@/shared/ui/shareFailure';
import { Button, ToggleButtonRow } from '@/shared/ui/Button';
import { StepperControl, stepValue, type StepperScale } from '@/shared/ui/Stepper';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { SettingsCard, SettingsScreen, settingsStyles } from '@/features/settings';
import { EngineReadPlaceholder } from '@/shared/app/EngineUnavailableState';
import { useEngineRead, useEngineReadState } from '@/shared/native/useEngineSubscription';
import { weightFromDisplay, weightSymbol, displayWeightValue } from '@/shared/format/weight';
import { formatDecimalTrimmed } from '@/shared/format/number';
import { parseDecimalInput } from '@/shared/format/decimalInput';
import { colors, darkColors, spacing, typography } from '@/theme';

type Group = 'bars' | 'plates' | 'fixed';

/** The fields every piece of equipment carries. Weight is held in kilograms. */
interface Piece {
  weightKg: number;
  count: number;
}

const EMPTY_SETUP: FfiEquipmentSetup = { bars: [], plates: [], fixed: [] };

/** One press of a weight stepper, in the athlete's unit. */
const WEIGHT_STEPS: Record<Group, { metric: number; imperial: number }> = {
  bars: { metric: 0.5, imperial: 1 },
  plates: { metric: 0.25, imperial: 0.25 },
  fixed: { metric: 0.5, imperial: 1 },
};
const MAX_WEIGHT_KG = 500;
const MAX_COUNT = 99;
const COUNT_SCALE: StepperScale = { perStored: 1, step: 1 };

/** The weight a new row starts at, in the athlete's unit. */
const NEW_WEIGHT = { metric: 5, imperial: 10 };

const sizeOf = (setup: FfiEquipmentSetup) =>
  setup.bars.length + setup.plates.length + setup.fixed.length;

function StrengthEquipmentScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const palette = isDark ? darkColors : colors;
  const unitSystem = isMetric ? 'metric' : 'imperial';

  const readState = useEngineReadState();
  const readSettings = useEngineRead(['settings']);
  const stored = useMemo(
    () => readSettings(() => settings.getEquipmentSetup()) ?? EMPTY_SETUP,
    [readSettings]
  );
  // The athlete's unit and how many of it one kilogram is, both the engine's.
  const { unit, perKg } = useMemo(
    () =>
      readSettings(() => ({
        unit: weightSymbol(isMetric),
        perKg: displayWeightValue(1, isMetric),
      })),
    [isMetric, readSettings]
  );

  // The edit draft, null until the athlete changes something.
  const [draft, setDraft] = useState<FfiEquipmentSetup | null>(null);
  const [typed, setTyped] = useState<{ field: string; text: string } | null>(null);
  const [notSaved, setNotSaved] = useState(false);
  const shareAnchor = useRef<ViewInstance>(null);

  useDiscardGuard(draft !== null);

  const setup = draft ?? stored;
  const typedWeight = typed ? parseDecimalInput(typed.text) : null;
  const typedRefused = typed !== null && !(typedWeight !== null && typedWeight > 0);

  const change = (next: FfiEquipmentSetup) => {
    setNotSaved(false);
    setDraft(next);
  };

  const replace = (next: FfiEquipmentSetup) => {
    try {
      settings.replaceEquipmentSetup(next);
    } catch (e) {
      console.warn('[StrengthEquipment] The setup was not saved:', e);
      setNotSaved(true);
      return;
    }
    setNotSaved(false);
    setTyped(null);
    setDraft(null);
  };

  const confirmClear = () => {
    confirmAction({
      title: t('strength.equipment.clearTitle'),
      message: t('strength.equipment.clearMessage'),
      confirmLabel: t('strength.equipment.clear'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => replace(EMPTY_SETUP),
    });
  };

  const update = <G extends Group>(
    group: G,
    index: number,
    patch: Partial<FfiEquipmentSetup[G][number]>
  ) => {
    change({
      ...setup,
      [group]: setup[group].map((piece, i) => (i === index ? { ...piece, ...patch } : piece)),
    });
  };

  const remove = (group: Group, index: number) => {
    setTyped(null);
    change({ ...setup, [group]: setup[group].filter((_, i) => i !== index) });
  };

  const add = (group: Group) => {
    const weightKg = weightFromDisplay(NEW_WEIGHT[unitSystem], isMetric);
    if (group === 'bars') {
      const bar = { kind: FfiBarKind.DumbbellHandle, weightKg, count: 1 };
      change({ ...setup, bars: [...setup.bars, bar] });
    } else if (group === 'plates') {
      change({ ...setup, plates: [...setup.plates, { weightKg, count: 2 }] });
    } else {
      const piece = { kind: FfiFixedKind.Dumbbell, weightKg, count: 2 };
      change({ ...setup, fixed: [...setup.fixed, piece] });
    }
  };

  const pieceRows = (group: Group, index: number, name: string, piece: Piece) => {
    const id = `equipment-${group.replace(/s$/, '')}-${index}`;
    const weightLabel = t('strength.equipment.weight', { unit });
    const countLabel = t('strength.equipment.count');
    const weightName = `${name}, ${weightLabel}`;
    const countName = `${name}, ${countLabel}`;
    const step = WEIGHT_STEPS[group][unitSystem];
    const bounds = { min: step / perKg, max: MAX_WEIGHT_KG, scale: { perStored: perKg, step } };
    const shown = formatDecimalTrimmed(piece.weightKg * perKg, 2);
    const stepWeight = (direction: 1 | -1) => {
      setTyped(null);
      update(group, index, { weightKg: stepValue(piece.weightKg, direction, bounds) });
    };
    const stepCount = (direction: 1 | -1) => {
      const bound = { min: 1, max: MAX_COUNT, scale: COUNT_SCALE };
      update(group, index, { count: stepValue(piece.count, direction, bound) });
    };
    const typeWeight = (text: string) => {
      setTyped({ field: id, text });
      const value = parseDecimalInput(text);
      if (value !== null && value > 0) {
        update(group, index, { weightKg: weightFromDisplay(value, isMetric) });
      }
    };

    return (
      <>
        <Row inset="none">
          <Text style={[styles.rowLabel, { color: palette.textPrimary }]}>{weightLabel}</Text>
          <StepperControl
            compact
            testID={`${id}-weight`}
            accessibilityLabel={weightName}
            decrementLabel={t('strength.recorder.decrease', { what: weightName })}
            incrementLabel={t('strength.recorder.increase', { what: weightName })}
            reading={`${shown} ${unit}`}
            onStep={stepWeight}
            onReadingPress={() => setTyped({ field: id, text: shown })}
            atMin={piece.weightKg <= bounds.min}
            atMax={piece.weightKg >= bounds.max}
          />
        </Row>
        {typed?.field === id ? (
          <TextField
            testID={`${id}-weight-input`}
            label={weightName}
            hideLabel
            unit={unit}
            value={typed.text}
            onChangeText={typeWeight}
            keyboardType="decimal-pad"
            autoFocus
            selectTextOnFocus
            error={typedRefused ? t('strength.equipment.invalidWeight') : null}
          />
        ) : null}
        <Row inset="none">
          <Text style={[styles.rowLabel, { color: palette.textPrimary }]}>{countLabel}</Text>
          <StepperControl
            compact
            testID={`${id}-count`}
            accessibilityLabel={countName}
            decrementLabel={t('strength.recorder.decrease', { what: countName })}
            incrementLabel={t('strength.recorder.increase', { what: countName })}
            reading={String(piece.count)}
            onStep={stepCount}
            atMin={piece.count <= 1}
            atMax={piece.count >= MAX_COUNT}
          />
        </Row>
        <Button
          testID={`${id}-remove`}
          variant="ghost"
          size="sm"
          label={t('common.remove')}
          accessibilityLabel={t('strength.equipment.remove', { item: name })}
          onPress={() => remove(group, index)}
        />
      </>
    );
  };

  const barKinds = [
    { value: String(FfiBarKind.DumbbellHandle), label: t('strength.equipment.barHandle') },
    { value: String(FfiBarKind.Barbell), label: t('strength.equipment.barbell') },
    { value: String(FfiBarKind.EzBar), label: t('strength.equipment.ezBar') },
  ];
  const fixedKinds = [
    { value: String(FfiFixedKind.Dumbbell), label: t('strength.equipment.dumbbell') },
    { value: String(FfiFixedKind.Kettlebell), label: t('strength.equipment.kettlebell') },
  ];
  const labelOf = (options: { value: string; label: string }[], kind: number) =>
    options.find((o) => o.value === String(kind))?.label ?? '';

  const share = async () => {
    try {
      await shareFile({
        content: settings.equipmentSetupJson(),
        name: 'veloq-equipment',
        kind: 'json',
        anchor: shareAnchor,
      });
    } catch (e) {
      console.warn('[StrengthEquipment] The setup was not shared:', e);
      informShareFailed(e, t);
    }
  };

  /** The pieces a setup holds, a line each, in the athlete's unit. */
  const describe = (read: FfiEquipmentSetup) => {
    const line = (name: string, piece: Piece) =>
      `${name}: ${formatDecimalTrimmed(piece.weightKg * perKg, 2)} ${unit} × ${piece.count}`;
    return [
      ...read.bars.map((bar) => line(labelOf(barKinds, bar.kind), bar)),
      ...read.plates.map((plate) => line(t('strength.equipment.plate'), plate)),
      ...read.fixed.map((piece) => line(labelOf(fixedKinds, piece.kind), piece)),
    ].join('\n');
  };

  /** Read a chosen setup file through the engine, and replace the setup once confirmed. */
  const importFile = async () => {
    let pickedCopy: string | null = null;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        // Some file providers type a JSON file as plain text or bytes.
        type: ['application/json', 'text/plain', 'application/octet-stream'],
        copyToCacheDirectory: true,
      });
      const asset = result.canceled ? undefined : result.assets[0];
      if (!asset) return;
      if (isPickerCopy(asset.uri)) pickedCopy = asset.uri;
      const read = settings.parseEquipmentSetupJson(await FileSystem.readAsStringAsync(asset.uri));
      confirmAction({
        title: t('strength.equipment.importTitle'),
        message: describe(read) || t('strength.equipment.importEmpty'),
        confirmLabel: t('strength.equipment.importConfirm'),
        cancelLabel: t('common.cancel'),
        destructive: sizeOf(stored) > 0,
        onConfirm: () => replace(read),
      });
    } catch (e) {
      console.warn('[StrengthEquipment] The file was not read:', e);
      inform({
        title: t('strength.equipment.importFailed'),
        message: engineErrorTag(e)
          ? engineErrorMessage(e)
          : t('strength.equipment.importUnreadable'),
      });
    } finally {
      if (pickedCopy) {
        await FileSystem.deleteAsync(pickedCopy, { idempotent: true }).catch(() => {});
      }
    }
  };

  const importButton = (
    <Button
      testID="equipment-import"
      variant="secondary"
      label={t('strength.equipment.import')}
      onPress={importFile}
    />
  );

  const kindRow = (
    testID: string,
    options: { value: string; label: string }[],
    kind: number,
    onChange: (kind: number) => void
  ) => (
    <ToggleButtonRow
      layout="hug"
      testID={testID}
      options={options.map((o) => ({ ...o, testID: `${testID}-${o.value}` }))}
      value={String(kind)}
      onValueChange={(value) => onChange(Number(value))}
    />
  );

  const group = (
    key: Group,
    title: string,
    addLabel: string,
    addId: string,
    hint: string | null,
    rows: React.ReactNode[]
  ) => (
    <>
      <SectionTitle level="group" style={settingsStyles.groupLabel} testID={`equipment-${key}`}>
        {title}
      </SectionTitle>
      <SettingsCard padding="md">
        <Stack gap="sm">
          {hint ? (
            <Text style={[styles.hint, { color: palette.textSecondary }]}>{hint}</Text>
          ) : null}
          {rows.map((row, index) => (
            <View key={index} style={styles.piece}>
              {row}
              <RowDivider inset="none" />
            </View>
          ))}
          <Button
            testID={addId}
            variant="secondary"
            size="sm"
            label={addLabel}
            onPress={() => add(key)}
          />
        </Stack>
      </SettingsCard>
    </>
  );

  const editing = draft !== null || sizeOf(stored) > 0;
  const notSavedLine = notSaved ? (
    <Text
      testID="equipment-not-saved"
      accessibilityRole="alert"
      style={[styles.hint, { color: palette.errorText }]}
    >
      {t('strength.equipment.notSaved')}
    </Text>
  ) : null;

  return (
    <ScreenSafeAreaView testID="strength-equipment-screen">
      <SettingsScreen>
        {readState !== 'ready' ? (
          <EngineReadPlaceholder state={readState} />
        ) : !editing ? (
          <>
            <EmptyState
              icon="dumbbell"
              title={t('strength.equipment.emptyTitle')}
              description={t('strength.equipment.emptyHint')}
              actionLabel={t('strength.equipment.add')}
              actionTestID="equipment-add"
              onAction={() => change(stored)}
            />
            <View style={styles.actions}>
              {notSavedLine}
              {importButton}
            </View>
          </>
        ) : (
          <>
            {group(
              'bars',
              t('strength.equipment.bars'),
              t('strength.equipment.addBar'),
              'equipment-add-bar',
              null,
              setup.bars.map((bar, i) => (
                <>
                  {kindRow(`equipment-bar-${i}-kind`, barKinds, bar.kind, (kind) =>
                    update('bars', i, { kind })
                  )}
                  {pieceRows('bars', i, labelOf(barKinds, bar.kind), bar)}
                </>
              ))
            )}
            {group(
              'plates',
              t('strength.equipment.plates'),
              t('strength.equipment.addPlate'),
              'equipment-add-plate',
              t('strength.equipment.plateHint'),
              setup.plates.map((plate, i) =>
                pieceRows('plates', i, `${t('strength.equipment.plate')} ${i + 1}`, plate)
              )
            )}
            {group(
              'fixed',
              t('strength.equipment.fixed'),
              t('strength.equipment.addFixed'),
              'equipment-add-fixed',
              t('strength.equipment.fixedHint'),
              setup.fixed.map((piece, i) => (
                <>
                  {kindRow(`equipment-fixed-${i}-kind`, fixedKinds, piece.kind, (kind) =>
                    update('fixed', i, { kind })
                  )}
                  {pieceRows('fixed', i, labelOf(fixedKinds, piece.kind), piece)}
                </>
              ))
            )}
            <View style={styles.actions}>
              {notSavedLine}
              {draft !== null ? (
                <Button
                  testID="equipment-save"
                  label={t('common.save')}
                  disabled={typedRefused}
                  onPress={() => replace(draft)}
                />
              ) : null}
              {draft === null && sizeOf(stored) > 0 ? (
                <Button
                  ref={shareAnchor}
                  testID="equipment-share"
                  variant="secondary"
                  label={t('strength.equipment.share')}
                  onPress={share}
                />
              ) : null}
              {importButton}
              {sizeOf(stored) > 0 ? (
                <Button
                  testID="equipment-clear"
                  variant="destructive"
                  label={t('strength.equipment.clear')}
                  onPress={confirmClear}
                />
              ) : null}
            </View>
          </>
        )}
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  rowLabel: { ...typography.body, flex: 1 },
  hint: { ...typography.caption },
  piece: { gap: spacing.xs },
  actions: { gap: spacing.sm, paddingHorizontal: spacing.md },
});

export default withScreenBoundary(StrengthEquipmentScreenContent, 'StrengthEquipment');
