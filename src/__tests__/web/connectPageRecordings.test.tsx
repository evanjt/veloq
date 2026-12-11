/**
 * Scenario: the athlete opens the recordings the phone holds, sees them in a
 * table, and opens one to read its facts and where its upload stands.
 *
 * Expected behaviour: the list draws one row per recording from the engine's
 * answer, names its sport and upload status through the app's names rather
 * than the raw keys, and orders by the hash's sort key; the detail draws the
 * provenance and the sport beneath no second page title, the figures from the
 * engine's record as tiles beside the map, and a status panel that says what
 * the phone does next. The map draws the track the engine holds under the
 * recording's engine key, and asks for none where the recording has no key.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { saveBytes, saveText } from '../../../web/connect/download';
import { localDateTime } from '../../../web/connect/format';
import { ActivityMap } from '../../../web/connect/map/ActivityMap';
import { RecordingPage } from '../../../web/connect/pages/Recording';
import { RecordingsPage } from '../../../web/connect/pages/Recordings';
import { ACTIVITIES, streams } from '../__shared__/connectDemoBase';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';
import { textContent } from '../__shared__/connectKit';

jest.mock('../../../web/connect/download', () => ({ saveText: jest.fn(), saveBytes: jest.fn() }));

const DAY_MS = 86_400_000;

type Recording = (typeof DEMO)[number];

const DEMO = demoResults()['recordings.list'].recordings;

/** A recording the demo phone does not hold: an upload that failed, older than the rest. */
const FAILED: Recording = {
  ...DEMO[0],
  id: 'failed-ride',
  name: 'Harbour ride',
  uploadStatus: 'failed',
  lastError: 'intervals.icu timed out',
  startTime: DEMO[2].startTime - DAY_MS,
};

const EVERYTHING = [...DEMO, FAILED];

const RIDE_TRACK = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: [
          [144.96, -37.81],
          [144.97, -37.82],
          [144.99, -37.8],
        ],
      },
    },
  ],
});

const EMPTY_OVERLAY = JSON.stringify({ type: 'FeatureCollection', features: [] });

function fakeSession(list: Recording[] = EVERYTHING, methods?: readonly string[]) {
  return fakePhone((method, params) => {
    const { id } = params as { id: string };
    switch (method) {
      case 'recordings.list':
        return { recordings: list };
      case 'recordings.get':
        return { recording: list.find((row) => row.id === id) ?? null };
      case 'geo.track':
        return { text: RIDE_TRACK };
      case 'activity.streams':
        return streams(ACTIVITIES.find((a) => a.route !== null)!);
      case 'activity.summary':
        return null;
      case 'geo.activityOverlay':
        return { text: EMPTY_OVERLAY };
      case 'export.activityGpx':
        return { outcome: 'ready', file: { filename: `${id}.gpx`, content: '<gpx/>' } };
      case 'export.activityFit':
        return { outcome: 'ready', file: { filename: `${id}.fit`, content: 'RklU' } };
      default:
        throw new Error(`unexpected read ${method}`);
    }
  }, methods);
}

async function settle() {
  for (let at = 0; at < 6; at += 1) {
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

const textOf = (node: ReturnType<ReactTestRenderer['root']['findAll']>[number]): string =>
  node.children
    .map((child) => (typeof child === 'string' ? child : textOf(child as never)))
    .join('');

const buttonLabels = (root: ReactTestRenderer) =>
  root.root
    .findAll((node) => node.type === 'button')
    .map((node: ReactTestInstance) => textContent(node));

async function chooseExport(root: ReactTestRenderer, label: string) {
  await act(async () => {
    buttonNamed(root, 'connectPage.exportMenu.label').props.onClick();
  });
  const item = root.root.findAll(
    (node) =>
      node.type === 'button' && node.props.role === 'menuitem' && textContent(node) === label
  )[0];
  if (!item) throw new Error(`no menu item ${label}`);
  await act(async () => {
    item.props.onClick();
  });
  await settle();
}

const buttonNamed = (root: ReactTestRenderer, label: string) => {
  const found = root.root.findAll((node) => node.type === 'button' && textContent(node) === label);
  if (found.length === 0) throw new Error(`no button ${label}`);
  return found[0];
};

const rowKeys = (root: ReactTestRenderer) =>
  root.root
    .findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined)
    .map((node) => node.props['data-row']);

const cellTexts = (root: ReactTestRenderer) =>
  root.root
    .findAll((node) => node.type === 'td' && node.props['data-row'] === undefined)
    .map((node) => textOf(node));

const headTexts = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'th').map((node) => textOf(node));

const hrefsOf = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'a').map((node) => node.props.href as string);

async function openMore(root: ReactTestRenderer) {
  const trigger = root.root.findAll(
    (node) =>
      node.type === 'button' &&
      node.props['aria-haspopup'] === 'menu' &&
      textContent(node) === 'connectPage.activity.more'
  )[0];
  if (trigger) await act(async () => trigger.props.onClick());
}

const rowBox = (root: ReactTestRenderer, key: string) => {
  const row = root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] === key)[0];
  if (!row) throw new Error(`no row ${key}`);
  return row.findAll(
    (node) => node.type === 'input' && node.props['data-row-box'] !== undefined
  )[0]!;
};

const ENGINE_RIDE = [{ ...DEMO[0], engineActivityId: 'engine-ride-1' }, ...DEMO.slice(1)];

function route(
  screen: 'recordings' | 'recording',
  id: string | null = null,
  query: [string, string][] = []
) {
  return { screen, id, query } as never;
}

describe('the recordings list', () => {
  it('draws one row per recording, each named by a link to its page', async () => {
    const root = await mount(fakeSession().wrap(<RecordingsPage route={route('recordings')} />));
    expect(rowKeys(root)).toEqual(EVERYTHING.map((row) => row.id));
    const links = root.root
      .findAll((node) => node.type === 'a')
      .map((node) => [textOf(node), node.props.href]);
    expect(links).toContainEqual(['Morning ride', '#/recording/recording-1']);
    expect(links).toContainEqual(['Harbour ride', '#/recording/failed-ride']);
  });

  vaultIt(
    'names the sport and the upload status through the app names, not the raw keys',
    async () => {
      const root = await mount(fakeSession().wrap(<RecordingsPage route={route('recordings')} />));
      const cells = cellTexts(root);
      expect(cells.some((cell) => /^\W*(pending|failed|uploaded)$/.test(cell))).toBe(false);
      expect(cells.some((cell) => cell.endsWith('recording.library.status.pending'))).toBe(true);
      expect(cells.some((cell) => cell.endsWith('recording.library.status.failed'))).toBe(true);
      expect(textOf(root.root.findByProps({ id: 'recordings-preview' }))).toContain('Ride');
    }
  );

  vaultIt('previews the first recording beside the list, with a link that opens it', async () => {
    const root = await mount(fakeSession().wrap(<RecordingsPage route={route('recordings')} />));
    const preview = root.root.findByProps({ id: 'recordings-preview' });
    expect(textOf(preview)).toContain(EVERYTHING[0]!.name);
    expect(
      preview.findAll((node) => node.type === 'a').map((node) => node.props.href as string)
    ).toContain('#/recording/recording-1');
  });

  vaultIt('says the library is empty in place when the phone holds no recordings', async () => {
    const root = await mount(fakeSession([]).wrap(<RecordingsPage route={route('recordings')} />));
    expect(rowKeys(root)).toEqual([]);
    const text = textOf(root.root.findByProps({ id: 'recordings' }));
    expect(text).toContain('recording.library.empty');
  });

  it('orders by the sort key the hash holds', async () => {
    const sorted = route('recordings', null, [['sort-recordings', 'name:asc']]);
    const root = await mount(fakeSession().wrap(<RecordingsPage route={sorted} />));
    expect(rowKeys(root)).toEqual(['recording-2', 'recording-3', 'failed-ride', 'recording-1']);
  });
});

describe('the recordings list columns and selection', () => {
  beforeEach(() => {
    jest.mocked(saveBytes).mockClear();
  });

  vaultIt(
    'hides the last error and sport columns by default, and keeps the status column',
    async () => {
      const root = await mount(fakeSession().wrap(<RecordingsPage route={route('recordings')} />));
      const heads = headTexts(root);
      expect(heads.some((head) => head.startsWith('connectPage.recordings.upload'))).toBe(true);
      expect(heads.some((head) => head.startsWith('connectPage.recordings.lastError'))).toBe(false);
      expect(heads.some((head) => head.startsWith('connectPage.columns.sport'))).toBe(false);
    }
  );

  it('exports the GPX of every selected recording that has an engine activity, in one zip', async () => {
    const phone = fakeSession(ENGINE_RIDE);
    const root = await mount(phone.wrap(<RecordingsPage route={route('recordings')} />));
    await act(async () => {
      root.root
        .findByProps({ 'aria-label': 'connectPage.table.selectAll' })
        .props.onChange({ nativeEvent: {} });
    });
    await settle();
    await act(async () => {
      buttonNamed(root, 'connectPage.export.bulkGpxCount').props.onClick();
    });
    await settle();
    expect(phone.callsOf('export.activityGpx').map((call) => call.params)).toEqual([
      { id: 'engine-ride-1' },
    ]);
    expect(saveBytes).toHaveBeenCalledTimes(1);
    expect(saveBytes).toHaveBeenCalledWith(
      expect.stringMatching(/^veloq-activities-gpx-\d{4}-\d{2}-\d{2}\.zip$/),
      'application/zip',
      expect.any(Uint8Array)
    );
  });

  it('saves nothing when the selection holds only a recording with no engine activity', async () => {
    const phone = fakeSession(ENGINE_RIDE);
    const root = await mount(phone.wrap(<RecordingsPage route={route('recordings')} />));
    await act(async () => {
      rowBox(root, 'recording-2').props.onChange();
    });
    await settle();
    await act(async () => {
      buttonNamed(root, 'connectPage.export.bulkGpxCount').props.onClick();
    });
    await settle();
    expect(phone.callsOf('export.activityGpx')).toHaveLength(0);
    expect(saveBytes).not.toHaveBeenCalled();
  });
});

describe('the recording page', () => {
  vaultIt(
    'draws the provenance, the started time and the sport, under no second page title',
    async () => {
      const root = await mount(
        fakeSession().wrap(<RecordingPage route={route('recording', 'recording-1')} />)
      );
      const titles = root.root.findAll((node) => node.type === 'h1' || node.type === 'h2');
      expect(titles).toHaveLength(0);
      const head = textOf(root.root.findByProps({ id: 'recording-header' }));
      expect(head).toContain('connectPage.recordings.provenance');
      expect(head).toContain(localDateTime(DEMO[0].startTime) ?? '');
      expect(head).toContain('Ride');
    }
  );

  it('draws the distance and heart rate from the record in the figures', async () => {
    const root = await mount(
      fakeSession().wrap(<RecordingPage route={route('recording', 'recording-1')} />)
    );
    const figures = root.root
      .findAll((node) => node.type === 'p' && node.props['data-part'] === 'value')
      .map((node) => textOf(node));
    expect(figures).toContain('38.0 km');
    expect(figures).toContain('138 bpm');
  });

  vaultIt(
    'draws the figures as a strip of tiles above the map, which runs the page width',
    async () => {
      const reconciled = [{ ...DEMO[0], engineActivityId: 'engine-ride-1' }, ...DEMO.slice(1)];
      const root = await mount(
        fakeSession(reconciled).wrap(<RecordingPage route={route('recording', 'recording-1')} />)
      );
      const page = root.root.findByProps({ id: 'recording', 'data-kit': 'detail-page' });
      const parts = page.children
        .filter((child): child is ReactTestInstance => typeof child !== 'string')
        .map((child) => child.props.id as string | undefined);
      expect(parts.indexOf('recording-stats')).toBeLessThan(parts.indexOf('recording-map'));
      const map = root.root.findByProps({ id: 'recording-map' });
      expect(map.findAllByType(ActivityMap)).toHaveLength(1);
      expect(
        root.root
          .findByProps({ id: 'recording-stats', 'data-kit': 'stat-strip' })
          .findAll((node) => node.props['data-kit'] === 'stat-tile')
      ).toHaveLength(4);
    }
  );

  it('draws the track on the map, read by the engine key the recording was written under', async () => {
    const reconciled = [{ ...DEMO[0], engineActivityId: 'engine-ride-1' }, ...DEMO.slice(1)];
    const phone = fakeSession(reconciled);
    const root = await mount(
      phone.wrap(<RecordingPage route={route('recording', 'recording-1')} />)
    );
    await settle();
    expect(root.root.findByType(ActivityMap).props.id).toBe('engine-ride-1');
    expect(phone.callsOf('geo.track').map((call) => call.params)).toEqual([
      { id: 'engine-ride-1' },
    ]);
  });

  it('moves the map marker to the sample under the lanes pointer', async () => {
    const reconciled = [{ ...DEMO[0], engineActivityId: 'engine-ride-1' }, ...DEMO.slice(1)];
    const root = await mount(
      fakeSession(reconciled).wrap(<RecordingPage route={route('recording', 'recording-1')} />)
    );
    expect(root.root.findByType(ActivityMap).props.position).toBeNull();
    const svg = root.root.find((node) => node.type === 'svg' && node.props.role === 'group');
    const plot = svg.findAll((node) => node.type === 'rect')[0];
    const x = Number(plot.props.x) + 0.5 * Number(plot.props.width);
    await act(async () => {
      svg.props.onPointerMove({
        clientX: x,
        button: 0,
        pointerId: 1,
        currentTarget: { getBoundingClientRect: () => ({ left: 0 }) },
      });
    });
    expect(root.root.findByType(ActivityMap).props.position).not.toBeNull();
  });

  vaultIt(
    'asks for no track, and says so in the map, where the recording has no engine key',
    async () => {
      const phone = fakeSession();
      const root = await mount(
        phone.wrap(<RecordingPage route={route('recording', 'recording-1')} />)
      );
      expect(root.root.findAllByType(ActivityMap)).toHaveLength(0);
      expect(phone.callsOf('geo.track')).toHaveLength(0);
      expect(textOf(root.root.findByProps({ id: 'recording-map' }))).toContain(
        'connectPage.recordings.noTrack'
      );
    }
  );

  it('shows a failed upload with its error and what the phone does next', async () => {
    const root = await mount(
      fakeSession().wrap(<RecordingPage route={route('recording', 'failed-ride')} />)
    );
    const panel = textOf(root.root.findByProps({ id: 'recording-status' }));
    expect(panel).toContain('recording.library.status.failed');
    expect(panel).toContain('intervals.icu timed out');
    expect(panel).toContain('connectPage.recordings.next.failed');
    // The list says once that uploads and deletes happen on the phone; the recording does not repeat it.
    expect(panel).not.toContain('connectPage.recordings.phoneActions');
  });

  it('saves the GPX and FIT of the activity the recording was written under, read by that key', async () => {
    const reconciled = [{ ...DEMO[0], engineActivityId: 'engine-ride-1' }, ...DEMO.slice(1)];
    const phone = fakeSession(reconciled);
    const root = await mount(
      phone.wrap(<RecordingPage route={route('recording', 'recording-1')} />)
    );

    await chooseExport(root, 'connectPage.export.gpxTrack');
    expect(phone.callsOf('export.activityGpx')[0]?.params).toEqual({ id: 'engine-ride-1' });
    expect(saveText).toHaveBeenCalledWith('engine-ride-1.gpx', 'application/gpx+xml', '<gpx/>');

    await chooseExport(root, 'connectPage.export.fitActivity');
    expect(phone.callsOf('export.activityFit')[0]?.params).toEqual({ id: 'engine-ride-1' });
    expect(saveBytes).toHaveBeenCalledWith(
      'engine-ride-1.fit',
      'application/vnd.ant.fit',
      Uint8Array.from([0x46, 0x49, 0x54])
    );
  });

  it('offers no export, and asks the phone for none, where the recording has no engine activity', async () => {
    const phone = fakeSession();
    const root = await mount(
      phone.wrap(<RecordingPage route={route('recording', 'recording-1')} />)
    );
    expect(buttonLabels(root)).not.toContain('connectPage.exportMenu.label');
    expect(phone.callsOf('export.activityGpx')).toHaveLength(0);
    expect(phone.callsOf('export.activityFit')).toHaveLength(0);
  });

  vaultIt(
    'disables the export the phone does not list, with the update reason beside it',
    async () => {
      const reconciled = [{ ...DEMO[0], engineActivityId: 'engine-ride-1' }, ...DEMO.slice(1)];
      const phone = fakeSession(reconciled, {
        includes: (method: string) => method !== 'export.activityGpx',
      } as unknown as readonly string[]);
      const root = await mount(
        phone.wrap(<RecordingPage route={route('recording', 'recording-1')} />)
      );
      await act(async () => {
        buttonNamed(root, 'connectPage.exportMenu.label').props.onClick();
      });
      const items = root.root.findAll(
        (node) => node.type === 'button' && node.props.role === 'menuitem'
      );
      expect(items.map((item) => textContent(item))).toEqual([
        'connectPage.export.gpxTrack',
        'connectPage.export.fitActivity',
      ]);
      expect(items[0]!.props.title).toBe('connectPage.routes.exportNeedsUpdate');
    }
  );

  vaultIt('shows a waiting upload with the next step for a pending recording', async () => {
    const root = await mount(
      fakeSession().wrap(<RecordingPage route={route('recording', 'recording-3')} />)
    );
    const panel = textOf(root.root.findByProps({ id: 'recording-status' }));
    expect(panel).toContain('recording.library.status.pending');
    expect(panel).toContain('connectPage.recordings.next.pending');
  });

  it('links to the activity the recording was written under, and to none where it has no key', async () => {
    const linked = await mount(
      fakeSession(ENGINE_RIDE).wrap(<RecordingPage route={route('recording', 'recording-1')} />)
    );
    await openMore(linked);
    expect(hrefsOf(linked)).toContain('#/activity/engine-ride-1');

    const bare = await mount(
      fakeSession().wrap(<RecordingPage route={route('recording', 'recording-1')} />)
    );
    await openMore(bare);
    expect(hrefsOf(bare).filter((href) => href.startsWith('#/activity/'))).toEqual([]);
  });

  vaultIt(
    'draws the More menu on every recording, with its open item disabled where there is no activity',
    async () => {
      const bare = await mount(
        fakeSession().wrap(<RecordingPage route={route('recording', 'recording-1')} />)
      );
      expect(buttonLabels(bare)).toContain('connectPage.activity.more');
      await openMore(bare);
      const open = bare.root.findAll(
        (node) =>
          node.type === 'button' &&
          node.props.role === 'menuitem' &&
          textContent(node) === 'connectPage.library.open'
      );
      expect(open).toHaveLength(1);
      expect(open[0]!.props.disabled).toBe(true);
    }
  );
});
