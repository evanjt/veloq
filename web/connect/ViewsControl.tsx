// The saved views control of a page header: the views the phone keeps, listed by name, with
// Save current view, and, once the page has left the open view's address, Update and Revert.
// Manage renames, reorders and removes. The list is the phone's: it is read once a connection
// and again after each write, and the browser keeps no copy. A phone whose hello lists no views
// method gets no control.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openAddress, usePageActionsRegistered } from './paletteActions';
import { type Route, write as writeRoute } from './router';
import { movedIds, viewAt, viewChanged, type SavedView } from './savedViews';
import { registerShortcuts } from './shortcuts';
import { controlKeyLabel } from './keySheet';
import { Alert, Button, Dialog, Menu, TextField, WriteReason, type MenuItem } from './ui';
import { useSavedWrite } from './useSavedWrite';
import { useRead } from './useRead';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Each saved view as a palette entry that opens its address, whatever page is on view. The shell
 * mounts it once, so the entries do not depend on a page drawing the control.
 */
export function SavedViewsPalette() {
  const { t } = useTranslation();
  const list = useRead('views.list', { unused: null });
  const views: readonly SavedView[] =
    list.error?.kind === 'unsupported' ? [] : (list.data?.views ?? []);
  usePageActionsRegistered(
    views.map((view) => ({
      id: `view-${view.id}`,
      label: t('connectPage.views.paletteEntry', { name: view.name }),
      run: () => openAddress(view.address),
    }))
  );
  return null;
}

export function SavedViews({ route }: { route: Route }) {
  const { t } = useTranslation();
  const list = useRead('views.list', { unused: null });
  const saver = useSavedWrite(['views.list']);
  const [dialog, setDialog] = useState<'save' | 'manage' | null>(null);
  const [openName, setOpenName] = useState<string | null>(null);

  const address = writeRoute(route);
  const views: readonly SavedView[] = list.data?.views ?? [];
  const named =
    openName === null ? null : (views.find((view) => same(view.name, openName)) ?? null);
  const open = named ?? viewAt(views, address);
  const changed = viewChanged(open, address);
  const usable = list.error?.kind !== 'unsupported' && list.data !== undefined;

  const openView = (view: SavedView) => {
    setOpenName(view.name);
    openAddress(view.address);
  };
  const showSave = () => {
    saver.clearRefusal();
    setDialog('save');
  };

  useEffect(() => {
    if (!usable) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saver.clearRefusal();
        setDialog('save');
      }
    };
    document.addEventListener('keydown', onKey);
    const off = registerShortcuts([
      {
        keys: [controlKeyLabel(navigator.platform, t('connectPage.keys.control')), 'S'],
        label: 'connectPage.keys.saveView',
        group: 'page',
      },
    ]);
    return () => {
      document.removeEventListener('keydown', onKey);
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable, t]);

  usePageActionsRegistered(
    usable ? [{ id: 'views-save', label: t('connectPage.views.save'), run: showSave }] : []
  );

  if (!usable) return null;

  const blocked = saver.blocked ? t(saver.blocked) : undefined;
  const items: MenuItem[] = [
    ...views.map((view) => ({
      id: view.id,
      label: view.name,
      checked: open?.id === view.id,
      onSelect: () => openView(view),
    })),
    {
      id: 'save',
      label: t('connectPage.views.save'),
      onSelect: showSave,
      dividerBefore: views.length > 0,
    },
    { id: 'manage', label: t('connectPage.views.manage'), onSelect: () => setDialog('manage') },
  ];

  return (
    <div data-kit="views">
      <Menu
        label={t('connectPage.views.title')}
        trigger={open ? open.name : t('connectPage.views.title')}
        items={items}
        size="sm"
      />
      {open && changed ? (
        <div data-kit="views-changed" role="group" aria-label={t('connectPage.views.changed')}>
          <span>{t('connectPage.views.changed')}</span>
          <Button
            size="sm"
            disabled={blocked !== undefined}
            onClick={() =>
              void saver.save(
                { method: 'views.save', params: { name: open.name, address } },
                {
                  previous: {
                    method: 'views.save',
                    params: { name: open.name, address: open.address },
                  },
                }
              )
            }
          >
            {t('connectPage.views.update')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => openView(open)}>
            {t('connectPage.views.revert')}
          </Button>
        </div>
      ) : null}
      {dialog === 'save' ? (
        <SaveDialog
          address={address}
          blocked={blocked}
          refusal={saver.refusal}
          save={async (name) => {
            const taken = views.find((view) => same(view.name, name));
            const done = await saver.save(
              { method: 'views.save', params: { name, address } },
              taken
                ? {
                    previous: {
                      method: 'views.save',
                      params: { name: taken.name, address: taken.address },
                    },
                  }
                : {}
            );
            if (done) {
              setOpenName(name);
              setDialog(null);
            }
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'manage' ? (
        <ManageDialog
          views={views}
          blocked={blocked}
          refusal={saver.refusal}
          saver={saver}
          onRenamed={(from, to) => {
            if (openName !== null && same(openName, from)) setOpenName(to);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

function SaveDialog(props: {
  address: string;
  blocked: string | undefined;
  refusal: string | null;
  save: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const next = name.trim();
  return (
    <Dialog
      open
      title={t('connectPage.views.save')}
      onClose={props.onClose}
      actions={
        <>
          <Button onClick={props.onClose}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={next === '' || props.blocked !== undefined}
            onClick={() => void props.save(next)}
          >
            {t('connectPage.views.saveConfirm')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (next !== '' && props.blocked === undefined) void props.save(next);
        }}
      >
        <WriteReason reason={props.blocked} />
        <TextField
          label={t('connectPage.views.nameLabel')}
          value={name}
          onChange={setName}
          data-autofocus
        />
        {props.refusal ? <Alert tone="error">{props.refusal}</Alert> : null}
      </form>
    </Dialog>
  );
}

function ManageDialog(props: {
  views: readonly SavedView[];
  blocked: string | undefined;
  refusal: string | null;
  saver: ReturnType<typeof useSavedWrite>;
  onRenamed: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { saver, views } = props;
  const ids = views.map((view) => view.id);
  const off = props.blocked !== undefined;
  const move = (id: string, by: number) => {
    const next = movedIds(ids, id, by);
    if (next.join() === ids.join()) return;
    void saver.save(
      { method: 'views.reorder', params: { ids: next } },
      { previous: { method: 'views.reorder', params: { ids } } }
    );
  };
  const [dragged, setDragged] = useState<string | null>(null);
  const drop = (target: string) => {
    if (dragged !== null && !off) move(dragged, ids.indexOf(target) - ids.indexOf(dragged));
    setDragged(null);
  };
  return (
    <Dialog
      open
      title={t('connectPage.views.manage')}
      onClose={props.onClose}
      actions={<Button onClick={props.onClose}>{t('common.close')}</Button>}
    >
      <WriteReason reason={props.blocked} />
      {views.length === 0 ? <p>{t('connectPage.views.empty')}</p> : null}
      <ul data-kit="views-manage">
        {views.map((view, at) => (
          <li
            key={view.id}
            draggable={!off}
            data-dragging={dragged === view.id ? '' : undefined}
            onDragStart={() => setDragged(view.id)}
            onDragEnd={() => setDragged(null)}
            onDragOver={(event) => {
              if (dragged !== null) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              drop(view.id);
            }}
          >
            <RenameRow
              view={view}
              disabled={off}
              onSave={async (name) => {
                const done = await saver.save(
                  { method: 'views.rename', params: { id: view.id, name } },
                  { previous: { method: 'views.rename', params: { id: view.id, name: view.name } } }
                );
                if (done) props.onRenamed(view.name, name);
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              disabled={off || at === 0}
              aria-label={t('connectPage.views.moveUp', { name: view.name })}
              onClick={() => move(view.id, -1)}
            >
              {t('connectPage.views.up')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={off || at === views.length - 1}
              aria-label={t('connectPage.views.moveDown', { name: view.name })}
              onClick={() => move(view.id, 1)}
            >
              {t('connectPage.views.down')}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={off}
              aria-label={t('connectPage.views.removeNamed', { name: view.name })}
              onClick={() =>
                void saver.save(
                  { method: 'views.remove', params: { id: view.id } },
                  {
                    previous: {
                      method: 'views.save',
                      params: { name: view.name, address: view.address },
                    },
                  }
                )
              }
            >
              {t('common.remove')}
            </Button>
          </li>
        ))}
      </ul>
      {props.refusal ? <Alert tone="error">{props.refusal}</Alert> : null}
    </Dialog>
  );
}

function RenameRow(props: {
  view: SavedView;
  disabled: boolean;
  onSave: (name: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(props.view.name);
  const next = text.trim();
  const unchanged = next === '' || next === props.view.name;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!unchanged && !props.disabled) void props.onSave(next);
      }}
    >
      <TextField
        label={t('connectPage.views.renameLabel', { name: props.view.name })}
        hideLabel
        value={text}
        onChange={setText}
      />
      <Button type="submit" size="sm" disabled={unchanged || props.disabled}>
        {t('connectPage.views.rename')}
      </Button>
    </form>
  );
}
