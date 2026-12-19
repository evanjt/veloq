// Mock split: react-i18next is the real instance and @/shared/app also carries useMetricSystem
/**
 * Scenario: every route the root stack presents as a sheet is opened with input it accepts.
 *
 * Expected behaviour: each sheet has exactly one heading, drawn by the shared title row in the one
 * sheet-title style. On iOS a sheet that chooses or edits something leads its title row with the
 * shared Cancel, a sheet that only shows something trails it with a close, the shared icon button
 * with a translated label, and a sheet that ends on its own dismiss action carries neither. On
 * Android the title row carries no control, left aligned, since drag, the scrim and back dismiss
 * the sheet. A sheet whose body scrolls hands Android's sheet a nested scrolling body, so a drag
 * down scrolls the body back to its top before it moves the sheet.
 */
import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { SCREEN_SHEETS } from '@/shared/app/screenHeaders';
import { openSheet, type SheetRoute } from '@/shared/app/sheetRequest';
import { IconButton } from '@/shared/ui/IconButton';
import { SheetHeader } from '@/shared/ui/SheetHeader';
import { TextField } from '@/shared/ui/TextField';
import { SegmentedSwitch } from '@/shared/ui/SegmentedSwitch';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { i18n, initialiseI18n } from '@/i18n';
import { colors, darkColors, typography } from '@/theme';
import { sheetScrollHandsOff } from '@/__tests__/__shared__/sheetScrollPlacement';

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => {},
  useIsFocused: () => true,
  Stack: { Screen: () => null },
}));
jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  return stub.withOverrides({
    strength: {
      ...stub.strength,
      readStrengthDocument: () => ({ kind: 'refused', refusal: { reason: 'unreadable' } }),
    },
  });
});
jest.mock('@/features/recording/hooks/useLiveStrengthSession', () => ({
  useLiveStrengthSession: () => ({
    session: {
      weightUnit: 0,
      exercises: [
        {
          displayName: 'Bench Press',
          weighted: true,
          timed: false,
          sets: [{ reps: 8, weightKg: 40, displayWeight: 40, warmUp: false, done: false }],
        },
      ],
    },
    edit: () => ({}),
  }),
}));
jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ isOnline: true }),
}));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('@/shared/app', () => ({
  useAthlete: () => ({ data: undefined }),
  useTheme: () => ({ isDark: false, colors: jest.requireActual('@/theme').colors }),
  useMetricSystem: () => true,
}));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({ getSetting: () => null, setSetting: () => {}, subscribe: () => () => {} }),
}));
jest.mock('@/features/routes/hooks/useEngine', () => ({
  useGroupSummaries: () => ({ totalCount: 0, summaries: [] }),
}));
jest.mock('@/features/routes/hooks/useMergeSections', () => ({
  useMergeSections: () => ({ merge: jest.fn(), previewDropped: () => [] }),
}));
jest.mock('@/features/insights/components/content/InsightDetailContent', () => ({
  InsightDetailContent: () => null,
}));
jest.mock('@/features/settings/components/SyncRangePanel', () => ({ SyncRangePanel: () => null }));
jest.mock('@/shared/storage/platformRecord', () => ({ platformRecordUri: () => null }));
jest.mock('@/features/settings/lib/autobackup/webdavConfig', () => ({
  getWebdavConfig: () => ({ url: 'https://example.invalid/backups' }),
  initWebdavConfig: async () => {},
}));
jest.mock('@/features/settings/lib/autobackup/backends', () => ({
  webdavBackend: { isAvailable: async () => true, listBackups: async () => [] },
}));
jest.mock('@/features/settings/hooks/useBackup', () => ({
  useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
}));
jest.mock('@/features/settings/components/WebdavConfigForm', () => ({
  WebdavConfigForm: () => null,
}));

const SECTION = (id: string, name: string, visitCount: number) => ({
  id,
  name,
  sportTypes: ['Ride'],
  visitCount,
  distanceMeters: 600,
});

/**
 * How a sheet is left on iOS: the shared Cancel for a sheet that chooses or edits something, the
 * close for one that only shows something, or its own last action.
 */
type Dismiss = 'cancel' | 'close' | 'own';

/**
 * Each sheet route, the input it is opened with, and how it is left. A route that reads a plain
 * route param rather than a request carries it in `params`.
 */
const SHEETS: Record<
  string,
  {
    load: () => React.ComponentType;
    input?: unknown;
    params?: Record<string, string>;
    /** The testID a sheet that reads before it draws shows once it has. */
    ready?: string;
    dismiss: Dismiss;
  }
> = {
  'sheets/activity-type': {
    load: () => require('@/app/sheets/activity-type').default,
    input: { selectedType: 'Ride', mode: 'review' },
    dismiss: 'cancel',
  },
  'sheets/activity-edit': {
    load: () => require('@/app/sheets/activity-edit').default,
    input: {
      activityId: 'a1',
      edits: {
        edited: { name: 'Lake loop' },
        source: { name: 'Morning Ride', sport: 'Ride', rpe: 4 },
      },
    },
    dismiss: 'cancel',
  },
  'sheets/activity-labels': {
    load: () => require('@/app/sheets/activity-labels').default,
    input: { activityId: 'a1', labels: ['gravel'] },
    dismiss: 'cancel',
  },
  'sheets/insight': {
    load: () => require('@/app/sheets/insight').default,
    input: {
      id: 'climb',
      title: 'Hill repeat',
      subtitle: 'Three visits',
      category: 'section_changed',
      priority: 1,
      icon: 'history',
      iconTone: 'info',
      timestamp: 0,
      isNew: false,
    },
    dismiss: 'close',
  },
  'sheets/tile-cache-budget': {
    load: () => require('@/app/sheets/tile-cache-budget').default,
    input: { budgetMb: 100 },
    dismiss: 'cancel',
  },
  'sheets/param-editor': {
    load: () => require('@/app/sheets/param-editor').default,
    input: {
      kind: 'param',
      key: 'minSectionLength',
      label: 'Shortest section',
      initial: '150',
      unit: null,
    },
    dismiss: 'cancel',
  },
  'sheets/rename': {
    load: () => require('@/app/sheets/rename').default,
    input: { label: 'Section name', initial: 'Old climb', save: async () => ({ saved: true }) },
    dismiss: 'cancel',
  },
  'sheets/strength-set': {
    load: () => require('@/app/sheets/strength-set').default,
    input: { exercise: 0, set: 0, field: 'reps' },
    dismiss: 'cancel',
  },
  'sheets/strength-import': {
    load: () => require('@/app/sheets/strength-import').default,
    input: { fileName: 'Press.csv', data: new ArrayBuffer(0) },
    dismiss: 'cancel',
  },
  'sheets/threshold-editor': {
    load: () => require('@/app/sheets/threshold-editor').default,
    input: {
      label: 'FTP',
      unit: 'W',
      initial: '240',
      initialDay: '2026-01-01',
      hint: 'From your sport settings',
      keyboardType: 'decimal-pad',
      save: async () => ({ saved: true }),
    },
    dismiss: 'cancel',
  },
  'sheets/recovery-key': {
    load: () => require('@/app/sheets/recovery-key').default,
    input: { attempt: async () => true },
    dismiss: 'cancel',
  },
  'sheets/day-activities': {
    load: () => require('@/app/sheets/day-activities').default,
    input: { activities: [{ id: 'a1', name: 'Morning spin', type: 'Ride', load: 40 }] },
    dismiss: 'cancel',
  },
  'sheets/smoothing': {
    load: () => require('@/app/sheets/smoothing').default,
    input: { window: 7 },
    dismiss: 'cancel',
  },
  'sheets/stat-detail': {
    load: () => require('@/app/sheets/stat-detail').default,
    input: { title: 'Cadence', value: '88', icon: 'speedometer' },
    dismiss: 'close',
  },
  'sheets/chart-data': {
    load: () => require('@/app/sheets/chart-data').default,
    input: { title: 'Kiln output', columns: ['Day', 'Output (W)'], rows: [] },
    dismiss: 'close',
  },
  'sheets/crash-log': {
    load: () => require('@/app/sheets/crash-log').default,
    ready: 'crash-log-sheet',
    dismiss: 'close',
  },
  'sheets/strength-pairs-info': {
    load: () => require('@/app/sheets/strength-pairs-info').default,
    dismiss: 'close',
  },
  'sheets/field-picker': {
    load: () => require('@/app/sheets/field-picker').default,
    input: { selectedField: null },
    dismiss: 'cancel',
  },
  'sheets/route-overlay': {
    load: () => require('@/app/sheets/route-overlay').default,
    input: { activityType: 'Ride', selectedRouteId: null },
    dismiss: 'cancel',
  },
  'sheets/merge-confirm': {
    load: () => require('@/app/sheets/merge-confirm').default,
    input: {
      primary: SECTION('a', 'North loop', 5),
      candidates: [
        {
          ...SECTION('b', 'South loop', 2),
          sectionId: 'b',
          overlapPct: 0.5,
          centerDistanceMeters: 120,
          encodedPolyline: new ArrayBuffer(0),
        },
      ],
    },
    dismiss: 'cancel',
  },
  'sheets/section-chooser': {
    load: () => require('@/app/sheets/section-chooser').default,
    input: { sections: [{ id: 'ridge', name: 'Ridge Road', distanceMeters: 1200 }] },
    dismiss: 'cancel',
  },
  'sheets/under-point': {
    load: () => require('@/app/sheets/under-point').default,
    input: { total: 0, traceCap: 20, groups: [], onGroup: () => {} },
    dismiss: 'cancel',
  },
  'sheets/explainer': {
    load: () => require('@/app/sheets/explainer').default,
    input: { title: 'Tide tables', body: 'When the water turns.' },
    dismiss: 'close',
  },
  'sheets/history-range': {
    load: () => require('@/app/sheets/history-range').default,
    input: {},
    dismiss: 'cancel',
  },
  'sheets/remote-link': {
    load: () => require('@/app/sheets/remote-link').default,
    input: {},
    dismiss: 'close',
  },
  'sheets/export': {
    load: () => require('@/app/sheets/export').default,
    input: { subject: 'route', id: 'grp-heath', sport: 'Ride' },
    dismiss: 'close',
  },
  'sheets/export-form': {
    load: () => require('@/app/sheets/export-form').default,
    input: null,
    dismiss: 'cancel',
  },
  'sheets/home-privacy': {
    load: () => require('@/app/sheets/home-privacy').default,
    input: null,
    dismiss: 'close',
  },
  'sheets/pairing-ask': {
    load: () => require('@/app/sheets/pairing-ask').default,
    input: { name: 'Laptop', kind: 'browser', scope: ['read', 'edit', 'import'] },
    dismiss: 'own',
  },
  'sheets/exercise-picker': {
    load: () => require('@/app/sheets/exercise-picker').default,
    input: { gender: 'female', after: null },
    dismiss: 'cancel',
  },
  'sheets/exercise-source-info': {
    load: () => require('@/app/sheets/exercise-source-info').default,
    input: { hasSex: true, bodyType: 'female' },
    dismiss: 'close',
  },
  'sheets/language': {
    load: () => require('@/app/sheets/language').default,
    dismiss: 'cancel',
  },
  'sheets/insight-debug': {
    load: () => require('@/app/sheets/insight-debug').default,
    input: {},
    dismiss: 'close',
  },
  'sheets/edit-layout': {
    load: () => require('@/app/sheets/edit-layout').default,
    input: {
      screen: 'section',
      title: 'Edit this screen',
      blocks: [
        { id: 'performance', shown: true, anchor: true },
        { id: 'history', shown: true, anchor: false },
      ],
      labels: { performance: 'Performance', history: 'History' },
    },
    dismiss: 'cancel',
  },
  'sheets/webdav': {
    load: () => require('@/app/sheets/webdav').default,
    input: null,
    dismiss: 'close',
  },
  'sheets/purpose': {
    load: () => require('@/app/sheets/purpose').default,
    dismiss: 'cancel',
  },
  'sheets/map-override': {
    load: () => require('@/app/sheets/map-override').default,
    params: { family: 'Ride' },
    dismiss: 'cancel',
  },
  'sheets/add-source': {
    load: () => require('@/app/sheets/add-source').default,
    dismiss: 'cancel',
  },
  'sheets/explore-map-style': {
    load: () => require('@/app/sheets/explore-map-style').default,
    dismiss: 'cancel',
  },
};

async function openRoute(route: string) {
  const sheet = SHEETS[route];
  mockParams = { ...sheet.params };
  if (sheet.input !== undefined) {
    void openSheet(route as SheetRoute, sheet.input as never);
    mockParams.request = mockPush.mock.calls.at(-1)[0].params.request;
  }
  const Route = sheet.load();
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <MapPreferencesProvider>
        <Route />
      </MapPreferencesProvider>
    </QueryClientProvider>
  );
  if (sheet.ready) await screen.findByTestId(sheet.ready);
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});
beforeEach(() => {
  mockPush.mockClear();
  mockParams = {};
});

it('covers every sheet route', () => {
  expect(Object.keys(SHEETS).sort()).toEqual(Object.keys(SCREEN_SHEETS).sort());
});

const realOS = Platform.OS;
const realVersion = Platform.Version;
function setPlatform(os: 'ios' | 'android', version: string | number) {
  Platform.OS = os;
  Object.defineProperty(Platform, 'Version', { configurable: true, get: () => version });
}
afterEach(() => {
  setPlatform(realOS as 'ios' | 'android', realVersion);
});

describe.each(Object.keys(SCREEN_SHEETS))('%s', (route) => {
  it.each([
    ['ios', '26.2'],
    ['ios', '18.5'],
    ['android', 35],
  ] as const)(
    'paints no fill at its root on %s %s, leaving the sheet frame the one background',
    async (os, version) => {
      setPlatform(os, version);
      await openRoute(route);
      const tree = screen.toJSON();
      const roots = Array.isArray(tree) ? tree : [tree];
      expect(roots.length).toBeGreaterThan(0);
      for (const root of roots) {
        expect(StyleSheet.flatten(root?.props.style)?.backgroundColor).toBeUndefined();
      }
      const surfaces = [colors.surface, darkColors.surface];
      // A text field fills its own box, and a switch raises its chosen segment: controls on the
      // sheet rather than the sheet's fill.
      const insideField = (node: ReactTestInstance) => {
        for (let up = node.parent; up; up = up.parent)
          if (up.type === TextField || up.type === SegmentedSwitch) return true;
        return false;
      };
      const painted = screen.UNSAFE_root.findAll(
        (node) =>
          typeof node.type === 'string' &&
          surfaces.includes(StyleSheet.flatten(node.props.style)?.backgroundColor) &&
          // The disc under a sport icon's corner badge keeps the badge legible; it is not the sheet's fill.
          node.props.testID !== 'sport-icon-badge-ground' &&
          !insideField(node)
      );
      expect(painted).toHaveLength(0);
    }
  );

  it.each(['ios', 'android'] as const)(
    'has one heading in the sheet-title style on %s',
    async (os) => {
      Platform.OS = os;
      await openRoute(route);
      const headings = screen.getAllByRole('header');
      expect(headings).toHaveLength(1);
      const style = StyleSheet.flatten(headings[0].props.style);
      expect(style.fontSize).toBe(typography.cardTitle.fontSize);
      expect(style.fontWeight).toBe(typography.cardTitle.fontWeight);
      const shared = screen.UNSAFE_getByType(SheetHeader);
      expect(shared.findAll((node) => node === headings[0])).toHaveLength(1);
    }
  );

  it('is left on iOS the way its kind of sheet is left, from the shared title row', async () => {
    Platform.OS = 'ios';
    await openRoute(route);
    const header = screen.UNSAFE_getByType(SheetHeader);
    const inHeader = (label: string) =>
      header.findAll(
        (node) => typeof node.type !== 'string' && node.props.accessibilityLabel === label
      );
    const cancel = i18n.t('common.cancel');
    const close = i18n.t('common.close');
    const closes = screen.queryAllByLabelText(close);
    const sharedCloses = screen
      .UNSAFE_queryAllByType(IconButton)
      .filter((button) => button.props.accessibilityLabel === close);

    const dismiss = SHEETS[route].dismiss;
    expect(closes).toHaveLength(dismiss === 'close' ? 1 : 0);
    expect(sharedCloses).toHaveLength(closes.length);
    expect(inHeader(close).length > 0).toBe(dismiss === 'close');
    expect(inHeader(cancel).length > 0).toBe(dismiss === 'cancel');
  });

  it('draws no control in its title row on Android, left aligned', async () => {
    Platform.OS = 'android';
    await openRoute(route);
    const header = screen.UNSAFE_getByType(SheetHeader);
    expect(header.findAll((node) => node.props.accessibilityRole === 'button')).toHaveLength(0);
    expect(screen.queryAllByLabelText(i18n.t('common.close'))).toHaveLength(0);
    const style = StyleSheet.flatten(screen.getByRole('header').props.style);
    expect(style.textAlign ?? 'auto').not.toBe('center');
  });

  it('hands a drag to its scrolling body on Android, before the sheet takes it', async () => {
    Platform.OS = 'android';
    await openRoute(route);
    const tree = screen.toJSON();
    const scrolls = screen.UNSAFE_root.findAll(
      (node) => String(node.type) === 'RCTScrollView' && !node.props.horizontal
    );
    expect(scrolls.length === 0 || sheetScrollHandsOff(tree)).toBe(true);
  });
});
