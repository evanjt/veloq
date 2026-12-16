/**
 * The divider between the rows of a group, and the group that draws it.
 *
 * A row has no divider of its own: the group behind it separates its rows
 * with one hairline in the border colour, kept soft by its thinness. The line
 * starts past the row's leading icon, so it divides the words and not the
 * icon column.
 */

import React from 'react';
import { View } from 'react-native';
import { Divider, type DividerInset, type DividerProps } from './Divider';

export { ROW_DIVIDER_INSET } from './Divider';

/**
 * `icon` starts the line where the words of an icon row start, `edge` at the
 * rows' edge padding when they carry no icon, `none` runs it full width.
 */
export type RowDividerInset = DividerInset;

type RowDividerProps = Pick<DividerProps, 'inset' | 'space'>;

/** One divider, for a group whose rows sit among other blocks. */
export function RowDivider({ inset = 'icon', space }: RowDividerProps) {
  return <Divider testID="row-divider" inset={inset} space={space} />;
}

/** The drawn children, with fragments opened and empty slots dropped. */
function drawnChildren(children: React.ReactNode): React.ReactNode[] {
  return React.Children.toArray(children).flatMap((child) =>
    React.isValidElement<{ children?: React.ReactNode }>(child) && child.type === React.Fragment
      ? drawnChildren(child.props.children)
      : [child]
  );
}

interface RowGroupProps {
  children: React.ReactNode;
  inset?: RowDividerInset;
}

/**
 * Lays out its rows with one divider between each pair, as one block. The rows
 * are wrapped so that a gap in the container the group sits in spaces the group
 * as a whole and not each row and divider within it. A row keeps its own key,
 * so one inserted before it does not remount it.
 */
export function RowGroup({ children, inset = 'icon' }: RowGroupProps) {
  return (
    <View testID="row-group">
      {drawnChildren(children).map((child, index) => (
        <React.Fragment key={React.isValidElement(child) && child.key !== null ? child.key : index}>
          {index > 0 && <RowDivider inset={inset} />}
          {child}
        </React.Fragment>
      ))}
    </View>
  );
}
