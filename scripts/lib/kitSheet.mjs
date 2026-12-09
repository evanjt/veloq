// The component kit's stylesheets narrowed to what the page's scripts can draw.
//
// Each kit component names its elements with hashed classes (`m_` and hex digits), and its
// stylesheet carries rules for all of them. A class no built script names is on no element the
// page draws, so a rule every one of whose selectors needs such a class can match nothing.
// `narrowKitSheet` drops those rules, and the selectors of a list that need one, from minified
// CSS. Only a class in a selector's own compounds decides: one inside a pseudo-class's argument,
// such as `:not(.m_x)` or `:where(.m_x, .m_y)`, can match without it, so it is left alone.

const KIT_CLASS = /\bm_[0-9a-f]{5,}\b/g;

/** Every kit class named in `text`, the built scripts of the page. */
export function kitClasses(text) {
  return new Set(text.match(KIT_CLASS) ?? []);
}

/** The index of the quote that closes the string opening at `at`. */
function stringEnd(css, at) {
  for (let i = at + 1; i < css.length; i++) {
    if (css[i] === '\\') i++;
    else if (css[i] === css[at]) return i;
  }
  throw new Error(`a string opening at ${at} does not close`);
}

/**
 * Walks `css` from `from`, skipping strings, comments and escapes, and calls `visit` with each
 * other character's index and its depth in parentheses and brackets. Stops when `visit` returns
 * true, and returns that index, or the length when it never does.
 */
function walk(css, from, visit) {
  let depth = 0;
  for (let i = from; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") {
      i = stringEnd(css, i);
      continue;
    }
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) throw new Error(`a comment opening at ${i} does not close`);
      i = end + 1;
      continue;
    }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (visit(i, c, depth)) return i;
  }
  return css.length;
}

/** The index of the `}` that closes the block opening at `open`. */
function blockEnd(css, open) {
  let depth = 0;
  const end = walk(css, open, (_, c) => {
    if (c === '{') depth++;
    else if (c === '}') depth--;
    return depth === 0;
  });
  if (end === css.length) throw new Error(`a block opening at ${open} does not close`);
  return end;
}

/** A selector list split at its top-level commas. */
function selectors(list) {
  const parts = [];
  let start = 0;
  walk(list, 0, (i, c, depth) => {
    if (c === ',' && depth === 0) {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
    return false;
  });
  parts.push(list.slice(start));
  return parts;
}

/** The selector with its strings, escapes and parenthesised or bracketed arguments blanked. */
function ownCompounds(selector) {
  let out = '';
  walk(selector, 0, (_, c, depth) => {
    out += depth > 0 || c === ')' || c === ']' ? ' ' : c;
    return false;
  });
  return out;
}

const canMatch = (selector, used) =>
  (ownCompounds(selector).match(KIT_CLASS) ?? []).every((name) => used.has(name));

/** Conditional groups, whose bodies are rule lists to narrow in turn. */
const GROUP = /^@(?:media|supports|layer|container|scope)\b/i;

/** The minified sheet `css` without the rules no element named by `used` can match. */
export function narrowKitSheet(css, used) {
  let out = '';
  let at = 0;
  while (at < css.length) {
    const stop = walk(css, at, (_, c, depth) => depth === 0 && (c === '{' || c === ';'));
    if (stop === css.length || css[stop] === ';') {
      out += css.slice(at, stop + 1);
      at = stop + 1;
      continue;
    }
    const prelude = css.slice(at, stop);
    const end = blockEnd(css, stop);
    const body = css.slice(stop + 1, end);
    at = end + 1;
    if (prelude.trimStart().startsWith('@')) {
      if (!GROUP.test(prelude.trimStart())) {
        out += `${prelude}{${body}}`;
        continue;
      }
      const inner = narrowKitSheet(body, used);
      if (inner.trim()) out += `${prelude}{${inner}}`;
      continue;
    }
    const kept = selectors(prelude).filter((selector) => canMatch(selector, used));
    if (kept.length) out += `${kept.join(',')}{${body}}`;
  }
  return out;
}
