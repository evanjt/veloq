// A planned workout's steps as one bar: a block per step, its width the step's share of the
// plan's seconds, coloured by the training zone the engine gave it. A rest step is drawn hatched
// and named, so a rest is never told apart by colour alone.

import { useTranslation } from 'react-i18next';

import { stepBarShares } from './calendarPage';
import type { FfiStepBlock } from './schema';

export function StepBar({ blocks }: { blocks: readonly FfiStepBlock[] }) {
  const { t } = useTranslation();
  const shares = stepBarShares(blocks);
  if (shares.length === 0) return null;
  const name = (block: { rest: boolean; zone: number | null }) =>
    block.rest
      ? t('connectPage.calendar.stepRest')
      : block.zone === null
        ? t('connectPage.calendar.stepWork')
        : t('connectPage.calendar.stepZone', { zone: block.zone });
  return (
    <div
      className="step-bar"
      role="img"
      aria-label={t('connectPage.calendar.steps', {
        steps: shares.map(name).join(', '),
      })}
    >
      {shares.map((block, at) => (
        <span
          key={at}
          className="step-block"
          data-rest={block.rest || undefined}
          data-zone={block.rest ? undefined : (block.zone ?? undefined)}
          style={{ flexGrow: block.share }}
          title={name(block)}
        />
      ))}
    </div>
  );
}
