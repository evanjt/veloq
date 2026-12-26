import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { FullWindowModal } from '@/shared/ui/FullWindowModal';
import { useTranslation } from 'react-i18next';

import {
  Button,
  ExternalLinkRow,
  Stack,
  StatusLine,
  TextField,
  Txt,
  type TextFieldHandle,
} from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { useDiscardGuard } from '@/shared/app/useDiscardGuard';
import { VELOQ_HOME_SERVER_CERTIFICATE_URL } from '@/shared/app/supportLinks';
import {
  getWebdavConfig,
  setWebdavConfig,
  clearWebdavConfig,
  carryWebdavStamp,
  testWebdavConnection,
  useWebdavConfigState,
  webdavUrlProblem,
  type WebdavTestOutcome,
} from '@/features/settings/lib/autobackup';
import { colors, darkColors, spacing, typography } from '@/theme';
import { NextcloudQrScanner } from './NextcloudQrScanner';
import { InfoButton } from '@/shared/ui/InfoButton';
import { webdavTestMessage } from '../lib/autobackup/webdavTestMessage';
import {
  isBareWebdavAddress,
  isPlainHttp,
  type WebdavUrlProblem,
} from '../lib/autobackup/webdavConfig';
import type { NextcloudLogin } from '../lib/autobackup/nextcloudLogin';
import { askHealthBackupNotice } from '@/features/settings/lib/autobackup/healthNotice';

/** What committing the form left stored. `empty` is a form with no field filled in. */
export type WebdavCommit =
  { kind: 'stored' } | { kind: 'empty' } | { kind: 'refused'; message: string };

export interface WebdavConfigFormHandle {
  /**
   * Store what the fields show and resolve once the write lands. The fields are
   * a draft until then: a field's blur stores nothing. Done and the backup
   * actions both come here. `required` treats an empty form as refused too.
   */
  commit: (options?: { required?: boolean }) => Promise<WebdavCommit>;
}

interface WebdavConfigFormProps {
  /** The stored credentials changed, so whatever lists backends should read them again. */
  onConfigChange: () => void;
  /** The credentials were removed. */
  onRemoved: () => void;
  ref?: React.Ref<WebdavConfigFormHandle>;
}

/** The WebDAV server fields, Nextcloud QR setup and connection test. */
export function WebdavConfigForm({ onConfigChange, onRemoved, ref }: WebdavConfigFormProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  // The stored config, read at first render so the fields paint filled in rather
  // than empty. A config the keychain has not answered for yet settles while the
  // form is open, and the hook re-renders it then.
  const { config: storedWebdav } = useWebdavConfigState();
  // Whether credentials are stored, held as state because a successful store sets
  // no other state, so a read of the cache at render would not run again until
  // something else re-rendered the form.
  const [webdavStored, setWebdavStored] = useState(storedWebdav !== null);
  // Set by any edit of the fields. A config that lands after this never overwrites
  // the athlete's text.
  const [typed, setTyped] = useState(false);
  const [webdavUrl, setWebdavUrl] = useState(storedWebdav?.url ?? '');
  const [webdavUser, setWebdavUser] = useState(storedWebdav?.username ?? '');
  const [webdavPass, setWebdavPass] = useState(storedWebdav?.password ?? '');
  const editUrl = useCallback((value: string) => {
    setTyped(true);
    setWebdavUrl(value);
  }, []);
  const editUser = useCallback((value: string) => {
    setTyped(true);
    setWebdavUser(value);
  }, []);
  const editPass = useCallback((value: string) => {
    setTyped(true);
    setWebdavPass(value);
  }, []);
  // A config that settles while the form is open fills the empty fields, and is
  // stored already, so Remove is offered. Text the athlete has typed is left alone.
  const [settledWebdav, setSettledWebdav] = useState(storedWebdav);
  if (settledWebdav !== storedWebdav) {
    setSettledWebdav(storedWebdav);
    if (!typed && storedWebdav) {
      setWebdavUrl(storedWebdav.url);
      setWebdavUser(storedWebdav.username);
      setWebdavPass(storedWebdav.password);
      setWebdavStored(true);
    }
  }
  const [testingConnection, setTestingConnection] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connectionResult, setConnectionResult] = useState<'success' | 'error' | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  // Whether the shown error is a certificate the phone does not trust. Every path that
  // sets an error sets this too, so the guide shows only under a certificate failure.
  const [certificateRefused, setCertificateRefused] = useState(false);
  const [connectionNotice, setConnectionNotice] = useState<string | null>(null);
  const [showQrScanner, setShowQrScanner] = useState(false);
  const urlInputRef = useRef<TextFieldHandle>(null);
  const focusUrlOnCloseRef = useRef(false);

  // Typing the details in is the way past a camera that is not allowed, so the
  // scanner closes onto the server field with the keyboard up.
  const focusUrlIfAsked = useCallback(() => {
    if (!focusUrlOnCloseRef.current) return;
    focusUrlOnCloseRef.current = false;
    urlInputRef.current?.focus();
  }, []);
  const enterDetailsInstead = useCallback(() => {
    focusUrlOnCloseRef.current = true;
    setShowQrScanner(false);
  }, []);
  // iOS reports the end of the dismissal through `onDismiss`; Android has no
  // such callback and has already removed the modal by the next commit.
  useEffect(() => {
    if (!showQrScanner && Platform.OS !== 'ios') focusUrlIfAsked();
  }, [showQrScanner, focusUrlIfAsked]);

  // The form's words for an address problem. A plain http address is allowed, with a
  // warning, because people self-host WebDAV. An address that is not http or https is
  // refused before it is stored.
  const problemText = useCallback(
    (problem: WebdavUrlProblem | null): string | null => {
      if (problem === 'not-http') {
        return t('backup.webdavSchemeRequired', 'Use an http:// or https:// address');
      }
      if (problem === 'invalid') {
        return t('backup.webdavInvalidUrl', 'That is not a valid server address');
      }
      return null;
    },
    [t]
  );

  // A bare address has no scheme yet, so it is probed before it is checked, and is not
  // refused here.
  const urlProblemText = useCallback(
    (url: string): string | null =>
      isBareWebdavAddress(url) ? null : problemText(webdavUrlProblem(url)),
    [problemText]
  );

  // The sentence for a failed test. An address the probe found invalid is named in the
  // form's words, since the typed text of a bare address has no problem of its own.
  const failureText = useCallback(
    (outcome: Exclude<WebdavTestOutcome, { kind: 'ok' }>): string =>
      webdavTestMessage(
        outcome,
        t,
        outcome.kind === 'urlProblem' ? problemText(outcome.problem) : null
      ),
    [t, problemText]
  );

  const showRefusal = useCallback((message: string, certificate = false): WebdavCommit => {
    setConnectionResult('error');
    setConnectionError(message);
    setCertificateRefused(certificate);
    setConnectionNotice(null);
    return { kind: 'refused', message };
  }, []);

  // A refused keychain write leaves nothing stored, so the form says so rather
  // than showing filled fields over an unconfigured backup.
  const storeWebdav = useCallback(
    async (
      url: string,
      user: string,
      password: string,
      notice: string | null = null
    ): Promise<WebdavCommit> => {
      const previous = getWebdavConfig()?.url;
      try {
        await setWebdavConfig(url, user, password);
      } catch {
        return showRefusal(
          t('backup.webdavSaveFailed', 'Could not save the server details on this device')
        );
      }
      // A stored http server that moves to its https form keeps its backup date.
      if (previous && previous !== url && isPlainHttp(previous)) carryWebdavStamp(previous, url);
      setWebdavStored(true);
      setConnectionError(null);
      setConnectionResult(notice ? 'success' : null);
      setConnectionNotice(notice);
      // Refresh the offer list since WebDAV is now configured
      onConfigChange();
      void askHealthBackupNotice(t);
      return { kind: 'stored' };
    },
    [t, onConfigChange, showRefusal]
  );

  // What the screen says about an address that a test reached. A typed http address
  // that answers over https is switched; one that only answers over http is named as
  // unencrypted. A bare address that resolves to http is named the same way, and one
  // that resolves to https is not a downgrade, so it says nothing.
  const addressNote = useCallback(
    (typed: string, outcome: WebdavTestOutcome): string | null => {
      if (outcome.kind !== 'ok') return null;
      const onlyHttp = () =>
        t(
          'backup.webdavOnlyHttp',
          'This server only answers over http://. Your backups are encrypted before they leave the phone, but your password is not. Someone on the same network could read it.'
        );
      if (isBareWebdavAddress(typed)) return outcome.viaHttps ? null : onlyHttp();
      if (!isPlainHttp(typed)) return null;
      return outcome.viaHttps
        ? t(
            'backup.webdavSwitchedHttps',
            'Switched to https. Your password is now encrypted on the way.'
          )
        : onlyHttp();
    },
    [t]
  );

  // The address a draft is stored under, found by one probe of the server. An http
  // address is probed, so Done still saves it with no network, and a probe that finds
  // no server keeps the typed address. A bare address has no scheme to store under, so
  // one that no server answers is refused with the test's own message.
  const settleAddress = useCallback(
    async (
      url: string,
      user: string,
      password: string
    ): Promise<{
      url: string;
      notice: string | null;
      refusal: { message: string; certificate: boolean } | null;
    }> => {
      const bare = isBareWebdavAddress(url);
      if (!bare && !isPlainHttp(url)) return { url, notice: null, refusal: null };
      const outcome = await testWebdavConnection({ url, username: user, password });
      if (outcome.kind === 'ok') {
        return { url: outcome.url, notice: addressNote(url, outcome), refusal: null };
      }
      if (bare) {
        return {
          url,
          notice: null,
          refusal: { message: failureText(outcome), certificate: outcome.kind === 'certificate' },
        };
      }
      return { url, notice: null, refusal: null };
    },
    [addressNote, failureText]
  );

  const draftFields = useCallback(
    (): [string, string][] => [
      [webdavUrl, t('backup.serverUrl')],
      [webdavUser, t('backup.username')],
      [webdavPass, t('backup.password')],
    ],
    [webdavUrl, webdavUser, webdavPass, t]
  );

  const commit = useCallback(
    async ({ required = false }: { required?: boolean } = {}): Promise<WebdavCommit> => {
      const fields = draftFields();
      const missing = fields.filter(([value]) => !value);
      if (missing.length === fields.length) {
        // A cleared form over a stored server would otherwise read as nothing configured
        // while backups still go to that server. Removing it is the Remove button's job.
        if (getWebdavConfig() !== null) {
          return showRefusal(
            t('backup.webdavRemoveFirst', 'Remove the server first to stop backups going to it')
          );
        }
        return required
          ? showRefusal(t('backup.fillAllFields', 'Please fill in all fields'))
          : { kind: 'empty' };
      }
      if (missing.length > 0) {
        return showRefusal(t('backup.fillField', { field: missing[0]?.[1] }));
      }
      const refused = urlProblemText(webdavUrl);
      if (refused) return showRefusal(refused);
      const stored = getWebdavConfig();
      if (
        stored?.url === webdavUrl &&
        stored.username === webdavUser &&
        stored.password === webdavPass
      ) {
        return { kind: 'stored' };
      }
      const settled = await settleAddress(webdavUrl, webdavUser, webdavPass);
      if (settled.refusal) return showRefusal(settled.refusal.message, settled.refusal.certificate);
      if (settled.url !== webdavUrl) setWebdavUrl(settled.url);
      return storeWebdav(settled.url, webdavUser, webdavPass, settled.notice);
    },
    [
      webdavUrl,
      webdavUser,
      webdavPass,
      t,
      draftFields,
      urlProblemText,
      showRefusal,
      storeWebdav,
      settleAddress,
    ]
  );
  useImperativeHandle(ref, () => ({ commit }), [commit]);

  // The draft differs from what is stored, so Done and Cancel have something to do.
  const storedNow = getWebdavConfig();
  const draftEdited =
    webdavUrl !== (storedNow?.url ?? '') ||
    webdavUser !== (storedNow?.username ?? '') ||
    webdavPass !== (storedNow?.password ?? '');
  useDiscardGuard(draftEdited);

  const savingRef = useRef(false);
  const handleDone = useCallback(async () => {
    // A second tap while the probe runs would commit the same draft twice.
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await commit();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [commit]);

  const handleCancel = useCallback(() => {
    const stored = getWebdavConfig();
    setWebdavUrl(stored?.url ?? '');
    setWebdavUser(stored?.username ?? '');
    setWebdavPass(stored?.password ?? '');
    setConnectionResult(null);
    setConnectionError(null);
    setConnectionNotice(null);
  }, []);

  const handleRemoveWebdav = useCallback(async () => {
    try {
      await clearWebdavConfig();
    } catch (error) {
      // Kept stored: the credentials are still there, so say so rather than reject unhandled.
      setConnectionResult('error');
      setConnectionError(error instanceof Error ? error.message : String(error));
      return;
    }
    setWebdavStored(false);
    setWebdavUrl('');
    setWebdavUser('');
    setWebdavPass('');
    setConnectionResult(null);
    setConnectionError(null);
    setConnectionNotice(null);
    onRemoved();
  }, [onRemoved]);

  const plainHttp = isPlainHttp(webdavUrl);

  // The test's outcome is a status message, spoken by the status line it sits
  // in, which stays mounted so a second test's outcome is heard as a change.
  const connectionStatus =
    connectionResult === 'success'
      ? (connectionNotice ?? t('backup.connectionSuccess'))
      : connectionResult === 'error'
        ? connectionError || t('backup.connectionFailed')
        : null;

  const handleQrScanned = useCallback(
    (login: NextcloudLogin) => {
      const { url: webdavEndpoint, user, password } = login;
      setTyped(true);
      setWebdavUrl(webdavEndpoint);
      setWebdavUser(user);
      setWebdavPass(password);
      setShowQrScanner(false);
      const refused = urlProblemText(webdavEndpoint);
      if (refused) {
        setConnectionResult('error');
        setConnectionError(refused);
        setCertificateRefused(false);
        return;
      }
      setConnectionResult(null);
      setConnectionNotice(null);
      // The scanned address is probed before it is stored, so an http address in the code
      // is stored under its https form when that answers.
      setTestingConnection(true);
      void settleAddress(webdavEndpoint, user, password).then(async (settled) => {
        setTestingConnection(false);
        if (settled.refusal) {
          showRefusal(settled.refusal.message, settled.refusal.certificate);
          return;
        }
        setWebdavUrl(settled.url);
        await storeWebdav(settled.url, user, password, settled.notice);
      });
    },
    [urlProblemText, settleAddress, storeWebdav, showRefusal]
  );

  // What stops the draft being tested: a missing field, or an address that is not a server.
  const draftProblem = useCallback((): string | null => {
    const fields = draftFields();
    const missing = fields.filter(([value]) => !value);
    if (missing.length === fields.length) {
      return t('backup.fillAllFields', 'Please fill in all fields');
    }
    if (missing.length > 0) return t('backup.fillField', { field: missing[0]?.[1] });
    return urlProblemText(webdavUrl);
  }, [draftFields, t, urlProblemText, webdavUrl]);

  // The draft is tried as it is and nothing is stored.
  const handleTestConnection = useCallback(async () => {
    setConnectionResult(null);
    setConnectionError(null);
    setConnectionNotice(null);
    const problem = draftProblem();
    if (problem) {
      showRefusal(problem);
      return;
    }
    setTestingConnection(true);
    const outcome = await testWebdavConnection({
      url: webdavUrl,
      username: webdavUser,
      password: webdavPass,
    });
    setTestingConnection(false);
    if (outcome.kind === 'ok') {
      if (outcome.url !== webdavUrl.trim()) setWebdavUrl(outcome.url);
      setConnectionResult('success');
      setConnectionNotice(addressNote(webdavUrl, outcome));
      return;
    }
    setConnectionResult('error');
    setConnectionError(failureText(outcome));
    setCertificateRefused(outcome.kind === 'certificate');
  }, [draftProblem, showRefusal, webdavUrl, webdavUser, webdavPass, failureText, addressNote]);

  return (
    <>
      <View style={[styles.configBlock, isDark && styles.configBlockDark]}>
        <Stack row justify="between">
          <Button
            label={t('backup.scanNextcloudQr', 'Scan Nextcloud app password')}
            variant="secondary"
            size="sm"
            icon="qrcode-scan"
            onPress={() => setShowQrScanner(true)}
          />
          <InfoButton
            testID="backup-info-nextcloud"
            title={t('backup.scanNextcloudQr', 'Scan Nextcloud app password')}
            message={t(
              'backup.nextcloudQrHint',
              'Nextcloud → Settings → Security → Create new app password → Scan QR code'
            )}
          />
        </Stack>
        <TextField
          ref={urlInputRef}
          testID="backup-webdav-url"
          label={t('backup.serverUrl')}
          value={webdavUrl}
          onChangeText={editUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          textContentType="URL"
          autoComplete="url"
        />
        {plainHttp ? (
          <Txt
            testID="backup-webdav-plain-http-warning"
            accessibilityRole="alert"
            role="caption"
            style={[styles.plainHttpWarning, isDark && styles.plainHttpWarningDark]}
          >
            {t(
              'backup.webdavPlainHttpWarning',
              'This address uses http://, so your password travels unencrypted. New backups are encrypted before they leave the phone. Use it only with a server you trust on a network you trust.'
            )}
          </Txt>
        ) : null}
        <TextField
          testID="backup-webdav-username"
          label={t('backup.username')}
          value={webdavUser}
          onChangeText={editUser}
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="username"
          autoComplete="username"
        />
        <TextField
          testID="backup-webdav-password"
          label={t('backup.password')}
          value={webdavPass}
          onChangeText={editPass}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          textContentType="password"
          autoComplete="current-password"
        />
        {draftEdited ? (
          <View style={styles.editRow}>
            <Button
              testID="backup-webdav-cancel"
              label={t('common.cancel')}
              variant="secondary"
              size="sm"
              onPress={handleCancel}
            />
            <Button
              testID="backup-webdav-done"
              label={t('common.done')}
              variant="primary"
              size="sm"
              onPress={handleDone}
              loading={saving}
            />
          </View>
        ) : null}
        <View style={styles.testRow}>
          {webdavStored ? (
            <Button
              testID="backup-remove-webdav"
              label={t('common.remove')}
              variant="destructive"
              size="sm"
              onPress={handleRemoveWebdav}
            />
          ) : null}
          <Button
            label={t('backup.testConnection')}
            variant="primary"
            size="sm"
            onPress={handleTestConnection}
            loading={testingConnection}
          />
          <StatusLine
            tone={connectionResult === 'error' ? 'error' : 'success'}
            message={connectionStatus}
          >
            {connectionResult === 'success' && (
              <Txt
                style={[
                  styles.connectionSuccess,
                  { color: isDark ? darkColors.successText : colors.successText },
                ]}
              >
                {connectionStatus}
              </Txt>
            )}
            {connectionResult === 'error' && (
              <Txt role="caption" tone="danger">
                {connectionStatus}
              </Txt>
            )}
          </StatusLine>
        </View>
        {connectionResult === 'error' && certificateRefused ? (
          <ExternalLinkRow
            testID="backup-webdav-certificate-guide"
            url={VELOQ_HOME_SERVER_CERTIFICATE_URL}
            label={t('backup.webdavCertificateGuide', "Trust a home server's certificate")}
            icon="open-in-new"
          />
        ) : null}
      </View>
      <FullWindowModal
        visible={showQrScanner}
        animationType="slide"
        onRequestClose={() => setShowQrScanner(false)}
        onDismiss={focusUrlIfAsked}
      >
        <NextcloudQrScanner
          onScanned={handleQrScanned}
          onClose={() => setShowQrScanner(false)}
          onEnterDetails={enterDetailsInstead}
        />
      </FullWindowModal>
    </>
  );
}

const styles = StyleSheet.create({
  editRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  testRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  configBlockDark: {},
  configBlock: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  connectionSuccess: {
    ...typography.caption,
  },
  plainHttpWarning: {
    color: colors.warningText,
  },
  plainHttpWarningDark: {
    color: darkColors.warningText,
  },
});
