import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const babel = require('@babel/core');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const patch = require('../../../scripts/patches/rn-uimanager');

const ROOT = resolve(__dirname, '../../..');

/** Runs the patched `UIManager` module against an implementation whose constants are getters. */
function loadUIManager(impl: object) {
  const source = readFileSync(
    resolve(ROOT, 'node_modules', patch.PACKAGE, patch.FILE),
    'utf8'
  );
  const shipped = patch.unpatchSource(source);
  const code = babel.transformSync(patch.patchSource(shipped), {
    babelrc: false,
    configFile: false,
    plugins: [
      '@babel/plugin-transform-flow-strip-types',
      '@babel/plugin-transform-modules-commonjs',
    ],
  }).code;
  const mod = { exports: {} as { default?: object } };
  const requireStub = (name: string) => {
    if (name === './PaperUIManager') return { default: impl };
    if (name === './FabricUIManager') return { getFabricUIManager: () => null };
    if (name === 'nullthrows') return (value: unknown) => value;
    throw new Error(`unexpected require ${name}`);
  };
  new Function('module', 'exports', 'require', 'global', code)(
    mod,
    mod.exports,
    requireStub,
    { RN$Bridgeless: false }
  );
  return mod.exports.default as Record<string, unknown>;
}

describe('UIManager start-up', () => {
  it('reads no view manager constants on import, however many are registered', () => {
    for (const count of [0, 3, 40]) {
      const reads: string[] = [];
      const impl: Record<string, unknown> = { measureInWindow: () => undefined };
      for (let i = 0; i < count; i++) {
        Object.defineProperty(impl, `RCTView${i}`, {
          enumerable: true,
          configurable: true,
          get() {
            reads.push(`RCTView${i}`);
            return { NativeProps: {} };
          },
        });
      }
      const manager = loadUIManager(impl);
      expect(reads).toEqual([]);
      expect(typeof manager.measure).toBe('function');
      if (count > 0) {
        expect(manager.RCTView0).toEqual({ NativeProps: {} });
        expect(reads).toEqual(['RCTView0']);
      }
    }
  });
});
