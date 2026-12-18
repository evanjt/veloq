// The account menu: the language, the colour scheme, the text size, whether single keys act
// as shortcuts, the phone this browser is linked to, and unlinking it. Language,
// scheme and shortcuts are offered while pairing too; the phone and unlink only
// once there is a link. Unlinking asks first, in a confirm of its own.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useTextSize, type TextSizeChoice, type ThemeChoice } from '../appearance';
import { LanguageMenu } from '../LanguageMenu';
import { UnlinkDialog } from '../UnlinkDialog';
import { Button } from '../ui/Button';
import { Switch } from '../ui/Controls';
import { IconButton } from '../ui/IconButton';
import { PopoverFrame } from '../ui/Popover';
import { SegmentedControl } from '../ui/SegmentedControl';

export function AccountMenu({
  phone,
  device,
  onLanguage,
  theme,
  onTheme,
  shortcuts,
  onShortcuts,
  onRetry,
  keepCopy,
  onKeepCopy,
  connected,
  onUnlink,
}: {
  /** The linked phone's name; null while there is no link to name. */
  phone: string | null;
  /** The phone's own name once it has answered, for the unlink confirm; null until then. */
  device: string | null;
  onLanguage: (tag: string) => void;
  theme: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
  /** Whether single-key shortcuts act; Ctrl+K and Escape work either way. */
  shortcuts: boolean;
  onShortcuts: (on: boolean) => void;
  /** Present while the link is trying the phone or the phone needs an update. */
  onRetry: (() => void) | null;
  /** Whether this browser keeps a copy of the phone's answers; absent while pairing. */
  keepCopy: boolean | null;
  onKeepCopy: (on: boolean) => void;
  /** Whether the phone is connected now, so unlinking can ask it to drop this browser. */
  connected: boolean;
  /** Absent while pairing, when there is nothing to unlink. */
  onUnlink: ((alsoPhone: boolean) => void) | null;
}) {
  const { t } = useTranslation();
  const [textSize, onTextSize] = useTextSize();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // The Unlink control leaves with the menu, so focus returns to the account button instead.
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!confirming && returnFocus.current) {
      returnFocus.current = false;
      document.getElementById('account-button')?.focus();
    }
  }, [confirming]);

  return (
    <div id="account" className="account">
      <PopoverFrame
        open={open}
        onOpenChange={setOpen}
        label={t('connectPage.nav.account')}
        id="account-button"
        align="end"
        className="details"
        trigger={
          <IconButton
            icon="person"
            text={t('connectPage.nav.account')}
            label={t('connectPage.nav.account')}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          />
        }
      >
        <div id="account-menu">
          {phone !== null ? <h2 id="account-phone">{phone}</h2> : null}
          <LanguageMenu onChange={onLanguage} />
          <SegmentedControl
            hideLabel
            id="theme"
            label={t('connectPage.settings.scope.computer', {
              setting: t('connectPage.settings.values.theme'),
            })}
            value={theme}
            options={[
              { value: 'system', label: t('connectPage.settings.options.system') },
              { value: 'light', label: t('connectPage.settings.options.light') },
              { value: 'dark', label: t('connectPage.settings.options.dark') },
            ]}
            onChange={onTheme}
          />
          <SegmentedControl<TextSizeChoice>
            hideLabel
            id="text-size"
            label={t('connectPage.settings.values.textSize')}
            value={textSize}
            options={[
              { value: 'smaller', label: t('connectPage.settings.options.smaller') },
              { value: 'default', label: t('connectPage.settings.options.default') },
              { value: 'larger', label: t('connectPage.settings.options.larger') },
            ]}
            onChange={onTextSize}
          />
          <Switch
            id="single-key-shortcuts"
            label={t('connectPage.settings.values.singleKeys')}
            checked={shortcuts}
            onChange={onShortcuts}
          />
          {keepCopy !== null ? (
            <>
              <Switch
                id="keep-copy"
                label={t('connectPage.copy.switch')}
                checked={keepCopy}
                onChange={onKeepCopy}
              />
              <p className="note">{t('connectPage.copy.firstLink')}</p>
            </>
          ) : null}
          <p className="note">
            {keepCopy === false ? t('connectPage.footerNoCopy') : t('connectPage.footer')}
          </p>
          {onRetry ? (
            <Button id="retry" variant="secondary" size="sm" onClick={onRetry}>
              {t('connectPage.link.retry')}
            </Button>
          ) : null}
          {onUnlink ? (
            <>
              <hr />
              <Button
                id="forget"
                variant="destructive"
                size="sm"
                onClick={() => {
                  returnFocus.current = true;
                  setOpen(false);
                  setConfirming(true);
                }}
              >
                {t('connectPage.unlink')}
              </Button>
            </>
          ) : null}
        </div>
      </PopoverFrame>
      {onUnlink ? (
        <UnlinkDialog
          open={confirming}
          title={
            device
              ? t('connectPage.unlinkConfirm.title', { phone: device })
              : t('connectPage.unlinkConfirm.untitled')
          }
          connected={connected}
          onUnlink={onUnlink}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </div>
  );
}
