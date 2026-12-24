import { signedOutRouteNeedsLogin } from '@/shared/app/signedOutRoute';

describe('signedOutRouteNeedsLogin', () => {
  it('keeps the health data page open for a signed-out athlete', () => {
    expect(signedOutRouteNeedsLogin(['health-data'])).toBe(false);
  });

  it('leaves the login screen where it is', () => {
    expect(signedOutRouteNeedsLogin(['login'])).toBe(false);
  });

  it.each([[['(tabs)']], [[]], [['activity', '[id]']], [['health-data-other']]])(
    'sends %j to login',
    (parts) => {
      expect(signedOutRouteNeedsLogin(parts as string[])).toBe(true);
    }
  );
});
