/**
 * Scenario: a screen reader user skims a long screen by its headings, the way
 * the headings rotor and heading navigation move.
 *
 * Expected behaviour: a tour slide's title and a collapsible section's title
 * are headings. The collapsible title stays the control that opens and closes
 * the section, with its expanded state, so one stop both names the section and
 * toggles it.
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { WhatsNewSlide } from '@/features/settings/components/whatsNew/WhatsNewSlide';
import { CollapsibleSection } from '@/shared/ui/CollapsibleSection';
import { SectionTitle } from '@/shared/ui/SectionTitle';
import { colors, typography } from '@/theme';

describe('a section title', () => {
  vaultIt('is a heading carrying its text', async () => {
    await render(<SectionTitle>Climbs near home</SectionTitle>);

    expect(screen.getByRole('header', { name: 'Climbs near home' })).toBeTruthy();
  });

  vaultIt('heads a group of rows in the group heading role, as a heading', async () => {
    await render(<SectionTitle level="group">Recording</SectionTitle>);

    const heading = screen.getByRole('header', { name: 'Recording' });
    const style = StyleSheet.flatten(heading.props.style);
    expect(style.fontSize).toBe(typography.sectionHeader.fontSize);
    expect(style.fontWeight).toBe(typography.sectionHeader.fontWeight);
    expect(style.textTransform).toBe(typography.sectionHeader.textTransform);
    expect(style.color).toBe(colors.textSecondary);
  });

  it.each([true, false])('sets a group title 24 above and 8 below with inset %s', async (inset) => {
    await render(
      <SectionTitle level="group" inset={inset}>
        Recording
      </SectionTitle>
    );

    const style = StyleSheet.flatten(screen.getByRole('header', { name: 'Recording' }).props.style);
    expect(style.marginTop).toBe(24);
    expect(style.marginBottom).toBe(8);
  });
});

describe('a tour slide', () => {
  vaultIt('titles itself as a heading', async () => {
    await render(
      <WhatsNewSlide icon="map" title="Sections" body="Repeated parts of your rides." />
    );

    expect(screen.getByRole('header', { name: 'Sections' })).toBeTruthy();
  });
});

describe('a collapsible section', () => {
  it('is a heading that toggles, with its expanded state', async () => {
    const onToggle = jest.fn();
    await render(
      <CollapsibleSection title="Records" expanded={false} onToggle={onToggle}>
        <Text>content</Text>
      </CollapsibleSection>
    );

    const heading = screen.getByRole('header', { name: 'Records' });
    expect(heading.props.accessibilityState).toEqual({ expanded: false });

    await fireEvent.press(heading);
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  vaultIt('reports itself expanded once open', async () => {
    await render(
      <CollapsibleSection title="Records" expanded onToggle={jest.fn()}>
        <Text>content</Text>
      </CollapsibleSection>
    );

    expect(screen.getByRole('header', { name: 'Records' }).props.accessibilityState).toEqual({
      expanded: true,
    });
  });
});
