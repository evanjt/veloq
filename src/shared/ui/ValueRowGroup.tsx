import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { sharedLabelWidth } from './valueRowLayout';

interface LabelColumn {
  width: number | null;
  report: (id: string, width: number) => void;
}

const LabelColumnContext = createContext<LabelColumn | null>(null);

/** The label column a ValueRow sits in, or null when it sizes its own. */
export function useLabelColumn(): LabelColumn | null {
  return useContext(LabelColumnContext);
}

/**
 * Rows drawn inside share one label column, so their values start at the same
 * place. Each row reports its label's measured width, which follows the system
 * text size, and the column takes the widest, capped at a share of the group.
 */
export function ValueRowGroup({ children }: { children: ReactNode }) {
  const [rowWidth, setRowWidth] = useState(0);
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});

  const report = useCallback((id: string, width: number) => {
    setWidths((prev) => (prev[id] === width ? prev : { ...prev, [id]: width }));
  }, []);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    setRowWidth(event.nativeEvent.layout.width);
  }, []);

  const width = sharedLabelWidth(Object.values(widths), rowWidth);
  const value = useMemo(() => ({ width, report }), [width, report]);

  return (
    <LabelColumnContext.Provider value={value}>
      <View onLayout={onLayout}>{children}</View>
    </LabelColumnContext.Provider>
  );
}
