#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// React Native 0.87 and later install a TurboModule's JSI bindings only through
// `installJSIBindingsWithRuntime:callInvoker:`. nitro-modules 0.35 implements the
// one-argument selector alone, so on iOS nothing installs `NitroModulesProxy` and the
// app aborts at launch with "installJSIBindingsWithRuntime: was not called". This gives
// the nitro TurboModule the two-argument selector, caching the invoker it is handed and
// installing through the same path, which is the change nitro-modules 0.36.2 made.
const { definePatch, runCli } = require('./lib');

const FILE = 'ios/turbomodule/NativeNitroModules+NewArch.mm';
const VERSION = '0.35.6';
const HASH = 'c58762a11b9efe137fa76e8f5d103b3305c4ba50889a6119ea551a3d883860b0';

const SHIPPED = `- (void)installJSIBindingsWithRuntime:(jsi::Runtime&)runtime {
  // 1. Get CallInvoker we cached statically
`;
const PATCHED = `- (void)installJSIBindingsWithRuntime:(jsi::Runtime&)runtime
                          callInvoker:(const std::shared_ptr<react::CallInvoker>&)callInvoker {
  _callInvoker = callInvoker;
  [self installNitroInRuntime:runtime];
}

- (void)installJSIBindingsWithRuntime:(jsi::Runtime&)runtime {
  [self installNitroInRuntime:runtime];
}

- (void)installNitroInRuntime:(jsi::Runtime&)runtime {
  // 1. Get CallInvoker we cached statically
`;

const EDITS = [[SHIPPED, PATCHED]];

const patch = definePatch({
  id: 'nitro-jsi-install',
  label: 'Nitro JSI install patch',
  sourceName: 'Nitro',
  package: 'react-native-nitro-modules',
  version: VERSION,
  hash: HASH,
  file: FILE,
  edits: EDITS,
});

if (require.main === module) runCli('nitro-jsi-install', patch.applyPatch);

module.exports = patch;
