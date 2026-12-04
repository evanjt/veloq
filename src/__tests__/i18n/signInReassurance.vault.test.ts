/**
 * Scenario: the sign-in screen stated that the athlete's data stays on the device on several lines,
 * the API key form, the Garmin form and the files caption, on top of the security note in the foot,
 * so one reassurance was read up to four times. The API key heading also said "instead", which
 * reads wrong once it sits in a list of ways in.
 *
 * Expected behaviour: the English sign-in copy outside the foot no longer restates the on-device
 * reassurance, and no locale still carries, on a sign-in key, the wording it had before that was
 * taken out (the old wording is listed below, so a rewrite that restores it fails here).
 */
import { resolvedLocale } from './resolvedLocale';

const ON_DEVICE_REASSURANCE = /device|phone|kept|never leaves/i;

const SIGN_IN_COPY_KEYS = [
  'login.apiKeyDescription',
  'login.garminOnlyDescription',
  'filesSource.caption',
] as const;

const RETIRED_WORDING: Record<string, Record<string, string>> = {
  'en-GB': {
    'login.apiKeyDescription': 'For local-only mode. Your key never leaves your device.',
    'login.garminOnlyDescription':
      'No intervals.icu account needed. Veloq brings in your rides from Garmin with a Garmin key, and keeps them on this device.',
    'filesSource.caption': 'No account needed. Files are read on this phone and kept on it.',
    'login.useApiKey': 'Use API key instead',
  },
  da: {
    'login.apiKeyDescription': 'Til lokal tilstand. Din nøgle forlader aldrig din enhed.',
    'login.garminOnlyDescription':
      'Ingen intervals.icu-konto nødvendig. Veloq henter dine ture fra Garmin med en Garmin-nøgle og gemmer dem på denne enhed.',
    'filesSource.caption':
      'Ingen konto nødvendig. Filerne læses på denne telefon og bliver på den.',
    'login.useApiKey': 'Brug API-nøgle i stedet',
  },
  'de-CH': {
    'login.apiKeyDescription': 'Lokal-Modus. Schlüssel blibt bi dir.',
    'login.garminOnlyDescription':
      'Kein intervals.icu-Konto nötig. Veloq holt deine Fahrten mit einem Garmin-Schlüssel von Garmin und speichert sie auf diesem Gerät.',
    'filesSource.caption': 'Kei Konto nötig. D Dateie wärde uf däm Telefon gläse und blibe druf.',
  },
  'de-DE': {
    'login.apiKeyDescription': 'Für den Lokalmodus. Dein Schlüssel bleibt auf deinem Gerät.',
    'login.garminOnlyDescription':
      'Kein intervals.icu-Konto nötig. Veloq holt deine Fahrten mit einem Garmin-Schlüssel von Garmin und speichert sie auf diesem Gerät.',
    'filesSource.caption':
      'Kein Konto nötig. Die Dateien werden auf diesem Telefon gelesen und bleiben darauf.',
    'login.useApiKey': 'Stattdessen API-Schlüssel verwenden',
  },
  'es-419': {
    'login.apiKeyDescription': 'Para modo solo local. Tu clave nunca sale de tu dispositivo.',
    'login.useApiKey': 'Usar clave API en su lugar',
  },
  'es-ES': {
    'login.apiKeyDescription': 'Para modo solo local. Tu clave nunca sale de tu dispositivo.',
    'login.useApiKey': 'Usar clave API en su lugar',
  },
  es: {
    'login.apiKeyDescription': 'Modo local. Tu clave nunca sale de tu dispositivo.',
    'login.garminOnlyDescription':
      'No hace falta una cuenta de intervals.icu. Veloq trae tus salidas desde Garmin con una clave de Garmin y las guarda en este dispositivo.',
    'filesSource.caption':
      'No hace falta cuenta. Los archivos se leen en este teléfono y se quedan en él.',
  },
  fr: {
    'login.apiKeyDescription': 'Mode local. Votre clé ne quitte jamais votre appareil.',
    'login.garminOnlyDescription':
      'Aucun compte intervals.icu nécessaire. Veloq récupère vos sorties depuis Garmin avec une clé Garmin et les garde sur cet appareil.',
    'filesSource.caption':
      'Aucun compte requis. Les fichiers sont lus sur ce téléphone et y restent.',
  },
  it: {
    'login.apiKeyDescription':
      'Per modalità solo locale. La tua chiave non lascia mai il dispositivo.',
    'login.garminOnlyDescription':
      'Non serve un account intervals.icu. Veloq importa le tue uscite da Garmin con una chiave Garmin e le conserva su questo dispositivo.',
    'filesSource.caption':
      'Nessun account necessario. I file vengono letti su questo telefono e restano lì.',
  },
  ja: {
    'login.apiKeyDescription': 'ローカル専用モード。キーはデバイスの外に送信されません。',
    'login.garminOnlyDescription':
      'intervals.icuのアカウントは不要です。VeloqはGarminキーでGarminからアクティビティを取り込み、この端末に保存します。',
    'filesSource.caption':
      'アカウントは不要です。ファイルはこのスマートフォンで読み込まれ、スマートフォンに保存されます。',
  },
  nl: {
    'login.apiKeyDescription': 'Voor lokale modus. Je sleutel verlaat nooit je apparaat.',
    'login.garminOnlyDescription':
      'Geen intervals.icu-account nodig. Veloq haalt je ritten met een Garmin-sleutel op bij Garmin en bewaart ze op dit apparaat.',
    'filesSource.caption':
      'Geen account nodig. Bestanden worden op deze telefoon gelezen en blijven erop.',
  },
  pl: {
    'login.apiKeyDescription': 'Tryb lokalny. Twój klucz nigdy nie opuszcza urządzenia.',
    'login.garminOnlyDescription':
      'Konto intervals.icu nie jest potrzebne. Veloq pobiera Twoje przejazdy z Garmina za pomocą klucza Garmin i zapisuje je na tym urządzeniu.',
    'filesSource.caption':
      'Konto nie jest potrzebne. Pliki są odczytywane na tym telefonie i na nim zostają.',
  },
  'pt-BR': {
    'login.apiKeyDescription': 'Para modo local. Sua chave nunca sai do seu dispositivo.',
    'login.garminOnlyDescription':
      'Não é preciso ter uma conta intervals.icu. O Veloq traz suas atividades do Garmin com uma chave Garmin e as guarda neste dispositivo.',
    'filesSource.caption':
      'Não precisa de conta. Os arquivos são lidos neste celular e ficam nele.',
  },
  pt: {
    'login.apiKeyDescription': 'Modo local. A sua chave nunca sai do seu dispositivo.',
    'login.garminOnlyDescription':
      'Não é preciso uma conta intervals.icu. O Veloq traz as tuas atividades do Garmin com uma chave Garmin e guarda-as neste dispositivo.',
    'filesSource.caption':
      'Não é preciso conta. Os ficheiros são lidos neste telemóvel e ficam nele.',
  },
  'zh-Hans': {
    'login.apiKeyDescription': '仅本地模式。您的密钥不会离开您的设备。',
    'login.garminOnlyDescription':
      '无需 intervals.icu 账号。Veloq 使用 Garmin 密钥从 Garmin 获取你的骑行记录，并保存在此设备上。',
    'filesSource.caption': '无需账户。文件在这部手机上读取，并保存在手机上。',
  },
};

function valueAt(node: unknown, dotted: string): unknown {
  return dotted
    .split('.')
    .reduce<unknown>(
      (acc, part) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
      node
    );
}

describe('sign-in reassurance', () => {
  it.each(SIGN_IN_COPY_KEYS)('%s in en-GB does not restate the on-device reassurance', (key) => {
    expect(String(valueAt(resolvedLocale('en-GB'), key))).not.toMatch(ON_DEVICE_REASSURANCE);
  });

  const cases = Object.entries(RETIRED_WORDING).flatMap(([locale, keys]) =>
    Object.entries(keys).map(([key, stale]) => [locale, key, stale] as const)
  );

  it.each(cases)('%s %s no longer carries its old wording', (locale, key, stale) => {
    expect(valueAt(resolvedLocale(locale), key)).not.toBe(stale);
  });
});
