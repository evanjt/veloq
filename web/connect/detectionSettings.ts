// The detection pane's fields and writes. Pure, so a test drives them without
// a browser. The phone's three detection writes each take a whole record, so a
// changed field is sent with the others as the phone holds them, and a value
// the engine would refuse is caught here with the phone's own words.

import type { ParseKeys } from 'i18next';

import type { Methods } from './schema';

export type DetectionSettings = Methods['detection.settings']['result'];

export type Strictness = DetectionSettings['strictness'];
export type SectionConfig = DetectionSettings['sectionConfig'];

export type DetectionField = {
  key: keyof Strictness | keyof SectionConfig;
  label: ParseKeys;
  group: 'strictness' | 'sectionConfig';
  /** The value must be a whole number. */
  whole: boolean;
  /** The largest value the engine takes, when it has one. */
  max?: number;
  read: (settings: DetectionSettings) => number;
};

function strictField(key: keyof Strictness, label: ParseKeys, max?: number): DetectionField {
  return {
    key,
    label,
    group: 'strictness',
    whole: false,
    ...(max === undefined ? {} : { max }),
    read: (s) => s.strictness[key],
  };
}

function sectionField(key: keyof SectionConfig, label: ParseKeys, whole = false): DetectionField {
  return { key, label, group: 'sectionConfig', whole, read: (s) => s.sectionConfig[key] };
}

/** The two grouping numbers, then the five section parameters, in the phone's order. */
export const DETECTION_FIELDS: readonly DetectionField[] = [
  strictField('minMatchPct', 'connectPage.settings.detection.minMatchPct', 100),
  strictField('endpointThreshold', 'connectPage.settings.detection.endpointThreshold'),
  sectionField('proximityThreshold', 'connectPage.settings.detection.proximity'),
  sectionField('minSectionLength', 'connectPage.settings.detection.minLength'),
  sectionField('maxSectionLength', 'connectPage.settings.detection.maxLength'),
  sectionField('minActivities', 'connectPage.settings.detection.minActivities', true),
  sectionField('divergenceThreshold', 'connectPage.settings.detection.divergence'),
];

export type Write = {
  [M in 'detection.setEnabled' | 'detection.setStrictness' | 'detection.setSectionConfig']: {
    ok: true;
    method: M;
    params: Methods[M]['params'];
  };
}['detection.setEnabled' | 'detection.setStrictness' | 'detection.setSectionConfig'];

/** The write for the on and off switch. */
export function enabledWrite(enabled: boolean) {
  return { method: 'detection.setEnabled' as const, params: { enabled } };
}

/**
 * A typed value as the number the engine takes, or the key of the phone's words for one it
 * refuses. The pane and the detection lab both read a field through this.
 */
export function parseDetectionValue(
  field: DetectionField,
  raw: string
): { ok: true; value: number } | { ok: false; error: ParseKeys } {
  const text = raw.trim();
  const value = text === '' ? Number.NaN : Number(text);
  if (!Number.isFinite(value) || value <= 0) {
    return {
      ok: false,
      error: field.whole ? 'settings.sectionParamInvalidWhole' : 'settings.sectionParamInvalid',
    };
  }
  if (field.whole && !Number.isInteger(value)) {
    return { ok: false, error: 'settings.sectionParamInvalidWhole' };
  }
  if (field.max !== undefined && value > field.max) {
    return { ok: false, error: 'settings.groupingParamInvalidPercent' };
  }
  return { ok: true, value };
}

/** One record write and the fields it carries, with what each was typed as. */
export type FieldWrite = { write: Write; typed: Record<string, string> };

/**
 * The writes for every typed field, built on `base`, the newest record the phone is known to hold.
 * A field left at its held value is `unchanged`. The first value the engine would refuse comes back
 * as `error` with the field it belongs to. Fields of one record go as one write.
 */
export function detectionWrites(
  base: DetectionSettings,
  drafts: Record<string, string>
):
  | { ok: true; writes: FieldWrite[]; unchanged: string[] }
  | { ok: false; key: string; error: ParseKeys } {
  const strictness: Record<string, number> = { ...base.strictness };
  const sectionConfig: Record<string, number> = { ...base.sectionConfig };
  const groups = {
    strictness: { record: strictness, typed: {} as Record<string, string> },
    sectionConfig: { record: sectionConfig, typed: {} as Record<string, string> },
  };
  const unchanged: string[] = [];
  for (const field of DETECTION_FIELDS) {
    const raw = drafts[field.key];
    if (raw === undefined) continue;
    const parsed = parseDetectionValue(field, raw);
    if (!parsed.ok) return { ok: false, key: field.key, error: parsed.error };
    if (parsed.value === field.read(base)) {
      unchanged.push(field.key);
      continue;
    }
    groups[field.group].record[field.key] = parsed.value;
    groups[field.group].typed[field.key] = raw;
  }
  const writes: FieldWrite[] = [];
  if (Object.keys(groups.strictness.typed).length > 0) {
    writes.push({
      write: {
        ok: true,
        method: 'detection.setStrictness',
        params: strictness as Strictness,
      },
      typed: groups.strictness.typed,
    });
  }
  if (Object.keys(groups.sectionConfig.typed).length > 0) {
    writes.push({
      write: {
        ok: true,
        method: 'detection.setSectionConfig',
        params: sectionConfig as SectionConfig,
      },
      typed: groups.sectionConfig.typed,
    });
  }
  return { ok: true, writes, unchanged };
}
