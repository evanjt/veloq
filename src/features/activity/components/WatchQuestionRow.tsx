/**
 * The question a watch's file raises about a lift: it holds finished sets after every set the
 * phone has. Asked once, in the activity's page, so nothing else moves.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { strength, type FfiWatchQuestion } from 'veloqrs';

import { DOCUMENTS_ROOT } from '@/features/recording/light';
import { Button } from '@/shared/ui/Button';
import { inform } from '@/shared/ui/dialog';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';
import { formatClockAt, formatDuration } from '@/shared/format/format';
import { getIntlLocale } from '@/shared/format/locale';
import { queryKeys } from '@/shared/query/queryKeys';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';

interface WatchQuestionRowProps {
  activityId: string;
  question: FfiWatchQuestion;
}

export function WatchQuestionRow({ activityId, question }: WatchQuestionRowProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const locale = getIntlLocale();

  const answer = async (add: boolean) => {
    setBusy(true);
    try {
      strength.answerWatchQuestion(activityId, add, DOCUMENTS_ROOT);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.strength.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activities.detail(activityId) }),
      ]);
    } catch {
      inform({ title: t('strength.watchQuestion.failed'), message: t('strength.refusal.other') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="sm" testID="watch-question">
      <Txt role="cardTitle">{t('strength.watchQuestion.title')}</Txt>
      <Txt role="bodySmall">
        {t('strength.watchQuestion.counts', {
          phone: question.phoneSets,
          watch: question.phoneSets + question.extras.length,
        })}
      </Txt>
      {question.extras.map((extra) => (
        <Txt key={extra.endAt} role="body">
          {formatClockAt(wallClockSecondsToLocalDate(extra.endAt), locale)} ·{' '}
          {formatDuration(extra.durationSecs)}
        </Txt>
      ))}
      <Txt role="bodySmall">{t('strength.watchQuestion.blankReps')}</Txt>
      <Stack row gap="sm">
        <Button
          label={t('strength.watchQuestion.keep')}
          variant="secondary"
          size="sm"
          disabled={busy}
          testID="watch-question-keep"
          onPress={() => answer(false)}
        />
        <Button
          label={t('strength.watchQuestion.add')}
          size="sm"
          disabled={busy}
          testID="watch-question-add"
          onPress={() => answer(true)}
        />
      </Stack>
    </Stack>
  );
}
