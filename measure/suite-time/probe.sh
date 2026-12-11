#!/bin/sh
# The fixed cost of one Jest file: twenty copies each of an empty file, a file that renders one
# React Native view, and a file that renders one shared UI control through its barrel, run in
# the app project at four workers. The files are written under measure-probe/ and removed after.
# Usage: measure/suite-time/probe.sh OUT.jsonl
set -eu
out=$1
dir=measure-probe/__tests__
rm -rf measure-probe && mkdir -p "$dir"
i=1
while [ "$i" -le 20 ]; do
  printf "it('runs', () => {\n  expect(1).toBe(1);\n});\n" > "$dir/empty$i.test.ts"
  printf "import React from 'react';\nimport { View } from 'react-native';\nimport { render } from '@testing-library/react-native';\n\nit('renders', () => {\n  render(<View testID=\"a\" />);\n});\n" > "$dir/view$i.test.tsx"
  printf "import React from 'react';\nimport { render } from '@testing-library/react-native';\nimport { PaperProvider } from 'react-native-paper';\nimport { SelectButton } from '@/shared/ui';\n\njest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));\n\nit('renders', () => {\n  render(<PaperProvider><SelectButton label=\"Tide\" value=\"a\" options={[{ value: 'a', label: 'A' }]} onChange={() => {}} /></PaperProvider>);\n});\n" > "$dir/barrel$i.test.tsx"
  i=$((i + 1))
done
rm -f "$out"
status=0
PERF_OUT=$out npx jest --config config/jest.config.js --selectProjects app --testPathPatterns measure-probe \
  --reporters=default --reporters=./measure/suite-time/perfReporter.js || status=$?
rm -rf measure-probe
exit $status
