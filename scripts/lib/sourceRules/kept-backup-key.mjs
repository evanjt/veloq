const PRIVACY_PAGE = 'site/static/privacy/index.html';
const DELETE_PAGE = 'site/static/delete-data/index.html';
const LANGUAGES = ['en', 'es', 'fr'];

// The sentence on each page that says what an uninstall leaves, and the phrase each language
// uses for the key that opens device backups.
const CHECKS = [
  { file: DELETE_PAGE, key: 'steps.phone' },
  { file: PRIVACY_PAGE, key: 'rights.item2' },
];
const PHRASES = {
  en: 'key that opens device backups',
  es: 'clave que abre las copias del dispositivo',
  fr: "clé qui ouvre les sauvegardes de l'appareil",
};

function languageTables(page) {
  const starts = LANGUAGES.map((key) => [key, page.search(new RegExp(`^[ \\t]*${key}: \\{`, 'm'))]);
  return Object.fromEntries(
    starts.map(([key, at], i) => {
      const later = starts.map(([, other]) => other).filter((other) => other > at);
      return [key, at < 0 ? '' : page.slice(at, later.length ? Math.min(...later) : undefined)];
    })
  );
}

// An uninstall does not remove the key that opens device backups, so every language of the
// two pages that describe an uninstall has to say it is kept.
export default {
  catches:
    'a language of the delete-data or privacy page that says an uninstall removes everything, and leaves out the backup key that stays',
  pathspec: [PRIVACY_PAGE, DELETE_PAGE],
  check(sources) {
    const out = [];
    for (const { file, key } of CHECKS) {
      const page = sources.get(file);
      if (page === undefined) {
        out.push(`${file}  is missing`);
        continue;
      }
      const tables = languageTables(page);
      for (const language of LANGUAGES) {
        const line = tables[language].split('\n').find((l) => l.includes(`"${key}":`));
        if (line === undefined) out.push(`${file}  the ${language} table has no ${key}`);
        else if (!line.includes(PHRASES[language]))
          out.push(
            `${file}  ${key} in ${language} does not say the "${PHRASES[language]}" is kept`
          );
      }
    }
    return out;
  },
  fix: 'say in that language that the key that opens device backups is kept, using the listed phrase',
};
