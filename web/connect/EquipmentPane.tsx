// The equipment pane: the bars, plates and fixed weights the athlete owns, in
// their weight unit. Save sends the whole setup as one `strength.setEquipment`,
// and a setup file the phone shared is sent as it is for the phone to read.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';

import {
  draftOf,
  equipmentOf,
  NO_EQUIPMENT,
  type BarKind,
  type EquipmentDraft,
  type EquipmentError,
  type FixedKind,
} from './equipmentSettings';
import type { Route } from './router';
import { ReadNotice } from './shell/StatePanes';
import { Alert, Button, FilePicker, Select, Skeleton, TextField, WriteReason } from './ui';
import { useLeaveGuard } from './useLeaveGuard';
import { useRead } from './useRead';
import { useSavedWrite } from './useSavedWrite';

type Group = keyof EquipmentDraft;

const BAR_KINDS: readonly { value: BarKind; label: ParseKeys }[] = [
  { value: 'dumbbellHandle', label: 'strength.equipment.barHandle' },
  { value: 'barbell', label: 'strength.equipment.barbell' },
  { value: 'ezBar', label: 'strength.equipment.ezBar' },
];

const FIXED_KINDS: readonly { value: FixedKind; label: ParseKeys }[] = [
  { value: 'dumbbell', label: 'strength.equipment.dumbbell' },
  { value: 'kettlebell', label: 'strength.equipment.kettlebell' },
];

const GROUPS: readonly {
  group: Group;
  title: ParseKeys;
  add: ParseKeys;
  hint: ParseKeys | null;
  kinds: readonly { value: string; label: ParseKeys }[] | null;
  blank: object;
}[] = [
  {
    group: 'bars',
    title: 'strength.equipment.bars',
    add: 'strength.equipment.addBar',
    hint: null,
    kinds: BAR_KINDS,
    blank: { kind: 'dumbbellHandle', weight: '', count: '1' },
  },
  {
    group: 'plates',
    title: 'strength.equipment.plates',
    add: 'strength.equipment.addPlate',
    hint: 'strength.equipment.plateHint',
    kinds: null,
    blank: { weight: '', count: '2' },
  },
  {
    group: 'fixed',
    title: 'strength.equipment.fixed',
    add: 'strength.equipment.addFixed',
    hint: 'strength.equipment.fixedHint',
    kinds: FIXED_KINDS,
    blank: { kind: 'dumbbell', weight: '', count: '2' },
  },
];

const ERROR_KEYS: Readonly<Record<EquipmentError, ParseKeys>> = {
  weight: 'strength.equipment.invalidWeight',
  count: 'connectPage.settings.equipment.invalidCount',
};

type Row = { kind?: string; weight: string; count: string };

export function EquipmentPane({ route }: { route: Route }) {
  const { t } = useTranslation();
  const read = useRead('strength.equipment', {} as never);
  const { save, refusal, clearRefusal, blocked } = useSavedWrite(['strength.equipment']);
  const why = blocked ? t(blocked) : undefined;
  // The fields as typed, null until the athlete changes something.
  const [draft, setDraft] = useState<EquipmentDraft | null>(null);
  const [invalid, setInvalid] = useState<EquipmentError | null>(null);
  const held = read.data;

  useLeaveGuard(
    route,
    draft !== null,
    t('connectPage.settings.equipment.leaveUnsaved'),
    (from, to) => to.screen !== from.screen || to.id !== from.id
  );

  if (read.error && !held)
    return (
      <ReadNotice error={read.error} subject={t('strength.equipment.title')} onRetry={read.retry} />
    );
  if (!held) return <Skeleton lines={6} label={t('connectPage.read.loading')} />;

  const stored = held.setup ?? NO_EQUIPMENT;
  const shown = draft ?? draftOf(stored);
  const unit = held.weightSymbol;

  const change = (group: Group, rows: Row[]) => {
    setInvalid(null);
    clearRefusal();
    setDraft({ ...shown, [group]: rows } as EquipmentDraft);
  };

  const send = async (params: object) => {
    const taken = await save(
      { method: 'strength.setEquipment', params },
      { previous: { method: 'strength.setEquipment', params: stored } }
    );
    if (taken) setDraft(null);
  };

  const submit = () => {
    if (!draft) return;
    const made = equipmentOf(draft);
    if (!made.ok) {
      clearRefusal();
      setInvalid(made.error);
      return;
    }
    setInvalid(null);
    void send(made.setup);
  };

  const importFile = async (file: File) => {
    setInvalid(null);
    await send({ document: await file.text() });
  };

  return (
    <form
      id="equipment-pane"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="note">{t('strength.equipment.emptyHint')}</p>
      <WriteReason reason={why} />
      {GROUPS.map(({ group, title, add, hint, kinds, blank }) => {
        const rows: Row[] = shown[group];
        const patch = (at: number, fields: Partial<Row>) =>
          change(
            group,
            rows.map((row, i) => (i === at ? { ...row, ...fields } : row))
          );
        return (
          <fieldset key={group} id={`equipment-${group}`}>
            <legend>{t(title)}</legend>
            {hint ? <p className="note">{t(hint)}</p> : null}
            {rows.length > 0 ? (
              <table className="settings-table">
                <tbody>
                  {rows.map((row, at) => {
                    const id = `equipment-${group}-${at}`;
                    const name = `${t(title)} ${at + 1}`;
                    return (
                      <tr key={at}>
                        {kinds ? (
                          <td>
                            <Select
                              id={`${id}-kind`}
                              label={name}
                              hideLabel
                              disabled={blocked !== null}
                              value={row.kind ?? ''}
                              options={kinds.map((k) => ({ value: k.value, label: t(k.label) }))}
                              onChange={(kind) => patch(at, { kind })}
                            />
                          </td>
                        ) : null}
                        <td>
                          <TextField
                            id={`${id}-weight`}
                            label={`${name}, ${t('strength.equipment.weight', { unit })}`}
                            hideLabel
                            width="figure"
                            unit={unit}
                            inputMode="decimal"
                            disabled={blocked !== null}
                            value={row.weight}
                            onChange={(weight) => patch(at, { weight })}
                          />
                        </td>
                        <td>
                          <TextField
                            id={`${id}-count`}
                            label={`${name}, ${t('strength.equipment.count')}`}
                            hideLabel
                            width="figure"
                            inputMode="numeric"
                            disabled={blocked !== null}
                            value={row.count}
                            onChange={(count) => patch(at, { count })}
                          />
                        </td>
                        <td>
                          <Button
                            id={`${id}-remove`}
                            size="sm"
                            variant="ghost"
                            aria-label={t('strength.equipment.remove', { item: name })}
                            disabledReason={why}
                            onClick={() =>
                              change(
                                group,
                                rows.filter((_, i) => i !== at)
                              )
                            }
                          >
                            {t('common.remove')}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
            <Button
              id={`equipment-add-${group}`}
              size="sm"
              disabledReason={why}
              onClick={() => change(group, [...rows, blank as Row])}
            >
              {t(add)}
            </Button>
          </fieldset>
        );
      })}
      {invalid || refusal ? (
        <Alert tone="error" id="equipment-notice">
          {invalid ? t(ERROR_KEYS[invalid]) : refusal}
        </Alert>
      ) : null}
      <Button
        id="equipment-save"
        variant="primary"
        disabledReason={why}
        {...(draft ? {} : { disabled: true })}
        onClick={submit}
      >
        {t('common.save')}
      </Button>
      <FilePicker
        id="equipment-import"
        label={t('connectPage.settings.equipment.importFile')}
        accept=".json,application/json"
        disabled={blocked !== null}
        onPick={(file) => void importFile(file)}
      />
    </form>
  );
}
