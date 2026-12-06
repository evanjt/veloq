import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useTheme } from '@/shared/app';
import { openExternal } from '@/shared/app/openExternal';
import { useSupportStore } from '@/shared/app/SupportStore';
import { useSupportEligible } from '@/features/settings';
import {
  GITHUB_ISSUES_URL,
  openForum,
  openStorePage,
  outsideTipUrl,
} from '@/shared/app/supportLinks';
import { useDonation } from '@/shared/app/useDonation';
import { duration, iconSize, motionPresets, spacing, themePalette } from '@/theme';
import { TipButtons } from '@/shared/ui/TipButtons';
import { Card } from '@/shared/ui/Card';
import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';
import { Button, Stack, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';

/**
 * Whether the card is on screen, and nothing else.
 *
 * The body is a child so that mounting it is what opens the billing connection.
 * Holding `useDonation` up here bound Play Billing or StoreKit and fetched the
 * products on every feed mount, including the launches where this returns null,
 * which is most of them once the athlete has dismissed the card.
 */
export function SupportCard({ holdsAsk }: { holdsAsk: boolean }) {
  const shouldShow = useSupportEligible();
  const [visible, setVisible] = useState(false);

  // The card appears as soon as it holds the session's one ask, decided while
  // rendering so the home feed does not commit once without it and reflow.
  if (!visible && shouldShow && holdsAsk) {
    setVisible(true);
  }

  if (!visible) return null;
  return <SupportCardBody onDismiss={() => setVisible(false)} />;
}

function SupportCardBody({ onDismiss }: { onDismiss: () => void }) {
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const { t } = useTranslation();
  const neverShowAgain = useSupportStore((s) => s.neverShowAgain);
  const remindLater = useSupportStore((s) => s.remindLater);
  const recordAction = useSupportStore((s) => s.recordAction);
  const { products, isAvailable, isPurchasing, purchaseSuccess, purchase } = useDonation();

  const [tipsExpanded, setTipsExpanded] = useState(false);
  const sponsorUrl = outsideTipUrl();
  // With no store tips and no outside link the panel would open on nothing.
  const offersTip = isAvailable || sponsorUrl !== null;

  const toggleTips = useCallback(() => {
    setTipsExpanded((expanded) => !expanded);
  }, []);

  // Counted only once something opened: a tap that reached no store is not a review.
  const handleReview = useCallback(async () => {
    if (await openStorePage({ review: true })) recordAction();
  }, [recordAction]);

  const handleIdea = useCallback(() => {
    void openExternal(`${GITHUB_ISSUES_URL}?labels=enhancement`);
  }, []);

  const handleForum = useCallback(() => {
    void openForum();
  }, []);

  const handleTip = useCallback(
    (productId: string) => {
      purchase(productId);
    },
    [purchase]
  );

  const handleSponsor = useCallback(() => {
    if (!sponsorUrl) return;
    void openExternal(sponsorUrl);
    recordAction();
  }, [sponsorUrl, recordAction]);

  const handleRemindLater = useCallback(() => {
    remindLater();
    onDismiss();
  }, [remindLater, onDismiss]);

  const handleNeverShow = useCallback(() => {
    neverShowAgain();
    onDismiss();
  }, [neverShowAgain, onDismiss]);

  if (purchaseSuccess) {
    return (
      <Animated.View {...motionPresets.card}>
        <Card variant="raised" style={{ gap: spacing.sm }}>
          <Stack row gap="sm">
            <Icon name="heart" size={iconSize.md} color={palette.actionPrimary} />
            <Txt role="bodyBold">{t('support.thankYou')}</Txt>
          </Stack>
        </Card>
      </Animated.View>
    );
  }

  return (
    <Animated.View {...motionPresets.card}>
      <OfferCard
        testID="support-card"
        icon="star-outline"
        title={t('support.enjoyingTitle')}
        dismiss={{ label: t('support.remindLater'), onPress: handleRemindLater }}
        dismissFor={{ label: t('support.neverShow'), onPress: handleNeverShow }}
        actions={[
          { label: t('support.review'), onPress: handleReview },
          { label: t('support.idea'), onPress: handleIdea },
          { label: t('support.forum'), onPress: handleForum },
        ]}
        actionsTestID="support-card-actions"
      >
        <OfferLine>{t('support.feedbackDescription')}</OfferLine>

        {offersTip ? (
          <>
            <Button
              testID="support-card-tip-toggle"
              onPress={toggleTips}
              label={t('support.supportDevelopment')}
              icon="wrench-outline"
              variant="ghost"
              size="sm"
              expanded={tipsExpanded}
              opensMenu
            />

            {/* Mounted only while open: the panel is as tall as its buttons at any text
                size, and a collapsed one leaves no purchase button for a screen reader. */}
            {tipsExpanded ? (
              <Animated.View
                entering={FadeIn.duration(duration.standard)}
                exiting={FadeOut.duration(duration.quick)}
              >
                {isAvailable ? (
                  <View testID="support-card-tip-buttons">
                    <TipButtons products={products} isPurchasing={isPurchasing} onTip={handleTip} />
                  </View>
                ) : (
                  <Button
                    testID="support-card-sponsor-button"
                    onPress={handleSponsor}
                    label={t('support.sponsorGitHub')}
                    variant="secondary"
                    icon="github"
                  />
                )}
              </Animated.View>
            ) : null}
          </>
        ) : null}
      </OfferCard>
    </Animated.View>
  );
}
