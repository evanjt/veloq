/**
 * The API key route beside Grant Access, for a prompt whose sign-in service
 * cannot be reached. One label and one style, wherever the route is offered.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/shared/ui/Button';

interface UseApiKeyButtonProps {
  onPress: () => void;
  small?: boolean;
  testID?: string;
}

export function UseApiKeyButton({ onPress, small, testID }: UseApiKeyButtonProps) {
  const { t } = useTranslation();

  return (
    <Button
      {...(testID && { testID })}
      variant="secondary"
      label={t('recording.signOutForApiKey', {
        defaultValue: 'Sign out and use an API key',
      })}
      size={small ? 'sm' : 'md'}
      onPress={onPress}
    />
  );
}
