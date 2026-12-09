/**
 * Reads `tokens.json`, the design token file in the W3C design token format, into the flat
 * lists the generators and the connect page draw from. The file has three sets: `core` for
 * everything both themes share, and `light` and `dark` for the colours and the few other values
 * that differ by theme. This is the only
 * reader of the format, so a change to it lands here once.
 */

type Leaf<V> = { $value: V; $description?: string; $extensions?: Record<string, unknown> };
type Group<V> = { $type?: string; $description?: string; $extensions?: Record<string, unknown> } & {
  [name: string]: Leaf<V> | string | Record<string, unknown> | undefined;
};

interface Typography {
  fontFamily?: string;
  fontSize: string;
  lineHeight: string;
  fontWeight: number;
  letterSpacing?: string;
}

export interface DesignTokens {
  $description?: string;
  $extensions?: Record<string, unknown>;
  core: Record<string, Group<unknown>>;
  light: ThemeSet;
  dark: ThemeSet;
}

/** A theme's set: its colours, and the groups of other values that differ by theme. */
type ThemeSet = { color: Group<string> } & Record<string, Group<unknown>>;

/** A value that differs by theme, as the file writes it in each, aliases unresolved. */
export interface ThemedValue {
  name: string;
  type: string;
  value: Record<'light' | 'dark', string>;
  usage?: string | undefined;
}

export interface NamedValue {
  name: string;
  value: string;
  usage?: string | undefined;
  /** An easing token's control points, as the file holds them. */
  curve?: number[];
}

interface FlatTypeStyle {
  name: string;
  fontSize: string;
  lineHeight: string;
  fontWeight: number;
  letterSpacing?: string;
  usage?: string | undefined;
}

/** The flat shape: one list of named values per family, colours with a value per theme. */
export interface FlatTokenFile {
  color: {
    themes: { id: string }[];
    tokens: { name: string; value: Record<string, string>; usage?: string | undefined }[];
  };
  type: {
    fonts: { family: string; file: string; weight: string; style: string }[];
    families: Record<string, string>;
    groups: { name: string; family: string; styles: FlatTypeStyle[] }[];
  };
  spacing: { tokens: NamedValue[] };
  radius: { tokens: NamedValue[] };
  size: { tokens: NamedValue[] };
  shadow: { tokens: NamedValue[] };
  opacity: { tokens: NamedValue[] };
  icon: { tokens: NamedValue[] };
  stroke: { tokens: NamedValue[] };
  layer: { tokens: NamedValue[] };
  duration: { tokens: NamedValue[] };
  easing: { tokens: NamedValue[] };
  focus: { tokens: NamedValue[] };
  themed: { tokens: ThemedValue[] };
  web: {
    numerals?: string;
    type: FlatTypeStyle[];
    size: NamedValue[];
    radius: NamedValue[];
    space: NamedValue[];
    layout: NamedValue[];
    breakpoint: NamedValue[];
  };
}

const EXTENSION = 'fit.veloq';

/** The tokens of a group in file order, skipping its `$` keys and any subgroup. */
function entries<V>(group: Group<V> | undefined): [string, Leaf<V>][] {
  if (!group) throw new Error('a token group is missing');
  return Object.entries(group).filter(
    (entry): entry is [string, Leaf<V>] =>
      !entry[0].startsWith('$') &&
      typeof entry[1] === 'object' &&
      entry[1] !== null &&
      '$value' in entry[1]
  );
}

function extension<T>(node: { $extensions?: Record<string, unknown> }, key: string): T | undefined {
  const own = node.$extensions?.[EXTENSION] as Record<string, unknown> | undefined;
  return own?.[key] as T | undefined;
}

/** A value as the flat lists carry it: numbers as written, a curve as CSS. */
function text(value: unknown, leaf: Leaf<unknown>): string {
  const css = extension<string>(leaf, 'css');
  if (css !== undefined) return css;
  if (Array.isArray(value)) return `cubic-bezier(${value.join(', ')})`;
  return String(value);
}

function named(group: Group<unknown> | undefined): NamedValue[] {
  return entries(group).map(([name, leaf]) => ({
    name,
    value: text(leaf.$value, leaf),
    usage: leaf.$description,
    ...(Array.isArray(leaf.$value) && { curve: leaf.$value as number[] }),
  }));
}

function style(name: string, leaf: Leaf<unknown>): FlatTypeStyle {
  const value = leaf.$value as Typography;
  return {
    name,
    fontSize: value.fontSize,
    lineHeight: value.lineHeight,
    fontWeight: value.fontWeight,
    ...(value.letterSpacing !== undefined && { letterSpacing: value.letterSpacing }),
    usage: leaf.$description,
  };
}

const COLOUR_ALIAS = /^\{color\.([a-z0-9-]+)\}$/;

/** A colour reference as the flat file writes it: `{color.blue-600}` is `{blue-600}`. */
function colour(value: string): string {
  const alias = COLOUR_ALIAS.exec(value.trim())?.[1];
  return alias === undefined ? value : `{${alias}}`;
}

const FAMILY_REF = /^\{type\.family\.([a-z0-9-]+)\}$/;

function numerals(web: Group<unknown>): { numerals?: string } {
  const value = extension<string>(web, 'numerals');
  return value === undefined ? {} : { numerals: value };
}

export function legacyTokenFile(file: DesignTokens): FlatTokenFile {
  const core = file.core;
  const type = core.type;
  if (!type) throw new Error('a token group is missing: core.type');
  const light = entries(file.light.color);
  const dark = new Map(entries(file.dark.color));
  const lightNames = light.map(([name]) => name).join();
  if (lightNames !== [...dark.keys()].join()) {
    throw new Error('the light and dark sets name different colour tokens');
  }

  const groups = Object.entries(type)
    .filter(([key, value]) => !key.startsWith('$') && key !== 'family' && typeof value === 'object')
    .map(([name, group]) => {
      const styles = entries(group as Group<unknown>);
      const first = styles[0]?.[1].$value as Typography | undefined;
      const family = FAMILY_REF.exec(first?.fontFamily ?? '')?.[1];
      if (!family) throw new Error(`type group ${name} names no font family`);
      return { name, family, styles: styles.map(([n, leaf]) => style(n, leaf)) };
    });

  const themed = Object.keys(file.light)
    .filter((group) => group !== 'color')
    .flatMap((group) => {
      const lightGroup = file.light[group];
      const darkGroup = new Map(entries(file.dark[group]));
      const rows = entries(lightGroup);
      if (rows.map(([name]) => name).join() !== [...darkGroup.keys()].join()) {
        throw new Error(`the light and dark sets name different ${group} tokens`);
      }
      return rows.map(([name, leaf]) => {
        const type = (leaf as { $type?: string }).$type ?? lightGroup?.$type;
        if (!type) throw new Error(`themed token ${name} has no type`);
        return {
          name,
          type,
          value: { light: String(leaf.$value), dark: String(darkGroup.get(name)?.$value) },
          usage: leaf.$description,
        };
      });
    });
  if (Object.keys(file.dark).join() !== Object.keys(file.light).join()) {
    throw new Error('the light and dark sets hold different groups');
  }

  const web = core.web as Group<unknown>;
  const webGroup = (key: string) => web[key] as Group<unknown>;

  return {
    color: {
      themes: [{ id: 'light' }, { id: 'dark' }],
      tokens: light.map(([name, leaf]) => ({
        name,
        value: { light: colour(leaf.$value), dark: colour(dark.get(name)?.$value ?? '') },
        usage: leaf.$description,
      })),
    },
    type: {
      fonts: extension(type, 'fonts') ?? [],
      families: Object.fromEntries(
        entries(type.family as Group<unknown>).map(([name, leaf]) => [name, String(leaf.$value)])
      ),
      groups,
    },
    spacing: { tokens: named(core.spacing) },
    radius: { tokens: named(core.radius) },
    size: { tokens: named(core.size) },
    shadow: { tokens: named(core.shadow) },
    opacity: { tokens: named(core.opacity) },
    icon: { tokens: named(core.icon) },
    stroke: { tokens: named(core.stroke) },
    layer: { tokens: named(core.layer) },
    duration: { tokens: named(core.duration) },
    easing: { tokens: named(core.easing) },
    focus: { tokens: named(core.focus) },
    themed: { tokens: themed },
    web: {
      ...numerals(web),
      type: entries(webGroup('type')).map(([name, leaf]) => style(name, leaf)),
      size: named(webGroup('size')),
      radius: named(webGroup('radius')),
      space: named(webGroup('space')),
      layout: named(webGroup('layout')),
      breakpoint: named(webGroup('breakpoint')),
    },
  };
}
