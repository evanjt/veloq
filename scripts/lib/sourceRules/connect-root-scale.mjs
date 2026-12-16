import { named } from './shared.mjs';

// The connect page sizes everything in rem from a fluid root, so the browser's own font setting,
// its zoom and the athlete's text size choice all reach every length.
//
// Checked in web/connect/connect.css: the root font size is a clamp of a percent minimum, a
// viewport-width plus rem preferred term and a percent maximum, holds no pixel length and is
// multiplied by `var(--text-scale, 1)`, and the smaller text size sets a multiplier under 1 and
// the larger one over 1. Checked in web/connect/tokens.generated.css: every web type, size,
// radius and layout length is written in rem.
const CSS = 'web/connect/connect.css';
const TOKENS = 'web/connect/tokens.generated.css';

function scaleFailures(css, tokens) {
  const failures = [];

  const declaration = /html\s*\{[^}]*font-size:\s*([^;]+);/.exec(css)?.[1].trim() ?? '';
  const terms = /clamp\(([^()]+)\)/.exec(declaration)?.[1].split(',') ?? [];
  if (terms.length !== 3) {
    failures.push('connect.css: the root font size is not a clamp of three terms');
  } else {
    const [min, preferred, max] = terms.map((term) => term.trim());
    if (!/^[\d.]+%$/.test(min) || !/^[\d.]+%$/.test(max)) {
      failures.push('connect.css: the root clamp bounds are not percentages');
    }
    const parts = preferred.split('+').map((term) => term.trim());
    if (parts.length !== 2 || !/^[\d.]+vw$/.test(parts[0]) || !/^[\d.]+rem$/.test(parts[1])) {
      failures.push('connect.css: the root clamp preferred term is not viewport width plus rem');
    }
  }
  if (/px/.test(declaration)) failures.push('connect.css: the root font size holds a pixel length');
  if (!/\*\s*var\(--text-scale,\s*1\)/.test(declaration)) {
    failures.push('connect.css: the root font size is not scaled by var(--text-scale, 1)');
  }

  const multiplier = (choice) =>
    Number(
      new RegExp(
        `html\\[data-text-size=['"]${choice}['"]\\]\\s*\\{[^}]*--text-scale:\\s*([\\d.]+)`
      ).exec(css)?.[1]
    );
  const smaller = multiplier('smaller');
  const larger = multiplier('larger');
  if (!(smaller > 0 && smaller < 1))
    failures.push('connect.css: the smaller text size is not a multiplier in (0, 1)');
  if (!(larger > 1)) failures.push('connect.css: the larger text size is not a multiplier over 1');

  const lengths = tokens
    .split('\n')
    .filter((line) => /^\s*--web-(type-[a-zA-Z]+-(size|line)|size|radius|layout)-/.test(line));
  if (lengths.length === 0) failures.push('tokens.generated.css: no web scale token found');
  for (const line of lengths) {
    if (/px/.test(line)) failures.push(`tokens.generated.css: a pixel length: ${line.trim()}`);
  }

  return failures;
}

export default {
  catches:
    'a pixel length in the connect page root font size or the web scale tokens, so browser zoom, the browser font setting and the text size choice stop reaching the page',
  pathspec: [CSS, TOKENS],
  check(sources) {
    const missing = named(sources, [CSS, TOKENS]);
    return missing.length > 0 ? missing : scaleFailures(sources.get(CSS), sources.get(TOKENS));
  },
  fix: 'write the root font size and web scale tokens in rem, scaled by var(--text-scale, 1)',
};
