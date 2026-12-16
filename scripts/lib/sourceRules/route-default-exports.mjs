// Every file under src/app is a route, so each must default-export a component.
//
// expo-router registers a file with no default export as a route anyway. A
// development build logs a warning and substitutes an empty screen, but a
// release build hands React an undefined component, so opening that route's
// link lands in the global error boundary. Code that is not a screen belongs
// outside src/app.
//
// `+`-prefixed files are expo-router's own conventions and carry no screen.

export default {
  catches:
    'a non-screen module under src/app registering as a route, so its link throws in a release build',
  pathspec: ['src/app'],
  check(sources) {
    return [...sources]
      .filter(([file]) => /\.tsx?$/.test(file) && !/(^|\/)\+[^/]*$/.test(file))
      .filter(([, text]) => !/^export\s+default\b|^export\s*\{[^}]*\bas\s+default\b/m.test(text))
      .map(([file]) => `${file}  has no default export`);
  },
  fix: 'default-export a screen component, or move the module outside src/app',
};
