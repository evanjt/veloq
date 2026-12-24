/**
 * @jest-environment jsdom
 *
 * Scenario: the Library's Sources section, with the athlete's intervals.icu account never
 * connected, and a health source's panel open.
 *
 * Expected behaviour: the intervals.icu row reads not connected with no account against it, the
 * note under the table says where the wellness order is set, and each health panel holds its
 * title, its Close link and a note that the source is turned on, off and given access on the
 * phone.
 */

import { SourcesPane } from '../../../web/connect/SourcesPane';
import { ReadError, type ReadState } from '../../../web/connect/query';
import { renderConnect } from '../__shared__/connectMantine';

// A read the phone has not answered: nothing held, nothing failed, and one on its way.
const pending = (): ReadState<unknown> & { retry: () => void } => ({
  data: undefined,
  loading: true,
  refreshing: false,
  error: null,
  retry: () => undefined,
});

// Each test sets the reads the pane asks for. Unset, a read is still out.
const mockReads: Record<string, unknown> = {};

jest.mock('../../../web/connect/useRead', () => ({
  ...jest.requireActual('../../../web/connect/useRead'),
  useRead: (method: string) =>
    mockReads[method] ?? {
      data: undefined,
      loading: true,
      refreshing: false,
      error: null,
      retry: () => undefined,
    },
}));

const answered = (data: object) => ({
  data,
  loading: false,
  refreshing: false,
  error: null,
  retry: () => undefined,
});

const NO_GARMIN = { status: 'off', account: null, pull: null, removal: null, replaced: null };

beforeEach(() => {
  for (const key of Object.keys(mockReads)) delete mockReads[key];
});

describe('the Sources section', () => {
  it('reads an intervals.icu account never connected as not connected, with no name', () => {
    mockReads['status.library'] = answered({ bySource: [], sources: [] });
    mockReads['garmin.state'] = answered(NO_GARMIN);
    renderConnect(<SourcesPane reads={{} as never} query={[]} />);
    const row = document.getElementById('source-row-intervals') as HTMLElement;
    const cells = [...row.querySelectorAll('td')].map((cell) => cell.textContent);
    expect(cells[0]).toBe('connectPage.sourcesTable.states.notConnected');
    expect(cells[1]).toBe('');
  });

  it('reads both account rows as loading while the library and Garmin reads are out', () => {
    mockReads['status.library'] = pending();
    mockReads['garmin.state'] = pending();
    renderConnect(<SourcesPane reads={{} as never} query={[]} />);
    const stateOf = (id: string) =>
      (document.getElementById(`source-row-${id}`) as HTMLElement).querySelectorAll('td')[0]
        ?.textContent;
    expect(stateOf('intervals')).toBe('connectPage.read.loading');
    expect(stateOf('garmin')).toBe('connectPage.read.loading');
    expect(document.body.textContent).not.toContain('connectPage.sourcesTable.states.notConnected');
  });

  it('shows a read error above the table when the library read fails', () => {
    const retry = jest.fn();
    mockReads['status.library'] = {
      data: undefined,
      loading: false,
      refreshing: false,
      error: new ReadError('failed', 'status.library'),
      retry,
    };
    mockReads['garmin.state'] = answered(NO_GARMIN);
    renderConnect(<SourcesPane reads={{} as never} query={[]} />);
    const notice = document.querySelector('[data-read-error="failed"]');
    expect(notice).not.toBeNull();
    expect(document.body.textContent).not.toContain('connectPage.sourcesTable.states.notConnected');
  });

  it('says under the table where the wellness order is set', () => {
    renderConnect(<SourcesPane reads={{} as never} query={[]} />);
    expect(document.body.textContent).toContain('connectPage.sourcesTable.wellnessOrderOnPhone');
  });

  it.each(['healthConnect', 'appleHealth'])(
    'holds the phone note in the %s panel beside its title and Close',
    (id) => {
      renderConnect(<SourcesPane reads={{} as never} query={[['selected', id]]} />);
      const panel = document.getElementById(`source-panel-${id}`) as HTMLElement;
      expect(panel.querySelector('h3')).not.toBeNull();
      expect(document.getElementById('source-panel-close')).not.toBeNull();
      expect(panel.textContent).toContain('connectPage.sourcesTable.healthOnPhone');
    }
  );
});
