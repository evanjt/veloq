import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const REPO = resolve(__dirname, '../../..');
const GUARD = join(REPO, 'scripts/lint-tap-targets.mjs');

const LITERAL_THEME = {
  'src/theme/spacing.ts': [
    'export const spacing = { xxs: 2, xs: 4, sm: 8 } as const;',
    'export const MIN_TAP_TARGET = { ios: 44, android: 48 };',
  ].join('\n'),
};

function check(
  source: string,
  path = 'src/features/example/Chip.tsx',
  theme: Record<string, string> = LITERAL_THEME
) {
  mkdirSync(join(REPO, '.jest-cache'), { recursive: true });
  const root = mkdtempSync(join(REPO, '.jest-cache/tap-target-'));
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  mkdirSync(join(root, 'src/theme'), { recursive: true });
  for (const [themePath, themeSource] of Object.entries(theme)) {
    writeFileSync(join(root, themePath), themeSource);
  }
  writeFileSync(file, source);
  try {
    const invocation = `process.argv = ['node', ${JSON.stringify(GUARD)}, '--root', ${JSON.stringify(root)}]; await import(${JSON.stringify(GUARD)});`;
    const result = spawnSync('node', ['--input-type=module', '-e', invocation], {
      cwd: root,
      encoding: 'utf8',
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('tap target guard', () => {
  it('reads the floor and the scales through the generated token tables', () => {
    const result = check(
      `
      const styles = StyleSheet.create({ chip: { width: 32, paddingVertical: spacing.xs } });
      export const Chip = () => <Pressable style={pressable(styles.chip)} onPress={go} />;
    `,
      undefined,
      {
        'src/theme/tokens.generated.ts': [
          "export const spacingTokens = { 'space-xs': 4 } as const;",
          "export const sizeTokens = { 'tap-target-ios': 44, 'tap-target-android': 48 } as const;",
        ].join('\n'),
        'src/theme/spacing.ts': [
          "export const spacing = { xs: spacingTokens['space-xs'] } as const;",
          'export const MIN_TAP_TARGET = {',
          "  ios: sizeTokens['tap-target-ios'],",
          "  android: sizeTokens['tap-target-android'],",
          '} as const;',
        ].join('\n'),
      }
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain('48 point');
    expect(result.output).toContain('src/features/example/Chip.tsx');
  });

  it('refuses a short pressable style without hit slop', () => {
    const result = check(`
      const styles = StyleSheet.create({ chip: { width: 32, height: 26 } });
      export const Chip = () => <Pressable style={pressable(styles.chip)} onPress={go} />;
    `);
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/features/example/Chip.tsx');
    expect(result.output).toContain('width');
    expect(result.output).toContain('height');
  });

  it('refuses a short PressTarget style without hit slop, as it does a pressable one', () => {
    const result = check(`
      const styles = StyleSheet.create({ chip: { width: 32, height: 26 } });
      export const Chip = () => <PressTarget style={[styles.chip, on && styles.on]} onPress={go} />;
    `);
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/features/example/Chip.tsx:3: width, height');

    expect(
      check(`
        const styles = StyleSheet.create({ chip: { width: 32, height: 26 } });
        export const Chip = () => <PressTarget style={styles.chip} hitSlop={slop} onPress={go} />;
      `).status
    ).toBe(0);
  });

  it('refuses a PressTarget style that declares no height, vertical padding or slop', () => {
    const bare = check(`
      const styles = StyleSheet.create({ row: { flexDirection: 'row', gap: 8 } });
      export const Row = () => <PressTarget style={styles.row} onPress={go} />;
    `);
    expect(bare.status).toBe(1);
    expect(bare.output).toContain(
      'src/features/example/Chip.tsx:3: no height, vertical padding or slop'
    );

    const conditional = check(`
      const styles = StyleSheet.create({ row: { gap: 8 }, on: { opacity: 1 } });
      export const Row = () => <PressTarget style={[styles.row, on && styles.on]} onPress={go} />;
    `);
    expect(conditional.status).toBe(1);
  });

  it('refuses an inline PressTarget style object that declares no size', () => {
    const bare = check(
      "export const Row = () => <PressTarget style={{ flexDirection: 'row', gap: 8 }} onPress={go} />;"
    );
    expect(bare.status).toBe(1);
    expect(bare.output).toContain('no height, vertical padding or slop');
    expect(
      check(
        'export const Row = () => <PressTarget style={[{ gap: 8 }, { height: mapHeight }]} onPress={go} />;'
      ).status
    ).toBe(0);
  });

  it('accepts a PressTarget style with a height, padding, slop or an unreadable style', () => {
    const accepted = [
      `const styles = StyleSheet.create({ row: { gap: 8, minHeight: layout.minTapTarget } });
       export const Row = () => <PressTarget style={styles.row} onPress={go} />;`,
      `const styles = StyleSheet.create({ row: { paddingVertical: spacing.sm } });
       export const Row = () => <PressTarget style={styles.row} onPress={go} />;`,
      `const styles = StyleSheet.create({ row: { gap: 8 } });
       export const Row = () => <PressTarget style={styles.row} hitSlop={slop} onPress={go} />;`,
      `const styles = StyleSheet.create({ row: { gap: 8 }, tall: { height } });
       export const Row = () => <PressTarget style={[styles.row, styles.tall]} onPress={go} />;`,
      `export const Row = () => <PressTarget style={imported} onPress={go} />;`,
      `export const Row = () => <PressTarget style={{ ...base, gap: 8 }} onPress={go} />;`,
    ];
    for (const source of accepted) expect(check(source).status).toBe(0);
  });

  it('accepts hit slop or a full sized style', () => {
    expect(
      check(`
        const styles = StyleSheet.create({ chip: { width: 32, height: 26 } });
        export const Chip = () => <Pressable style={pressable(styles.chip)} hitSlop={slop} />;
      `).status
    ).toBe(0);
    expect(
      check(
        '<Pressable style={pressable({ minWidth: layout.minTapTarget, minHeight: layout.minTapTarget })} />'
      ).status
    ).toBe(0);
  });

  it('refuses a control drawn at one platform minimum as a literal', () => {
    const styled = check(`
      const styles = StyleSheet.create({ disc: { width: 44, height: 44 } });
      export const Disc = () => <IconButton style={styles.disc} onPress={go} />;
    `);
    expect(styled.status).toBe(1);
    expect(styled.output).toContain('src/features/example/Chip.tsx:3: width 44, height 44');

    const constant = check(`
      const TALL = 48;
      export const Pill = () => (
        <Pressable hitSlop={PILL_SLOP} style={pressable([{ minHeight: TALL }, on && styles.on])} />
      );
    `);
    expect(constant.status).toBe(1);
    expect(constant.output).toContain('minHeight 48');

    const pressedState = check(
      '<Pressable onPress={go} hitSlop={SLOP} style={({ pressed }) => [{ height: 44 }, pressed && styles.down]} />'
    );
    expect(pressedState.status).toBe(1);
  });

  it('accepts a literal minimum on a view that takes no press', () => {
    expect(check('<View style={{ minHeight: 44 }} />').status).toBe(0);
  });

  it('refuses a short dimension held in a local constant', () => {
    const result = check(`
      const CHIP_SIZE = 32;
      const styles = StyleSheet.create({ chip: { width: CHIP_SIZE, height: CHIP_SIZE } });
      export const Chip = () => <Pressable style={pressable(styles.chip)} />;
    `);
    expect(result.status).toBe(1);
    expect(result.output).toContain('width, height');
  });

  it('refuses a literal hit slop, which says nothing about the size it reaches', () => {
    const bare = check(`
      const styles = StyleSheet.create({ chip: { height: 26 } });
      export const Chip = () => <Pressable hitSlop={4} style={pressable(styles.chip)} />;
    `);
    expect(bare.status).toBe(1);
    expect(bare.output).toContain('src/features/example/Chip.tsx:3: literal hitSlop');

    const sides = check(
      '<Pressable onPress={go} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} />'
    );
    expect(sides.status).toBe(1);
    expect(sides.output).toContain('literal hitSlop');

    const constant = check(`
      const SLOP = 10;
      export const Chip = () => <TouchableOpacity hitSlop={SLOP} onPress={go} />;
    `);
    expect(constant.status).toBe(1);
    expect(constant.output).toContain('literal hitSlop');

    const mixed = check('<Pressable hitSlop={{ top: spacing.md, bottom: 4 }} onPress={go} />');
    expect(mixed.status).toBe(1);
  });

  it('accepts a hit slop computed to the floor', () => {
    expect(
      check(`
        const styles = StyleSheet.create({ chip: { height: 16 } });
        export const Chip = () => (
          <Pressable hitSlop={slopToMinTapTarget(16)} style={pressable(styles.chip)} />
        );
      `).status
    ).toBe(0);
    expect(check('<Pressable hitSlop={CHIP_SLOP} onPress={go} />').status).toBe(0);
  });

  it('accepts a large width even when minWidth is lower', () => {
    const result = check(
      '<Pressable style={pressable({ width: 60, minWidth: 20, height: layout.minTapTarget })} />'
    );
    expect(result.status).toBe(0);
  });

  it('refuses a pressable sized only by thin vertical padding', () => {
    const result = check(`
      const styles = StyleSheet.create({ pill: { paddingVertical: spacing.xs, paddingHorizontal: 12 } });
      export const Pill = () => <Pressable style={pressable(styles.pill)} onPress={go} />;
    `);
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/features/example/Chip.tsx:3: padding');
  });

  it('refuses thin padding written as top and bottom or as all-round padding', () => {
    expect(
      check('<Pressable style={pressable({ paddingTop: spacing.xxs, paddingBottom: 4 })} />').status
    ).toBe(1);
    expect(check('<Pressable style={pressable({ padding: spacing.xxs })} />').status).toBe(1);
  });

  it('accepts thin padding that reaches the floor through min height or hit slop', () => {
    expect(
      check(
        '<Pressable style={pressable({ paddingVertical: spacing.xs, minHeight: layout.minTapTarget })} />'
      ).status
    ).toBe(0);
    expect(
      check(
        '<Pressable style={pressable({ paddingVertical: spacing.xs })} hitSlop={slopToMinTapTarget(20)} />'
      ).status
    ).toBe(0);
  });

  it('accepts a pressable whose vertical padding is above the thin rung', () => {
    expect(check('<Pressable style={pressable({ paddingVertical: spacing.sm })} />').status).toBe(
      0
    );
  });

  it('refuses a text that takes a press itself', () => {
    const result = check(`
      export const Note = () => (
        <View>
          <Text onPress={open}>Read more</Text>
        </View>
      );
    `);
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/features/example/Chip.tsx:4: text onPress');
  });

  it('accepts a pressed text inside the shared link component', () => {
    expect(
      check(
        'export const InlineLink = (p) => <Text onPress={p.onPress}>{p.children}</Text>;',
        'src/shared/ui/TextLink.tsx'
      ).status
    ).toBe(0);
  });
});
