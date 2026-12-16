/**
 * Scenario: the connect page's root font size and web scale tokens are read as stylesheet text.
 *
 * Expected behaviour: the guard passes the fluid rem root and fails a pixel root, a root without
 * the text size multiplier, a larger choice under 1 and a pixel length in the tokens.
 */

import { fixture, removeFixtures, runRule } from '../__shared__/sourceRulesFixture';

afterAll(removeFixtures);

const GOOD_CSS = [
  'html {',
  '  --text-scale: 1;',
  '  font-size: calc(clamp(100%, 0.5vw + 0.55rem, 125%) * var(--text-scale, 1));',
  '}',
  "html[data-text-size='smaller'] { --text-scale: 0.875; }",
  "html[data-text-size='larger'] { --text-scale: 1.125; }",
].join('\n');
const GOOD_TOKENS =
  ':root {\n  --web-size-control: 1.875rem;\n  --web-type-body-size: 0.875rem;\n}\n';

function runGuard(css: string, tokens: string) {
  const root = fixture({
    'web/connect/connect.css': css,
    'web/connect/tokens.generated.css': tokens,
  });
  return runRule('connect-root-scale', root);
}

describe('connect-root-scale', () => {
  it('passes a fluid rem root with the multiplier and rem tokens', () => {
    expect(runGuard(GOOD_CSS, GOOD_TOKENS).status).toBe(0);
  });

  it('fails a root written in pixels', () => {
    const css = GOOD_CSS.replace('clamp(100%, 0.5vw + 0.55rem, 125%)', 'clamp(100%, 8px, 125%)');
    const result = runGuard(css, GOOD_TOKENS);
    expect(result.status).toBe(1);
    expect(result.output).toContain('pixel');
  });

  it('fails a root the text size multiplier does not scale', () => {
    const css = GOOD_CSS.replace(' * var(--text-scale, 1)', '');
    expect(runGuard(css, GOOD_TOKENS).output).toContain('--text-scale');
  });

  it('fails a larger choice that is not over 1', () => {
    const css = GOOD_CSS.replace('1.125', '0.95');
    expect(runGuard(css, GOOD_TOKENS).output).toContain('larger');
  });

  it('fails a pixel length in the web scale tokens', () => {
    const tokens = GOOD_TOKENS.replace('1.875rem', '30px');
    expect(runGuard(GOOD_CSS, tokens).output).toContain('--web-size-control');
  });

  it('fails when the tokens hold no web scale', () => {
    expect(runGuard(GOOD_CSS, ':root {}\n').output).toContain('no web scale token');
  });
});
