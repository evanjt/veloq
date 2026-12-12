// Resolves "react-native-iap" as an Expo config plugin from a project root whose
// node_modules holds the given unpacked package, the way prebuild resolves app.json's entry.
// Usage: node plugin-resolve.cjs <unpacked-iap-dir>
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const repo = path.resolve(__dirname, '../..');
const { resolveConfigPluginFunctionWithInfo } = require(
  require.resolve('@expo/config-plugins/build/utils/plugin-resolver', { paths: [path.join(repo, 'node_modules/expo')] })
);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iap-plugin-'));
fs.mkdirSync(path.join(root, 'node_modules'));
// Copied, not linked: node resolves a linked package's own requires from its real path.
  fs.cpSync(path.resolve(process.argv[2]), path.join(root, 'node_modules', 'react-native-iap'), { recursive: true });
// The plugin, or the package main the resolver falls back to, loads these from the project.
for (const name of ['expo', 'react-native', 'react', '@expo', 'react-native-nitro-modules']) {
  fs.symlinkSync(path.join(repo, 'node_modules', name), path.join(root, 'node_modules', name));
}
try {
  const found = resolveConfigPluginFunctionWithInfo(root, 'react-native-iap');
  console.log('resolved:', path.relative(path.join(fs.realpathSync(root), 'node_modules', 'react-native-iap'), fs.realpathSync(found.pluginFile)), 'isPluginFile:', found.isPluginFile);
} catch (error) {
  console.log('refused:', String(error.message).split('\n').slice(0, 2).join(' | ').slice(0, 300));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
