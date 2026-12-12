// Reads C prototypes from a header and `extern "C"` signatures from Rust, and
// puts both into one spelling so they can be compared.

export type Prototype = { name: string; ret: string; params: string[] };

const stripComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');

/** One C type, with nullability and spacing dropped: `const char *_Nullable` is `const char*`. */
const cType = (raw: string): string => {
  const tokens = raw
    .replace(/_Nullable|_Nonnull|_Null_unspecified/g, ' ')
    .replace(/\*/g, ' * ')
    .split(/\s+/)
    .filter(Boolean);
  const last = tokens[tokens.length - 1];
  const named = tokens.length >= 2 && /^\w+$/.test(last) && last !== 'const';
  const typeTokens = named ? tokens.slice(0, -1) : tokens;
  return typeTokens.join(' ').replace(/ \*/g, '*').replace(/\* /g, '*');
};

/** Every `veloq_*` prototype a header declares. */
export const headerPrototypes = (header: string): Prototype[] =>
  [...stripComments(header).matchAll(/([\w\s*]*?)\b(veloq_\w+)\s*\(([^)]*)\)\s*;/g)].map((m) => {
    const params = m[3].trim() === 'void' || m[3].trim() === '' ? [] : m[3].split(',');
    return { name: m[2], ret: cType(m[1]), params: params.map(cType) };
  });

const RUST_TYPES: Record<string, string> = {
  '()': 'void',
  bool: 'bool',
  u8: 'uint8_t',
  u16: 'uint16_t',
  u32: 'uint32_t',
  u64: 'uint64_t',
  i32: 'int32_t',
  i64: 'int64_t',
  usize: 'size_t',
  c_char: 'char',
  c_void: 'void',
};

/** One Rust type in C's spelling. A type outside the map keeps its Rust name, so it never matches. */
const rustType = (raw: string): string => {
  let rest = raw.trim();
  let stars = '';
  let constant = false;
  for (let m = rest.match(/^\*(const|mut)\s+/); m; m = rest.match(/^\*(const|mut)\s+/)) {
    constant = m[1] === 'const';
    stars += '*';
    rest = rest.slice(m[0].length);
  }
  const base = RUST_TYPES[rest] ?? rest;
  // A `const` on the innermost pointer qualifies the pointee.
  return `${constant && stars ? 'const ' : ''}${base}${stars}`;
};

const splitParams = (list: string): string[] =>
  list
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

/** The `extern "C"` function named `name` in `source`, or undefined. */
export const rustPrototype = (source: string, name: string): Prototype | undefined => {
  const m = new RegExp(`extern "C" fn ${name}\\s*\\(([^)]*)\\)\\s*(?:->\\s*([^{]+?))?\\s*\\{`).exec(
    source
  );
  if (!m) return undefined;
  return {
    name,
    ret: m[2] ? rustType(m[2]) : 'void',
    params: splitParams(m[1]).map((p) => rustType(p.slice(p.indexOf(':') + 1))),
  };
};

/** What differs between a header's prototype and the Rust function, one line each. */
export const prototypeMismatches = (header: Prototype, rust: Prototype | undefined): string[] => {
  if (!rust) return [`${header.name}: no extern "C" fn in Rust`];
  const out: string[] = [];
  if (header.ret !== rust.ret) out.push(`${header.name}: returns ${header.ret}, Rust ${rust.ret}`);
  if (header.params.length !== rust.params.length) {
    out.push(`${header.name}: takes ${header.params.length} arguments, Rust ${rust.params.length}`);
  } else {
    header.params.forEach((p, i) => {
      if (p !== rust.params[i])
        out.push(`${header.name}: argument ${i} is ${p}, Rust ${rust.params[i]}`);
    });
  }
  return out;
};
