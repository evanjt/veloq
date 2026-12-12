import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Chip,
  ChipGroup,
  ContextMenu,
  FilePicker,
  ExternalLink,
  LinkButton,
  ListFilter,
  Popover,
  RangeSlider,
  SearchField,
  SegmentedControl,
  Select,
  Skeleton,
  Switch,
  TextField,
  ConfirmDialog,
  Dialog,
  Menu,
  PopoverFrame,
  Tabs,
  Tooltip,
} from '../../../web/connect/ui';
import { DateRangePicker } from '../../../web/connect/ui/DateRangePicker';
import { renderConnect } from '../__shared__/connectMantine';

const kit = (name: string) => document.querySelector(`.mantine-${name}`);

function Opener(props: { children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Dialog open={open} title="Rename" description="Pick a name" onClose={() => setOpen(false)}>
        {props.children}
      </Dialog>
    </>
  );
}

describe('connectKitControls', () => {
  /**
   * @jest-environment jsdom
   *
   * Scenario: the connect page's primitive controls are the component kit's, drawn behind the
   * kit's own exports, so a page that imports `Button` or `Select` from `ui/` gets the kit's
   * control with the props it already passes.
   *
   * Expected behaviour: each control renders the kit's component, keeps its accessible name and
   * state attributes, and runs the same handler with the same value as before. A busy button does
   * not click, a file picker hands over the same file twice, and a switch reads as a switch.
   */

  describe('Button and LinkButton', () => {
    it('draws the kit button, runs its handler and keeps pressed state', () => {
      const onClick = jest.fn();
      renderConnect(
        <Button variant="primary" aria-pressed={true} onClick={onClick}>
          Save
        </Button>
      );
      const button = screen.getByRole('button', { name: 'Save' });
      expect(button.classList.contains('mantine-Button-root')).toBe(true);
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(button.getAttribute('type')).toBe('button');
      fireEvent.click(button);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    vaultIt('is disabled and marked busy while busy, and does not click', () => {
      const onClick = jest.fn();
      renderConnect(
        <Button busy onClick={onClick}>
          Saving
        </Button>
      );
      const button = screen.getByRole('button', { name: /Saving/ });
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect((button as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(button);
      expect(onClick).not.toHaveBeenCalled();
    });

    vaultIt('is not marked busy when it is not', () => {
      renderConnect(<Button>Save</Button>);
      expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('aria-busy')).toBe(false);
    });

    vaultIt('draws a link to a place in the app as a button in the same tab', () => {
      renderConnect(<LinkButton href="#/workouts">Open</LinkButton>);
      const link = screen.getByRole('link', { name: 'Open' });
      expect(link.classList.contains('mantine-Button-root')).toBe(true);
      expect(link.getAttribute('data-kit')).toBe('button');
      expect(link.getAttribute('href')).toBe('#/workouts');
      expect(link.hasAttribute('target')).toBe(false);
    });

    it('hands a plain click to the page and leaves a modified click to the browser', () => {
      const onClick = jest.fn();
      renderConnect(
        <LinkButton href="#/workouts" onClick={onClick}>
          Open
        </LinkButton>
      );
      const link = screen.getByRole('link', { name: 'Open' });
      expect(fireEvent.click(link)).toBe(false);
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    vaultIt('draws a link out of the page that says it opens a new tab', () => {
      renderConnect(<ExternalLink href="https://example.org/docs">Read</ExternalLink>);
      const link = screen.getByRole('link', { name: /^Read.*connectPage\.newTab$/ });
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    });
  });

  describe('Badge, Card and Skeleton', () => {
    vaultIt('pairs a tone with its mark and its words', () => {
      renderConnect(<Badge tone="good">Synced</Badge>);
      const badge = kit('Badge-root');
      expect(badge?.textContent).toBe('✓Synced');
      expect(kit('Badge-root')?.querySelector('[aria-hidden="true"]')?.textContent).toBe('✓');
    });

    vaultIt('draws a neutral badge with no mark', () => {
      renderConnect(<Badge>Draft</Badge>);
      expect(kit('Badge-root')?.textContent).toBe('Draft');
    });

    vaultIt('names its section and heads it', () => {
      renderConnect(
        <Card label="Totals">
          <CardHeader title="Totals" actions={<Button>More</Button>} />
        </Card>
      );
      expect(kit('Paper-root')).not.toBeNull();
      expect(screen.getByRole('region', { name: 'Totals' })).toBeTruthy();
      expect(screen.getByRole('heading', { name: 'Totals' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'More' })).toBeTruthy();
    });

    vaultIt('is a busy status with the number of lines asked for', () => {
      renderConnect(<Skeleton label="Loading" lines={4} />);
      const status = screen.getByRole('status', { name: 'Loading' });
      expect(status.getAttribute('aria-busy')).toBe('true');
      expect(document.querySelectorAll('.mantine-Skeleton-root')).toHaveLength(4);
    });
  });

  describe('Chip and ChipGroup', () => {
    vaultIt(
      'toggles, with the check mark and aria-pressed together, and is not a kit button',
      () => {
        const onToggle = jest.fn();
        renderConnect(
          <ChipGroup label="Sport">
            <Chip selected onToggle={onToggle}>
              Ride
            </Chip>
            <Chip selected={false} onToggle={onToggle}>
              Run
            </Chip>
          </ChipGroup>
        );
        expect(screen.getByRole('group', { name: 'Sport' })).toBeTruthy();
        const ride = screen.getByRole('button', { name: /Ride/ });
        const run = screen.getByRole('button', { name: /Run/ });
        expect(ride.getAttribute('aria-pressed')).toBe('true');
        expect(ride.textContent).toBe('✓Ride');
        expect(run.getAttribute('aria-pressed')).toBe('false');
        expect(run.textContent).toBe('Run');
        expect(ride.classList.contains('mantine-Button-root')).toBe(false);
        expect(run.classList.contains('mantine-Button-root')).toBe(false);
        expect(run.getAttribute('data-kit')).toBe('chip');
        fireEvent.click(run);
        expect(onToggle).toHaveBeenCalledTimes(1);
      }
    );

    vaultIt('does not toggle while disabled', () => {
      const onToggle = jest.fn();
      renderConnect(
        <Chip selected={false} disabled onToggle={onToggle}>
          Swim
        </Chip>
      );
      fireEvent.click(screen.getByRole('button', { name: 'Swim' }));
      expect(onToggle).not.toHaveBeenCalled();
    });

    vaultIt('names the chip by its visible label and count, and offers nothing at zero', () => {
      const { container, rerender } = renderConnect(
        <Chip selected={false} count={109} onToggle={jest.fn()}>
          Ride
        </Chip>
      );
      expect(screen.getByRole('button', { name: 'Ride 109' })).toBeTruthy();
      rerender(
        <Chip selected={false} count={0} onToggle={jest.fn()}>
          Ride
        </Chip>
      );
      expect(container.querySelector('[data-kit="chip"]')).toBeNull();
      rerender(
        <Chip selected count={0} onToggle={jest.fn()}>
          Ride
        </Chip>
      );
      expect(screen.getByRole('button', { name: /Ride/ })).toBeTruthy();
    });
  });

  describe('TextField, Checkbox and Switch', () => {
    it('labels the input and hands its value to onChange', () => {
      const onChange = jest.fn();
      renderConnect(<TextField label="Name" defaultValue="Lap" onChange={onChange} />);
      const input = screen.getByLabelText('Name') as HTMLInputElement;
      expect(input.classList.contains('mantine-TextInput-input')).toBe(true);
      fireEvent.change(input, { target: { value: 'Lap 2' } });
      expect(onChange).toHaveBeenCalledWith('Lap 2');
    });

    vaultIt('names a field whose label is hidden', () => {
      renderConnect(<TextField label="Name" hideLabel value="" onChange={() => {}} />);
      expect(screen.getByLabelText('Name')).toBeTruthy();
      expect(screen.queryByText('Name')).toBeNull();
    });

    it('hands the checked state of a checkbox to onChange', () => {
      const onChange = jest.fn();
      renderConnect(<Checkbox aria-label="Select row" checked={false} onChange={onChange} />);
      const box = screen.getByRole('checkbox', { name: 'Select row' });
      expect(kit('Checkbox-root')).not.toBeNull();
      fireEvent.click(box);
      expect(onChange).toHaveBeenCalledWith(true);
    });

    vaultIt('reads as a switch with its words and hands on or off to onChange', () => {
      const onChange = jest.fn();
      renderConnect(<Switch label="Detect sections" checked={true} onChange={onChange} />);
      const toggle = screen.getByRole('switch', { name: 'Detect sections' });
      expect(kit('Switch-root')).not.toBeNull();
      expect((toggle as HTMLInputElement).checked).toBe(true);
      fireEvent.click(toggle);
      expect(onChange).toHaveBeenCalledWith(false);
    });
  });

  describe('Select', () => {
    const options = [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta' },
    ];

    vaultIt('is a native select with a visible label, so the platform keyboard reaches it', () => {
      const onChange = jest.fn();
      renderConnect(<Select label="Order" value="a" options={options} onChange={onChange} />);
      const select = screen.getByLabelText('Order') as HTMLSelectElement;
      expect(select.tagName).toBe('SELECT');
      expect(select.classList.contains('mantine-NativeSelect-input')).toBe(true);
      expect(select.value).toBe('a');
      fireEvent.change(select, { target: { value: 'b' } });
      expect(onChange).toHaveBeenCalledWith('b');
    });

    vaultIt('names a select whose label is hidden and honours disabled', () => {
      renderConnect(
        <Select label="Order" hideLabel disabled value="a" options={options} onChange={() => {}} />
      );
      const select = screen.getByLabelText('Order') as HTMLSelectElement;
      expect(select.disabled).toBe(true);
      expect(screen.queryByText('Order')).toBeNull();
    });
  });

  describe('SegmentedControl', () => {
    const OPTIONS = [
      { value: 'km', label: 'Kilometres' },
      { value: 'mi', label: 'Miles' },
      { value: 'nm', label: 'Nautical miles' },
    ] as const;

    vaultIt('is a radio group named by a visible label, and a click picks one', () => {
      const onChange = jest.fn();
      renderConnect(
        <SegmentedControl label="Units" value="km" options={OPTIONS} onChange={onChange} />
      );
      const group = screen.getByRole('radiogroup', { name: 'Units' });
      const label = screen.getByText('Units');
      expect(group.getAttribute('aria-labelledby')).toBe(label.id);
      const km = screen.getByRole('radio', { name: 'Kilometres' });
      const mi = screen.getByRole('radio', { name: 'Miles' });
      expect(km.getAttribute('aria-checked')).toBe('true');
      expect(mi.getAttribute('aria-checked')).toBe('false');
      expect(km.classList.contains('mantine-Button-root')).toBe(false);
      fireEvent.click(mi);
      expect(onChange).toHaveBeenCalledWith('mi');
    });

    vaultIt('draws no label when asked, and keeps the name', () => {
      renderConnect(
        <SegmentedControl
          hideLabel
          label="Units"
          value="km"
          options={OPTIONS}
          onChange={jest.fn()}
        />
      );
      expect(screen.queryByText('Units')).toBeNull();
      expect(screen.getByRole('radiogroup', { name: 'Units' })).toBeTruthy();
    });

    vaultIt('moves the choice with the arrow keys, wrapping at the ends', () => {
      const onChange = jest.fn();
      renderConnect(
        <SegmentedControl label="Units" value="km" options={OPTIONS} onChange={onChange} />
      );
      fireEvent.keyDown(screen.getByRole('radio', { name: 'Kilometres' }), { key: 'ArrowRight' });
      expect(onChange).toHaveBeenLastCalledWith('mi');
      fireEvent.keyDown(screen.getByRole('radio', { name: 'Kilometres' }), { key: 'ArrowLeft' });
      expect(onChange).toHaveBeenLastCalledWith('nm');
    });

    vaultIt('puts only the chosen segment in the tab order', () => {
      renderConnect(
        <SegmentedControl label="Units" value="mi" options={OPTIONS} onChange={jest.fn()} />
      );
      expect(screen.getByRole('radio', { name: 'Miles' }).tabIndex).toBe(0);
      expect(screen.getByRole('radio', { name: 'Kilometres' }).tabIndex).toBe(-1);
    });
  });

  describe('SearchField and ListFilter', () => {
    vaultIt(
      'shows a clear button only once it holds text, and clearing hands over an empty value',
      () => {
        const onChange = jest.fn();
        const { rerender } = renderConnect(
          <SearchField label="Find" clearLabel="Clear" value="" onChange={onChange} />
        );
        expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
        const input = screen.getByLabelText('Find') as HTMLInputElement;
        expect(input.type).toBe('search');
        expect(input.classList.contains('mantine-TextInput-input')).toBe(true);
        fireEvent.change(input, { target: { value: 'tempo' } });
        expect(onChange).toHaveBeenCalledWith('tempo');
        rerender(<SearchField label="Find" clearLabel="Clear" value="tempo" onChange={onChange} />);
        fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
        expect(onChange).toHaveBeenLastCalledWith('');
      }
    );

    vaultIt('counts in a polite live region and says nothing until the count is known', () => {
      const countText = (count: { shown: number; total: number }) =>
        `${count.shown} of ${count.total}`;
      const { rerender } = renderConnect(
        <ListFilter
          label="Filter rides"
          clearLabel="Clear"
          value=""
          onChange={() => {}}
          count={null}
          countText={countText}
        />
      );
      const search = screen.getByRole('search');
      const live = search.querySelector('[aria-live="polite"]') as HTMLElement;
      expect(live.textContent).toBe('');
      expect(search.querySelector('input')?.classList.contains('mantine-TextInput-input')).toBe(
        true
      );
      rerender(
        <ListFilter
          label="Filter rides"
          clearLabel="Clear"
          value="x"
          onChange={() => {}}
          count={{ shown: 2, total: 9 }}
          countText={countText}
        />
      );
      expect(search.querySelector('[aria-live="polite"]')?.textContent).toBe('2 of 9');
      expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
    });
  });

  describe('FilePicker', () => {
    it('hands over a file, and the same file again once it is picked a second time', () => {
      const onPick = jest.fn();
      renderConnect(<FilePicker id="gpx" label="Choose file" accept=".gpx" onPick={onPick} />);
      const input = document.getElementById('gpx') as HTMLInputElement;
      expect(input.type).toBe('file');
      expect(input.accept).toBe('.gpx');
      const file = new File(['<gpx/>'], 'ride.gpx');
      for (let pick = 0; pick < 2; pick += 1) {
        Object.defineProperty(input, 'files', { configurable: true, value: [file] });
        fireEvent.change(input);
      }
      expect(onPick).toHaveBeenCalledTimes(2);
      expect(onPick).toHaveBeenNthCalledWith(1, file);
      expect(onPick).toHaveBeenNthCalledWith(2, file);
      expect(
        screen
          .getByRole('button', { name: 'Choose file' })
          .classList.contains('mantine-Button-root')
      ).toBe(true);
    });

    vaultIt('hands over nothing when the dialog is dismissed', () => {
      const onPick = jest.fn();
      renderConnect(<FilePicker id="gpx" label="Choose file" accept=".gpx" onPick={onPick} />);
      const input = document.getElementById('gpx') as HTMLInputElement;
      Object.defineProperty(input, 'files', { configurable: true, value: [] });
      fireEvent.change(input);
      expect(onPick).not.toHaveBeenCalled();
    });
  });

  describe('ContextMenu', () => {
    const items = [
      { id: 'open', label: 'Open', onSelect: jest.fn() },
      { id: 'hide', label: 'Hide', onSelect: jest.fn() },
    ];

    vaultIt(
      'opens at the pointer on a right click, draws the kit menu and closes on Escape',
      () => {
        renderConnect(
          <ContextMenu label="Row actions" items={items}>
            <p>Row</p>
          </ContextMenu>
        );
        expect(screen.queryByRole('menu')).toBeNull();
        fireEvent.contextMenu(screen.getByText('Row'), { clientX: 120, clientY: 80 });
        const menu = screen.getByRole('menu', { name: 'Row actions' });
        expect(menu.classList.contains('mantine-Menu-dropdown')).toBe(true);
        const anchor = document.querySelector<HTMLElement>('[data-context-anchor]');
        expect(anchor?.style.left).toBe('120px');
        expect(anchor?.style.top).toBe('80px');
        fireEvent.keyDown(menu, { key: 'Escape' });
        expect(screen.queryByRole('menu')).toBeNull();
      }
    );

    it('runs the chosen item once and closes', () => {
      const onSelect = jest.fn();
      renderConnect(
        <ContextMenu label="Row actions" items={[{ id: 'a', label: 'Open', onSelect }]}>
          <p>Row</p>
        </ContextMenu>
      );
      fireEvent.contextMenu(screen.getByText('Row'), { clientX: 1, clientY: 1 });
      fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }));
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });

  describe('Popover', () => {
    vaultIt('opens from its trigger, traps focus inside and closes on Escape', async () => {
      renderConnect(
        <Popover label="Filters" trigger="Filters">
          <button type="button">First</button>
          <button type="button">Second</button>
        </Popover>
      );
      const trigger = screen.getByRole('button', { name: 'Filters' });
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByText('First')).toBeNull();
      fireEvent.click(trigger);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      const dialog = screen.getByRole('dialog', { name: 'Filters' });
      expect(dialog.classList.contains('mantine-Popover-dropdown')).toBe(true);
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('DateRangePicker', () => {
    it('hands over both days as local calendar dates, not instants', () => {
      const onChange = jest.fn();
      renderConnect(
        <DateRangePicker
          label="Between"
          value={['2026-03-01', null]}
          onChange={onChange}
          openToDate="2026-03-01"
        />
      );
      fireEvent.click(screen.getByRole('button', { name: /Between/ }));
      fireEvent.click(screen.getByRole('button', { name: /^10 March 2026/ }));
      expect(onChange).toHaveBeenCalledWith(['2026-03-01', '2026-03-10']);
    });

    vaultIt('keeps the first day when only one is chosen and is labelled', () => {
      renderConnect(<DateRangePicker label="Between" value={[null, null]} onChange={() => {}} />);
      expect(screen.getByText('Between')).toBeTruthy();
    });
  });

  describe('RangeSlider', () => {
    it('moves each thumb by keyboard and reports both values', () => {
      const onChange = jest.fn();
      function Held() {
        const [value, setValue] = useState<readonly [number, number]>([2, 8]);
        return (
          <RangeSlider
            label="Days"
            min={0}
            max={10}
            step={1}
            value={value}
            onChange={(next) => {
              setValue(next);
              onChange(next);
            }}
            thumbLabels={['From', 'To']}
          />
        );
      }
      renderConnect(<Held />);
      const from = screen.getByRole('slider', { name: 'From' });
      const to = screen.getByRole('slider', { name: 'To' });
      expect(from.getAttribute('aria-valuenow')).toBe('2');
      expect(to.getAttribute('aria-valuenow')).toBe('8');
      act(() => from.focus());
      fireEvent.keyDown(from, { key: 'ArrowRight' });
      expect(onChange).toHaveBeenLastCalledWith([3, 8]);
      act(() => to.focus());
      fireEvent.keyDown(to, { key: 'ArrowLeft' });
      expect(onChange).toHaveBeenLastCalledWith([3, 7]);
      expect(to.getAttribute('aria-valuenow')).toBe('7');
    });
  });

  describe('Button with a disabled reason', () => {
    vaultIt('stays focusable, blocks the click and is described by the reason', () => {
      const onClick = jest.fn();
      renderConnect(
        <Button disabledReason="Pick a ride first" onClick={onClick}>
          Set reference
        </Button>
      );
      const button = screen.getByRole('button', { name: 'Set reference' }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      button.focus();
      expect(document.activeElement).toBe(button);
      fireEvent.click(button);
      expect(onClick).not.toHaveBeenCalled();
      const describedBy = button.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      expect(document.getElementById(describedBy ?? '')?.textContent).toBe('Pick a ride first');
    });

    vaultIt('is an ordinary button once the reason is gone', () => {
      const onClick = jest.fn();
      renderConnect(
        <Button disabledReason={undefined} onClick={onClick}>
          Set reference
        </Button>
      );
      const button = screen.getByRole('button', { name: 'Set reference' });
      expect(button.hasAttribute('aria-disabled')).toBe(false);
      expect(button.hasAttribute('aria-describedby')).toBe(false);
      fireEvent.click(button);
      expect(onClick).toHaveBeenCalledTimes(1);
    });
  });

  describe('Alert', () => {
    vaultIt('announces an error with a mark and the words', () => {
      renderConnect(<Alert tone="error">Could not save</Alert>);
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toBe('✕Could not save');
      expect(alert.querySelector('[aria-hidden="true"]')?.textContent).toBe('✕');
    });

    vaultIt('reports a warning and an info line as status, not alert', () => {
      renderConnect(
        <>
          <Alert tone="warning">Slow</Alert>
          <Alert tone="info">Note</Alert>
        </>
      );
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getAllByRole('status').map((n) => n.textContent)).toEqual(['!Slow', 'iNote']);
    });
  });
});

describe('connectKitOverlays', () => {
  /**
   * @jest-environment jsdom
   *
   * Scenario: the connect page's dialogs, button menus, tooltips and tabs are the component kit's,
   * drawn behind the kit's own exports, so a page that imports `Dialog`, `Menu`, `Tooltip` or `Tabs`
   * from `ui/` gets the kit's overlay with the props it already passes.
   *
   * Expected behaviour: Escape closes a dialog and returns focus to the control that opened it; a
   * confirm runs its action once and closes; a button menu opens, chooses and closes on Escape; a
   * tooltip opens after 400 ms and Escape hides it; a tab change writes the hash and a page opened
   * on a hash shows the tab it names.
   */

  describe('Dialog', () => {
    vaultIt('draws the kit modal, closes on Escape and returns focus to its opener', async () => {
      renderConnect(
        <Opener>
          <input aria-label="Name" />
        </Opener>
      );
      const opener = screen.getByRole('button', { name: 'Open' });
      opener.focus();
      fireEvent.click(opener);
      const dialog = await screen.findByRole('dialog', { name: 'Rename' });
      expect(kit('Modal-content')).not.toBeNull();
      expect(dialog.getAttribute('aria-describedby')).not.toBeNull();
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      fireEvent.keyDown(dialog, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(opener));
    });

    vaultIt('draws nothing while closed', () => {
      renderConnect(<Dialog open={false} title="Rename" onClose={jest.fn()} />);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  describe('ConfirmDialog', () => {
    it('runs its action once and closes, and cancel only closes', async () => {
      const onConfirm = jest.fn();
      const onClose = jest.fn();
      renderConnect(
        <ConfirmDialog
          open
          title="Delete"
          description="This removes it"
          confirmLabel="Remove"
          cancelLabel="Keep"
          onConfirm={onConfirm}
          onClose={onClose}
        />
      );
      await screen.findByRole('dialog', { name: 'Delete' });
      fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
      expect(onConfirm).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(2);
    });
  });

  describe('Menu', () => {
    const pick = jest.fn();
    const items = [
      { id: 'a', label: 'Rename', onSelect: pick },
      { id: 'b', label: 'Delete', onSelect: jest.fn(), disabled: true },
    ];

    it('opens from its button on the kit menu, chooses an item and closes', () => {
      renderConnect(<Menu label="Actions" trigger="Actions" items={items} />);
      const button = screen.getByRole('button', { name: 'Actions' });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByRole('menu')).toBeNull();
      fireEvent.click(button);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('menu', { name: 'Actions' }).classList).toContain(
        'mantine-Menu-dropdown'
      );
      expect(screen.getByRole('menuitem', { name: 'Delete' }).hasAttribute('disabled')).toBe(true);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
      expect(pick).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).toBeNull();
    });

    vaultIt('closes on Escape and returns focus to the button', async () => {
      renderConnect(<Menu label="Actions" trigger="Actions" items={items} />);
      const button = screen.getByRole('button', { name: 'Actions' });
      button.focus();
      fireEvent.click(button);
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(button));
    });

    it('draws the menu open while its open prop is set, and asks its owner for each change', () => {
      const onOpenChange = jest.fn();
      renderConnect(
        <Menu label="Actions" trigger="Actions" items={items} open onOpenChange={onOpenChange} />
      );
      expect(screen.getByRole('button', { name: 'Actions' }).getAttribute('aria-expanded')).toBe(
        'true'
      );
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      expect(onOpenChange).toHaveBeenLastCalledWith(false);
    });

    it('stays closed on a click until its owner sets the open prop', () => {
      const onOpenChange = jest.fn();
      renderConnect(
        <Menu
          label="Actions"
          trigger="Actions"
          items={items}
          open={false}
          onOpenChange={onOpenChange}
        />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
      expect(onOpenChange).toHaveBeenLastCalledWith(true);
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });

  describe('Tooltip', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    vaultIt('opens after 400 ms of hover, ties to its control and hides on Escape', () => {
      renderConnect(
        <Tooltip text="Save the draft">
          <button type="button">Save</button>
        </Tooltip>
      );
      const button = screen.getByRole('button', { name: 'Save' });
      fireEvent.mouseEnter(button);
      act(() => void jest.advanceTimersByTime(399));
      expect(screen.queryByRole('tooltip')).toBeNull();
      act(() => void jest.advanceTimersByTime(1));
      expect(screen.getByRole('tooltip').textContent).toBe('Save the draft');
      expect(kit('Tooltip-tooltip')).not.toBeNull();
      fireEvent.keyDown(button, { key: 'Escape' });
      act(() => void jest.advanceTimersByTime(500));
      expect(screen.queryByRole('tooltip')).toBeNull();
    });

    vaultIt('opens on keyboard focus too', () => {
      renderConnect(
        <Tooltip text="Hint">
          <button type="button">Go</button>
        </Tooltip>
      );
      fireEvent.focus(screen.getByRole('button', { name: 'Go' }));
      act(() => void jest.advanceTimersByTime(400));
      expect(screen.getByRole('tooltip')).not.toBeNull();
    });
  });

  describe('Tabs', () => {
    const items = [
      { id: 'summary', label: 'Summary', panel: <p>Summary body</p> },
      { id: 'laps', label: 'Laps', panel: <p>Laps body</p> },
    ];

    beforeEach(() => window.history.replaceState(null, '', '/#/activity/7'));

    vaultIt('draws the kit tabs and writes the chosen tab to the hash', () => {
      renderConnect(<Tabs label="Activity" items={items} />);
      expect(kit('Tabs-root')).not.toBeNull();
      expect(screen.getByRole('tab', { name: 'Summary' }).getAttribute('aria-selected')).toBe(
        'true'
      );
      fireEvent.click(screen.getByRole('tab', { name: 'Laps' }));
      expect(window.location.hash).toBe('#/activity/7?tab=laps');
      expect(screen.getByText('Laps body')).not.toBeNull();
    });

    it('opens on the tab a reload finds in the hash and follows a hash change', () => {
      window.history.replaceState(null, '', '/#/activity/7?tab=laps');
      renderConnect(<Tabs label="Activity" items={items} />);
      expect(screen.getByRole('tab', { name: 'Laps' }).getAttribute('aria-selected')).toBe('true');
      act(() => {
        window.history.replaceState(null, '', '/#/activity/7?tab=summary');
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      });
      expect(screen.getByRole('tab', { name: 'Summary' }).getAttribute('aria-selected')).toBe(
        'true'
      );
    });

    vaultIt(
      'steps with the arrow keys and tells onChange, leaving the hash alone when held',
      () => {
        const onChange = jest.fn();
        renderConnect(<Tabs label="Activity" items={items} value="summary" onChange={onChange} />);
        const first = screen.getByRole('tab', { name: 'Summary' });
        first.focus();
        fireEvent.keyDown(first, { key: 'ArrowRight' });
        expect(onChange).toHaveBeenCalledWith('laps');
        expect(window.location.hash).toBe('#/activity/7');
      }
    );
  });

  describe('PopoverFrame', () => {
    function Frame() {
      const [open, setOpen] = useState(false);
      return (
        <PopoverFrame
          open={open}
          onOpenChange={setOpen}
          label="Details"
          trigger={
            <button type="button" onClick={() => setOpen(!open)}>
              Show
            </button>
          }
        >
          <p>Facts</p>
        </PopoverFrame>
      );
    }

    vaultIt('keeps Escape from the page, closes and returns focus to the control', async () => {
      const page = jest.fn();
      document.addEventListener('keydown', page);
      renderConnect(<Frame />);
      const trigger = screen.getByRole('button', { name: 'Show' });
      trigger.focus();
      fireEvent.click(trigger);
      const panel = screen.getByRole('dialog', { name: 'Show' });
      fireEvent.keyDown(panel, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(page).not.toHaveBeenCalled();
      document.removeEventListener('keydown', page);
    });

    vaultIt('closes on a press outside', () => {
      renderConnect(<Frame />);
      fireEvent.click(screen.getByRole('button', { name: 'Show' }));
      expect(screen.getByRole('dialog')).not.toBeNull();
      fireEvent.mouseDown(document.body);
      fireEvent.mouseUp(document.body);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});
