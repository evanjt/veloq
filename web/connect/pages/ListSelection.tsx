// The panel a selected route or section opens over the map of its list page: the preview (the
// figures, the chart of recent attempts, the best and latest attempt and the link to the page) and
// a way to close it.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Preview } from '../ObjectPreview';
import { Button, Card } from '../ui';

export function ListSelection({
  kind,
  id,
  label,
  badges,
  onClose,
}: {
  kind: 'route' | 'section';
  id: string;
  /** Names the panel for assistive technology. */
  label: string;
  /** What the list holds of the row beyond the preview, such as its status. */
  badges?: ReactNode;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <aside id={`${kind}s-selection`} className="list-selection" aria-label={label}>
      <Card>
        {badges ? <p className="badge-row">{badges}</p> : null}
        <Preview kind={kind} id={id} />
        <p className="actions">
          <Button onClick={onClose}>{t('connectPage.sections.close')}</Button>
        </p>
      </Card>
    </aside>
  );
}
