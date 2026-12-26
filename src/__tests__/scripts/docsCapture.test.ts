/**
 * Scenario: a docs walk starts on the sign-in screen and opens a control on it that sits below the
 * fold, so the control is not in the dump until the run scrolls to it.
 *
 * Expected behaviour: a start step with an open control is judged on the screen itself, and the
 * control's label is checked once the control is on screen. A start step with no control keeps
 * checking its label on the screen.
 */
import {
  judgeStep,
  type Bounds,
  type ScreenNode,
  type StepContext,
} from '../../../scripts/lib/docsCapture';

const FULL: Bounds = { left: 0, top: 0, right: 1080, bottom: 2400 };

function node(id: string, bounds: Bounds, desc = '', children: ScreenNode[] = []): ScreenNode {
  const at: ScreenNode = { id, text: '', desc, bounds, selected: false, parent: null, children };
  for (const child of children) child.parent = at;
  return at;
}

const context: StepContext = {
  labels: (key) => (key === 'login.otherWays' ? ['Other ways in'] : []),
  groups: new Set(),
  tabButton: () => undefined,
};

const signIn = { start: 'login-screen', label: 'login.otherWays', open: 'login-other-ways-button' };

it('judges a start step with a control on the screen itself, not the control below the fold', () => {
  const screen = node('login-screen', FULL, '', [
    node(
      'login-garmin-start-button',
      { left: 84, top: 900, right: 996, bottom: 1030 },
      'Add your Garmin key'
    ),
  ]);

  expect(judgeStep(signIn, [screen], context)).toEqual({ node: screen });
});

it('still checks the label of a start step that opens no control', () => {
  const screen = node('login-screen', FULL, '', [
    node(
      'login-garmin-start-button',
      { left: 84, top: 900, right: 996, bottom: 1030 },
      'Add your Garmin key'
    ),
  ]);

  expect(judgeStep({ start: 'login-screen', label: 'login.otherWays' }, [screen], context)).toEqual(
    {
      problem: 'login-screen does not show login.otherWays (Other ways in)',
    }
  );
});

it('is not on screen when the start screen is absent from the dump', () => {
  expect(judgeStep(signIn, [], context)).toEqual({});
});
