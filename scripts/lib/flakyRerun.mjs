// Which failed Jest files the canary may rerun once. A suite that guards data the athlete keeps
// (backup, restore, sync, removal, sign-out, recording, migration, upgrade) is never rerun, since a
// race in one of those is a real fault that a second pass would hide.
const PROTECTED = /backup|restore|sync|remov|delet|sign-?out|record|migrat|upgrade|seal|wipe/i;

export const isProtected = (file) => PROTECTED.test(file);

/** The repository-relative paths of the test files a Jest `--json` result reports as failed. */
export function failedFiles(results, root) {
  const prefix = root.endsWith('/') ? root : `${root}/`;
  return (results.testResults ?? [])
    .filter((file) => file.status === 'failed')
    .map((file) => (file.name.startsWith(prefix) ? file.name.slice(prefix.length) : file.name));
}

/** Rerunnable when something failed, no failure is a protected suite, and Jest itself ran. */
export function rerunnable(results, root) {
  const files = failedFiles(results, root);
  if (files.length === 0 || files.some(isProtected)) return null;
  return files;
}
