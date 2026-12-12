// A form field is drawn by the shared TextField, and the ESLint owner bans refuse a
// TextInput import anywhere else. This rule holds that the two owners they name exist.
export default {
  catches:
    'a form input drawn outside the shared field, named by its placeholder alone and raising the light keyboard in the dark theme',
  pathspec: ['src'],
  check(sources) {
    const OWNERS = ['src/shared/ui/TextField.tsx', 'src/shared/ui/SearchBar.tsx'];
    return OWNERS.filter((owner) => !sources.has(owner)).map(
      (owner) => `${owner}  is gone: it owns a text input`
    );
  },
  fix: 'restore the shared field and search bar, which own the text input',
};
