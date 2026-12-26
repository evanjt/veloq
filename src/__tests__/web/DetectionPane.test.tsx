import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DetectionPane } from '../../../web/connect/DetectionPane';
import { ExportPane } from '../../../web/connect/ExportPane';
import { exportFileName } from '../../../web/connect/exportArchive';
import { Switch, Button, ConfirmDialog } from '../../../web/connect/ui';
import { ManageActivity } from '../../../web/connect/pages/ActivityPage';
import { WorkoutsPage } from '../../../web/connect/pages/WorkoutsPage';
import type { Route } from '../../../web/connect/router';
import { useRead } from '../../../web/connect/useRead';
import { installWindowStandIn, removeWindowStandIn } from '../__shared__/connectWindowStandIn';
import { fakePhone } from '../__shared__/connectPhone';
import { LivePage } from '../../../web/connect/pages/LivePage';

jest.mock('../../../web/connect/ui/Dialog', () => ({
  ...jest.requireActual('../../../web/connect/ui/Dialog'),
  ConfirmDialog: () => null,
}));

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element);
  });
  await settle();
  return root;
}

const pickerRows = (root: ReactTestRenderer) =>
  root.root.findAll(
    (node) =>
      node.type === 'tr' &&
      typeof node.props.id === 'string' &&
      node.props.id.startsWith('workout-picker-row-')
  );

const SETTINGS = {
  enabled: true,
  strictness: { minMatchPct: 80, endpointThreshold: 200 },
  sectionConfig: {
    proximityThreshold: 50,
    minSectionLength: 500,
    maxSectionLength: 5000,
    minActivities: 3,
    divergenceThreshold: 0.2,
  },
};

function Beside() {
  useRead('fitness.screen', {} as never);
  return null;
}

const PICKER = { rows: [], equipment: [], muscles: [] };

const WORKOUT = {
  id: 'w1',
  name: 'Push',
  exercises: [{ category: 0, name: 1, groupNo: null, restSecs: null, sets: [] }],
  groups: [],
};

function workoutsPhone() {
  return fakePhone((method) => {
    switch (method) {
      case 'strength.picker':
        return PICKER;
      case 'strength.workouts':
        return {
          workouts: [
            {
              id: 'w1',
              name: 'Push',
              exerciseCount: 1,
              setCount: 3,
              lastUsedAt: null,
              createdAt: 1,
            },
          ],
        };
      case 'strength.workout':
        return { workout: WORKOUT };
      case 'strength.groups':
        return { groups: [] };
      case 'fitness.screen':
        return {};
      case 'strength.saveWorkout':
        return { id: 'w1' };
      case 'strength.renameWorkout':
      case 'strength.deleteWorkout':
        return null;
      default:
        throw new Error(`unexpected ${method}`);
    }
  });
}

const OTHER = ['fitness.screen', 'strength.groups', 'strength.picker'];

const others = (phone: ReturnType<typeof workoutsPhone>) =>
  Object.fromEntries(OTHER.map((method) => [method, phone.callsOf(method).length]));

describe('connectPagePanesRead', () => {
  /**
   * Scenario: the workouts, detection and heatmap panes read and write through
   * the query layer a view shares, against a stand-in phone.
   *
   * Expected behaviour: a view that shows a read another view shows sends no
   * second request, a write reads again only the reads it names, and a failed
   * read is drawn in its own pane while the rest of the page draws.
   */

  beforeEach(installWindowStandIn);

  afterEach(removeWindowStandIn);

  // The dialog reads `document`, which this environment has none of; its props carry the confirm.

  describe('the activity Manage panel', () => {
    it('shares the detail read with another view and reads only that again after an edit', async () => {
      let hidden = false;
      const phone = fakePhone((method) => {
        if (method === 'activity.detail') return { heatmapHidden: hidden, memberships: [] };
        if (method === 'activity.summary') return { id: 'a1' };
        if (method === 'heatmap.setHidden') {
          hidden = true;
          return { ok: true };
        }
        throw new Error(`unexpected ${method}`);
      });
      function Beside() {
        useRead('activity.detail', { id: 'a1' });
        useRead('activity.summary', { id: 'a1' });
        return null;
      }
      const root = await mount(
        phone.wrap(
          <>
            <Beside />
            <ManageActivity id="a1" onClose={() => undefined} />
          </>
        )
      );
      expect(phone.callsOf('activity.detail')).toHaveLength(1);
      await act(async () => {
        root.root.findByType('input').props.onChange({ currentTarget: { checked: false } });
      });
      await settle();
      expect(phone.callsOf('activity.detail')).toHaveLength(2);
      expect(phone.callsOf('activity.summary')).toHaveLength(1);
      expect(root.root.findByType('input').props.checked).toBe(false);
      root.unmount();
    });
  });

  describe('the detection pane', () => {
    it('reads the settings again after a write and leaves other reads alone', async () => {
      const phone = fakePhone((method) => {
        if (method === 'detection.settings') return SETTINGS;
        if (method === 'detection.setEnabled') return null;
        if (method === 'activity.summary') return { id: 'a1' };
        throw new Error(`unexpected ${method}`);
      });
      function Beside() {
        useRead('activity.summary', { id: 'a1' });
        return null;
      }
      const root = await mount(
        phone.wrap(
          <>
            <Beside />
            <DetectionPane />
          </>
        )
      );
      expect(root.root.findByProps({ id: 'detection-enabled' }).type).toBe(Switch);
      await act(async () => {
        root.root.findByProps({ id: 'detection-enabled' }).props.onChange(false);
      });
      await settle();
      expect(phone.callsOf('detection.setEnabled')).toEqual([
        { method: 'detection.setEnabled', params: { enabled: false } },
      ]);
      expect(phone.callsOf('detection.settings')).toHaveLength(2);
      expect(phone.callsOf('activity.summary')).toHaveLength(1);
      root.unmount();
    });
  });

  describe('the detection fields', () => {
    function deferred() {
      let release!: () => void;
      const promise = new Promise<null>((resolve) => {
        release = () => resolve(null);
      });
      return { promise, release };
    }

    const field = (root: ReactTestRenderer, key: string) =>
      root.root.findByProps({ id: `detection-${key}` });

    async function edit(root: ReactTestRenderer, key: string, text: string) {
      await act(async () => {
        field(root, key).props.onChange(text);
      });
      await act(async () => {
        field(root, key).props.onBlur();
      });
    }

    async function confirm(root: ReactTestRenderer) {
      await act(async () => {
        root.root.findByType(ConfirmDialog).props.onConfirm();
      });
      await settle();
    }

    it('sends nothing until the change is confirmed', async () => {
      const phone = fakePhone((method) => {
        if (method === 'detection.settings') return SETTINGS;
        if (method === 'detection.setSectionConfig') return null;
        throw new Error(`unexpected ${method}`);
      });
      const root = await mount(phone.wrap(<DetectionPane />));
      await edit(root, 'minSectionLength', '600');
      expect(phone.callsOf('detection.setSectionConfig')).toHaveLength(0);
      expect(root.root.findByType(ConfirmDialog).props.open).toBe(true);
      await confirm(root);
      expect(phone.callsOf('detection.setSectionConfig')).toEqual([
        {
          method: 'detection.setSectionConfig',
          params: { ...SETTINGS.sectionConfig, minSectionLength: 600 },
        },
      ]);
      root.unmount();
    });

    it('puts the held value back in the field when the confirm is cancelled, and asks no more', async () => {
      const phone = fakePhone((method) => {
        if (method === 'detection.settings') return SETTINGS;
        throw new Error(`unexpected ${method}`);
      });
      const root = await mount(phone.wrap(<DetectionPane />));
      await edit(root, 'minSectionLength', '600');
      expect(root.root.findByType(ConfirmDialog).props.open).toBe(true);
      await act(async () => {
        root.root.findByType(ConfirmDialog).props.onClose();
      });
      expect(root.root.findByType(ConfirmDialog).props.open).toBe(false);
      expect(field(root, 'minSectionLength').props.value).toBe(
        String(SETTINGS.sectionConfig.minSectionLength)
      );
      await act(async () => {
        field(root, 'minActivities').props.onBlur();
      });
      expect(root.root.findByType(ConfirmDialog).props.open).toBe(false);
      expect(phone.callsOf('detection.setSectionConfig')).toHaveLength(0);
      root.unmount();
    });

    it('carries the first change into a second edit made before the settings are read again', async () => {
      const reread = deferred();
      let written = false;
      const phone = fakePhone((method) => {
        if (method === 'detection.settings') return written ? reread.promise : SETTINGS;
        if (method === 'detection.setSectionConfig') {
          written = true;
          return null;
        }
        throw new Error(`unexpected ${method}`);
      });
      const root = await mount(phone.wrap(<DetectionPane />));
      await edit(root, 'minSectionLength', '600');
      await confirm(root);
      await edit(root, 'minActivities', '4');
      await confirm(root);
      const writes = phone.callsOf('detection.setSectionConfig');
      expect(writes).toHaveLength(2);
      expect(writes[1]?.params).toEqual({
        ...SETTINGS.sectionConfig,
        minSectionLength: 600,
        minActivities: 4,
      });
      root.unmount();
    });

    it('keeps the text typed into another field when a save answers', async () => {
      const answer = deferred();
      const phone = fakePhone((method) => {
        if (method === 'detection.settings') return SETTINGS;
        if (method === 'detection.setSectionConfig') return answer.promise;
        throw new Error(`unexpected ${method}`);
      });
      const root = await mount(phone.wrap(<DetectionPane />));
      await edit(root, 'minSectionLength', '600');
      await confirm(root);
      await act(async () => {
        field(root, 'minActivities').props.onChange('4');
      });
      await act(async () => {
        answer.release();
      });
      await settle();
      expect(field(root, 'minActivities').props.value).toBe('4');
      root.unmount();
    });

    it('sends every pending field as one confirmed change', async () => {
      const phone = fakePhone((method) => {
        if (method === 'detection.settings') return SETTINGS;
        if (method === 'detection.setSectionConfig') return null;
        throw new Error(`unexpected ${method}`);
      });
      const root = await mount(phone.wrap(<DetectionPane />));
      await act(async () => {
        field(root, 'minActivities').props.onChange('4');
      });
      await edit(root, 'minSectionLength', '600');
      await confirm(root);
      const writes = phone.callsOf('detection.setSectionConfig');
      expect(writes).toHaveLength(1);
      expect(writes[0]?.params).toEqual({
        ...SETTINGS.sectionConfig,
        minSectionLength: 600,
        minActivities: 4,
      });
      root.unmount();
    });
  });

  describe('the workouts page', () => {
    const route: Route = { screen: 'workout', id: 'new', query: [] };
    const listRoute: Route = { screen: 'workouts', id: null, query: [] };
    const picker = {
      rows: [
        {
          category: 0,
          name: 1,
          labelKey: 'a',
          displayName: 'Bench press',
          equipment: 'barbell',
          lastDoneDays: null,
          usuallyNext: false,
        },
      ],
      equipment: [],
      muscles: [],
    };

    it('draws a failed last-time read in the page and keeps the picker', async () => {
      const phone = fakePhone((method) => {
        if (method === 'strength.picker') return picker;
        if (method === 'strength.workouts') return { workouts: [] };
        if (method === 'strength.groups') return { groups: [] };
        throw new Error('the phone refused');
      });
      const root = await mount(phone.wrap(<WorkoutsPage route={route} />));
      await act(async () => {
        pickerRows(root)[0]?.props.onClick({});
      });
      await settle();
      expect(root.root.findAllByProps({ id: 'workout-add-failed' }).length).toBeGreaterThan(0);
      expect(pickerRows(root)).toHaveLength(1);
      root.unmount();
    });

    it('reads the saved list again after a delete and nothing else', async () => {
      const phone = fakePhone((method) => {
        if (method === 'strength.picker') return picker;
        if (method === 'strength.workouts') {
          return { workouts: [{ id: 'w1', name: 'Push', exerciseCount: 1, setCount: 3 }] };
        }
        if (method === 'strength.groups') return { groups: [] };
        if (method === 'strength.workout') return { workout: null };
        if (method === 'strength.deleteWorkout') return null;
        throw new Error(`unexpected ${method}`);
      });
      const root = await mount(phone.wrap(<WorkoutsPage route={listRoute} />));
      const groupsBefore = phone.callsOf('strength.groups').length;
      const pickerBefore = phone.callsOf('strength.picker').length;
      const saved = root.root.findByProps({ tableId: 'workouts-saved' });
      await act(async () => {
        saved.props.bulkActions[0].run([{ id: 'w1', name: 'Push', exerciseCount: 1, setCount: 3 }]);
      });
      await act(async () => {
        root.root.findByProps({ confirmLabel: 'connectPage.workouts.delete' }).props.onConfirm();
      });
      await settle();
      expect(phone.callsOf('strength.deleteWorkout')).toEqual([
        { method: 'strength.deleteWorkout', params: { id: 'w1' } },
      ]);
      expect(phone.callsOf('strength.workouts')).toHaveLength(2);
      expect(phone.callsOf('strength.groups')).toHaveLength(groupsBefore);
      expect(phone.callsOf('strength.picker')).toHaveLength(pickerBefore);
      root.unmount();
    });
  });

  describe('the export pane', () => {
    const press = async (root: ReactTestRenderer, id: string) => {
      await act(async () => {
        root.root.findByProps({ id }).props.onClick();
      });
    };

    const ESTIMATE = { rides: 3, bytes: 2_500_000 };

    it('states how many originals the phone left out and names their rides, and nothing when none', async () => {
      const phone = fakePhone((method) => (method === 'export.estimate' ? ESTIMATE : undefined));
      const finished = {
        phase: 'finished' as const,
        rides: 4,
        ridesDone: 4,
        written: 4_000_000,
        bytes: 4_000_000,
        error: null,
      };
      const left = await mount(
        phone.wrap(
          <ExportPane
            libraryExport={{
              ...finished,
              unreadableOriginals: [
                { key: 'ride-a', source: 'import', start: Date.UTC(2026, 10, 3, 7, 5) / 1000 },
              ],
            }}
            exportLibrary={jest.fn(async () => {})}
          />
        )
      );
      expect(left.root.findByProps({ id: 'export-unreadable' }).props.children).toBe(
        'connectPage.export.unreadable'
      );
      left.unmount();

      const clean = await mount(
        phone.wrap(
          <ExportPane
            libraryExport={{ ...finished, unreadableOriginals: [] }}
            exportLibrary={jest.fn(async () => {})}
          />
        )
      );
      expect(clean.root.findAllByProps({ id: 'export-unreadable' })).toHaveLength(0);
      clean.unmount();
    });

    it('asks for the encrypted form by default and warns only on decrypted', async () => {
      const phone = fakePhone((method) => (method === 'export.estimate' ? ESTIMATE : undefined));
      const exportLibrary = jest.fn(async () => {});
      const root = await mount(
        phone.wrap(<ExportPane libraryExport={null} exportLibrary={exportLibrary} />)
      );
      expect(root.root.findAll((n) => n.props.id === 'export-decrypted-warning')).toHaveLength(0);
      await press(root, 'export-start');
      expect(exportLibrary).toHaveBeenLastCalledWith(
        { since: null, until: null, form: 'encrypted' },
        expect.stringMatching(/\.sealed\.zip$/)
      );

      await act(async () => {
        root.root.findByProps({ id: 'export-form' }).props.onChange('decrypted');
      });
      expect(
        root.root.findAll((n) => n.props.id === 'export-decrypted-warning').length
      ).toBeGreaterThan(0);
      await press(root, 'export-start');
      expect(exportLibrary).toHaveBeenLastCalledWith(
        { since: null, until: null, form: 'decrypted' },
        expect.stringMatching(/\d\.zip$/)
      );
      root.unmount();
    });

    const shown = (root: ReactTestRenderer, id: string) =>
      root.root.findByProps({ id }).props.children;

    it('asks the estimate for the keys it was opened with and shows rides, size and file name before the build', async () => {
      const phone = fakePhone((method) => (method === 'export.estimate' ? ESTIMATE : undefined));
      const exportLibrary = jest.fn(async () => {});
      const root = await mount(
        phone.wrap(
          <ExportPane
            libraryExport={null}
            exportLibrary={exportLibrary}
            keys={['ride-a', 'ride-b', 'ride-c']}
          />
        )
      );
      expect(phone.callsOf('export.estimate').map((call) => call.params)).toContainEqual({
        since: null,
        until: null,
        form: 'encrypted',
        sports: null,
        keys: ['ride-a', 'ride-b', 'ride-c'],
      });
      expect(shown(root, 'export-estimate-rides')).toBe('3');
      expect(shown(root, 'export-estimate-size')).toBe('2.5 MB');
      expect(shown(root, 'export-file-name')).toMatch(/^veloq-export-.*\.sealed\.zip$/);
      await press(root, 'export-start');
      expect(exportLibrary).toHaveBeenLastCalledWith(
        { since: null, until: null, form: 'encrypted', keys: ['ride-a', 'ride-b', 'ride-c'] },
        expect.stringMatching(/\.sealed\.zip$/)
      );
      root.unmount();
    });

    it('gathers rides, size, file name and privacy trim in one summary card and builds with one label', async () => {
      const phone = fakePhone((method) => {
        if (method === 'export.estimate') return ESTIMATE;
        if (method === 'status.backup') {
          return {
            exportTrim: { around: 'ends', radiusM: 250, chosen: true },
            homeLat: null,
            homeLng: null,
            radiusM: '250',
            suggestion: null,
            notRestored: 0,
          };
        }
        return undefined;
      });
      const root = await mount(
        phone.wrap(
          <ExportPane
            libraryExport={null}
            exportLibrary={jest.fn(async () => {})}
            keys={['ride-a', 'ride-b']}
          />
        )
      );
      const card = root.root.findByProps({ id: 'export-summary' });
      expect(card.findByProps({ id: 'export-estimate-rides' }).props.children).toBe('3');
      expect(card.findByProps({ id: 'export-estimate-size' }).props.children).toBe('2.5 MB');
      expect(card.findByProps({ id: 'export-file-name' })).toBeTruthy();
      // A radius with no home still cuts each end, so the page must not say no trim is set.
      expect(card.findByProps({ id: 'export-trim' }).props.children).toBe(
        'connectPage.export.trimEnds'
      );
      expect(root.root.findByProps({ id: 'export-start' }).props.children).toBe(
        'connectPage.export.build'
      );
      root.unmount();
    });

    it('opens on the form a selection asked for', async () => {
      const phone = fakePhone((method) => (method === 'export.estimate' ? ESTIMATE : undefined));
      const root = await mount(
        phone.wrap(
          <ExportPane
            libraryExport={null}
            exportLibrary={jest.fn(async () => {})}
            keys={['ride-a', 'ride-b']}
            form="gpx"
          />
        )
      );
      expect(root.root.findByProps({ id: 'export-form' }).props.value).toBe('gpx');
      expect(shown(root, 'export-file-name')).toMatch(/-gpx\.zip$/);
      root.unmount();
    });

    it('begins the activity table with form table and saves it under a .csv name', async () => {
      const phone = fakePhone((method) => (method === 'export.estimate' ? ESTIMATE : undefined));
      const exportLibrary = jest.fn(async () => {});
      const root = await mount(
        phone.wrap(<ExportPane libraryExport={null} exportLibrary={exportLibrary} />)
      );
      await act(async () => {
        root.root.findByProps({ id: 'export-form' }).props.onChange('table');
      });
      await settle();
      expect(shown(root, 'export-file-name')).toMatch(/\.csv$/);
      await press(root, 'export-start');
      expect(exportLibrary).toHaveBeenLastCalledWith(
        { since: null, until: null, form: 'table' },
        expect.stringMatching(/^veloq-export-\d{4}-\d{2}-\d{2}\.csv$/)
      );
      root.unmount();
    });

    it('disables a form whose estimate the phone refuses by name and gives the phone’s reason', async () => {
      const REFUSAL = 'unknown variant `fit`, expected one of `encrypted`, `decrypted`';
      const phone = fakePhone((method, params) => {
        if (method !== 'export.estimate') return undefined;
        if ((params as { form: string }).form === 'fit') throw new Error(REFUSAL);
        return ESTIMATE;
      });
      const root = await mount(
        phone.wrap(<ExportPane libraryExport={null} exportLibrary={jest.fn(async () => {})} />)
      );
      const options: { value: string; disabled?: boolean }[] = root.root.findByProps({
        id: 'export-form',
      }).props.options;
      expect(options.filter((option) => option.disabled).map((option) => option.value)).toEqual([
        'fit',
      ]);
      expect(root.root.findByProps({ id: 'export-refused-fit' }).props.children).toBe(
        'connectPage.export.refused'
      );
      expect(root.root.findAll((n) => n.props.id === 'export-refused-gpx')).toHaveLength(0);
      root.unmount();
    });

    it('opens on the open archive, with the sealed one disabled, when no recovery key is saved', async () => {
      const REFUSAL = 'The recovery key is not saved, so the `encrypted` export cannot be made';
      const phone = fakePhone((method, params) => {
        if (method !== 'export.estimate') return undefined;
        if ((params as { form: string }).form === 'encrypted') throw new Error(REFUSAL);
        return ESTIMATE;
      });
      const root = await mount(
        phone.wrap(<ExportPane libraryExport={null} exportLibrary={jest.fn(async () => {})} />)
      );
      const options: { value: string; disabled?: boolean }[] = root.root.findByProps({
        id: 'export-form',
      }).props.options;
      expect(options.filter((option) => option.disabled).map((option) => option.value)).toEqual([
        'encrypted',
      ]);
      expect(root.root.findByProps({ id: 'export-form' }).props.value).toBe('decrypted');
      expect(shown(root, 'export-file-name')).toMatch(/\.zip$/);
      expect(shown(root, 'export-file-name')).not.toMatch(/\.sealed\.zip$/);
      expect(root.root.findByProps({ id: 'export-refused-encrypted' }).props.children).toBe(
        'connectPage.export.refused'
      );
      expect(root.root.findByProps({ id: 'export-start' }).props.disabled).toBe(false);
      root.unmount();
    });
  });

  describe('the saved export file name', () => {
    it('takes the form: sealed for encrypted, plain for decrypted', () => {
      expect(exportFileName('encrypted', '2026-12-04')).toBe('veloq-export-2026-12-04.sealed.zip');
      expect(exportFileName('decrypted', '2026-12-04')).toBe('veloq-export-2026-12-04.zip');
    });
  });
});

describe('connectPageWriteReads', () => {
  /**
   * Scenario: the workout save, rename and delete, the live set tick and the
   * detection switch run through their pages while a read of another screen is
   * held beside them.
   *
   * Expected behaviour: each write asks again the reads it names and no other
   * read held on the page or beside it.
   */

  // The dialog reads `document`, which this environment has none of; its props carry the confirm.

  /** Holds the fitness read, which none of these writes names. */

  /** The calls of each read that is not named, so a widened write shows as a second. */

  describe('the workout writes', () => {
    const workouts: Route = { screen: 'workouts', id: null, query: [] };
    const workout: Route = { screen: 'workout', id: 'w1', query: [] };

    it('asks the saved workouts and the open workout again after a save, and no other read', async () => {
      const phone = workoutsPhone();
      const root = await mount(
        phone.wrap(
          <>
            <Beside />
            <WorkoutsPage route={workout} />
          </>
        )
      );
      const before = others(phone);
      const listBefore = phone.callsOf('strength.workouts').length;
      const openBefore = phone.callsOf('strength.workout').length;
      const save = root.root
        .findAllByType(Button)
        .find((button) => button.props.children === 'connectPage.workouts.save');
      await act(async () => {
        save?.props.onClick();
      });
      await settle();
      expect(phone.callsOf('strength.saveWorkout')).toHaveLength(1);
      expect(phone.callsOf('strength.workouts')).toHaveLength(listBefore + 1);
      expect(phone.callsOf('strength.workout')).toHaveLength(openBefore + 1);
      expect(others(phone)).toEqual(before);
      root.unmount();
    });

    it('asks the saved workouts again after a delete, and no read of another screen', async () => {
      const phone = workoutsPhone();
      const root = await mount(
        phone.wrap(
          <>
            <Beside />
            <WorkoutsPage route={workouts} />
          </>
        )
      );
      const before = others(phone);
      const listBefore = phone.callsOf('strength.workouts').length;
      const table = root.root.findByProps({ tableId: 'workouts-saved' });
      await act(async () => {
        table.props.bulkActions[0].run([table.props.rows[0]]);
      });
      await act(async () => {
        root.root.findByType(ConfirmDialog).props.onConfirm();
      });
      await settle();
      expect(phone.callsOf('strength.deleteWorkout')).toHaveLength(1);
      expect(phone.callsOf('strength.workouts')).toHaveLength(listBefore + 1);
      expect(others(phone)).toEqual(before);
      root.unmount();
    });
  });

  describe('the live tick', () => {
    it('asks the live session again and no read of another screen', async () => {
      const answer = {
        weightSymbol: 'kg',
        exerciseVolumes: [0],
        session: {
          id: 's1',
          weightUnit: 'kilogram',
          begun: true,
          startedAt: 1,
          exercises: [
            {
              category: 7,
              name: null,
              labelKey: '',
              displayName: 'Row',
              equipment: 'barbell',
              oneSided: false,
              groupNo: null,
              restSecs: 90,
              sets: [
                {
                  reps: 8,
                  weightKg: 40,
                  displayWeight: 40,
                  durationSecs: null,
                  side: null,
                  warmUp: false,
                  done: false,
                },
              ],
            },
          ],
          groups: [],
          currentExercise: 0,
          currentSet: 0,
          restStartedAt: null,
          notes: [],
        },
        focus: {
          phase: 'set',
          current: {
            exerciseCategory: 7,
            exerciseName: null,
            setNumber: 1,
            setCount: 1,
            reps: 8,
            weightKg: 40,
            displayWeight: 40,
            weightUnit: 'kilogram',
            weightStep: 2.5,
            weightDownKg: 37.5,
            weightUpKg: 42.5,
            durationSecs: null,
            warmUp: false,
          },
          previous: null,
          next: null,
          restStartedAt: null,
          restSecs: null,
          restEndsAt: null,
        },
      };
      const phone = fakePhone((method) => {
        if (method === 'strength.liveEdit') return {};
        if (method === 'fitness.screen') return {};
        return answer;
      });
      const root = await mount(
        phone.wrap(
          <>
            <Beside />
            <LivePage nowSeconds={() => 1_000_000} />
          </>
        )
      );
      const liveBefore = phone.callsOf('strength.live').length;
      const fitnessBefore = phone.callsOf('fitness.screen').length;
      await act(async () => {
        root.root.findByProps({ id: 'live-tick' }).props.onClick();
      });
      await act(async () => {
        root.root.findByProps({ id: 'live-confirm-ok' }).props.onClick();
      });
      await settle();
      expect(phone.callsOf('strength.liveEdit')).toHaveLength(1);
      expect(phone.callsOf('strength.live')).toHaveLength(liveBefore + 1);
      expect(phone.callsOf('fitness.screen')).toHaveLength(fitnessBefore);
      root.unmount();
    });
  });

  describe('the detection switch', () => {
    it('asks the detection settings again and no read of another screen', async () => {
      const phone = fakePhone((method) => {
        if (method === 'detection.settings') return SETTINGS;
        if (method === 'detection.setEnabled') return null;
        if (method === 'fitness.screen') return {};
        throw new Error(`unexpected ${method}`);
      });
      const root = await mount(
        phone.wrap(
          <>
            <Beside />
            <DetectionPane />
          </>
        )
      );
      const settingsBefore = phone.callsOf('detection.settings').length;
      const fitnessBefore = phone.callsOf('fitness.screen').length;
      await act(async () => {
        root.root.findByProps({ id: 'detection-enabled' }).props.onChange(false);
      });
      await settle();
      expect(phone.callsOf('detection.setEnabled')).toHaveLength(1);
      expect(phone.callsOf('detection.settings')).toHaveLength(settingsBefore + 1);
      expect(phone.callsOf('fitness.screen')).toHaveLength(fitnessBefore);
      root.unmount();
    });
  });
});
