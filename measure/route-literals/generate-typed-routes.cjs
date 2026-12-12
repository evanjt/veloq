// Writes the typed-route declarations for src/app without a dev server.
// Usage: node measure/route-literals/generate-typed-routes.cjs [outDir]
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '../..');
process.env.EXPO_ROUTER_APP_ROOT = path.join(root, 'src/app');
const out = path.resolve(process.argv[2] ?? path.join(root, '.expo/types'));
fs.mkdirSync(out, { recursive: true });
const started = process.hrtime.bigint();
const typedRoutes = require(
  require.resolve('@expo/router-server/build/typed-routes', {
    paths: [path.join(root, 'node_modules/@expo/cli'), root],
  })
);
typedRoutes.regenerateDeclarations(out);
const ms = Number(process.hrtime.bigint() - started) / 1e6;
console.log(`${path.join(out, 'router.d.ts')} written in ${ms.toFixed(0)} ms`);
