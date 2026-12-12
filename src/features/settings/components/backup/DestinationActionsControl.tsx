import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize } from '@/theme';
import type { DestinationAction } from '@/features/settings/lib/backup/backupDestinationActions';

type DestinationCarrier = 'folder' | 'googleDrive' | 'webdav';

interface DestinationActionLook {
  label: string;
  testID: string;
  onPress: () => void;
}

/**
 * One trailing action for a destination and, when it has any, an overflow for the actions that
 * stop or remove it. Which actions show is `destinationActions`' decision; this draws them.
 */
export function DestinationActionsControl({
  carrier,
  actions,
  handlers,
  busy = false,
}: {
  carrier: DestinationCarrier;
  actions: { primary: DestinationAction | null; more: DestinationAction[] };
  handlers: Record<DestinationAction, () => void>;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const labels: Record<DestinationAction, { label: string; testID: string }> = {
    folderChoose: { label: t('backup.carrierFolderChoose'), testID: 'backup-folder-choose' },
    folderChange: { label: t('backup.carrierFolderChange'), testID: 'backup-folder-choose' },
    folderStop: { label: t('backup.carrierFolderStop'), testID: 'backup-folder-stop' },
    folderRemove: { label: t('backup.carrierFolderRemove'), testID: 'backup-folder-remove' },
    driveSignIn: {
      label: t('backup.carrierGoogleDriveSignIn'),
      testID: 'backup-google-drive-sign-in',
    },
    driveSignOut: {
      label: t('backup.carrierGoogleDriveSignOut'),
      testID: 'backup-google-drive-sign-out',
    },
    webdavSetUp: { label: t('backupDestinations.webdavSetUp'), testID: 'backup-webdav-setup' },
    webdavEdit: { label: t('backupDestinations.webdavEdit'), testID: 'backup-webdav-setup' },
    webdavRemove: { label: t('common.remove'), testID: 'backup-webdav-remove' },
  };
  const look = (action: DestinationAction): DestinationActionLook => ({
    ...labels[action],
    onPress: handlers[action],
  });
  const primary = actions.primary ? look(actions.primary) : null;
  const entries: MenuPopupAction[] = actions.more.map((action) => {
    const { label, testID, onPress } = look(action);
    return { key: action, label, testID, onPress, destructive: true };
  });
  return (
    <>
      {primary ? (
        <Button
          testID={primary.testID}
          label={primary.label}
          variant="secondary"
          size="sm"
          onPress={primary.onPress}
          loading={busy}
        />
      ) : null}
      {entries.length > 0 ? (
        <MenuPopup
          title={t('activity.moreActions')}
          entries={entries}
          visible={open}
          closeOnSelect
          onDismiss={() => setOpen(false)}
        >
          <IconButton
            testID={`backup-destination-more-${carrier}`}
            accessibilityLabel={t('activity.moreActions')}
            disabled={busy}
            compact
            onPress={() => setOpen(true)}
          >
            <Icon
              name="dots-vertical"
              size={iconSize.md}
              color={isDark ? darkColors.textSecondary : colors.textSecondary}
            />
          </IconButton>
        </MenuPopup>
      ) : null}
    </>
  );
}
