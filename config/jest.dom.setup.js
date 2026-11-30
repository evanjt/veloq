// The jsdom environment has no `TextEncoder`, which a connect page module reads when it loads.
// Only the `dom` project loads this file, so the React Native suites keep their own globals.
if (typeof global.TextEncoder !== 'function') {
  global.TextEncoder = require('util').TextEncoder;
}
