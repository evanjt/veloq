import React, { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiPairingAsk } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { Button, SheetHeader, SwitchRow } from '@/shared/ui';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

/** The rights the athlete may switch off; read is always granted. */
// Steps are read from Apple Health only, so the Health Connect wording names none.
const healthScopeKey = () =>
  Platform.OS === 'ios' ? 'remoteLink.scopeHealth' : 'remoteLink.scopeHealthAndroid';

const NARROWABLE_RIGHTS = ['edit', 'import', 'delete'] as const;
type NarrowableRight = (typeof NARROWABLE_RIGHTS)[number];

const TITLE_KEYS = {
  edit: 'remoteLink.allowEdit',
  import: 'remoteLink.allowImport',
  delete: 'remoteLink.allowDelete',
} as const;

const DESCRIPTION_KEYS = {
  edit: 'remoteLink.scopeEdit',
  import: 'remoteLink.scopeImport',
  delete: 'remoteLink.allowDeleteDetail',
} as const;

/** Rights that start off on the sheet, so accepting untouched never grants them. */
const STARTS_OFF: ReadonlySet<NarrowableRight> = new Set(['delete']);

/** The asked rights the athlete has left on, in the order the engine spells them. */
function grantedRights(ask: FfiPairingAsk, off: ReadonlySet<NarrowableRight>): string[] {
  return NARROWABLE_RIGHTS.filter((right) => ask.scope.includes(right) && !off.has(right));
}

/** The athlete's answer to a pairing ask, with the rights an accept grants. */
export type PairingAnswer =
  { accept: true; granted: string[]; once: boolean; asNew?: boolean } | { accept: false };

/** The ask the engine reports, with the code the athlete typed when one was typed. */
export type PairingAsk = FfiPairingAsk & { code?: string };

/**
 * What a proved client asks before it is linked: its name, its kind and the
 * rights it wants, the body of the pairing ask sheet route. Read is always
 * given; edit and import are switches the athlete may turn off, and delete is a
 * switch that starts off, each reset when the sheet opens. A client that lost its link and is linking again is
 * asked as a renewal of the device it replaces, named as it is listed.
 */
export function PairingAskSheet({
  ask,
  onAnswer,
}: {
  ask: PairingAsk;
  onAnswer: (answer: PairingAnswer) => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const muted = [styles.detail, { color: palette.textSecondary }];
  const [off, setOff] = useState<ReadonlySet<NarrowableRight>>(STARTS_OFF);
  const [once, setOnce] = useState(false);
  const computer = ask.kind === 'computer';

  const allow = (right: NarrowableRight, on: boolean) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (on) next.delete(right);
      else next.add(right);
      return next;
    });

  return (
    <View style={styles.sheet} testID="pairing-ask">
      <SheetHeader
        title={
          ask.renews
            ? t('remoteLink.renewTitle', { name: ask.renews })
            : t('remoteLink.confirmTitle', { name: ask.name })
        }
        subtitle={t(computer ? 'remoteLink.askKindComputer' : 'remoteLink.askKindBrowser')}
      />
      <View style={styles.body}>
        {ask.code ? (
          <Text style={muted} testID="pairing-ask-code">
            {ask.code}
          </Text>
        ) : null}
        <Text style={[styles.text, { color: palette.textPrimary }]}>
          {t('remoteLink.scopeRead')}
        </Text>
        <Text style={[styles.text, { color: palette.textPrimary }]}>{t(healthScopeKey())}</Text>
        {NARROWABLE_RIGHTS.filter((right) => ask.scope.includes(right)).map((right) => (
          <SwitchRow
            key={right}
            title={t(TITLE_KEYS[right])}
            description={t(DESCRIPTION_KEYS[right])}
            value={!off.has(right)}
            onValueChange={(on) => allow(right, on)}
            inset="none"
            testID={`pairing-allow-${right}`}
          />
        ))}
        {ask.onceAble ? (
          <SwitchRow
            title={t('remoteLink.onceTitle')}
            description={t('remoteLink.onceDetail')}
            value={once}
            onValueChange={setOnce}
            inset="none"
            testID="pairing-allow-once"
          />
        ) : null}
        {ask.renews ? (
          <Text style={muted} testID="pairing-ask-renews">
            {t(computer ? 'remoteLink.renewMessageComputer' : 'remoteLink.renewMessage', {
              name: ask.renews,
            })}
          </Text>
        ) : null}
        <Text style={muted}>
          {t(computer ? 'remoteLink.confirmMessageComputer' : 'remoteLink.confirmMessage')}
        </Text>
        {ask.kind === 'browser' ? (
          <Text style={muted} testID="pairing-ask-copy">
            {t('remoteLink.copyConfirm')}
          </Text>
        ) : null}
        <Button
          label={t('remoteLink.confirm')}
          onPress={() =>
            onAnswer({ accept: true, granted: grantedRights(ask, off), once: ask.onceAble && once })
          }
          testID="pairing-ask-link"
        />
        {ask.renews ? (
          <Button
            label={t('remoteLink.linkAsNew')}
            onPress={() =>
              onAnswer({
                accept: true,
                granted: grantedRights(ask, off),
                once: ask.onceAble && once,
                asNew: true,
              })
            }
            variant="ghost"
            testID="pairing-ask-link-new"
          />
        ) : null}
        <Button
          label={t('remoteLink.decline')}
          onPress={() => onAnswer({ accept: false })}
          variant="ghost"
          testID="pairing-ask-decline"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
  },
  body: {
    paddingHorizontal: layout.screenPadding,
    paddingBottom: layout.screenPadding,
    gap: spacing.sm,
  },
  text: {
    ...typography.body,
  },
  detail: {
    ...typography.caption,
  },
});
