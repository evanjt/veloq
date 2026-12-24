import { useEffect, useState } from 'react';

import { restorePointCandidates } from '@/features/settings/lib/backup/restorePointCandidates';
import {
  listRestorePoints,
  plainCopiesBesideSealed,
} from '@/features/settings/lib/backup/restorePoints';
import { useTranslation } from 'react-i18next';

/**
 * The plain copies each set-up destination lists beside a sealed one, read from
 * the same listing the history shows. A listing that fails shows no count.
 */
export function usePlainCopyCounts(
  webdavSet: boolean,
  folderName: string | null,
  driveAccount: string | null
): Record<string, number> {
  const { t } = useTranslation();
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    let active = true;
    (async () => {
      const candidates = await restorePointCandidates(webdavSet);
      const { groups } = await listRestorePoints(candidates, { t });
      if (active) setCounts(plainCopiesBesideSealed(groups));
    })().catch(() => {
      if (active) setCounts({});
    });
    return () => {
      active = false;
    };
  }, [t, webdavSet, folderName, driveAccount]);
  return counts;
}
