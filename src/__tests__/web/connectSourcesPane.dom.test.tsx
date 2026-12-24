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
import { renderConnect } from '../__shared__/connectMantine';

jest.mock('../../../web/connect/useRead', () => ({
  ...jest.requireActual('../../../web/connect/useRead'),
  useRead: () => ({ data: undefined, loading: false, error: null }),
}));

describe('the Sources section', () => {
  it('reads an intervals.icu account never connected as not connected, with no name', () => {
    renderConnect(<SourcesPane reads={{} as never} query={[]} />);
    const row = document.getElementById('source-row-intervals') as HTMLElement;
    const cells = [...row.querySelectorAll('td')].map((cell) => cell.textContent);
    expect(cells[0]).toBe('connectPage.sourcesTable.states.notConnected');
    expect(cells[1]).toBe('');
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
