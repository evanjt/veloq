/**
 * Scenario: a version tag sends the store listings to Google Play and the App
 * Store. Re-sending a text the store already holds lengthens review, and a
 * release with a locale's notes missing ships a blank "what's new".
 *
 * Expected behaviour: between the previous release tag and this one, only the
 * texts, images and screenshot sets that changed are staged for upload, every
 * locale's release notes always are, and a missing or oversized note refuses
 * the release by name before anything is sent, as does an App Store note left
 * as the previous release shipped it.
 */

import { type RepoFile, planStoreRelease, storeTree } from '../../../scripts/store/store-release';

const VERSION_CODE = 41;
const NOTE = 'Faster kite tracking.\n';

/** A small listing in two locales per store, every file at content id `a`. */
function listing(): RepoFile[] {
  const files: RepoFile[] = [];
  for (const locale of ['en-US', 'fr-FR']) {
    const dir = `config/fastlane/metadata/android/${locale}`;
    files.push(
      { path: `${dir}/title.txt`, id: 'a' },
      { path: `${dir}/short_description.txt`, id: 'a' },
      { path: `${dir}/full_description.txt`, id: 'a' },
      { path: `${dir}/changelogs/${VERSION_CODE - 1}.txt`, id: 'a' },
      { path: `${dir}/changelogs/${VERSION_CODE}.txt`, id: 'a', text: NOTE },
      { path: `${dir}/images/icon.png`, id: 'a' }
    );
  }
  files.push({
    path: 'config/fastlane/metadata/android/fr-FR/images/phoneScreenshots/01-kites.png',
    id: 'a',
  });
  for (const locale of ['en-US', 'fr-FR']) {
    const dir = `config/fastlane/metadata/ios/${locale}`;
    files.push(
      { path: `${dir}/name.txt`, id: 'a' },
      { path: `${dir}/description.txt`, id: 'a' },
      { path: `${dir}/keywords.txt`, id: 'a' },
      { path: `${dir}/release_notes.txt`, id: 'a', text: NOTE }
    );
  }
  files.push(
    {
      path: 'config/fastlane/metadata/android/en-US/images/phoneScreenshots/01-kites.png',
      id: 'a',
    },
    {
      path: 'config/fastlane/metadata/android/en-US/images/phoneScreenshots/02-reels.png',
      id: 'a',
    },
    { path: 'config/fastlane/screenshots/en-US/01-kites.png', id: 'a' },
    { path: 'config/fastlane/screenshots/en-US/ipad-01-kites.png', id: 'a' },
    { path: 'site/static/screenshots/01-kites.png', id: 'a' },
    { path: 'config/fastlane/metadata/store-privacy-declarations.json', id: 'a' },
    { path: 'src/app/index.tsx', id: 'a' }
  );
  return files;
}

/**
 * The listing at the previous release tag: every file as it is now, but the
 * App Store notes are that version's own, since they carry no version.
 */
function released(): RepoFile[] {
  return listing().map((f) =>
    f.path.endsWith('/release_notes.txt') ? { ...f, id: 'p', text: 'Kite tracking.\n' } : f
  );
}

function edit(files: RepoFile[], path: string, change: Partial<RepoFile>): RepoFile[] {
  expect(files.some((f) => f.path === path)).toBe(true);
  return files.map((f) => (f.path === path ? { ...f, ...change } : f));
}

const RELEASE_NOTES = [
  `metadata/android/en-US/changelogs/${VERSION_CODE}.txt`,
  `metadata/android/fr-FR/changelogs/${VERSION_CODE}.txt`,
  'metadata/ios/en-US/release_notes.txt',
  'metadata/ios/fr-FR/release_notes.txt',
];

describe('planStoreRelease', () => {
  it('sends a set whose shot was removed, so the store drops it too', () => {
    const current = listing().filter(
      (f) =>
        f.path !== 'config/fastlane/metadata/android/en-US/images/phoneScreenshots/02-reels.png'
    );
    const plan = planStoreRelease(storeTree(released()), storeTree(current), VERSION_CODE);
    expect(plan.stage).toEqual(
      [...RELEASE_NOTES, 'metadata/android/en-US/images/phoneScreenshots/01-kites.png'].sort()
    );
    expect(plan.android.screenshots).toBe(true);
  });

  it('names a set removed entirely, which no upload can clear', () => {
    const current = listing().filter((f) => !f.path.startsWith('config/fastlane/screenshots/'));
    const plan = planStoreRelease(storeTree(released()), storeTree(current), VERSION_CODE);
    expect(plan.ios.screenshots).toBe(false);
    expect(plan.notices).toEqual([expect.stringContaining('screenshots/en-US/')]);
  });

  it('refuses a locale with no release notes for this version code, by name', () => {
    const current = listing().filter(
      (f) => f.path !== `config/fastlane/metadata/android/fr-FR/changelogs/${VERSION_CODE}.txt`
    );
    const plan = planStoreRelease(storeTree(released()), storeTree(current), VERSION_CODE);
    expect(plan.refusals).toEqual([
      `metadata/android/fr-FR/changelogs/${VERSION_CODE}.txt is missing`,
    ]);
  });

  it('refuses missing App Store notes and an empty Play note, by name', () => {
    let current = listing().filter(
      (f) => f.path !== 'config/fastlane/metadata/ios/en-US/release_notes.txt'
    );
    current = edit(
      current,
      `config/fastlane/metadata/android/en-US/changelogs/${VERSION_CODE}.txt`,
      {
        text: ' \n',
      }
    );
    expect(planStoreRelease(null, storeTree(current), VERSION_CODE).refusals).toEqual([
      `metadata/android/en-US/changelogs/${VERSION_CODE}.txt is empty`,
      'metadata/ios/en-US/release_notes.txt is missing',
    ]);
  });

  it('refuses a Play note over 500 characters and passes one at 500', () => {
    const path = `config/fastlane/metadata/android/fr-FR/changelogs/${VERSION_CODE}.txt`;
    const atCap = edit(listing(), path, { text: `${'é'.repeat(499)}\n` });
    expect(planStoreRelease(null, storeTree(atCap), VERSION_CODE).refusals).toEqual([]);
    const over = edit(listing(), path, { text: `${'é'.repeat(500)}\n` });
    expect(planStoreRelease(null, storeTree(over), VERSION_CODE).refusals).toEqual([
      `metadata/android/fr-FR/changelogs/${VERSION_CODE}.txt is 501 characters, Play allows 500`,
    ]);
  });

  it('refuses App Store notes left as the previous release shipped them, naming the locale', () => {
    const previous = edit(released(), 'config/fastlane/metadata/ios/fr-FR/release_notes.txt', {
      id: 'a',
      text: NOTE,
    });
    const plan = planStoreRelease(storeTree(previous), storeTree(listing()), VERSION_CODE);
    expect(plan.refusals).toEqual([
      'metadata/ios/fr-FR/release_notes.txt is unchanged since the previous release, ' +
        'so the App Store would show its notes again',
    ]);
  });

  it('passes App Store notes rewritten in every locale', () => {
    const plan = planStoreRelease(storeTree(released()), storeTree(listing()), VERSION_CODE);
    expect(plan.refusals).toEqual([]);
  });
});
