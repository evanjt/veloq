// The language menu: every locale the app ships, each by its own name.

import { useTranslation } from 'react-i18next';

import { LANGUAGE_NAMES } from './i18n';
import { Select } from './ui/Select';

export function LanguageMenu({ onChange }: { onChange: (tag: string) => void }) {
  const { t, i18n } = useTranslation();
  return (
    <Select
      id="language"
      label={t('connectPage.settings.scope.computer', { setting: t('connectPage.language') })}
      value={i18n.language}
      options={Object.entries(LANGUAGE_NAMES).map(([value, label]) => ({ value, label }))}
      onChange={onChange}
    />
  );
}
