/**
 * Scenario: a strength session the phone is recording stays one click away from every page of the
 * linked browser, and the strength page offers its link only while that session runs.
 *
 * Expected behaviour: the top bar holds a link to the live page while a session runs, naming its
 * exercise and set, and holds no link when the engine answers no session or the phone refuses the
 * read; the link's address is the live page's; the strength page holds its live link only while a
 * session runs.
 */

import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';

import { pageFor } from '../../../web/connect/pages';
import { StrengthPage } from '../../../web/connect/pages/Strength';
import type { PageProps } from '../../../web/connect/pages/types';
import { parse } from '../../../web/connect/router';
import { LiveSessionLink } from '../../../web/connect/shell/LiveSessionLink';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

const results = demoResults() as unknown as Record<string, unknown>;
const demoLive = results['strength.live'] as {
  session: { exercises: { displayName: string }[]; currentExercise: number };
};
const demoExercise = demoLive.session.exercises[demoLive.session.currentExercise].displayName;

const NO_SESSION = { session: null, focus: null };

/** A phone whose live read answers `live` (or refuses it, when given an error), and whose other reads are the demo library's. */
function phoneWith(live: unknown) {
  return fakePhone((method) => {
    if (method === 'strength.live') {
      if (live instanceof Error) throw live;
      return live;
    }
    if (method in results) return results[method];
    throw new Error(`unexpected read ${method}`);
  });
}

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

const byId = (root: ReactTestRenderer, id: string) =>
  root.root.findAll((node) => node.props.id === id && typeof node.type === 'string');

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

describe('the live session link in the top bar', () => {
  it('links to the live page and names the exercise and set while a session runs', async () => {
    const root = await mount(phoneWith(results['strength.live']).wrap(<LiveSessionLink />));
    const [link] = byId(root, 'topbar-live');
    expect(link.props.href).toBe('#/live');
    expect(pageFor(parse(link.props.href)).key).toBe('live');
    expect(textOf(link)).toContain(demoExercise);
    expect(textOf(link)).toContain('connectPage.live.setOf');
    root.unmount();
  });

  it('holds no link when the engine answers no session', async () => {
    const root = await mount(phoneWith(NO_SESSION).wrap(<LiveSessionLink />));
    expect(byId(root, 'topbar-live')).toHaveLength(0);
    root.unmount();
  });

  it('holds no link when the phone refuses the read', async () => {
    const root = await mount(
      phoneWith(new Error('the phone did not answer')).wrap(<LiveSessionLink />)
    );
    expect(byId(root, 'topbar-live')).toHaveLength(0);
    root.unmount();
  });
});

describe('the strength page live link', () => {
  const strengthProps = (hash: string) =>
    ({ route: parse(hash), session: undefined, snapshot: undefined }) as unknown as PageProps;

  it('is offered only while a session runs', async () => {
    const running = await mount(
      phoneWith(results['strength.live']).wrap(<StrengthPage {...strengthProps('#/strength')} />)
    );
    expect(byId(running, 'strength-live')).toHaveLength(1);
    expect(byId(running, 'strength-live')[0].props.href).toBe('#/live');
    running.unmount();

    const idle = await mount(
      phoneWith(NO_SESSION).wrap(<StrengthPage {...strengthProps('#/strength')} />)
    );
    expect(byId(idle, 'strength-live')).toHaveLength(0);
    idle.unmount();
  });
});
