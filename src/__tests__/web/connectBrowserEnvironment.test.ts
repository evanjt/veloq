import { connectBrowserEnvironment } from '../__shared__/headlessConnectPage';

describe('connectBrowserEnvironment', () => {
  it('points the session bus at a socket nothing listens on, so no portal call can wait', () => {
    const env = connectBrowserEnvironment({
      NODE_ENV: 'test',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
      HOME: '/home/someone',
    });
    expect(env.DBUS_SESSION_BUS_ADDRESS).toBe('unix:path=/nonexistent');
    expect(env.HOME).toBe('/home/someone');
  });

  it('sets the override when the variable was unset', () => {
    expect(connectBrowserEnvironment({ NODE_ENV: 'test' }).DBUS_SESSION_BUS_ADDRESS).toBe(
      'unix:path=/nonexistent'
    );
  });
});
