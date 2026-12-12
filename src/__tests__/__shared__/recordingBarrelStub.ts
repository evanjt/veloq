import * as fs from 'fs';
import * as path from 'path';

const BARREL = path.join(__dirname, '../../features/recording/index.ts');

// Keys that module interop, promise resolution and pretty-format probe on any object. They answer
// undefined rather than naming a barrel export.
const INTEROP_PROBES = new Set([
  '__esModule',
  'default',
  'then',
  'asymmetricMatch',
  'toJSON',
  '$$typeof',
  'nodeType',
  'constructor',
]);

// The barrel is the only owner of which module exports each name. Every `export { ... } from
// './x'` clause contributes its runtime names, `export type` and `type` specifiers are erased
// and skipped.
function barrelExportModules(source: string): Map<string, string> {
  const modules = new Map<string, string>();
  const clause = /export\s+(type\s+)?\{([^}]*)\}\s*from\s*'(\.\/[^']+)'/g;
  let match: RegExpExecArray | null;
  while ((match = clause.exec(source)) !== null) {
    if (match[1]) continue;
    const module = match[3].replace(/^\.\//, '');
    for (const specifier of match[2].split(',')) {
      const text = specifier.trim();
      if (!text || text.startsWith('type ')) continue;
      const name = text.split(/\s+as\s+/).pop() as string;
      modules.set(name, module);
    }
  }
  return modules;
}

const MODULES = barrelExportModules(fs.readFileSync(BARREL, 'utf8'));

function isInteropProbe(name: string): boolean {
  return INTEROP_PROBES.has(name) || name.startsWith('@@');
}

export function withRecordingOverrides(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return new Proxy(overrides, {
    get(target, name) {
      if (typeof name !== 'string') return undefined;
      if (Object.prototype.hasOwnProperty.call(target, name)) return target[name];
      const module = MODULES.get(name);
      if (module !== undefined) return require(`@/features/recording/${module}`)[name];
      if (isInteropProbe(name)) return undefined;
      throw new Error(`"${name}" is not a runtime export of src/features/recording/index.ts`);
    },
  });
}
