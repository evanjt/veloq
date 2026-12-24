/**
 * Scenario: a backup arrives as a mail attachment, in Files or in a file manager, or is shared
 * from another app, and the athlete taps it or chooses the app to open it with.
 *
 * Expected behaviour: the config prebuild generates declares the app's own backup types on iOS,
 * lists them and the record zip as documents it opens, and gives the Android main activity a
 * VIEW filter for each type and a SEND filter that hands a shared file to the app.
 */

import path from 'path';

import { READABLE } from '@/shared/native/readable';

const projectRoot = path.join(__dirname, '../../..');

type Entry = { $: Record<string, string> };
type IntentFilter = { action?: Entry[]; category?: Entry[]; data?: Entry[] };
type Activity = Entry & { 'intent-filter'?: IntentFilter[] };
type Manifest = { manifest: { application?: { activity?: Activity[] }[] } };
type TypeDeclaration = {
  UTTypeIdentifier: string;
  UTTypeConformsTo: string[];
  UTTypeTagSpecification: { 'public.filename-extension': string[] };
};
type DocumentType = {
  CFBundleTypeName: string;
  LSHandlerRank: string;
  LSItemContentTypes: string[];
};
type InfoPlist = {
  UTExportedTypeDeclarations?: TypeDeclaration[];
  UTImportedTypeDeclarations?: TypeDeclaration[];
  CFBundleDocumentTypes?: DocumentType[];
  LSSupportsOpeningDocumentsInPlace?: boolean;
  ExpoShareIntoAppGroupId?: string;
};
type AppExtension = { targetName: string; entitlements: Record<string, string[]> };

/** What prebuild generates from the real config, read without writing `android/` or `ios/`. */
async function generated(platform: 'android' | 'ios') {
  const expo = require.resolve('expo/package.json', { paths: [projectRoot] });
  const { getPrebuildConfigAsync } = require(
    require.resolve('@expo/prebuild-config', { paths: [expo] })
  );
  const { compileModsAsync } = require('expo/config-plugins');
  const { exp } = await getPrebuildConfigAsync(projectRoot, { platforms: [platform] });
  const compiled = await compileModsAsync(exp, {
    projectRoot,
    introspect: true,
    platforms: [platform],
    assertMissingModProviders: false,
  });
  return compiled._internal.modResults[platform];
}

function mainActivityFilters(manifest: Manifest): IntentFilter[] {
  const activity = manifest.manifest.application?.[0]?.activity?.find(
    (entry) => entry.$['android:name'] === '.MainActivity'
  );
  return activity?.['intent-filter'] ?? [];
}

const names = (entries: Entry[] | undefined) => (entries ?? []).map((e) => e.$['android:name']);
const attribute = (filter: IntentFilter, name: string) =>
  (filter.data ?? []).map((datum) => datum.$[`android:${name}`]).filter(Boolean);

describe('the iOS backup document types', () => {
  let plist: InfoPlist;
  beforeAll(async () => {
    plist = (await generated('ios')).infoPlist;
  }, 60_000);

  const declared = (extension: string) =>
    plist.UTExportedTypeDeclarations?.find((type) =>
      type.UTTypeTagSpecification['public.filename-extension'].includes(extension)
    );

  it.each(['veloq', 'veloqdb', 'sealed'])('exports a type for the .%s backup', (extension) => {
    const type = declared(extension);
    expect(type).toBeDefined();
    expect(type!.UTTypeConformsTo).toContain('public.data');
  });

  it('opens its own types as their owner and a zip archive as an alternate', () => {
    const documents = plist.CFBundleDocumentTypes ?? [];
    const rankOf = (uti: string) =>
      documents.find((doc) => doc.LSItemContentTypes.includes(uti))?.LSHandlerRank;
    expect(rankOf(declared('veloq')!.UTTypeIdentifier)).toBe('Owner');
    expect(rankOf(declared('veloqdb')!.UTTypeIdentifier)).toBe('Owner');
    expect(rankOf(declared('sealed')!.UTTypeIdentifier)).toBe('Owner');
    expect(rankOf('public.zip-archive')).toBe('Alternate');
  });

  const imported = (extension: string) =>
    plist.UTImportedTypeDeclarations?.find((type) =>
      type.UTTypeTagSpecification['public.filename-extension'].includes(extension)
    );
  const rankOf = (uti: string) =>
    (plist.CFBundleDocumentTypes ?? []).find((doc) => doc.LSItemContentTypes.includes(uti))
      ?.LSHandlerRank;

  it.each(['fit', 'gpx', 'tcx'])(
    'imports rather than exports a type for the .%s activity file and opens it as an alternate',
    (extension) => {
      expect(declared(extension)).toBeUndefined();
      const type = imported(extension);
      expect(type).toBeDefined();
      expect(rankOf(type!.UTTypeIdentifier)).toBe('Alternate');
    }
  );

  it('declares FIT as data another app can send, and GPX and TCX as XML', () => {
    expect(imported('fit')!.UTTypeConformsTo).toEqual(
      expect.arrayContaining(['public.data', 'public.content'])
    );
    expect(imported('gpx')!.UTTypeIdentifier).toBe('com.topografix.gpx');
    expect(imported('gpx')!.UTTypeConformsTo).toContain('public.xml');
    expect(imported('tcx')!.UTTypeConformsTo).toContain('public.xml');
  });

  it('opens a gzip and a zip archive as an alternate', () => {
    expect(rankOf('org.gnu.gnu-zip-archive')).toBe('Alternate');
    expect(rankOf('public.zip-archive')).toBe('Alternate');
  });

  // Types the system declares itself; any other a row names is declared here as imported.
  const SYSTEM_TYPES = [
    'public.zip-archive',
    'public.tar-archive',
    'public.bzip2-archive',
    'org.gnu.gnu-zip-archive',
    'org.gnu.gnu-zip-tar-archive',
  ];

  it.each(READABLE.map((row) => [row.suffix, row] as const))(
    'declares and opens every type a %s file carries',
    (suffix, row) => {
      for (const uti of row.uttypes) {
        if (!SYSTEM_TYPES.includes(uti)) {
          const type = plist.UTImportedTypeDeclarations?.find((t) => t.UTTypeIdentifier === uti);
          expect(type?.UTTypeTagSpecification['public.filename-extension']).toContain(
            suffix.slice(1)
          );
        }
        expect(rankOf(uti)).toBe('Alternate');
      }
    }
  );

  it('takes a copy of an opened file rather than editing it in place', () => {
    expect(plist.LSSupportsOpeningDocumentsInPlace).toBe(false);
  });
});

describe('the iOS share extension', () => {
  const APP_GROUP = 'group.com.veloq.app';
  let generatedIos: {
    infoPlist: InfoPlist;
    entitlements: Record<string, unknown>;
  };
  let appExtensions: AppExtension[];
  let shareProps: { ios?: { enabled?: boolean; activationRule?: Record<string, number> } };
  beforeAll(async () => {
    generatedIos = await generated('ios');
    const { getPrebuildConfigAsync } = require(
      require.resolve('@expo/prebuild-config', {
        paths: [require.resolve('expo/package.json', { paths: [projectRoot] })],
      })
    );
    const { exp } = await getPrebuildConfigAsync(projectRoot, { platforms: ['ios'] });
    appExtensions = exp.extra?.eas?.build?.experimental?.ios?.appExtensions ?? [];
    const entry = (exp.plugins ?? []).find(
      (plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-sharing'
    );
    shareProps = entry?.[1] ?? {};
  }, 60_000);

  it('adds the extension target in the app group the app already holds', () => {
    const extension = appExtensions.find((ext) => ext.targetName === 'expo-sharing-extension');
    expect(extension).toBeDefined();
    expect(extension!.entitlements['com.apple.security.application-groups']).toEqual([APP_GROUP]);
    expect(generatedIos.infoPlist.ExpoShareIntoAppGroupId).toBe(APP_GROUP);
    expect(generatedIos.entitlements['com.apple.security.application-groups']).toEqual([APP_GROUP]);
  });

  it('is offered for several files at once', () => {
    expect(shareProps.ios?.enabled).toBe(true);
    expect(shareProps.ios?.activationRule?.supportsFileWithMaxCount).toBeGreaterThan(1);
  });
});

describe('the Android backup intent filters', () => {
  let filters: IntentFilter[];
  beforeAll(async () => {
    filters = mainActivityFilters((await generated('android')).manifest);
  }, 60_000);

  const withAction = (action: string) =>
    filters.filter((filter) => names(filter.action).includes(action));

  it('opens a zip archive from a file or a content provider', () => {
    const view = withAction('android.intent.action.VIEW').find((filter) =>
      attribute(filter, 'mimeType').includes('application/zip')
    );
    expect(view).toBeDefined();
    expect(names(view!.category)).toContain('android.intent.category.DEFAULT');
    expect(attribute(view!, 'scheme')).toEqual(expect.arrayContaining(['content', 'file']));
  });

  it.each(['veloq', 'veloqdb', 'sealed'])('opens a file named .%s', (extension) => {
    const view = withAction('android.intent.action.VIEW').find((filter) =>
      attribute(filter, 'pathPattern').some((pattern) => pattern.endsWith(`.${extension}`))
    );
    expect(view).toBeDefined();
    expect(names(view!.category)).toContain('android.intent.category.DEFAULT');
  });

  it.each(['fit', 'gpx', 'tcx', 'gz', 'zip'])('opens a file named .%s in any case', (extension) => {
    const patterns = withAction('android.intent.action.VIEW').flatMap((filter) =>
      attribute(filter, 'pathPattern')
    );
    const cased = extension
      .split('')
      .map((c) => `[${c}${c.toUpperCase()}]`)
      .join('');
    expect(patterns).toContain(`.*\\\\.${cased}`);
  });

  it('opens a file whose name holds more dots before the extension', () => {
    const patterns = withAction('android.intent.action.VIEW').flatMap((filter) =>
      attribute(filter, 'pathPattern')
    );
    expect(patterns).toContain('.*\\\\..*\\\\.[fF][iI][tT]');
    expect(patterns).toContain('.*\\\\..*\\\\..*\\\\.[gG][pP][xX]');
  });

  it.each(['application/vnd.ant.fit', 'application/gpx+xml', 'application/gzip'])(
    'opens a %s file by its type when the link carries no name',
    (mimeType) => {
      const view = withAction('android.intent.action.VIEW').find((filter) =>
        attribute(filter, 'mimeType').includes(mimeType)
      );
      expect(view).toBeDefined();
      expect(names(view!.category)).toContain('android.intent.category.DEFAULT');
      expect(attribute(view!, 'scheme')).toEqual(expect.arrayContaining(['content', 'file']));
    }
  );

  it.each(READABLE.map((row) => [row.suffix, row] as const))(
    'opens and takes a shared %s file by its name and its types',
    (suffix, row) => {
      const view = withAction('android.intent.action.VIEW');
      const patterns = view.flatMap((filter) => attribute(filter, 'pathPattern'));
      const cased = suffix
        .slice(1)
        .split('')
        .map((c) => (/[a-z]/.test(c) ? `[${c}${c.toUpperCase()}]` : c))
        .join('');
      expect(patterns).toContain(`.*\\\\.${cased}`);
      const viewTypes = view.flatMap((filter) => attribute(filter, 'mimeType'));
      expect(viewTypes).toEqual(expect.arrayContaining(row.mimeTypes));
      for (const action of ['android.intent.action.SEND', 'android.intent.action.SEND_MULTIPLE']) {
        const shared = withAction(action).flatMap((filter) => attribute(filter, 'mimeType'));
        expect(shared).toEqual(
          expect.arrayContaining([...row.mimeTypes, 'application/octet-stream'])
        );
      }
    }
  );
});
