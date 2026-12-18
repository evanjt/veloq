// The docs versions this build sits among, as the deploy names them in the environment
// (scripts/lib/docsVersions.ts). A build of the tree alone names none, and is served at /docs/.

/** `versions` is newest first, and `older` says this build is not the newest of them. */
export function docsVersions(env = process.env) {
  const versions = JSON.parse(env.VELOQ_DOCS_VERSIONS ?? '[]');
  const current = versions.find((version) => version.release === env.VELOQ_DOCS_VERSION);
  return {
    versions,
    current,
    base: current?.base ?? '/docs',
    older: current !== undefined && current !== versions[0],
  };
}

/** A version's front page in a language, `undefined` being English at the root. */
export function versionHome(base, locale) {
  return `${base}/${locale ? `${locale}/` : ''}`;
}
