/**
 * Scenario: the connect page's stylesheet guard matched a declaration's property name with
 * `[a-z-]+`, so a custom property ending in a digit (`--line-0: #d1495b;`) was never read and a
 * hex palette overrode the app's token colours without a refusal.
 *
 * Expected behaviour: a colour literal in a digit-suffixed custom property is refused, a token
 * reference is accepted, and a pixel length with a var() fallback is refused.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { initFixtureRepo, gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-connect-css.mjs');
const roots: string[] = [];

function run(
  css: string,
  generated?: string,
  script?: string,
  extra: Record<string, string> = {}
): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-css-'));
  roots.push(root);
  mkdirSync(join(root, 'web/connect'), { recursive: true });
  writeFileSync(join(root, 'web/connect/page.css'), css);
  if (script !== undefined) writeFileSync(join(root, 'web/connect/layer.ts'), script);
  for (const [name, text] of Object.entries(extra)) {
    mkdirSync(join(root, 'web/connect', dirname(name)), { recursive: true });
    writeFileSync(join(root, 'web/connect', name), text);
  }
  if (generated !== undefined)
    writeFileSync(join(root, 'web/connect/tokens.generated.css'), generated);
  initFixtureRepo(root);
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
      env: gitFreeEnv(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

it('refuses a colour literal in a custom property whose name ends in a digit', () => {
  const { status, output } = run(':root {\n  --line-0: #d1495b;\n}\n');

  expect(status).toBe(1);
  expect(output).toContain('web/connect/page.css:2 a colour literal');
});

it('accepts a digit-suffixed custom property that reads a token', () => {
  expect(
    run(
      ':root {\n  --line-0: var(--colour-chart-series);\n}\n',
      ':root {\n  --colour-chart-series: #336699;\n}\n'
    ).status
  ).toBe(0);
});

it('refuses a pixel length kept as a var() fallback', () => {
  const { status, output } = run('.a {\n  gap: var(--space-md, 16px);\n}\n');

  expect(status).toBe(1);
  expect(output).toContain('a pixel length in gap');
});

it('refuses a read of a phone type role', () => {
  const { status, output } = run('.a {\n  font-size: var(--type-screenTitle-size);\n}\n');

  expect(status).toBe(1);
  expect(output).toContain(
    'web/connect/page.css:2 reads the phone type role --type-screenTitle-size'
  );
});

it('refuses a var() whose custom property no stylesheet defines', () => {
  const { status, output } = run('.a {\n  color: var(--undefined);\n}\n');

  expect(status).toBe(1);
  expect(output).toContain('web/connect/page.css:2 reads --undefined, which nothing defines');
});

it('accepts a read of a kit palette shade, which the provider sets from the theme at run time', () => {
  const { status } = run('.a {\n  color: var(--mantine-color-red-8);\n}\n');

  expect(status).toBe(0);
});

it('refuses a read of a kit variable outside the palette that no sheet sets', () => {
  const { status, output } = run('.a {\n  color: var(--mantine-typo-tint);\n}\n');

  expect(status).toBe(1);
  expect(output).toContain('reads --mantine-typo-tint, which nothing defines');
});

it('accepts a var() defined in the same stylesheet or in the generated file', () => {
  const { status } = run(
    ':root {\n  --local: var(--web-type-body-size);\n}\n.a {\n  width: var(--local);\n  font-size: var(--web-type-body-size);\n}\n',
    ':root {\n  --web-type-body-size: 14px;\n}\n'
  );

  expect(status).toBe(0);
});

it('refuses a read of a phone radius role', () => {
  const { status, output } = run(
    '.a {\n  border-radius: var(--radius-md);\n}\n',
    ':root {\n  --radius-md: 12px;\n}\n'
  );

  expect(status).toBe(1);
  expect(output).toContain('web/connect/page.css:2 reads the phone role --radius-md');
});

it('refuses a read of a phone size role', () => {
  const { status, output } = run(
    '.a {\n  width: var(--size-icon);\n}\n',
    ':root {\n  --size-icon: 24px;\n}\n'
  );

  expect(status).toBe(1);
  expect(output).toContain('web/connect/page.css:2 reads the phone role --size-icon');
});

it('accepts the web radius scale and the web spacing scale', () => {
  const { status } = run(
    '.a {\n  border-radius: var(--web-radius-md);\n  gap: var(--web-space-sm);\n}\n',
    ':root {\n  --web-radius-md: 6px;\n  --web-space-sm: 0.5rem;\n}\n'
  );

  expect(status).toBe(0);
});

it('refuses a pixel height on a .ui- selector', () => {
  const { status, output } = run('.ui-button {\n  min-height: 36px;\n}\n');

  expect(status).toBe(1);
  expect(output).toContain('web/connect/page.css:2 a pixel length in min-height');
});

it('refuses a pixel height in an attribute-qualified .ui- rule', () => {
  const { status } = run(".ui-button[data-size='md'] {\n  height: 36px;\n}\n");

  expect(status).toBe(1);
});

it('refuses a pixel height on any rule and accepts a token height', () => {
  const generated = ':root {\n  --web-size-control: 1.875rem;\n}\n';

  expect(run('.chart {\n  height: 12px;\n}\n', generated).status).toBe(1);
  expect(run('.ui-button {\n  min-height: var(--web-size-control);\n}\n', generated).status).toBe(
    0
  );
});

describe('colours written in TypeScript', () => {
  it.each([
    ["const a = '#ff7a00';", 'a colour literal'],
    ["const a = 'rgb(1, 2, 3)';", 'a colour literal'],
    ["const a = 'oklch(0.7 0.1 50)';", 'a colour literal'],
    ["const a = 'lab(50 20 30)';", 'a colour literal'],
    ["const a = 'color(display-p3 1 0 0)';", 'a colour literal'],
    ["const paint = { 'line-color': 'orange' };", 'a named colour'],
  ])('refuses %s', (script, message) => {
    const { status, output } = run('.a {\n  display: block;\n}\n', undefined, `${script}\n`);

    expect(status).toBe(1);
    expect(output).toContain(`web/connect/layer.ts:1 ${message}`);
  });

  it('refuses a token name the generated file does not define', () => {
    const { status, output } = run(
      '.a {\n  gap: var(--space-sm);\n}\n',
      ':root {\n  --colour-known: #336699;\n  --space-sm: 8px;\n}\n',
      "const a = 'var(--colour-known)';\nconst b = 'var(--colour-missing)';\n"
        .replace('var(--colour-known)', '--colour-known')
        .replace('var(--colour-missing)', '--colour-missing')
    );

    expect(status).toBe(1);
    expect(output).toContain('web/connect/layer.ts:2 reads --colour-missing');
    expect(output).not.toContain('web/connect/layer.ts:1');
  });

  it('accepts a comment that names a colour and a token read', () => {
    const { status } = run(
      '.a {\n  gap: var(--web-space-sm);\n}\n',
      ':root {\n  --colour-known: #336699;\n  --web-space-sm: 0.5rem;\n}\n',
      "// the brush is #ff7a00 on the phone\nconst a = 'var(--colour-known)';\n"
    );

    expect(status).toBe(0);
  });
});

describe('every declaration on a stylesheet line', () => {
  it('refuses a colour literal after the first declaration', () => {
    const { status, output } = run(
      '.a { gap: var(--space-sm); color: #fff; }\n',
      ':root {\n  --space-sm: 8px;\n}\n'
    );

    expect(status).toBe(1);
    expect(output).toContain('web/connect/page.css:1 a colour literal');
  });

  it.each(['oklch(0.7 0.1 50)', 'lab(50 20 30)', 'lch(50 20 30)', 'color(srgb 1 0 0)', 'tomato'])(
    'refuses %s',
    (value) => {
      const { status } = run(`.a {\n  color: ${value};\n}\n`);

      expect(status).toBe(1);
    }
  );

  it('accepts a mix of tokens', () => {
    const { status } = run(
      '.a {\n  color: color-mix(in srgb, var(--c) 60%, transparent);\n}\n',
      ':root {\n  --c: #336699;\n}\n'
    );

    expect(status).toBe(0);
  });
});

it('refuses a z-index literal, which a stacking rung would replace', () => {
  const { status, output } = run('.ui-table th {\n  z-index: 1;\n}\n');

  expect(status).toBe(1);
  expect(output).toContain('web/connect/page.css:2 a z-index literal');
});

it('refuses a z-index whose var() fallback is a literal', () => {
  const { status, output } = run(
    '.a {\n  z-index: var(--layer-sticky, 10);\n}\n',
    ':root {\n  --layer-sticky: 10;\n}\n'
  );

  expect(status).toBe(1);
  expect(output).toContain('web/connect/page.css:2 a z-index literal');
});

it('accepts a z-index that reads a layer token', () => {
  const { status } = run(
    '.a {\n  z-index: var(--layer-sticky);\n}\n',
    ':root {\n  --layer-sticky: 10;\n}\n'
  );

  expect(status).toBe(0);
});

describe('the length rule', () => {
  it.each([
    ['padding', 'padding: 12px;'],
    ['width', 'width: 20px;'],
    ['a custom property', '--inset: 10px;'],
    ['a negative margin', 'margin-top: -7px;'],
    ['a shadow offset', 'box-shadow: inset 3px 0 0 var(--colour-x);'],
    ['a clamp bound', 'height: clamp(280px, 19vw, 520px);'],
  ])('refuses a pixel length in %s', (_, declaration) => {
    const { status, output } = run(
      `.a {\n  ${declaration}\n}\n`,
      ':root {\n  --colour-x: #fff;\n}\n'
    );

    expect(status).toBe(1);
    expect(output).toContain('a pixel length in');
  });

  it('accepts a one pixel hairline and a rem length', () => {
    expect(
      run('.a {\n  border: 1px solid transparent;\n  margin: -1px;\n  padding: 0.75rem;\n}\n')
        .status
    ).toBe(0);
  });

  it('accepts the root declaration', () => {
    expect(run('html {\n  font-size: clamp(100%, 0.5vw + 0.55rem, 125%);\n}\n').status).toBe(0);
  });
});

describe('a media or container query breaks at a breakpoint token', () => {
  const BREAKPOINTS =
    ':root {\n  --web-breakpoint-md: 56.25rem;\n  --web-breakpoint-lg: 68.75rem;\n}\n';
  const query = (condition: string) => `${condition} {\n  .a {\n    gap: 1rem;\n  }\n}\n`;

  it.each([
    ['a pixel media width', '@media (max-width: 900px)'],
    ['a pixel container width', '@container content (min-width: 976px)'],
    ['a pixel width in range syntax', '@container (900px <= width < 1100px)'],
  ])('refuses %s, which does not follow the reader text size', (_shape, condition) => {
    const { status, output } = run(query(condition), BREAKPOINTS);

    expect(status).toBe(1);
    expect(output).toContain('web/connect/page.css:1 a pixel breakpoint');
  });

  it('refuses a rem width that no breakpoint token holds', () => {
    const { status, output } = run(query('@media (min-width: 61rem)'), BREAKPOINTS);

    expect(status).toBe(1);
    expect(output).toContain('web/connect/page.css:1 a breakpoint 61rem that is no token');
  });

  it('accepts a width a breakpoint token holds, in either query and in range syntax', () => {
    const css = [
      query('@media (max-width: 56.25rem)'),
      query('@container content (min-width: 68.75rem)'),
      query('@container (56.25rem <= width < 68.75rem)'),
      query('@media (prefers-reduced-motion: reduce)'),
    ].join('');

    expect(run(css, BREAKPOINTS).status).toBe(0);
  });
});

describe('motion and elevation read tokens', () => {
  it.each([
    ['a duration literal', 'a {\n  transition: color 150ms;\n}\n', 'a motion literal'],
    [
      'an easing keyword',
      'a {\n  transition: color var(--duration-quick) ease-in-out;\n}\n',
      'a motion literal',
    ],
    [
      'a bezier curve',
      'a {\n  animation: spin var(--duration-loop) cubic-bezier(0.4, 0, 0.2, 1);\n}\n',
      'a motion literal',
    ],
    ['a seconds literal', 'a {\n  animation-duration: 1.5s;\n}\n', 'a motion literal'],
    [
      'a shadow literal',
      'a {\n  box-shadow: 0 0.125rem 0.25rem currentcolor;\n}\n',
      'a shadow literal',
    ],
  ])('refuses %s', (_name, css, message) => {
    const { status, output } = run(css);

    expect(status).toBe(1);
    expect(output).toContain(message);
  });

  it('accepts duration, easing and shadow tokens, an inset edge and no shadow', () => {
    const css =
      'a {\n  transition: color var(--motion-state);\n  box-shadow: var(--shadow-card);\n}\n' +
      'b {\n  box-shadow: inset 0.1875rem 0 0 var(--colour-zone-1);\n}\n' +
      'c {\n  box-shadow: none;\n  animation: none;\n}\n';

    expect(
      run(
        css,
        ':root {\n  --motion-state: 150ms ease;\n  --shadow-card: 0 1px 2px #000;\n  --colour-zone-1: #fff;\n}\n'
      ).status
    ).toBe(0);
  });
});

describe('motion has one owner, the block in ui/motion.css', () => {
  it.each([
    [
      'a page transition naming a duration token',
      'a {\n  transition: color var(--duration-quick) var(--easing-standard);\n}\n',
    ],
    [
      'a page animation naming an easing token',
      'a {\n  animation: spin var(--motion-loop-duration) var(--easing-standard);\n}\n',
    ],
    [
      'a transition longhand naming a duration token',
      'a {\n  transition-duration: var(--duration-instant);\n}\n',
    ],
  ])('refuses %s', (_name, css) => {
    const { status, output } = run(css);

    expect(status).toBe(1);
    expect(output).toContain('web/connect/page.css:2 a motion value outside the motion block');
  });

  it('refuses a transition with a literal time, as a page stylesheet would write one', () => {
    const { status, output } = run('a {\n  transition: color 200ms;\n}\n');

    expect(status).toBe(1);
    expect(output).toContain('a motion literal');
  });

  it("accepts a read of the block's properties, none, and the block reading the scale", () => {
    const block = ':root {\n  --motion-state: var(--duration-quick) var(--easing-standard);\n}\n';
    const { status } = run(
      'a {\n  transition: color var(--motion-state), opacity var(--motion-state);\n}\nb {\n  transition: none;\n}\n',
      ':root {\n  --duration-quick: 150ms;\n  --easing-standard: ease;\n}\n',
      undefined,
      { 'ui/motion.css': block }
    );

    expect(status).toBe(0);
  });
});

it.each(['--space-md', '--screen-padding', '--card-padding', '--card-margin'])(
  'refuses a read of the phone spacing token %s',
  (name) => {
    const { status, output } = run(
      `.a {\n  padding: var(${name});\n}\n`,
      `:root {\n  ${name}: 16px;\n}\n`
    );

    expect(status).toBe(1);
    expect(output).toContain(`web/connect/page.css:2 reads the phone role ${name}`);
  }
);

it('accepts a read of the web spacing scale', () => {
  expect(
    run('.a {\n  padding: var(--web-space-md);\n}\n', ':root {\n  --web-space-md: 1rem;\n}\n')
      .status
  ).toBe(0);
});

describe('sizes set from script', () => {
  const guard = (script: string) => run('', undefined, script);

  it('refuses a numeric height on a sparkline and a numeric split pane width', () => {
    const sparkline = guard('const a = <Sparkline range="fit" height={32} lines={[]} />;\n');
    expect(sparkline.status).toBe(1);
    expect(sparkline.output).toContain('web/connect/layer.ts:1 a pixel size prop');

    const pane = guard('const a = <SplitPane defaultWidth={760} minWidth={480} />;\n');
    expect(pane.status).toBe(1);
    expect(pane.output).toContain('a pixel size prop');
  });

  it('refuses a window width compared against a literal', () => {
    const a = guard('const wide = window.innerWidth >= 1600;\n');
    expect(a.status).toBe(1);
    expect(a.output).toContain('web/connect/layer.ts:1 a window width compared with a literal');
    expect(guard('if (width >= 1600) return all;\n').status).toBe(1);
    expect(guard('const narrow = 900 > innerWidth;\n').status).toBe(1);
  });

  it('accepts a size read in rem, a bitmap canvas and a comparison of measured values', () => {
    expect(guard('const a = <Sparkline height={SPARK_REM} />;\n').status).toBe(0);
    expect(guard('const wide = rems >= 80;\n').status).toBe(0);
    expect(guard('const a = width >= minimum;\n').status).toBe(0);
    expect(guard('<canvas\n  ref={canvas}\n  width={360}\n  height={360}\n/>\n').status).toBe(0);
  });
});

describe('the web scale', () => {
  const generated = ':root {\n  --web-space-sm: 0.5rem;\n}\n';

  it('refuses a stylesheet read of a --web property the generated file lacks, though a page defines it', () => {
    const { status, output } = run(
      ':root {\n  --web-gap-odd: 0.4rem;\n}\n.a {\n  gap: var(--web-gap-odd);\n}\n',
      generated
    );

    expect(status).toBe(1);
    expect(output).toContain(
      'web/connect/page.css:5 reads --web-gap-odd, which the token file does not define'
    );
  });

  it('refuses a script read of a --web property the generated file lacks', () => {
    const { status, output } = run(
      '.a {\n  gap: var(--web-space-sm);\n}\n',
      generated,
      "export const gap = 'var(--web-space-odd)';\n"
    );

    expect(status).toBe(1);
    expect(output).toContain(
      'web/connect/layer.ts:1 reads --web-space-odd, which the token file does not define'
    );
  });

  it('accepts a read of a --web property the generated file defines', () => {
    expect(
      run(
        '.a {\n  gap: var(--web-space-sm);\n}\n',
        generated,
        "export const gap = 'var(--web-space-sm)';\n"
      ).status
    ).toBe(0);
  });
});

describe('font weights', () => {
  const FACES =
    [400, 600, 700]
      .map(
        (weight) =>
          `@font-face {\n  font-family: 'Manrope';\n  font-weight: ${weight};\n  src: url('../../assets/fonts/Manrope-${weight}.woff2') format('woff2');\n}\n`
      )
      .join('') + ':root {\n  --web-type-body-weight: 400;\n}\n';

  it('refuses a font weight that no loaded face declares', () => {
    const { status, output } = run('.a {\n  font-weight: 500;\n}\n', FACES);

    expect(status).toBe(1);
    expect(output).toContain(
      'web/connect/page.css:2 a font weight 500 that no loaded face declares'
    );
  });

  it('accepts a weight a face declares, a keyword that names one, and a token read', () => {
    const { status } = run(
      '.a {\n  font-weight: 600;\n}\n.b {\n  font-weight: normal;\n}\n.c {\n  font-weight: bold;\n}\n.d {\n  font-weight: var(--web-type-body-weight);\n}\n',
      FACES
    );

    expect(status).toBe(0);
  });
});
