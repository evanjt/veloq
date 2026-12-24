/**
 * Stands in for the dialog host in suites that are not about drawing one. A dialog the app raises
 * is handed to `Alert.alert` with its buttons, so a suite can spy the call, read the title and
 * call a button's handler without mounting `DialogHost`. The suite for the host itself turns this off and renders the real thing.
 *
 * It reads the queue only, which loads nothing else, so a suite's own mocks and module variants
 * are in force when the app code behind a dialog first loads.
 */
import { Alert, type AlertButton } from 'react-native';

import { useDialogs } from '@/shared/ui/dialogQueue';

let unsubscribe: (() => void) | null = null;

export function installDialogPresenter(): void {
  uninstallDialogPresenter();
  // Loaded when a dialog is raised: by then the dialog's own module is in the registry.
  const dialog = () =>
    jest.requireActual('@/shared/ui/dialog') as typeof import('@/shared/ui/dialog');
  let shown: unknown = null;
  unsubscribe = useDialogs.subscribe((state) => {
    const spec = state.current;
    if (spec === shown) return;
    shown = spec;
    if (!spec) return;
    const buttons: AlertButton[] = spec.buttons.map((button) => ({
      text: button.text,
      style: button.role,
      onPress: button.onPress as AlertButton['onPress'],
    }));
    Alert.alert(spec.title, spec.message, buttons.length > 0 ? buttons : undefined, {
      cancelable: !spec.required,
      ...(spec.required ? {} : { onDismiss: spec.onDismiss }),
    });
    // The system alert holds no place in a queue, so the next dialog is raised at once.
    dialog().settleDialog(spec);
  });
}

export function uninstallDialogPresenter(): void {
  unsubscribe?.();
  unsubscribe = null;
}
