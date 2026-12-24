/**
 * The portal host a sheet draws its popups in.
 *
 * An iOS form sheet is a UIKit modal over the root portal host, and a view inside it measures
 * against the sheet, so a popup opened inside it and drawn in the root host lands under the modal
 * or far from its anchor. On iOS the sheet hosts its own portals, so the popup is drawn inside it.
 * Android draws its sheet in the stack's own view tree, where the root host is right, and the
 * children are returned as they are.
 *
 * The sheet also hosts its own notices, since the root host's snackbar sits at the foot of the root
 * view, under the sheet.
 */

import React from 'react';
import { Platform } from 'react-native';
import { Portal } from 'react-native-paper';

import { NoticeHost } from './Notice';

export function SheetPortalHost({ children }: { children: React.ReactNode }) {
  if (Platform.OS !== 'ios') return <>{children}</>;
  return (
    <Portal.Host>
      {children}
      <NoticeHost />
    </Portal.Host>
  );
}
