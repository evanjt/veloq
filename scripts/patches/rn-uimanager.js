#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// React Native builds `UIManager` by spreading the implementation object. A spread reads every
// property, and each native view manager's constants hang off the implementation as a lazy
// getter, so importing `UIManager` loaded the constants of every registered view manager at
// start-up. This copies the property descriptors instead, so a getter stays a getter and runs
// only when something reads that view manager.
const { definePatch, runCli } = require('./lib');

const FILE = 'Libraries/ReactNative/UIManager.js';
const VERSION = '0.88.0';
const HASH = 'd99de199041ecbe041f3346e244f8a130ea61435ab892cace01eff3811c57efc';

const EDITS = [
  [
    `const UIManager: UIManagerJSInterface = {
  ...UIManagerImpl,
`,
    `const UIManager: UIManagerJSInterface = Object.defineProperties(
  {},
  Object.getOwnPropertyDescriptors(UIManagerImpl),
);
Object.assign(UIManager, {
`,
  ],
  [
    `    }
  },
};

export default UIManager;
`,
    `    }
  },
});

export default UIManager;
`,
  ],
];

const patch = definePatch({
  id: 'rn-uimanager',
  label: 'UIManager patch',
  sourceName: 'UIManager',
  package: 'react-native',
  version: VERSION,
  hash: HASH,
  file: FILE,
  edits: EDITS,
});

if (require.main === module) runCli('rn-uimanager', patch.applyPatch);

module.exports = patch;
