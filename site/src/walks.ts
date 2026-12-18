/**
 * How a docs picture says where it was taken: a walk, the taps that reach a screen, each by the
 * testID of what is tapped and the locale key of the label it shows. A page names a walk as
 * `{{walk ID}}`, and its caption is the labels of its steps, in the page's language, so a renamed
 * label renames the caption in every language at once.
 *
 *   "settings-backup": {
 *     "steps": [
 *       { "tab": "settings", "label": "navigation.settings" },
 *       { "group": "settings-group-keeps", "label": "settings.groupKeeps" },
 *       { "tap": "settings-nav-backup", "label": "backup.title" }
 *     ],
 *     "route": "backup-settings"
 *   }
 *
 * The first step is the tab the walk starts on, by its name in the tab group. A group step is a
 * heading the next tap sits under, and a tap step is what is pressed. `route` is the screen the
 * last step reaches, as the root stack or the tab group names it. `crop`, when present, is the
 * testID of the element on that screen the picture is cropped to, measured on screen at capture.
 *
 * A walk that reaches a page of the Connect site instead is `{ "connect": PAGE, "crop": TESTID }`:
 * PAGE is the name of one of its captures (scripts/connect-screenshots.ts) and `crop` the
 * `data-testid` of the element the picture is cut to. It has no steps, since the page is drawn
 * from the demo library by a scripted phone with no device, and its caption is its page's name.
 *
 * This file imports nothing, because a release's docs are built from its tag with the site's own
 * packages alone. The check that holds every walk to the app's source is in
 * scripts/lib/docsWalks.ts.
 */

/** The walks file, from the repository root. */
export const WALKS_FILE = 'site/src/walks.json';

/** How a page names a walk, parted by a space as a fact is. */
export const WALK_TOKEN = /\{\{walk ([^}\s]+)\}\}/g;

/** The caption's separator between two steps. */
export const CAPTION_SEPARATOR = ' › ';

export type WalkStep =
  | { tab: string; label: string }
  | { group: string; label: string }
  | { tap: string; label: string };

export interface AppWalk {
  steps: WalkStep[];
  route: string;
  /** The testID of the element on the reached screen the picture is cropped to, else the screen. */
  crop?: string;
}

/** A picture of a Connect page, taken headless: its capture name and the element it is cut to. */
export interface ConnectWalk {
  connect: string;
  /** The `data-testid` of the element on the page the picture is cropped to. */
  crop: string;
}

export type Walk = AppWalk | ConnectWalk;

export function isConnectWalk(walk: Walk): walk is ConnectWalk {
  return 'connect' in walk;
}

export type Walks = Record<string, Walk>;

/** The caption of a walk, its step labels in order, each resolved by `label`. */
export function walkCaption(
  id: string,
  walks: Walks,
  label: (key: string) => string | undefined
): string {
  const walk = walks[id];
  if (!walk) throw new Error(`no walk ${id} in ${WALKS_FILE}`);
  if (isConnectWalk(walk)) return walk.connect;
  return walk.steps
    .map((step) => {
      const text = label(step.label);
      if (text === undefined) throw new Error(`walk ${id}: ${step.label} names no label`);
      return text;
    })
    .join(CAPTION_SEPARATOR);
}
