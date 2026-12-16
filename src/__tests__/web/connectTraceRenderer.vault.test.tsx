/**
 * Scenario: a list shows fifty rows, each with its own trace, on a page whose maps use the light
 * base, then the list is shown again.
 *
 * Expected behaviour: one map draws every trace, each once, in the base's route colour on its
 * casing, and every row shows its own image of it; showing the list again draws nothing more.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { pagePalette } from '../../../web/connect/map/style';
import { TraceMap } from '../../../web/connect/map/TraceMap';
import { traceDeferred, traceMapsOpened } from '../../../web/connect/map/traceRenderer';
import { encodeTrack } from '../__shared__/connectDemoBase';
import { fakePhone } from '../__shared__/connectPhone';

type Listener = () => void;

/** The renderer's map, standing in for the vendored one: it draws each style it is given at once. */
class StandInMap {
  static made = 0;
  static styles: { layers: { id: string; paint?: Record<string, unknown> }[] }[] = [];
  private readonly once_ = new Map<string, Listener[]>();

  constructor() {
    StandInMap.made += 1;
    this.later('load');
  }

  private later(event: string) {
    setTimeout(() => {
      const waiting = this.once_.get(event) ?? [];
      this.once_.delete(event);
      waiting.forEach((listener) => listener());
    }, 0);
  }

  on() {
    return this;
  }

  once(event: string, listener: Listener) {
    this.once_.set(event, [...(this.once_.get(event) ?? []), listener]);
    return this;
  }

  setStyle(style: (typeof StandInMap.styles)[number]) {
    StandInMap.styles.push(style);
    this.later('idle');
    return this;
  }

  fitBounds() {
    return this;
  }

  resize() {}

  hasImage() {
    return false;
  }

  addImage() {}

  getCanvas() {
    const drawn = StandInMap.styles.length;
    return { toDataURL: () => `data:image/png;base64,trace${drawn}` };
  }
}

const ROWS = 50;

const lineOf = (row: number): [number, number][] => [
  [46.5 + row * 0.01, 6.5],
  [46.51 + row * 0.01, 6.52],
  [46.5 + row * 0.01, 6.54],
];

function List() {
  return (
    <ul>
      {Array.from({ length: ROWS }, (_, row) => (
        <li key={row}>
          <TraceMap track={encodeTrack(lineOf(row))} size="row" />
        </li>
      ))}
    </ul>
  );
}

/** The off-screen element the renderer draws in: a style to size and a place in the body. */
const standInElement = () => ({ style: {}, className: '', setAttribute: () => undefined });

beforeAll(() => {
  traceDeferred.styles = async () => jest.requireActual('../../../web/connect/map/traceStyle');
  (globalThis as { maplibregl?: unknown }).maplibregl = { Map: StandInMap };
  (globalThis as { document?: unknown }).document = {
    createElement: standInElement,
    body: { appendChild: () => undefined },
  };
});

afterAll(() => {
  delete (globalThis as { maplibregl?: unknown }).maplibregl;
  delete (globalThis as { document?: unknown }).document;
});

const imagesOf = (root: ReactTestRenderer) =>
  root.root
    .findAll((node: ReactTestInstance) => node.type === 'img')
    .map((node) => String(node.props.src));

/** Lets the stand-in map answer every draw queued so far, one timer turn each. */
async function drawAll() {
  for (let turn = 0; turn < ROWS * 2 + 4; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

it('draws fifty traces through one map, each once, and keeps them', async () => {
  const phone = fakePhone(() => undefined);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(phone.wrap(<List />));
  });
  await drawAll();

  expect(imagesOf(root)).toHaveLength(ROWS);
  expect(traceMapsOpened()).toBe(1);
  expect(StandInMap.made).toBe(1);
  expect(StandInMap.styles).toHaveLength(ROWS);
  expect(new Set(imagesOf(root)).size).toBe(ROWS);
  const line = StandInMap.styles[0]!.layers.find((layer) => layer.id === 'trace-line');
  const casing = StandInMap.styles[0]!.layers.find((layer) => layer.id === 'trace-casing');
  expect(line?.paint?.['line-color']).toBe(pagePalette('light').route);
  expect(casing?.paint?.['line-color']).toBe(pagePalette('light').casing);
  root.unmount();

  let again!: ReactTestRenderer;
  await act(async () => {
    again = create(phone.wrap(<List />));
  });
  expect(imagesOf(again)).toHaveLength(ROWS);
  await drawAll();
  expect(StandInMap.made).toBe(1);
  expect(StandInMap.styles).toHaveLength(ROWS);
  again.unmount();
});
