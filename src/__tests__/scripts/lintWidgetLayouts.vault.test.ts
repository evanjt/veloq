import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-widget-layouts.mjs');

function runGuard(root: string): { status: number; output: string } {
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

const roots: string[] = [];

const NS = 'xmlns:android="http://schemas.android.com/apk/res/android"';

const DIMENS = `<resources>
  <dimen name="widget_padding">16dp</dimen>
  <dimen name="widget_gap">8dp</dimen>
  <dimen name="widget_text_value">18sp</dimen>
  <dimen name="widget_text_caption">10sp</dimen>
  <dimen name="widget_tile_padding">4dp</dimen>
  <dimen name="widget_tile_glyph">24dp</dimen>
  <dimen name="widget_tile_gap">2dp</dimen>
  <dimen name="widget_tile_text_min">7sp</dimen>
</resources>`;

function info(resizeMode: string): string {
  return `<appwidget-provider ${NS} android:minWidth="57dp" android:minHeight="57dp" android:resizeMode="${resizeMode}" android:initialLayout="@layout/widget_tile" />`;
}

function tree(layout: string, resizeMode = 'none'): string {
  const root = mkdtempSync(join(tmpdir(), 'widget-cell-'));
  roots.push(root);
  const res = join(root, 'widget/android/res');
  for (const sub of ['layout', 'values', 'xml']) mkdirSync(join(res, sub), { recursive: true });
  writeFileSync(join(res, 'layout/widget_tile.xml'), layout);
  writeFileSync(join(res, 'values/widget_theme.xml'), DIMENS);
  writeFileSync(join(res, 'xml/widget_tile_info.xml'), info(resizeMode));
  return root;
}

const TALL = `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical" android:gravity="center" android:padding="@dimen/widget_padding"><ImageView android:layout_width="44dp" android:layout_height="44dp" /><TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:layout_marginTop="@dimen/widget_gap" android:textSize="@dimen/widget_text_value" /></LinearLayout>`;

const FITS = `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical" android:gravity="center" android:padding="@dimen/widget_tile_padding"><ImageView android:layout_width="@dimen/widget_tile_glyph" android:layout_height="@dimen/widget_tile_glyph" /><TextView android:layout_width="match_parent" android:layout_height="16dp" android:layout_marginTop="@dimen/widget_tile_gap" android:textSize="@dimen/widget_text_caption" android:maxLines="1" android:autoSizeTextType="uniform" android:autoSizeMinTextSize="@dimen/widget_tile_text_min" android:autoSizeMaxTextSize="@dimen/widget_text_caption" /></LinearLayout>`;

function treeWidgetLayoutWidthGuard(name: string, xml: string): string {
  const root = mkdtempSync(join(tmpdir(), 'widget-layouts-'));
  roots.push(root);
  const dir = join(root, 'widget/android/res/layout');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), xml);
  return root;
}

const COLUMN = `<LinearLayout android:layout_width="0dp" android:layout_height="match_parent" android:layout_weight="1" android:orientation="vertical"><TextView android:layout_width="wrap_content" android:layout_height="wrap_content" /></LinearLayout>`;

const AGE = `<TextView android:id="@+id/age" android:layout_width="match_parent" android:layout_height="wrap_content" />`;

const SPACER = `<View android:layout_width="match_parent" android:layout_height="0dp" android:layout_weight="1" />`;

describe('widgetFixedCellGuard', () => {
  /**
   * Scenario: a widget that cannot be resized is drawn in the one cell its info declares. A layout
   * whose padding, glyph and label add up to more than that cell is clipped by the host, and a
   * label at a fixed text size clips again in a language whose word is longer than the English.
   *
   * Expected behaviour: the guard names a fixed-size layout that does not fit its declared minimum
   * cell, or whose label cannot shrink, and passes one that fits and shrinks.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('fails when a fixed-size layout is taller than its declared cell', () => {
    const { status, output } = runGuard(tree(TALL));
    expect(status).not.toBe(0);
    expect(output).toContain('widget_tile.xml');
    expect(output).toContain('57dp');
  });

  it('fails when a label in a fixed-size layout cannot shrink to a longer translation', () => {
    const root = tree(
      FITS.replace(' android:autoSizeTextType="uniform"', '').replace(
        /android:autoSize(Min|Max)TextSize="[^"]*"/g,
        ''
      )
    );
    const { status, output } = runGuard(root);
    expect(status).not.toBe(0);
    expect(output).toContain('autoSizeTextType');
  });

  it('fails when a fixed-size glyph is wider than its declared cell', () => {
    const root = tree(FITS.replace(/@dimen\/widget_tile_glyph/g, '60dp'));
    expect(runGuard(root).status).not.toBe(0);
  });

  it('fails when a size in a fixed-size layout names a dimension nobody declared', () => {
    const root = tree(FITS.replace(/@dimen\/widget_tile_glyph/g, '@dimen/widget_missing'));
    const { status, output } = runGuard(root);
    expect(status).not.toBe(0);
    expect(output).toContain('widget_missing');
  });

  it('passes a fixed-size layout that fits its cell and shrinks its label', () => {
    expect(runGuard(tree(FITS)).status).toBe(0);
  });

  it('leaves a resizable layout to the host, which grows it to fit', () => {
    expect(runGuard(tree(TALL, 'horizontal|vertical')).status).toBe(0);
  });

  it('names a fixed-size info whose initial layout is not in the tree', () => {
    const root = tree(FITS);
    writeFileSync(
      join(root, 'widget/android/res/xml/widget_tile_info.xml'),
      info('none').replace('@layout/widget_tile', '@layout/widget_gone')
    );
    const { status, output } = runGuard(root);
    expect(status).not.toBe(0);
    expect(output).toContain(
      'widget_tile_info.xml: initialLayout @layout/widget_gone has no layout file'
    );
  });

  it('counts a fixed label height against the cell', () => {
    const root = tree(FITS.replace('android:layout_height="16dp"', 'android:layout_height="30dp"'));
    expect(runGuard(root).status).not.toBe(0);
  });
});

describe('widgetLayoutWidthGuard', () => {
  /**
   * Scenario: a home-screen widget layout whose root is a horizontal LinearLayout holds two
   * weighted columns (0dp wide) and gains a `match_parent`-wide child beside them. The wide child
   * takes the whole row, the columns measure 0 wide, and the widget draws only that child.
   *
   * Expected behaviour: the guard fails on that shape and names the layout, and passes when the
   * wide child sits in a vertical container below the columns.
   *
   * Scenario: a widget layout gains a plain `View` as a spacer or divider, which RemoteViews refuses,
   * so the launcher shows its error card in place of the widget.
   *
   * Expected behaviour: the guard fails on it in a widget layout and passes it in a configure
   * screen, which is an ordinary activity.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('fails when a match_parent child sits beside weighted columns in a horizontal row', () => {
    const root = treeWidgetLayoutWidthGuard(
      'widget_wide.xml',
      `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="horizontal">${COLUMN}${COLUMN}${AGE}</LinearLayout>`
    );
    const { status, output } = runGuard(root);
    expect(status).not.toBe(0);
    expect(output).toContain('widget_wide.xml');
  });

  it('fails on a row with no orientation, which Android reads as horizontal', () => {
    const root = treeWidgetLayoutWidthGuard(
      'widget_default.xml',
      `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent">${COLUMN}${AGE}</LinearLayout>`
    );
    expect(runGuard(root).status).not.toBe(0);
  });

  it('passes when the wide child sits in a vertical container below the columns', () => {
    const root = treeWidgetLayoutWidthGuard(
      'widget_ok.xml',
      `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical"><LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content" android:orientation="horizontal">${COLUMN}${COLUMN}</LinearLayout>${AGE}</LinearLayout>`
    );
    expect(runGuard(root).status).toBe(0);
  });

  it('passes when the wide child is itself weighted', () => {
    const root = treeWidgetLayoutWidthGuard(
      'widget_weighted.xml',
      `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="horizontal">${COLUMN}<TextView android:layout_width="match_parent" android:layout_height="wrap_content" android:layout_weight="1" /></LinearLayout>`
    );
    expect(runGuard(root).status).toBe(0);
  });

  it('fails on a plain View in a widget layout, which a launcher refuses to inflate', () => {
    const root = treeWidgetLayoutWidthGuard(
      'widget_spacer.xml',
      `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical">${AGE}${SPACER}</LinearLayout>`
    );
    const { status, output } = runGuard(root);
    expect(status).not.toBe(0);
    expect(output).toContain('widget_spacer.xml: View');
  });

  it('passes the same spacer as a FrameLayout', () => {
    const root = treeWidgetLayoutWidthGuard(
      'widget_frame.xml',
      `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical">${AGE}${SPACER.replace('<View', '<FrameLayout')}</LinearLayout>`
    );
    expect(runGuard(root).status).toBe(0);
  });

  it('refuses a tree whose layouts moved out of the layout directory, rather than passing it', () => {
    const root = mkdtempSync(join(tmpdir(), 'widget-layouts-'));
    roots.push(root);
    const moved = join(root, 'widget/android/res/layouts');
    mkdirSync(moved, { recursive: true });
    writeFileSync(join(moved, 'widget_strip.xml'), AGE);
    const { status, output } = runGuard(root);
    expect(status).not.toBe(0);
    expect(output).toContain('read nothing');
  });

  it('passes a plain View in a configure screen, which is an ordinary activity', () => {
    const root = treeWidgetLayoutWidthGuard(
      'widget_summary_configure.xml',
      `<LinearLayout ${NS} android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical">${AGE}${SPACER}</LinearLayout>`
    );
    expect(runGuard(root).status).toBe(0);
  });
});
