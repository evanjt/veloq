import { PermissionStatus, type LocationPermissionResponse } from 'expo-location';

import { locationGrant } from '@/shared/app/permissions/locationGrant';

function response(fields: Partial<LocationPermissionResponse>): LocationPermissionResponse {
  return {
    status: PermissionStatus.GRANTED,
    granted: true,
    canAskAgain: true,
    expires: 'never',
    ...fields,
  } as LocationPermissionResponse;
}

describe('the location grant', () => {
  it('is not granted on a denial', () => {
    const denied = response({
      status: PermissionStatus.DENIED,
      granted: false,
      canAskAgain: false,
      android: { accuracy: 'none' },
    });
    expect(locationGrant(denied).granted).toBe(false);
  });
});
