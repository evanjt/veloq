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
 * The first step is the tab the walk starts on, by its name in the tab group, or a link: a screen
 * opened by its address, `{ "link": "activity/demo-test-0" }`, the path after `veloq://`, for a
 * screen no tap on a tab reaches the same way. A walk may start instead on a screen that is not a
 * tab, the sign-in screen, drawn before demo mode is entered:
 * `{ "start": TESTID, "label": KEY, "open": TESTID }` names the testID of the screen and optionally
 * a control pressed that leaves the screen where it is, as a section that unfolds. The label is the
 * control's when one is pressed, since the control may sit below the fold, and the screen's when
 * not. A link, and a tap on a row that shows data and no label of its own, take no label unless
 * they name one, and a step with none adds nothing to the caption. A tap step may carry `shows`,
 * text the app draws from data, such as an athlete's name, which the screen is read for in place of
 * the label. A group step is a
 * heading the next tap sits under, and a tap step is what is pressed. `route` is the screen the
 * last step reaches, as the root stack or the tab group names it. `crop`, when present, is the
 * testID of the element on that screen the picture is cropped to, measured on screen at capture.
 *
 * Six steps reach what a label key alone cannot:
 *
 *   { "page": "sections", "label": "trainingScreen.sections" }
 *       a page of the screen's strip of pages, pressed by its tab, `tab-<page>`
 *   { "row": "section-row", "at": 0, "names": "routes.sectionWord" }
 *       the row at a place in a list, `<row>-<at>`, which shows the athlete's own data (a
 *       section's name), so `names` is the key the caption calls it by and is never read off
 *       the screen
 *   { "sheet": "section-rename-button", "label": "sections.renameTitle" }
 *       a control that opens a sheet or a menu over the screen; `label` is the title the sheet
 *       shows, and the step passes once that title is on screen
 *   { "family": "insight-card-", "label": "insights.howCalculated" }
 *       the first on screen of a family of ids that share a prefix, `<family><id>`, for a row whose
 *       id and sentence are data and so name no fixed id; it opens a sheet like a `sheet` step, and
 *       `label` is a title the sheet shows
 *   { "choose": "edit-bounds", "label": "sections.editBounds" }
 *       an entry of the menu a sheet step opened, by the `key` the menu gives it, pressed where
 *       its label is shown, since a menu's entries carry no testID of their own
 *
 *   { "field": "search", "label": "feed.searchPlaceholder" }
 *       the screen's header search field, pressed by the control the platform draws for it, which
 *       carries no testID; `label` is the placeholder the field shows once it is open
 *
 *   { "scroll": "week-plan-card" }
 *       the page is dragged until the element's top sits under the pinned bar at the head of the
 *       page, or at the head of the page when it has none, so a card taller than the screen shows
 *       from its first row. It presses nothing and has no label, so it adds nothing to the caption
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
  | { start: string; label: string; open?: string }
  | { group: string; label: string }
  | { tap: string; label?: string; shows?: string }
  | { page: string; label: string }
  | { row: string; at: number; names: string }
  | { sheet: string; label: string }
  | { family: string; label: string }
  | { choose: string; label: string }
  | { field: string; label: string }
  | { link: string; label?: string }
  | { scroll: string };

/** The key a step is captioned by: what it shows, or for a row of data, what it names. */
export function stepCaptionKey(step: WalkStep): string | undefined {
  if ('names' in step) return step.names;
  return 'label' in step ? step.label : undefined;
}

/**
 * The testID of the element a step presses, or undefined for a tab, pressed by the tab bar's, for
 * a menu entry, pressed by its label, and for a link, which presses nothing.
 */
export function stepTestId(step: WalkStep): string | undefined {
  if ('group' in step) return step.group;
  if ('start' in step) return step.start;
  if ('tap' in step) return step.tap;
  if ('page' in step) return `tab-${step.page}`;
  if ('row' in step) return `${step.row}-${step.at}`;
  if ('sheet' in step) return step.sheet;
  if ('scroll' in step) return step.scroll;
  return undefined;
}

export interface AppWalk {
  steps: WalkStep[];
  route: string;
  /** The testID of the element on the reached screen the picture is cropped to, else the screen. */
  crop?: string;
  /** The label the reached screen's header shows, when the page sets a title of its own. */
  title?: string;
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
    .flatMap((step) => {
      const key = stepCaptionKey(step);
      return key === undefined ? [] : [key];
    })
    .map((key) => {
      const text = label(key);
      if (text === undefined) throw new Error(`walk ${id}: ${key} names no label`);
      // A value put into a label on screen, such as a count, is left out of the caption.
      return text.replace(/\s*\(?\{\{[^}]+\}\}\)?/g, '').trim();
    })
    .join(CAPTION_SEPARATOR);
}
