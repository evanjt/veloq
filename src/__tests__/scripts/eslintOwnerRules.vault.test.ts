import { ESLint } from 'eslint';
import { join } from 'node:path';

/**
 * Scenario: a feature file reaches past the module that owns an interaction
 * (dialogs, modals, notices, external links, haptics, sharing, switches) or a
 * test assigns the time zone, or a style draws an italic.
 *
 * Expected behaviour: ESLint refuses each with the owner's message. The same
 * code in the owner module or in a test file is accepted, apart from the
 * time-zone assignment, which is refused in tests alone.
 */

const root = join(__dirname, '../../..');
// The config is required, not loaded by ESLint, because Jest cannot run its dynamic import.
const config = require('../../../eslint.config.js');
const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config });

async function messagesFor(filePath: string, source: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath: join(root, filePath) });
  return result.messages
    .filter((message) =>
      ['no-restricted-syntax', 'no-restricted-imports'].includes(message.ruleId ?? '')
    )
    .map((message) => message.message);
}

const feature = 'src/features/garden/Card.tsx';

const refused: [string, string, string, string][] = [
  ['Alert.alert', "Alert.alert('Delete?', 'Gone');", 'src/shared/ui/dialog.ts', 'dialog'],
  ['Alert.prompt', "Alert.prompt('Name', 'Type');", 'src/shared/ui/dialog.ts', 'dialog'],
  [
    'a bare error title',
    "inform({ title: t('common.error'), message: 'Full' });",
    'src/shared/ui/dialog.ts',
    'bare error',
  ],
  [
    'a bare error title through i18n',
    "confirmAction({ title: i18n.t('alerts.error'), confirmLabel: 'Retry' });",
    'src/shared/ui/dialog.ts',
    'bare error',
  ],
  [
    'a generic confirm label',
    "confirmAction({ title: 'Prune?', confirmLabel: t('common.confirm') });",
    'src/shared/ui/dialog.ts',
    'Name the action',
  ],
  [
    'Modal from react-native',
    "import { View, Modal as Sheet } from 'react-native';",
    'src/shared/ui/FullWindowModal.tsx',
    'FullWindowModal',
  ],
  [
    'Snackbar from paper',
    "import { Snackbar } from 'react-native-paper';",
    'src/shared/ui/Notice.tsx',
    'Notice.tsx',
  ],
  [
    'Snackbar through a namespace',
    "import * as Paper from 'react-native-paper';\nexport const T = Paper.Snackbar;",
    'src/shared/ui/Notice.tsx',
    'Notice.tsx',
  ],
  [
    'Linking.openURL',
    "Linking.openURL('https://example.org');",
    'src/shared/app/openExternal.ts',
    'openExternal',
  ],
  [
    'openBrowserAsync',
    "WebBrowser.openBrowserAsync('https://example.org');",
    'src/shared/app/openExternal.ts',
    'openExternal',
  ],
  [
    'a computed openURL',
    "Linking['openURL']('https://example.org');",
    'src/shared/app/openExternal.ts',
    'openExternal',
  ],
  [
    'a haptics import',
    "import { impactAsync } from 'expo-haptics';",
    'src/shared/ui/haptics.ts',
    'haptics.ts',
  ],
  [
    'a haptics re-export',
    "export { selectionAsync } from 'expo-haptics';",
    'src/shared/ui/haptics.ts',
    'haptics.ts',
  ],
  [
    'a haptics require',
    "const H = require('expo-haptics');",
    'src/shared/ui/haptics.ts',
    'haptics.ts',
  ],
  [
    'a haptics dynamic import',
    "export const load = () => import('expo-haptics');",
    'src/shared/ui/haptics.ts',
    'haptics.ts',
  ],
  [
    'an expo-sharing import',
    "import * as Sharing from 'expo-sharing';",
    'src/shared/native/shareFile.ts',
    'shareFile.ts',
  ],
  [
    'Share.share',
    "import { Share } from 'react-native';\nShare.share({ message: 'x' });",
    'src/shared/native/shareFile.ts',
    'shareFile.ts',
  ],
  [
    'Share.share through a namespace',
    "import * as RN from 'react-native';\nRN.Share.share({ message: 'x' });",
    'src/shared/native/shareFile.ts',
    'shareFile.ts',
  ],
  [
    'Switch from react-native',
    "import { Switch } from 'react-native';",
    'src/shared/ui/Switch.tsx',
    'Switch',
  ],
  [
    'Switch from paper',
    "import { Switch as Toggle } from 'react-native-paper';",
    'src/shared/ui/Switch.tsx',
    'Switch',
  ],
  [
    'a Switch re-export',
    "export { Switch } from 'react-native';",
    'src/shared/ui/Switch.tsx',
    'Switch',
  ],
  [
    'RefreshControl from react-native',
    "import { View, RefreshControl as Pull } from 'react-native';",
    'src/shared/ui/ScreenRefreshControl.tsx',
    'ScreenRefreshControl',
  ],
  [
    'RefreshControl through a namespace',
    "import * as RN from 'react-native';\nexport const R = RN.RefreshControl;",
    'src/shared/ui/ScreenRefreshControl.tsx',
    'ScreenRefreshControl',
  ],
  [
    'ActivityIndicator from react-native',
    "import { ActivityIndicator as Busy } from 'react-native';",
    'src/shared/ui/Spinner.tsx',
    'Spinner',
  ],
  [
    'ActivityIndicator through a namespace',
    "import * as RN from 'react-native';\nexport const B = RN.ActivityIndicator;",
    'src/shared/ui/Button.tsx',
    'Spinner',
  ],
  [
    'TextInput from react-native',
    "import { View, TextInput } from 'react-native';",
    'src/shared/ui/TextField.tsx',
    'TextField',
  ],
  [
    'TextInput from paper under another name',
    "import { Text, TextInput as Field } from 'react-native-paper';",
    'src/shared/ui/SearchBar.tsx',
    'TextField',
  ],
  ['an italic style', "export const s = { fontStyle: 'italic' };", '', 'Italic'],
  [
    'a sheet input type from its route',
    "import type { SmoothingSheetInput } from '@/app/sheets/smoothing';",
    '',
    'its route under src/app',
  ],
];

describe('the owner bans in the ESLint config', () => {
  it.each(refused)('refuses %s in a feature file', async (_name, source, _owner, message) => {
    const messages = await messagesFor(feature, `export {};\n${source}\n`);
    expect(messages.some((text) => text.includes(message))).toBe(true);
  });

  it.each(refused.filter(([, , owner]) => owner !== ''))(
    'accepts %s in the owner module and in a test',
    async (_name, source, owner) => {
      expect(await messagesFor(owner, `export {};\n${source}\n`)).toEqual([]);
      expect(await messagesFor('src/__tests__/Card.test.tsx', `export {};\n${source}\n`)).toEqual(
        []
      );
    }
  );

  it("refuses Paper's ActivityIndicator in the spinner owner too, and accepts it in a test", async () => {
    const source = "import { ActivityIndicator } from 'react-native-paper';\n";
    for (const path of [feature, 'src/shared/ui/Spinner.tsx', 'src/shared/ui/Button.tsx']) {
      const messages = await messagesFor(path, source);
      expect(messages.some((text) => text.includes('not Paper'))).toBe(true);
    }
    expect(await messagesFor('src/__tests__/Card.test.tsx', source)).toEqual([]);
  });

  it('accepts a type-only TextInput import, and the owners of a different control', async () => {
    const source = [
      "import { Keyboard, type TextInput } from 'react-native';",
      "import type { TextInputProps } from 'react-native';",
      "import { ActivityIndicator } from 'react-native';",
      '',
    ].join('\n');
    const messages = await messagesFor(feature, source);
    expect(messages.some((text) => text.includes('TextField'))).toBe(false);
    expect(
      await messagesFor('src/shared/ui/Button.tsx', source.split('\n').slice(0, 2).join('\n'))
    ).toEqual([]);
  });

  it('accepts a string that only names a banned call, and the settings and sign-in calls', async () => {
    const source = [
      "export const note = 'call Linking.openURL';",
      'Linking.openSettings();',
      'WebBrowser.openAuthSessionAsync(a, b);',
      "import { helper } from '@/shared/ui/haptics';",
      '',
    ].join('\n');
    expect(await messagesFor(feature, source)).toEqual([]);
  });

  it('keeps the theme rules on the owner modules and on files that set their own scale', async () => {
    const source = "export const s = { color: '#ff0000' };\n";
    expect((await messagesFor('src/shared/ui/dialog.ts', source)).length).toBeGreaterThan(0);
    expect(
      (
        await messagesFor(
          'src/features/maps/components/mapStyles.ts',
          "export const s = { fontStyle: 'italic' };\n"
        )
      ).length
    ).toBeGreaterThan(0);
    expect(
      (await messagesFor('src/features/maps/components/mapStyles.ts', "Alert.alert('x');\n")).length
    ).toBeGreaterThan(0);
  });

  it.each([
    'process.env.TZ = "America/Chicago";',
    "process.env['TZ'] = 'Asia/Tokyo';",
    "process.env.TZ += 'x';",
  ])('refuses %s in a test and accepts it elsewhere', async (source) => {
    const inTest = await messagesFor('src/__tests__/lib/clock.test.ts', `${source}\n`);
    expect(inTest.some((text) => text.includes('atUtcOffset'))).toBe(true);
    expect(await messagesFor(feature, `${source}\n`)).toEqual([]);
  });

  it('accepts a read of process.env.TZ in a test', async () => {
    expect(
      await messagesFor('src/__tests__/lib/clock.test.ts', 'export const z = process.env.TZ;\n')
    ).toEqual([]);
  });
});
