// A menu button that names the page's current time window. Its menu lists the presets, then
// Custom, which opens a dialog with the date range field. A custom range applies once both days
// are chosen. The field's stylesheet starts loading with the menu, so the dialog opens styled.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePageActionsRegistered } from '../paletteActions';
import { periodLabel, PRESET_LABELS, PRESETS, type Period, type PresetId } from '../period';
import { useSheet } from '../sheets';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { DateRangePicker, type DayRange } from './DateRangePicker';
import { Menu } from './Menu';

export function PeriodPicker(props: {
  /** The current window; null is the page's default, which reads as all time. */
  value: Period | null;
  onChange: (value: Period) => void;
  /** Presets only this page offers, listed after the shared ones. */
  extras?: readonly PresetId[];
  /** The button's label, where the picker adds a range and does not name the window. */
  trigger?: string;
  /** Opens or closes the preset menu from outside; see `Menu`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState<DayRange>([null, null]);
  useSheet('datePicker');
  const ids: readonly PresetId[] = [
    ...PRESETS.filter((id) => id !== 'allTime'),
    ...(props.extras ?? []),
    'allTime',
  ];
  // Each preset is offered to the palette by name, so a period is chosen without the menu.
  usePageActionsRegistered(
    ids.map((id) => ({
      id: `period-${id}`,
      label: `${t('connectPage.period.label')}: ${t(PRESET_LABELS[id])}`,
      run: () => props.onChange({ kind: 'preset', id }),
    }))
  );
  const open = () => {
    setDraft(props.value?.kind === 'custom' ? [props.value.from, props.value.to] : [null, null]);
    setChoosing(true);
  };
  const [from, to] = draft;
  return (
    <>
      <Menu
        label={t('connectPage.period.label')}
        trigger={props.trigger ?? periodLabel(props.value, t, i18n.language)}
        {...(props.open === undefined ? {} : { open: props.open })}
        {...(props.onOpenChange === undefined ? {} : { onOpenChange: props.onOpenChange })}
        items={[
          ...ids.map((id) => ({
            id,
            label: t(PRESET_LABELS[id]),
            onSelect: () => props.onChange({ kind: 'preset', id }),
          })),
          { id: 'custom', label: t('connectPage.period.custom'), onSelect: open },
        ]}
      />
      <Dialog
        open={choosing}
        title={t('connectPage.period.custom')}
        onClose={() => setChoosing(false)}
        actions={
          <>
            <Button onClick={() => setChoosing(false)}>{t('connectPage.period.cancel')}</Button>
            <Button
              variant="primary"
              disabled={from === null || to === null}
              onClick={() => {
                if (from === null || to === null) return;
                props.onChange({
                  kind: 'custom',
                  ...(from <= to ? { from, to } : { from: to, to: from }),
                });
                setChoosing(false);
              }}
            >
              {t('connectPage.period.apply')}
            </Button>
          </>
        }
      >
        <DateRangePicker label={t('connectPage.period.label')} value={draft} onChange={setDraft} />
      </Dialog>
    </>
  );
}
