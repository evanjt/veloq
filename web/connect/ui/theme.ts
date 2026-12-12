// The page's component-kit theme, built from the token file's web group, generated into `webTokens.generated.ts`. Every colour is a read of
// a `--colour-*` property, which the page's tokens set per scheme, so the kit follows the page's
// light and dark choice. Lengths are rem: the root font size is fluid and the athlete's browser
// default scales it, so a length written in rem follows both.

import {
  Button,
  createTheme,
  Input,
  DEFAULT_THEME,
  defaultCssVariablesResolver,
  defaultVariantColorsResolver,
  mergeMantineTheme,
  type CSSVariablesResolver,
  type VariantColorsResolver,
  type MantineColorsTuple,
  type MantineTheme,
} from '@mantine/core';

import { durationTokens } from '../../../src/theme/tokens.generated';
import { webTokens as web } from './webTokens.generated';

/** The px of a token length, as a rem count at the browser's default of 16 px. */
function rem(value: string): string {
  const px = Number.parseFloat(value);
  return `${px / 16}rem`;
}

const type = (name: string) => {
  const style = web.type.find((entry) => entry.name === name);
  if (!style) throw new Error(`web type ${name} is not in the token file`);
  return style;
};
const size = (name: string) => {
  const entry = web.size.find((item) => item.name === name);
  if (!entry) throw new Error(`web size ${name} is not in the token file`);
  return entry.value;
};
const radius = (name: string) => {
  const entry = web.radius.find((item) => item.name === name);
  if (!entry) throw new Error(`web radius ${name} is not in the token file`);
  return entry.value;
};

const read = (name: string) => `var(--colour-${name})`;
const ramp = (names: string[]) => names.map(read) as unknown as MantineColorsTuple;

// The primary filled shade is index 6 and its hover is index 7. Both read the action roles, which
// hold the app's brand blue in light and its dark-scheme step in dark.
const brand = ramp([
  'blue-50',
  'blue-100',
  'blue-200',
  'blue-300',
  'blue-400',
  'blue-500',
  'action-primary',
  'action-primary-hover',
  'blue-800',
  'blue-900',
]);

// A hue the app has no ramp for reads the nearest role family: the shade 0 to 2 are the family's
// background, 3 to 7 its fill and 8 to 9 its text.
const family = (background: string, fill: string, text: string) =>
  ramp([background, background, background, fill, fill, fill, fill, fill, text, text]);

const danger = family('error-bg', 'danger-fill', 'error-text');
const success = family('success-bg', 'success-fill', 'success-text');
const warning = family('warning-bg', 'warning-fill', 'warning-text');
const gold = ramp([
  'gold-50',
  'gold-100',
  'gold-300',
  'gold-300',
  'gold-400',
  'gold-500',
  'gold-600',
  'gold-700',
  'gold-800',
  'gold-900',
]);

// Mantine sizes a control from a size name. The page's controls are the desktop heights, so the
// extra-small size reads the compact control and every other size the standard one.
const controlHeight = (sizeName: unknown) =>
  rem(size(sizeName === 'xs' ? 'control-small' : 'control'));

// An overlay's motion is the page's, the same durations `motion.css` reads for `--motion-open` and
// `--motion-close`. The kit's overlays take their transition from these defaults and not from a
// stylesheet, because the kit sets them inline. A fade changes opacity and moves nothing, so it
// holds under reduced motion too.
const overlayMotion = {
  transitionProps: {
    transition: 'fade',
    duration: durationTokens['duration-quick'],
    exitDuration: durationTokens['duration-instant'],
    timingFunction: 'var(--easing-enter)',
  },
} as const;

/** Mantine's own colour names, each one read from the app's colour tokens. */
const colors = {
  // The role names the kit's own controls draw in, beside Mantine's hue names.
  danger,
  success,
  warning,
  achievement: gold,
  blue: brand,
  brand,
  indigo: brand,
  cyan: brand,
  teal: brand,
  violet: brand,
  grape: brand,
  pink: danger,
  red: danger,
  orange: warning,
  yellow: gold,
  lime: success,
  green: success,
  gray: ramp([
    'neutral-25',
    'neutral-50',
    'neutral-100',
    'neutral-200',
    'neutral-300',
    'neutral-400',
    'neutral-500',
    'neutral-600',
    'neutral-700',
    'neutral-900',
  ]),
  dark: ramp([
    'neutral-100',
    'neutral-200',
    'neutral-300',
    'neutral-400',
    'neutral-600',
    'neutral-700',
    'neutral-900',
    'neutral-950',
    'neutral-950',
    'neutral-950',
  ]),
};

// Mantine's body and text variables are the page's surface and text roles in each scheme, so a
// component that draws on the body sits on the surface and its text reads the text role. The rest
// of Mantine's default resolution is kept. The provider passes this resolver to Mantine.
export const veloqCssVariables: CSSVariablesResolver = (theme) => {
  const base = defaultCssVariablesResolver(theme);
  const roles = {
    '--mantine-color-body': read('surface'),
    '--mantine-color-text': read('text-primary'),
  };
  return { ...base, light: { ...base.light, ...roles }, dark: { ...base.dark, ...roles } };
};

// The role pair a light control in each family colour draws: its background role under its text
// role. Mantine's own light variant reads the colour ramp's first shade as the text, which is the
// background role in dark and not a readable text there.
const FAMILY_PAIRS: Record<string, readonly [string, string]> = {
  danger: ['error-bg', 'error-text'],
  pink: ['error-bg', 'error-text'],
  red: ['error-bg', 'error-text'],
  success: ['success-bg', 'success-text'],
  lime: ['success-bg', 'success-text'],
  green: ['success-bg', 'success-text'],
  warning: ['warning-bg', 'warning-text'],
  orange: ['warning-bg', 'warning-text'],
};

const veloqVariantColors: VariantColorsResolver = (input) => {
  const base = defaultVariantColorsResolver(input);
  const pair = input.variant === 'light' && input.color ? FAMILY_PAIRS[input.color] : undefined;
  if (!pair) return base;
  return { ...base, background: read(pair[0]), hover: read(pair[0]), color: read(pair[1]) };
};

export const veloqTheme = createTheme({
  colors,
  variantColorResolver: veloqVariantColors,
  primaryColor: 'brand',
  primaryShade: { light: 6, dark: 6 },
  // Mantine reads white and black as the fixed lightest and darkest of every scheme, under the
  // default button label, the filled label and the checkmark. The tokens' white and near-black
  // hold in both schemes; the surface and text roles are set through the body and text variables.
  white: read('neutral-0'),
  black: read('neutral-950'),
  fontFamily: 'var(--font-sans)',
  fontFamilyMonospace: 'var(--font-mono)',
  headings: {
    fontFamily: 'var(--font-sans)',
    fontWeight: String(type('heading').fontWeight),
    sizes: {
      h1: { fontSize: rem(type('display').fontSize), lineHeight: rem(type('display').lineHeight) },
      h2: { fontSize: rem(type('heading').fontSize), lineHeight: rem(type('heading').lineHeight) },
      h3: { fontSize: rem(type('title').fontSize), lineHeight: rem(type('title').lineHeight) },
      h4: {
        fontSize: rem(type('bodyLarge').fontSize),
        lineHeight: rem(type('bodyLarge').lineHeight),
      },
      h5: { fontSize: rem(type('body').fontSize), lineHeight: rem(type('body').lineHeight) },
      h6: { fontSize: rem(type('small').fontSize), lineHeight: rem(type('small').lineHeight) },
    },
  },
  fontSizes: {
    xs: rem(type('caption').fontSize),
    sm: rem(type('small').fontSize),
    md: rem(type('body').fontSize),
    lg: rem(type('bodyLarge').fontSize),
    xl: rem(type('title').fontSize),
  },
  lineHeights: {
    xs: rem(type('caption').lineHeight),
    sm: rem(type('small').lineHeight),
    md: rem(type('body').lineHeight),
    lg: rem(type('bodyLarge').lineHeight),
    xl: rem(type('title').lineHeight),
  },
  radius: {
    xs: rem(radius('sm')),
    sm: rem(radius('sm')),
    md: rem(radius('md')),
    lg: rem(radius('lg')),
    xl: rem(radius('lg')),
  },
  defaultRadius: 'md',
  components: {
    // A button pads from the web space scale and sets its label in the strong style of its
    // size. A secondary button's edge is the control boundary.
    Button: Button.extend({
      vars: (_theme, props) => {
        const small = props.size === 'xs';
        return {
          root: {
            '--button-height': controlHeight(props.size),
            '--button-padding-x': small ? 'var(--web-space-sm-plus)' : 'var(--web-space-md)',
            '--button-fz': small
              ? 'var(--web-type-caption-strong-size)'
              : 'var(--web-type-body-strong-size)',
            ...(props.variant === 'default'
              ? { '--button-bd': 'var(--stroke-1) solid var(--colour-control-boundary)' }
              : {}),
          },
        };
      },
    }),
    Input: Input.extend({
      vars: (_theme, props) => ({
        wrapper: { '--input-height': controlHeight(props.size) },
      }),
    }),
    Popover: { defaultProps: overlayMotion },
    Menu: { defaultProps: overlayMotion },
    Tooltip: { defaultProps: overlayMotion },
    Combobox: { defaultProps: overlayMotion },
    Modal: { defaultProps: overlayMotion },
    // Mantine draws a dialog's title row as a header, a second banner beside the page's own.
    ModalHeader: { defaultProps: { component: 'div' } },
  },
  other: { numerals: 'var(--web-numerals)' },
});

/** The theme as the provider resolves it: the app's overrides over Mantine's defaults. */
export function resolvedTheme(): MantineTheme {
  return mergeMantineTheme(DEFAULT_THEME, veloqTheme);
}
