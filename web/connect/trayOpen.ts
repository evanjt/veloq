// How the palette asks the top bar's tray to open: the tray listens for this event, so the shell
// needs no state shared between the two.

export const OPEN_TRAY_EVENT = 'connect-open-tray';

/** Open the tray, when one is drawn. */
export function openTray(): void {
  window.dispatchEvent(new Event(OPEN_TRAY_EVENT));
}
