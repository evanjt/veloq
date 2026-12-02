/**
 * The portal host a sheet draws its popups in.
 *
 * An iOS form sheet is a UIKit modal over the root portal host, and a view inside it measures
 * against the sheet, so a popup opened inside it and drawn in the root host lands under the modal
 * or far from its anchor. On iOS the sheet hosts its own portals, so the popup is drawn inside it.
 * Android draws its sheet in the stack's own view tree, where the root host is right, and the
 * children are returned as they are.
 */

import React from 'react';
import { Platform } from 'react-native';
import { Portal } from 'react-native-paper';

export function SheetPortalHost({ children }: { children: React.ReactNode }) {
  if (Platform.OS !== 'ios') return <>{children}</>;
  return <Portal.Host>{children}</Portal.Host>;
}
