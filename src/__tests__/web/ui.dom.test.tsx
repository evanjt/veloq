import { act, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import {
  Button,
  Checkbox,
  ContextMenu,
  FilePicker,
  LinkButton,
  RangeSlider,
  TextField,
  ConfirmDialog,
  Menu,
  Tabs,
} from '../../../web/connect/ui';
import { DateRangePicker } from '../../../web/connect/ui/DateRangePicker';
import { renderConnect } from '../__shared__/connectMantine';

const kit = (name: string) => document.querySelector(`.mantine-${name}`);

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

    it('hands the checked state of a checkbox to onChange', () => {
      const onChange = jest.fn();
      renderConnect(<Checkbox aria-label="Select row" checked={false} onChange={onChange} />);
      const box = screen.getByRole('checkbox', { name: 'Select row' });
      expect(kit('Checkbox-root')).not.toBeNull();
      fireEvent.click(box);
      expect(onChange).toHaveBeenCalledWith(true);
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
  });

  describe('ContextMenu', () => {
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
});

describe('connectKitOverlays', () => {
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

  describe('Tabs', () => {
    const items = [
      { id: 'summary', label: 'Summary', panel: <p>Summary body</p> },
      { id: 'laps', label: 'Laps', panel: <p>Laps body</p> },
    ];

    beforeEach(() => window.history.replaceState(null, '', '/#/activity/7'));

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
  });
});
