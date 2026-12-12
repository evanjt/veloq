/**
 * @jest-environment jsdom
 *
 * Scenario: the activities page header carries the saved views control over a phone that keeps
 * the list.
 *
 * Expected behaviour: saving sends the current address under the typed name and the view appears
 * in the control and the palette's page actions; a refusal shows the phone's words and keeps the
 * dialog open; Update sends the open view's name with the new address; removing a view and undoing
 * sends views.remove and then views.save; a phone that does not list views draws no control.
 */

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { notifications } from '@mantine/notifications';
import type { ReactElement } from 'react';

import { listPageActions } from '../../../web/connect/paletteActions';
import { SavedViews, SavedViewsPalette } from '../../../web/connect/ViewsControl';
import { parse } from '../../../web/connect/router';
import { ToastProvider } from '../../../web/connect/ui/Toast';
import { fakePhone } from '../__shared__/connectPhone';
import { renderConnect } from '../__shared__/connectMantine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) =>
      options?.name ? `${key}:${options.name}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

type Stored = { id: string; name: string; address: string; position: number };

function phone(initial: Stored[], refuse?: (params: object) => boolean) {
  let views = initial;
  const stand = fakePhone((method, params) => {
    const ask = params as { name?: string; address?: string; id?: string };
    switch (method) {
      case 'views.list':
        return { views };
      case 'views.save': {
        if (refuse?.(params)) throw new Error('The name is longer than 80 characters');
        const view = {
          id: `id-${views.length + 1}`,
          name: ask.name!,
          address: ask.address!,
          position: views.length,
        };
        views = [...views.filter((held) => held.name !== ask.name), view];
        return { view, replaced: false };
      }
      case 'views.remove':
        views = views.filter((held) => held.id !== ask.id);
        return { done: true };
      default:
        return { done: true };
    }
  });
  return stand;
}

const mount = (stand: ReturnType<typeof phone>, hash: string): ReactElement =>
  stand.wrap(
    <ToastProvider dismissLabel="Dismiss">
      <SavedViewsPalette />
      <SavedViews route={parse(hash)} />
    </ToastProvider>
  );

async function show(node: ReactElement) {
  await act(async () => {
    renderConnect(node);
  });
}

afterEach(() => notifications.clean());

const BASE: Stored = {
  id: 'v1',
  name: 'Base block',
  address: '#/activities?range=last30Days',
  position: 0,
};

describe('saved views control', () => {
  it('saves the current address under a name and lists it in the control and the palette', async () => {
    const stand = phone([]);
    await show(mount(stand, '#/activities?range=last7Days'));
    fireEvent.keyDown(document, { key: 's', ctrlKey: true });
    fireEvent.change(await screen.findByLabelText('connectPage.views.nameLabel'), {
      target: { value: ' Taper week ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'connectPage.views.saveConfirm' }));
    await waitFor(() => expect(stand.callsOf('views.save')).toHaveLength(1));
    expect(stand.callsOf('views.save')[0]?.params).toEqual({
      name: 'Taper week',
      address: '#/activities?range=last7Days',
    });
    await waitFor(() =>
      expect(listPageActions().some((action) => action.label.endsWith('Taper week'))).toBe(true)
    );
    expect(await screen.findByRole('button', { name: /Taper week/ })).toBeTruthy();
  });

  it("shows the phone's refusal and keeps the dialog open", async () => {
    const stand = phone([], () => true);
    await show(mount(stand, '#/activities'));
    fireEvent.keyDown(document, { key: 's', metaKey: true });
    fireEvent.change(await screen.findByLabelText('connectPage.views.nameLabel'), {
      target: { value: 'x'.repeat(81) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'connectPage.views.saveConfirm' }));
    expect(await screen.findByText(/longer than 80 characters/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('marks an open view changed and Update sends its name with the new address', async () => {
    const stand = phone([BASE]);
    await show(mount(stand, '#/activities?range=last7Days'));
    expect(screen.queryByText('connectPage.views.changed')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'connectPage.views.title' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Base block' }));
    fireEvent.click(await screen.findByRole('button', { name: 'connectPage.views.update' }));
    await waitFor(() => expect(stand.callsOf('views.save')).toHaveLength(1));
    expect(stand.callsOf('views.save')[0]?.params).toEqual({
      name: 'Base block',
      address: '#/activities?range=last7Days',
    });
  });

  it('removes a view and puts it back on undo', async () => {
    const stand = phone([BASE]);
    await show(mount(stand, '#/activities'));
    fireEvent.click(await screen.findByRole('button', { name: 'connectPage.views.title' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'connectPage.views.manage' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'connectPage.views.removeNamed:Base block' })
    );
    await waitFor(() => expect(stand.callsOf('views.remove')).toHaveLength(1));
    expect(stand.callsOf('views.remove')[0]?.params).toEqual({ id: 'v1' });
    await screen.findByText('connectPage.settings.toast.saved');
    fireEvent.click(
      await screen.findByRole('button', { name: 'connectPage.settings.toast.undo', hidden: true })
    );
    await waitFor(() => expect(stand.callsOf('views.save')).toHaveLength(1));
    expect(stand.callsOf('views.save')[0]?.params).toEqual({
      name: 'Base block',
      address: BASE.address,
    });
  });

  vaultIt('draws no control on a phone that lists no views method', async () => {
    const stand = fakePhone(() => ({ views: [] }), ['feed.page']);
    await show(
      stand.wrap(
        <ToastProvider dismissLabel="Dismiss">
          <SavedViews route={parse('#/activities')} />
        </ToastProvider>
      )
    );
    expect(screen.queryByRole('button', { name: 'connectPage.views.title' })).toBeNull();
  });

  it('lists the views in the palette on a page that draws no control', async () => {
    const stand = phone([BASE]);
    await show(
      stand.wrap(
        <ToastProvider dismissLabel="Dismiss">
          <SavedViewsPalette />
        </ToastProvider>
      )
    );
    await waitFor(() =>
      expect(listPageActions().some((action) => action.label.endsWith('Base block'))).toBe(true)
    );
  });

  it('reorders by dropping a row on another', async () => {
    const second: Stored = { id: 'v2', name: 'Peak', address: '#/activities', position: 1 };
    const stand = phone([BASE, second]);
    await show(mount(stand, '#/activities?range=last3Days'));
    fireEvent.click(await screen.findByRole('button', { name: 'connectPage.views.title' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'connectPage.views.manage' }));
    const rows = (await screen.findAllByRole('listitem')).filter((row) => row.draggable);
    fireEvent.dragStart(rows[0]!);
    fireEvent.dragOver(rows[1]!);
    fireEvent.drop(rows[1]!);
    await waitFor(() => expect(stand.callsOf('views.reorder')).toHaveLength(1));
    expect(stand.callsOf('views.reorder')[0]?.params).toEqual({ ids: ['v2', 'v1'] });
  });
});
