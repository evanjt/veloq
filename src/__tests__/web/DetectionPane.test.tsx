import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DetectionPane } from '../../../web/connect/DetectionPane';
import { ExportPane } from '../../../web/connect/ExportPane';
import { exportFileName } from '../../../web/connect/exportArchive';
import { Chip, Switch, Button, ConfirmDialog } from '../../../web/connect/ui';
import { ManageActivity } from '../../../web/connect/pages/ActivityPage';
import { WorkoutsPage } from '../../../web/connect/pages/WorkoutsPage';
import type { Route } from '../../../web/connect/router';
import { PhoneInFront, useRead } from '../../../web/connect/useRead';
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
    const SPORT_CHIP = 0;

    vaultIt(
      'says the phone is away in the background wording while the phone holds the export',
      async () => {
        const phone = fakePhone((method) => (method === 'export.estimate' ? ESTIMATE : undefined));
        const root = await mount(
          phone.wrap(
            <ExportPane
              libraryExport={{
                phase: 'waiting',
                rides: 4,
                ridesDone: 4,
                written: 1_000_000,
                bytes: 4_000_000,
                error: null,
                unreadableOriginals: [],
                away: true,
              }}
              exportLibrary={jest.fn(async () => {})}
            />
          )
        );
        expect(root.root.findByProps({ id: 'export-status' }).props.children).toBe(
          'connectPage.waiting.background'
        );
        root.unmount();
      }
    );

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

    vaultIt(
      'offers every form the phone writes and begins with the form and sports chosen',
      async () => {
        const phone = fakePhone((method) => (method === 'export.estimate' ? ESTIMATE : undefined));
        const exportLibrary = jest.fn(async () => {});
        const root = await mount(
          phone.wrap(<ExportPane libraryExport={null} exportLibrary={exportLibrary} />)
        );
        const form = root.root.findByProps({ id: 'export-form' });
        expect(form.props.options.map((option: { value: string }) => option.value)).toEqual([
          'encrypted',
          'decrypted',
          'gpx',
          'fit',
          'table',
        ]);

        await act(async () => {
          root.root.findByProps({ id: 'export-form' }).props.onChange('fit');
        });
        await act(async () => {
          root.root.findAllByType(Chip)[SPORT_CHIP].props.onToggle();
        });
        await settle();
        expect(phone.callsOf('export.estimate').map((call) => call.params)).toContainEqual(
          expect.objectContaining({ form: 'fit', sports: ['Ride'], keys: null })
        );
        expect(root.root.findAll((n) => n.props.id === 'export-estimate')).toHaveLength(1);

        await press(root, 'export-start');
        expect(exportLibrary).toHaveBeenLastCalledWith(
          { since: null, until: null, form: 'fit', sports: ['Ride'] },
          expect.stringMatching(/-fit\.zip$/)
        );
        root.unmount();
      }
    );

    vaultIt(
      'keeps the two forms and no sport filter on a phone that does not list export.estimate',
      async () => {
        const phone = fakePhone(
          () => undefined,
          ['export.begin', 'export.status', 'export.read', 'export.done']
        );
        const exportLibrary = jest.fn(async () => {});
        const root = await mount(
          phone.wrap(<ExportPane libraryExport={null} exportLibrary={exportLibrary} />)
        );
        const form = root.root.findByProps({ id: 'export-form' });
        expect(form.props.options.map((option: { value: string }) => option.value)).toEqual([
          'encrypted',
          'decrypted',
        ]);
        expect(root.root.findAllByType(Chip)).toHaveLength(0);
        expect(root.root.findAll((n) => n.props.id === 'export-estimate')).toHaveLength(0);
        await press(root, 'export-start');
        expect(exportLibrary).toHaveBeenLastCalledWith(
          { since: null, until: null, form: 'encrypted' },
          expect.stringMatching(/\.sealed\.zip$/)
        );
        expect(phone.callsOf('export.estimate')).toHaveLength(0);
        expect(root.root.findAll((n) => n.props.id === 'export-trim')).toHaveLength(0);
        root.unmount();
      }
    );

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
            homeLat: '-33.8688',
            homeLng: '151.2093',
            radiusM: '300',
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
      expect(card.findAllByProps({ id: 'export-trim' }).length).toBeGreaterThan(0);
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

    vaultIt('states the privacy trim the phone holds, or that none is set', async () => {
      const backupOf = (radiusM: string | null) =>
        fakePhone((method) => {
          if (method === 'export.estimate') return ESTIMATE;
          if (method === 'status.backup') {
            return {
              homeLat: '-33.8688',
              homeLng: '151.2093',
              radiusM,
              suggestion: null,
              notRestored: 0,
            };
          }
          return undefined;
        });
      const trimmed = backupOf('250');
      const set = await mount(
        trimmed.wrap(<ExportPane libraryExport={null} exportLibrary={jest.fn(async () => {})} />)
      );
      expect(shown(set, 'export-trim')).toBe('connectPage.export.trimSet');
      set.unmount();

      const open = backupOf(null);
      const none = await mount(
        open.wrap(<ExportPane libraryExport={null} exportLibrary={jest.fn(async () => {})} />)
      );
      expect(shown(none, 'export-trim')).toBe('connectPage.export.trimNone');
      none.unmount();
    });
  });

  describe('the saved export file name', () => {
    it('takes the form: sealed for encrypted, plain for decrypted', () => {
      expect(exportFileName('encrypted', '2026-12-04')).toBe('veloq-export-2026-12-04.sealed.zip');
      expect(exportFileName('decrypted', '2026-12-04')).toBe('veloq-export-2026-12-04.zip');
    });

    vaultIt('names each form as the file it saves: a zip of GPX or FIT, a CSV table', () => {
      expect(exportFileName('gpx', '2026-12-04')).toBe('veloq-export-2026-12-04-gpx.zip');
      expect(exportFileName('fit', '2026-12-04')).toBe('veloq-export-2026-12-04-fit.zip');
      expect(exportFileName('table', '2026-12-04')).toBe('veloq-export-2026-12-04.csv');
    });
  });

  describe('write controls while the phone is not in front', () => {
    const REASON = 'connectPage.sync.needsPhoneWrite';
    const away = (node: React.ReactElement) => (
      <PhoneInFront.Provider value={false}>{node}</PhoneInFront.Provider>
    );

    vaultIt('disables the detection switch and fields and says why', async () => {
      const phone = fakePhone((method) => {
        if (method === 'detection.settings') return SETTINGS;
        throw new Error(`unexpected ${method}`);
      });
      const root = await mount(phone.wrap(away(<DetectionPane />)));
      expect(root.root.findByProps({ id: 'detection-enabled' }).props.disabled).toBe(true);
      expect(root.root.findByProps({ id: 'detection-minMatchPct' }).props.disabled).toBe(true);
      expect(root.root.findByProps({ 'data-kit': 'write-reason' }).children).toEqual([REASON]);
      root.unmount();
    });

    vaultIt(
      'leaves the detection switch enabled with no reason while the phone is in front',
      async () => {
        const phone = fakePhone(() => SETTINGS);
        const root = await mount(phone.wrap(<DetectionPane />));
        expect(root.root.findByProps({ id: 'detection-enabled' }).props.disabled).toBe(false);
        expect(root.root.findAllByProps({ 'data-kit': 'write-reason' })).toHaveLength(0);
        root.unmount();
      }
    );

    vaultIt('disables the activity Manage switches and says why', async () => {
      const phone = fakePhone(() => ({
        heatmapHidden: false,
        memberships: [{ kind: 'route', id: 'r1', name: 'Loop', excluded: false }],
      }));
      const root = await mount(
        phone.wrap(away(<ManageActivity id="a1" onClose={() => undefined} />))
      );
      const inputs = root.root.findAllByType('input');
      expect(inputs).toHaveLength(2);
      for (const input of inputs) expect(input.props.disabled).toBe(true);
      expect(root.root.findByProps({ 'data-kit': 'write-reason' }).children).toEqual([REASON]);
      root.unmount();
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
