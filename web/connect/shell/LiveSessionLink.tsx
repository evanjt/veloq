// The link to the live session in the top bar while the phone records one: the
// exercise on view and its set, so the athlete can follow it from any page.

import { useTranslation } from 'react-i18next';

import { useLiveNow } from '../useLiveSession';

export function LiveSessionLink() {
  const { t } = useTranslation();
  const live = useLiveNow();
  if (live === null) return null;
  return (
    <a id="topbar-live" href="#/live">
      <span className="topbar-live-title">{t('connectPage.live.heading')}</span>
      {live.exercise === null ? null : (
        <span className="topbar-live-detail">
          {live.set === null || live.of === null
            ? live.exercise
            : `${live.exercise} · ${
                live.warmUp
                  ? t('strength.recorder.warmUp')
                  : t('connectPage.live.setOf', { set: live.set, of: live.of })
              }`}
        </span>
      )}
    </a>
  );
}
