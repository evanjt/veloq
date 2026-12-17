// The body of the connector help: a tab per language with its setup and code, and a Copy for the
// code on view. Loaded when the panel opens, since the code is most of its weight.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import linkExamples from '../linkExamples.json';
import { Button } from '../ui/Button';
import { Tabs } from '../ui/Tabs';

const EXAMPLES = linkExamples.examples;

export function ConnectorExamples() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<string>(EXAMPLES[0]?.id ?? '');
  return (
    <Tabs
      label={t('connectPage.connector.tabs')}
      value={tab}
      onChange={setTab}
      items={EXAMPLES.map((example) => ({
        id: example.id,
        label: example.label,
        panel: (
          <div className="snippet">
            <pre>
              <code>{example.setup}</code>
            </pre>
            <pre>
              <code>{example.run}</code>
            </pre>
            <pre>
              <code>{example.code}</code>
            </pre>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void navigator.clipboard?.writeText(example.code)}
            >
              {t('connectPage.connector.copy')}
            </Button>
          </div>
        ),
      }))}
    />
  );
}
