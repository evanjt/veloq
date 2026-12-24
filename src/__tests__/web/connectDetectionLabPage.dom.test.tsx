/**
 * @jest-environment jsdom
 *
 * Scenario: the athlete opens the detection lab against the demo phone, moves a section slider,
 * keeps or discards what they tried, and leaves with values that differ from the saved ones.
 *
 * Expected behaviour: a released slider asks the preview's start, progress and take in that
 * order and writes no setting, and a released grouping control asks one grouping run; Keep, once confirmed, sends one section config write carrying the
 * values under trial and nothing else; Discard sends no write; a start the phone refuses as busy
 * says so; leaving with changed values asks first. The detection settings offer the lab only on a
 * phone that lists the preview methods. Keep is enabled only for the values the lab has drawn: a
 * changed value that is refused, still running or failed leaves it off.
 */

import { act, fireEvent, screen, within } from '@testing-library/react';
import { useEffect, useState } from 'react';

import { DetectionPane } from '../../../web/connect/DetectionPane';
import { DetectionLab } from '../../../web/connect/pages/DetectionLab';
import { parse } from '../../../web/connect/router';
import { ToastProvider } from '../../../web/connect/ui';
import { QueryProvider } from '../../../web/connect/useRead';
import { demoScript } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';
import { answerAsk } from '../__shared__/connectPhoneShim';
import { renderConnect } from '../__shared__/connectMantine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

// The map draws through the renderer and the app's theme, which the dom project does not load; the
// controls, the asks and the writes are what these tests drive.
jest.mock('../../../web/connect/map/MapPane', () => ({
  MapPane: (props: { children?: unknown }) => props.children ?? null,
}));
jest.mock('../../../web/connect/map/MapControls', () => ({
  useMapStyle: () => ({ base: 'light', setBase: () => {}, terrain: false, setTerrain: () => {} }),
  MapLayersPanel: () => null,
}));
jest.mock('../../../web/connect/map/labLayers', () => ({
  sectionsLabSpec: () => ({ sources: {}, layers: [] }),
  groupingLabSpec: () => ({ sources: {}, layers: [] }),
  routesBox: () => null,
  sectionsBox: () => null,
}));

const SCRIPT = demoScript({ browserFingerprint: 'a', phoneProof: 'b', phoneFingerprint: 'c' });

const SETTING_WRITES = [
  'detection.setSectionConfig',
  'detection.setStrictness',
  'detection.setEnabled',
];
const LAB_ASKS = [
  'detection.previewStart',
  'detection.previewProgress',
  'detection.previewTake',
  'detection.previewCancel',
];

/**
 * The demo phone. A finished run's payload carries the config its start was asked, as the engine
 * does, so a preview of the values under trial is taken as one; the fixture's own config is the
 * same for every run and would match none of them.
 */
function demoPhone(over: Record<string, unknown> = {}, methods?: readonly string[]) {
  let started: object | null = null;
  return fakePhone((method, params) => {
    if (method in over) return over[method];
    if (SETTING_WRITES.includes(method)) return {};
    if (method === 'detection.previewStart') started = (params as { config: object }).config;
    const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
    if (answer.error !== undefined) throw new Error(answer.error);
    const taken = answer.result as { payload: { config: object } | null } | undefined;
    if (method === 'detection.previewTake' && taken?.payload && started) {
      return { payload: { ...taken.payload, config: started } };
    }
    return answer.result;
  }, methods);
}

/** The lab as the shell draws it: the route read from the address, again on every change. */
function Shell() {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const follow = () => setRoute(parse(location.hash));
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return route.screen === 'detection' ? <DetectionLab route={route} /> : null;
}

async function settle() {
  for (let at = 0; at < 12; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function open(hash: string, phone = demoPhone()) {
  history.replaceState(null, '', `${location.pathname}${hash}`);
  renderConnect(
    <QueryProvider client={phone.queries}>
      <ToastProvider dismissLabel="Dismiss">
        <Shell />
      </ToastProvider>
    </QueryProvider>
  );
  await settle();
  return phone;
}

const labAsks = (phone: ReturnType<typeof demoPhone>) =>
  phone.calls.map((call) => call.method).filter((method) => LAB_ASKS.includes(method));
const settingWrites = (phone: ReturnType<typeof demoPhone>) =>
  phone.calls.filter((call) => SETTING_WRITES.includes(call.method));

async function release(field: string) {
  const slider = document.querySelector(`#detection-lab-${field}-slider`)!;
  const thumb = within(slider as HTMLElement).getByRole('slider');
  await act(async () => {
    fireEvent.keyDown(thumb, { key: 'ArrowRight' });
  });
  await settle();
}

const keepButton = () => document.querySelector('#detection-lab-keep') as HTMLButtonElement;

describe('the detection lab page', () => {
  it('opens on the live catalogue and runs nothing until a slider is released', async () => {
    const phone = await open('#/detection');
    expect(phone.callsOf('detection.previewCurrent')).toEqual([
      { method: 'detection.previewCurrent', params: { lat: 46.2, lng: 7.35 } },
    ]);
    expect(labAsks(phone)).toEqual([]);
    expect(document.querySelector('#detection-lab-map')?.getAttribute('data-state')).toBe(
      'current'
    );
  });

  it('asks start, progress and take in order on a released slider, and writes no setting', async () => {
    const phone = await open('#/detection');
    await release('minActivities');
    expect(labAsks(phone)).toEqual([
      'detection.previewStart',
      'detection.previewProgress',
      'detection.previewTake',
    ]);
    expect(phone.callsOf('detection.previewStart')[0]?.params).toEqual({
      lat: 46.2,
      lng: 7.35,
      config: {
        proximityThreshold: 50,
        minSectionLength: 300,
        maxSectionLength: 3_000,
        minActivities: 4,
        divergenceThreshold: 30,
      },
    });
    expect(settingWrites(phone)).toEqual([]);
    expect(location.hash).toBe('#/detection?minActivities=4');
    expect(document.querySelector('#detection-lab-map')?.getAttribute('data-state')).toBe(
      'complete'
    );
    expect(document.querySelectorAll('#detection-lab-changes tbody tr')).toHaveLength(1);
  });

  it('sends one section config write with the values under trial on Keep and Confirm', async () => {
    const phone = await open('#/detection?minActivities=2');
    await act(async () => {
      fireEvent.click(document.querySelector('#detection-lab-keep')!);
    });
    expect(settingWrites(phone)).toEqual([]);
    const dialog = screen.getByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'settings.previewKeep' }));
    });
    await settle();
    expect(settingWrites(phone)).toEqual([
      {
        method: 'detection.setSectionConfig',
        params: {
          proximityThreshold: 50,
          minSectionLength: 300,
          maxSectionLength: 3_000,
          minActivities: 2,
          divergenceThreshold: 30,
        },
      },
    ]);
    expect(location.hash).toBe('#/detection');
  });

  it('writes nothing on Discard, drops the values under trial and returns to the live catalogue', async () => {
    const phone = await open('#/detection?area=1027%3A162&minActivities=2');
    expect(phone.callsOf('detection.previewStart')).toHaveLength(1);
    await act(async () => {
      fireEvent.click(document.querySelector('#detection-lab-discard')!);
    });
    await settle();
    expect(settingWrites(phone)).toEqual([]);
    expect(location.hash).toBe('#/detection?area=1027%3A162');
    expect(phone.callsOf('detection.previewStart')).toHaveLength(1);
    expect(document.querySelector('#detection-lab-map')?.getAttribute('data-state')).toBe(
      'current'
    );
  });

  it('says the phone is busy and keeps what it drew when the start is refused', async () => {
    const phone = await open(
      '#/detection',
      demoPhone({ 'detection.previewStart': { outcome: 'busy', retryAtMs: null, hold: null } })
    );
    await release('minActivities');
    expect(labAsks(phone)).toEqual(['detection.previewStart']);
    expect(document.querySelector('[data-notice="busy"]')?.textContent).toBe(
      'connectPage.detectionLab.busy'
    );
    expect(document.querySelector('#detection-lab-map')?.getAttribute('data-state')).toBe(
      'current'
    );
  });

  it('asks one grouping run per released grouping control, and writes no setting', async () => {
    const phone = await open('#/detection?mode=grouping');
    expect(phone.callsOf('detection.groupingPreview').map((call) => call.params)).toEqual([
      { strictness: { minMatchPct: 75, endpointThreshold: 200 } },
    ]);
    await release('endpointThreshold');
    expect(phone.callsOf('detection.groupingPreview').map((call) => call.params)).toEqual([
      { strictness: { minMatchPct: 75, endpointThreshold: 200 } },
      { strictness: { minMatchPct: 75, endpointThreshold: 210 } },
    ]);
    expect(labAsks(phone)).toEqual([]);
    expect(settingWrites(phone)).toEqual([]);
    expect(location.hash).toBe('#/detection?mode=grouping&endpointThreshold=210');
  });

  it('asks before leaving with values that differ from the saved ones', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    await open('#/detection?minActivities=2');
    await act(async () => {
      history.replaceState(null, '', `${location.pathname}#/activities`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(confirm).toHaveBeenCalledWith('connectPage.detectionLab.leave');
    expect(location.hash).toBe('#/detection?minActivities=2');
    confirm.mockRestore();
  });

  it('draws the header with the subtitle and the mode switch at the end, and no values heading', async () => {
    await open('#/detection');
    const lab = document.querySelector('#detection-lab')!;
    expect(lab.textContent).toContain('connectPage.detectionLab.subtitle');
    expect(lab.querySelector('[data-kit="page-header-end"] #detection-lab-mode')).not.toBeNull();
    expect(document.querySelector('#detection-lab-values-title')).toBeNull();
    expect(document.querySelector('.lab-area-index')?.textContent).toBe('1');
  });

  it('keeps Keep disabled until a preview of the values under trial is drawn', async () => {
    await open(
      '#/detection?minActivities=2',
      demoPhone({ 'detection.previewStart': { outcome: 'busy', retryAtMs: null, hold: null } })
    );
    expect((document.querySelector('#detection-lab-keep') as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('enables Keep once the preview of the values under trial is drawn', async () => {
    await open('#/detection?minActivities=2');
    expect((document.querySelector('#detection-lab-keep') as HTMLButtonElement).disabled).toBe(
      false
    );
  });

  it('keeps Keep disabled when a changed value is refused, while the map still shows the older preview', async () => {
    const over: Record<string, unknown> = {};
    await open('#/detection?minActivities=5', demoPhone(over));
    expect(keepButton().disabled).toBe(false);
    over['detection.previewStart'] = { outcome: 'busy', retryAtMs: null, hold: null };
    await release('minActivities');
    expect(location.hash).toBe('#/detection?minActivities=6');
    expect(document.querySelector('[data-notice="busy"]')).not.toBeNull();
    expect(document.querySelector('#detection-lab-map')?.getAttribute('data-state')).toBe(
      'complete'
    );
    expect(keepButton().disabled).toBe(true);
  });

  it.each([
    [
      'a run in progress',
      {
        'detection.previewProgress': {
          state: 'running',
          phase: 'matching',
          completed: 3,
          total: 6,
          percent: 50,
        },
      },
    ],
    [
      'a failed run',
      {
        'detection.previewProgress': {
          state: 'failed',
          phase: '',
          completed: 0,
          total: 0,
          percent: 0,
        },
      },
    ],
  ])('keeps Keep disabled after a changed value starts %s', async (_, after) => {
    const over: Record<string, unknown> = {};
    await open('#/detection?minActivities=5', demoPhone(over));
    expect(keepButton().disabled).toBe(false);
    Object.assign(over, after);
    await release('minActivities');
    expect(location.hash).toBe('#/detection?minActivities=6');
    expect(keepButton().disabled).toBe(true);
  });

  it('keeps Keep disabled while a run is in flight for the values the drawn preview ran with', async () => {
    const over: Record<string, unknown> = {};
    await open('#/detection?minActivities=5', demoPhone(over));
    expect(keepButton().disabled).toBe(false);
    over['detection.previewProgress'] = {
      state: 'running',
      phase: 'matching',
      completed: 3,
      total: 6,
      percent: 50,
    };
    await release('minActivities');
    const input = document.querySelector('#detection-lab-minActivities') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { value: '5' } });
    });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    await settle();
    expect(location.hash).toBe('#/detection?minActivities=5');
    expect(document.querySelector('#detection-lab-progress')).not.toBeNull();
    expect(keepButton().disabled).toBe(true);
  });

  it('keeps Keep disabled in sections mode while a strictness value is under trial, which only the grouping mode draws', async () => {
    await open('#/detection?minActivities=5&endpointThreshold=210');
    expect(keepButton().disabled).toBe(true);
  });

  it('keeps Keep disabled in grouping mode while a section value is under trial, which only the sections mode draws', async () => {
    await open('#/detection?mode=grouping&minActivities=5&endpointThreshold=210');
    expect(keepButton().disabled).toBe(true);
  });

  it('enables Keep in grouping mode once the grouping of the strictness under trial is drawn', async () => {
    await open('#/detection?mode=grouping&endpointThreshold=210');
    expect(keepButton().disabled).toBe(false);
  });

  it('draws the held notice above the map, outside the controls', async () => {
    await open(
      '#/detection?minActivities=2',
      demoPhone({ 'detection.previewStart': { outcome: 'held', retryAtMs: null, hold: null } })
    );
    const held = document.querySelector('[data-notice="held"]')!;
    expect(held.closest('#detection-lab-hold')).not.toBeNull();
    expect(held.closest('#detection-lab-controls')).toBeNull();
  });

  it('words a held start by the cause the phone names, and generically with none', async () => {
    await open(
      '#/detection?minActivities=2',
      demoPhone({
        'detection.previewStart': {
          outcome: 'held',
          retryAtMs: null,
          hold: { elevationWaiting: { remaining: 4 } },
        },
      })
    );
    expect(document.querySelector('[data-notice="held"]')!.textContent).toBe(
      'sections.detectionHeldElevationWaiting'
    );
  });

  it('draws a running preview as a card over the map with a determinate bar', async () => {
    await open(
      '#/detection?minActivities=2',
      demoPhone({
        'detection.previewProgress': {
          state: 'running',
          phase: 'matching',
          completed: 3,
          total: 6,
          percent: 50,
        },
      })
    );
    const card = document.querySelector('#detection-lab-map #detection-lab-progress')!;
    expect(card).not.toBeNull();
    expect(card.querySelector('progress')?.getAttribute('value')).toBe('50');
    expect(card.querySelector('.lab-progress-counts')?.textContent).toBe(
      'connectPage.detectionLab.runCounts'
    );
    expect(document.querySelector('#detection-lab-controls #detection-lab-progress')).toBeNull();
  });

  it('draws the grouping legend over the map and the library count beside the new one', async () => {
    await open('#/detection?mode=grouping');
    const legend = document.querySelector('#detection-lab-map #detection-lab-legend')!;
    expect(legend.querySelectorAll('li')).toHaveLength(3);
    expect(document.querySelector('#detection-lab-grouping-counts li')?.textContent).toContain(
      'connectPage.detectionLab.groupingNowThen'
    );
  });
});

describe('the way into the lab from the detection settings', () => {
  async function pane(methods?: readonly string[]) {
    const phone = demoPhone({}, methods);
    renderConnect(
      <QueryProvider client={phone.queries}>
        <ToastProvider dismissLabel="Dismiss">
          <DetectionPane />
        </ToastProvider>
      </QueryProvider>
    );
    await settle();
  }

  it('offers Preview on the map on a phone that lists the preview methods', async () => {
    await pane();
    expect(document.querySelector('#detection-lab-entry')?.getAttribute('href')).toBe(
      '#/detection'
    );
  });

  it('offers no way in on a phone that does not list them', async () => {
    await pane(['link.hello', 'detection.settings', 'detection.setSectionConfig']);
    expect(document.querySelector('#detection-pane')).not.toBeNull();
    expect(document.querySelector('#detection-lab-entry')).toBeNull();
  });
});
