/** The one identifier every rest alert shares, so scheduling again replaces the earlier one. */
export const REST_ALERT_ID = 'strength-rest-end';

/** Whether a notification's data marks it as the rest-end alert. */
export function isRestAlertData(data: unknown): boolean {
  return typeof data === 'object' && data !== null && 'restAlert' in data;
}
