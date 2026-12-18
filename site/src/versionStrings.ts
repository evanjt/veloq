// The words of the version picker and the older version notice, in each of the docs' languages.

interface VersionStrings {
  picker: string;
  /** `{release}` is the release the page describes. */
  older: string;
  newest: string;
}

const ENGLISH: VersionStrings = {
  picker: 'Version',
  older: 'These docs describe Veloq {release}.',
  newest: 'Read the newest docs',
};

const STRINGS: Record<string, VersionStrings> = {
  en: ENGLISH,
  da: {
    picker: 'Version',
    older: 'Denne dokumentation beskriver Veloq {release}.',
    newest: 'Læs den nyeste dokumentation',
  },
  de: {
    picker: 'Version',
    older: 'Diese Dokumentation beschreibt Veloq {release}.',
    newest: 'Zur neuesten Dokumentation',
  },
  es: {
    picker: 'Versión',
    older: 'Esta documentación describe Veloq {release}.',
    newest: 'Leer la documentación más reciente',
  },
  fr: {
    picker: 'Version',
    older: 'Cette documentation décrit Veloq {release}.',
    newest: 'Lire la documentation la plus récente',
  },
  it: {
    picker: 'Versione',
    older: 'Questa documentazione descrive Veloq {release}.',
    newest: 'Leggi la documentazione più recente',
  },
  nl: {
    picker: 'Versie',
    older: 'Deze documentatie beschrijft Veloq {release}.',
    newest: 'Lees de nieuwste documentatie',
  },
  pl: {
    picker: 'Wersja',
    older: 'Ta dokumentacja opisuje Veloq {release}.',
    newest: 'Przejdź do najnowszej dokumentacji',
  },
  pt: {
    picker: 'Versão',
    older: 'Esta documentação descreve o Veloq {release}.',
    newest: 'Ler a documentação mais recente',
  },
  ja: {
    picker: 'バージョン',
    older: 'このドキュメントは Veloq {release} の内容です。',
    newest: '最新のドキュメントを読む',
  },
  zh: {
    picker: '版本',
    older: '本文档介绍的是 Veloq {release}。',
    newest: '阅读最新文档',
  },
};

/** `undefined` is English, the root language. */
export function versionStrings(locale: string | undefined): VersionStrings {
  return STRINGS[locale ?? 'en'] ?? ENGLISH;
}
