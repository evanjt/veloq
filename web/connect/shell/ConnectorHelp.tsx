// The connector help: an icon in the corner of the page that opens a small panel with the one
// example flow, a tab per language with its setup and code, a Copy for the code on view and a
// link to the getting-started page. No example holds a secret: a script is allowed on the phone.
// The icon is not rendered until the package is published (PACKAGE_PUBLISHED in linkExamples.ts).

import { Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { GETTING_STARTED_URL, PACKAGE_PUBLISHED } from '../linkExamples';
import { ExternalLink } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { PopoverFrame } from '../ui/Popover';
import { ConnectorExamples } from './connectorExamplesChunk';

export function ConnectorHelp({ published = PACKAGE_PUBLISHED }: { published?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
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
          <Suspense fallback={null}>
            <ConnectorExamples />
          </Suspense>
          <ExternalLink href={GETTING_STARTED_URL}>{t('connectPage.connector.guide')}</ExternalLink>
        </div>
      </PopoverFrame>
    </div>
  );
}
