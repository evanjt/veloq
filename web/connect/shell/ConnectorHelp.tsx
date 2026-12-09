// The connector help: an icon in the corner of the page that opens a small panel with the
// ways to reach the phone from Python, one tab each, a Copy for the snippet on view and a link
// to the getting-started page. No snippet holds a secret: a script is allowed on the phone. The
// icon is not rendered until the package is published (PACKAGE_PUBLISHED in pythonSnippets.ts).

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  DEFAULT_SNIPPET,
  GETTING_STARTED_URL,
  PACKAGE_PUBLISHED,
  SNIPPETS,
  copyText,
} from '../pythonSnippets';
import { Button, ExternalLink } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { PopoverFrame } from '../ui/Popover';
import { Tabs } from '../ui/Tabs';

export function ConnectorHelp({ published = PACKAGE_PUBLISHED }: { published?: boolean }) {
  const { t } = useTranslation();
  const words = {
    script: {
      label: t('connectPage.connector.script'),
      note: t('connectPage.connector.scriptNote'),
    },
    notebook: {
      label: t('connectPage.connector.notebook'),
      note: t('connectPage.connector.notebookNote'),
    },
    pip: { label: t('connectPage.connector.pip'), note: t('connectPage.connector.pipNote') },
  };
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<string>(DEFAULT_SNIPPET.id);
  if (!published) return null;
  return (
    <div id="connector" className="connector">
      <PopoverFrame
        open={open}
        onOpenChange={setOpen}
        label={t('connectPage.connector.title')}
        id="connector-button"
        align="end"
        className="details"
        trigger={
          <IconButton
            icon="connector"
            text={t('connectPage.connector.button')}
            label={t('connectPage.connector.title')}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          />
        }
      >
        <div id="connector-help">
          <p className="note">{t('connectPage.connector.intro')}</p>
          <Tabs
            label={t('connectPage.connector.tabs')}
            value={tab}
            onChange={setTab}
            items={SNIPPETS.map((snippet) => ({
              id: snippet.id,
              label: words[snippet.id].label,
              panel: (
                <div className="snippet">
                  <p className="note">{words[snippet.id].note}</p>
                  <pre>
                    <code>{snippet.command}</code>
                  </pre>
                  {snippet.code === '' ? null : (
                    <pre>
                      <code>{snippet.code}</code>
                    </pre>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void navigator.clipboard?.writeText(copyText(snippet))}
                  >
                    {t('connectPage.connector.copy')}
                  </Button>
                </div>
              ),
            }))}
          />
          <ExternalLink href={GETTING_STARTED_URL}>{t('connectPage.connector.guide')}</ExternalLink>
        </div>
      </PopoverFrame>
    </div>
  );
}
