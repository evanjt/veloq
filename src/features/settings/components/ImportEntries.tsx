/**
 * The entries a scanned import holds under one filter, as a virtualised list grouped by the month
 * of the ride's local start, newest first, undated entries under a last header. The engine's page
 * read gives the list its length and its month counts with the first page, so the scroll bar is
 * true before every page has loaded; later pages are read as rows scroll into the window and kept
 * by their offset. Every row and header has one height, so the list can jump to a month.
 */

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, useWindowDimensions, View } from 'react-native';
import { FitText, PressTarget } from '@/shared/ui';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  FfiImportAddition,
  FfiImportClass,
  FfiImportFilterKind,
  type FfiImportCalendarMonth,
  type FfiImportEntriesPage,
  type FfiImportFilter,
  type FfiImportListedEntry,
  type FfiImportReason,
  type FfiImportRide,
} from 'veloqrs';

import { SportIcon } from '@/shared/activity/SportIcon';
import {
  formatDistance,
  formatDuration,
  formatEpochDayUtcWithYear,
  formatMonthYear,
} from '@/shared/format/format';
import { formatDecimal } from '@/shared/format/number';
import { useMetricSystem } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { readImportEntriesPage } from '@/shared/native/collectionImport';
import { importReasonText } from '../lib/importReasons';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';

/** The entries one page read returns. */
const ENTRY_PAGE = 200;

/** The default height of a row and header, so an offset is an index times this. */
const ITEM_HEIGHT = spacing.xxl + spacing.md;

/**
 * The height every row and header takes at a system text scale. Both lines of a row grow with
 * the athlete's size, so the row grows rather than clipping the text.
 */
function entryItemHeight(fontScale: number): number {
  const twoLines = (typography.bodyBold.lineHeight + typography.bodySmall.lineHeight) * fontScale;
  return Math.max(ITEM_HEIGHT, Math.ceil(twoLines + 2 * spacing.xs));
}

/** The lists whose rows set the file's ride beside the held ride or rides it matches. */
function isPairFilter(filter: EntryFilter): boolean {
  return filter === 'enhances' || filter === 'held' || filter === 'possibleDuplicates';
}

const ADD_KEYS = {
  [FfiImportAddition.Original]: { id: 'original', label: 'importEntries.addsOriginal' },
  [FfiImportAddition.Track]: { id: 'track', label: 'importEntries.addsTrack' },
  [FfiImportAddition.Series]: { id: 'series', label: 'importEntries.addsSeries' },
} as const;

/** The lists a count on the import preview opens. */
export type EntryFilter = 'new' | 'possibleDuplicates' | 'enhances' | 'held' | 'refused';

interface ImportEntriesProps {
  isDark: boolean;
  runId: number;
  filter: EntryFilter;
  /** The year whose first month the list opens at. */
  year?: number | undefined;
  /** The refusal reason a `refused` list is narrowed to. */
  reason?: FfiImportReason | undefined;
  /** The class of refusal a `refused` list holds. */
  refusalKind?: FfiImportClass | undefined;
}

type Item =
  | { type: 'month'; key: string; month: FfiImportCalendarMonth }
  | { type: 'undated'; key: string; count: number }
  | { type: 'row'; key: string; offset: number };

function refusedKind(kind: FfiImportClass | undefined): FfiImportFilterKind {
  if (kind === FfiImportClass.Unsupported) return FfiImportFilterKind.Unsupported;
  if (kind === FfiImportClass.Unreadable) return FfiImportFilterKind.Unreadable;
  return FfiImportFilterKind.NotActivity;
}

const FILTER_KINDS = {
  new: FfiImportFilterKind.New,
  possibleDuplicates: FfiImportFilterKind.PossibleDuplicates,
  enhances: FfiImportFilterKind.Enhances,
  held: FfiImportFilterKind.Held,
} as const;

function filterKind(filter: EntryFilter, refusalKind: FfiImportClass | undefined) {
  return filter === 'refused' ? refusedKind(refusalKind) : FILTER_KINDS[filter];
}

/** The list's rows and headers in order, placing the engine's months and then the undated. */
function itemsOf(page: FfiImportEntriesPage | undefined): Item[] {
  if (!page) return [];
  const items: Item[] = [];
  let offset = 0;
  for (const month of page.months) {
    items.push({ type: 'month', key: `m${month.year}-${month.month}`, month });
    for (let i = 0; i < month.count; i += 1) {
      items.push({ type: 'row', key: `r${offset}`, offset });
      offset += 1;
    }
  }
  if (page.undated > 0) {
    items.push({ type: 'undated', key: 'undated', count: page.undated });
    for (let i = 0; i < page.undated; i += 1) {
      items.push({ type: 'row', key: `r${offset}`, offset });
      offset += 1;
    }
  }
  // A filter with no months or undated count still lists the entries it holds, in one run.
  while (offset < page.count) {
    items.push({ type: 'row', key: `r${offset}`, offset });
    offset += 1;
  }
  return items;
}

function isRefusal(kind: FfiImportClass): boolean {
  return (
    kind === FfiImportClass.NotActivity ||
    kind === FfiImportClass.Unsupported ||
    kind === FfiImportClass.Unreadable
  );
}

export function ImportEntries({
  isDark,
  runId,
  filter,
  year,
  reason,
  refusalKind,
}: ImportEntriesProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const itemHeight = entryItemHeight(useWindowDimensions().fontScale);
  const engineFilter = useMemo<FfiImportFilter>(
    () => ({
      kind: filterKind(filter, refusalKind),
      ...(reason !== undefined && { reason }),
    }),
    [filter, refusalKind, reason]
  );

  const [first] = useState(() => readImportEntriesPage(runId, engineFilter, 0, ENTRY_PAGE));
  const [pages, setPages] = useState<ReadonlyMap<number, FfiImportListedEntry[]>>(
    () => new Map(first ? [[0, first.entries]] : [])
  );
  const requested = useRef(new Set([0]));
  const items = useMemo(() => itemsOf(first), [first]);

  const need = useCallback(
    (offset: number) => {
      const start = Math.floor(offset / ENTRY_PAGE) * ENTRY_PAGE;
      if (requested.current.has(start)) return;
      requested.current.add(start);
      const page = readImportEntriesPage(runId, engineFilter, start, ENTRY_PAGE);
      setPages((held) => new Map(held).set(start, page?.entries ?? []));
    },
    [runId, engineFilter]
  );

  const initialIndex = useMemo(() => {
    if (year === undefined) return undefined;
    const at = items.findIndex((item) => item.type === 'month' && item.month.year === year);
    return at > 0 ? at : undefined;
  }, [items, year]);

  const text = isDark ? styles.textLight : undefined;
  const secondary = isDark ? styles.textSecondaryDark : styles.textSecondary;
  const paired = isPairFilter(filter);

  const renderItem = useCallback(
    ({ item }: { item: Item }) => {
      if (item.type === 'month') {
        const when = new Date(item.month.year, item.month.month - 1, 1);
        return (
          <View
            testID={`import-entries-month-${item.month.year}-${item.month.month}`}
            style={[styles.header, { height: itemHeight }]}
          >
            <Text style={[styles.headerTitle, text]}>{formatMonthYear(when)}</Text>
            <Text style={[styles.headerCount, secondary]}>
              {formatDecimal(item.month.count, 0)}
            </Text>
          </View>
        );
      }
      if (item.type === 'undated') {
        return (
          <View testID="import-entries-undated" style={[styles.header, { height: itemHeight }]}>
            <Text style={[styles.headerTitle, text]}>{t('importEntries.undated')}</Text>
            <Text style={[styles.headerCount, secondary]}>{formatDecimal(item.count, 0)}</Text>
          </View>
        );
      }
      const start = Math.floor(item.offset / ENTRY_PAGE) * ENTRY_PAGE;
      const entry = pages.get(start)?.[item.offset - start];
      return (
        <EntryRow
          offset={item.offset}
          entry={entry}
          isDark={isDark}
          isMetric={isMetric}
          need={need}
          paired={paired}
          duplicates={filter === 'possibleDuplicates'}
          height={itemHeight}
        />
      );
    },
    [t, text, secondary, isDark, isMetric, need, pages, paired, filter, itemHeight]
  );

  if (!first) {
    return (
      <Text testID="import-entries-missing" style={[styles.empty, secondary]}>
        {t('importEntries.missing')}
      </Text>
    );
  }
  if (items.length === 0) {
    return (
      <Text testID="import-entries-empty" style={[styles.empty, secondary]}>
        {t('importEntries.empty')}
      </Text>
    );
  }

  return (
    <FlatList
      testID="import-entries-list"
      data={items}
      renderItem={renderItem}
      keyExtractor={(item) => item.key}
      {...(!paired && {
        getItemLayout: (_: unknown, index: number) => ({
          length: itemHeight,
          offset: itemHeight * index,
          index,
        }),
      })}
      {...(!paired && initialIndex !== undefined && { initialScrollIndex: initialIndex })}
      extraData={pages}
      initialNumToRender={20}
      maxToRenderPerBatch={20}
      windowSize={7}
    />
  );
}

/** A ride's distance and duration as one line, the parts it has. */
function lengthText(distance: number | undefined, elapsed: number | undefined, isMetric: boolean) {
  return [
    distance === undefined ? undefined : formatDistance(distance, isMetric),
    elapsed === undefined ? undefined : formatDuration(elapsed),
  ]
    .filter((part) => part !== undefined)
    .join(' · ');
}

interface EntryRowProps {
  offset: number;
  entry: FfiImportListedEntry | undefined;
  isDark: boolean;
  isMetric: boolean;
  need: (offset: number) => void;
  paired: boolean;
  /** The list of possible duplicates, whose pairs name the stored ride above the rivals. */
  duplicates: boolean;
  /** The row's height at the system text size, shared with its header and the list's offsets. */
  height: number;
}

/** One entry: the ride's date, sport and length, or a refused file's name and reason. */
const EntryRow = memo(function EntryRow({
  offset,
  entry,
  isDark,
  isMetric,
  need,
  paired,
  duplicates,
  height,
}: EntryRowProps) {
  const { t } = useTranslation();
  useEffect(() => {
    if (!entry) need(offset);
  }, [entry, offset, need]);
  const text = isDark ? styles.textLight : undefined;
  const secondary = isDark ? styles.textSecondaryDark : styles.textSecondary;
  const iconColour = isDark ? darkColors.textSecondary : colors.textSecondary;

  if (!entry)
    return <View testID={`import-entries-pending-${offset}`} style={[styles.row, { height }]} />;

  if (isRefusal(entry.kind)) {
    return (
      <View testID={`import-entries-row-${offset}`} style={[styles.row, { height }]}>
        <View style={styles.rowBody}>
          <FitText testID={`import-entries-row-title-${offset}`} style={[styles.rowTitle, text]}>
            {entry.name}
          </FitText>
          <FitText
            testID={`import-entries-row-name-${offset}`}
            style={[styles.rowDetail, secondary]}
          >
            {entry.reason === undefined ? '' : importReasonText(t, entry.reason)}
          </FitText>
        </View>
      </View>
    );
  }

  const when =
    entry.startLocal === undefined ? undefined : formatEpochDayUtcWithYear(entry.startLocal);
  const length = lengthText(entry.distance, entry.elapsed, isMetric);
  const file = (
    <View style={styles.fileSide}>
      {entry.sport ? (
        <SportIcon type={entry.sport} size={iconSize.md} color={iconColour} />
      ) : (
        <View style={styles.iconSlot} />
      )}
      <View style={styles.rowBody}>
        <FitText testID={`import-entries-row-title-${offset}`} style={[styles.rowTitle, text]}>
          {[when, entry.sport && sportName(t, entry.sport)].filter(Boolean).join(' · ')}
        </FitText>
        <FitText testID={`import-entries-row-name-${offset}`} style={[styles.rowDetail, secondary]}>
          {entry.name}
        </FitText>
      </View>
      <Text testID={`import-entries-row-length-${offset}`} style={[styles.rowLength, secondary]}>
        {length}
      </Text>
    </View>
  );

  if (!paired) {
    return (
      <View testID={`import-entries-row-${offset}`} style={[styles.row, { height }]}>
        {file}
      </View>
    );
  }

  if (duplicates) {
    return (
      <View testID={`import-entries-row-${offset}`} style={styles.pairRow}>
        {entry.matched ? (
          <PairSide
            testID={`import-entries-matched-${offset}`}
            ride={entry.matched}
            isDark={isDark}
            isMetric={isMetric}
            label={undefined}
          />
        ) : (
          file
        )}
        {entry.rivals.map((ride) => (
          <PairSide
            key={ride.id}
            testID={`import-entries-rival-${offset}-${ride.id}`}
            ride={ride}
            isDark={isDark}
            isMetric={isMetric}
            label={t('importEntries.couldBe')}
          />
        ))}
      </View>
    );
  }

  return (
    <View testID={`import-entries-row-${offset}`} style={styles.pairRow}>
      {file}
      {entry.matched ? (
        <PairSide
          testID={`import-entries-matched-${offset}`}
          ride={entry.matched}
          isDark={isDark}
          isMetric={isMetric}
          label={undefined}
        />
      ) : null}
      {!entry.matched
        ? entry.rivals.map((ride) => (
            <PairSide
              key={ride.id}
              testID={`import-entries-rival-${offset}-${ride.id}`}
              ride={ride}
              isDark={isDark}
              isMetric={isMetric}
              label={t('importEntries.couldBe')}
            />
          ))
        : null}
      {entry.matched ? (
        <View style={styles.chips}>
          {entry.kind === FfiImportClass.Held || entry.adds.length === 0 ? (
            <Text testID={`import-entries-nothing-new-${offset}`} style={[styles.chip, secondary]}>
              {t('importEntries.nothingNew')}
            </Text>
          ) : (
            entry.adds.map((addition) => (
              <Text
                key={ADD_KEYS[addition].id}
                testID={`import-entries-add-${offset}-${ADD_KEYS[addition].id}`}
                style={[styles.chip, secondary]}
              >
                {t(ADD_KEYS[addition].label)}
              </Text>
            ))
          )}
        </View>
      ) : null}
    </View>
  );
});

/** A sport's name in the athlete's language, the raw code when no translation is held. */
function sportName(t: TFunction, sport: string): string {
  return t(`activityTypes.${sport}` as never, sport) as string;
}

interface PairSideProps {
  testID: string;
  ride: FfiImportRide;
  isDark: boolean;
  isMetric: boolean;
  label: string | undefined;
}

/** A held ride beside the file's, or the stored ride above its rivals: its name, date, sport and length, pressed to open its activity. */
function PairSide({ testID, ride, isDark, isMetric, label }: PairSideProps) {
  const { t } = useTranslation();
  const text = isDark ? styles.textLight : undefined;
  const secondary = isDark ? styles.textSecondaryDark : styles.textSecondary;
  const when = ride.start === undefined ? undefined : formatEpochDayUtcWithYear(ride.start);
  return (
    <PressTarget
      testID={testID}
      accessibilityRole="button"
      onPress={() => navigateTo(`/activity/${ride.id}`)}
      style={styles.heldSide}
    >
      {label ? <Text style={[styles.rowDetail, secondary]}>{label}</Text> : null}
      <FitText style={[styles.rowTitle, text]}>{ride.name}</FitText>
      <FitText style={[styles.rowDetail, secondary]}>
        {[
          when,
          ride.sport && sportName(t, ride.sport),
          lengthText(ride.distance, ride.elapsed, isMetric),
        ]
          .filter(Boolean)
          .join(' · ')}
      </FitText>
    </PressTarget>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  headerTitle: { ...typography.bodyBold },
  headerCount: { ...typography.bodySmall },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  pairRow: {
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  fileSide: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  heldSide: { paddingLeft: iconSize.md + spacing.sm, minHeight: layout.minTapTarget },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingLeft: iconSize.md + spacing.sm,
  },
  chip: { ...typography.bodySmall },
  iconSlot: { width: iconSize.md, height: iconSize.md },
  rowBody: { flex: 1 },
  rowTitle: { ...typography.bodyBold },
  rowDetail: { ...typography.bodySmall },
  rowLength: { ...typography.bodySmall },
  empty: { ...typography.body, padding: spacing.md },
  textLight: { color: colors.textOnFill },
  textSecondary: { color: colors.textSecondary },
  textSecondaryDark: { color: darkColors.textSecondary },
});
