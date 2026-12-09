import React, { useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { openExternal } from '@/shared/app/openExternal';
import {
  Card,
  CollapsibleSection,
  IconButton,
  ScreenSafeAreaView,
  ScreenScrollView,
  Row,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  ink,
  layout,
  opacity,
  spacing,
  typography,
  stroke,
} from '@/theme';
import { useTheme } from '@/shared/app';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { mapDataLicenceEntries } from '@/features/maps';
import { COUNTRY_SOURCE_LICENCE } from '@/shared/format/countrySource.generated';
import { Txt } from '@/shared/ui/Txt';

interface LicenseEntry {
  name: string;
  version?: string;
  license: string;
  repository?: string;
  description?: string;
}

interface LicenseSection {
  title: string;
  titleKey?: ParseKeys;
  description?: string;
  entries: LicenseEntry[];
}

// License data structured for display
export const LICENSE_DATA: LicenseSection[] = [
  {
    title: 'Core framework',
    titleKey: 'licenses.sectionCoreFramework',
    entries: [
      { name: 'React', license: 'MIT', repository: 'https://github.com/facebook/react' },
      {
        name: 'React Native',
        license: 'MIT',
        repository: 'https://github.com/facebook/react-native',
      },
      { name: 'Expo', license: 'MIT', repository: 'https://github.com/expo/expo' },
      {
        name: '@expo/vector-icons',
        license: 'MIT',
        repository: 'https://github.com/expo/vector-icons',
      },
      { name: 'expo-build-properties', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-camera', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-clipboard', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-constants', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-crypto', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-document-picker', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-file-system', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-font', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-haptics', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-keep-awake', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-linear-gradient', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-linking', license: 'MIT', repository: 'https://github.com/expo/expo' },
      {
        name: 'expo-local-authentication',
        license: 'MIT',
        repository: 'https://github.com/expo/expo',
      },
      { name: 'expo-localization', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-location', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-network', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-notifications', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-router', license: 'MIT', repository: 'https://github.com/expo/expo' },
      {
        name: 'expo-screen-orientation',
        license: 'MIT',
        repository: 'https://github.com/expo/expo',
      },
      { name: 'expo-secure-store', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-sharing', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-splash-screen', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-status-bar', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-symbols', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-task-manager', license: 'MIT', repository: 'https://github.com/expo/expo' },
      { name: 'expo-web-browser', license: 'MIT', repository: 'https://github.com/expo/expo' },
    ],
  },
  {
    title: 'Maps & graphics',
    titleKey: 'licenses.sectionMapsGraphics',
    entries: [
      {
        name: 'MapLibre GL JS',
        license: 'BSD-3-Clause',
        repository: 'https://github.com/maplibre/maplibre-gl-js',
      },
      {
        name: 'React Native Skia',
        license: 'MIT',
        repository: 'https://github.com/Shopify/react-native-skia',
      },
      {
        name: 'React Native SVG',
        license: 'MIT',
        repository: 'https://github.com/software-mansion/react-native-svg',
      },
    ],
  },
  {
    title: 'State management',
    titleKey: 'licenses.sectionStateManagement',
    entries: [
      { name: 'TanStack Query', license: 'MIT', repository: 'https://github.com/TanStack/query' },
      {
        name: 'AsyncStorage',
        license: 'MIT',
        repository: 'https://github.com/react-native-async-storage/async-storage',
      },
      { name: 'Zustand', license: 'MIT', repository: 'https://github.com/pmndrs/zustand' },
      { name: 'Zod', license: 'MIT', repository: 'https://github.com/colinhacks/zod' },
    ],
  },
  {
    title: 'UI components',
    titleKey: 'licenses.sectionUIComponents',
    entries: [
      {
        name: 'React Native Paper',
        license: 'MIT',
        repository: 'https://github.com/callstack/react-native-paper',
      },
      {
        name: 'React Native Gesture Handler',
        license: 'MIT',
        repository: 'https://github.com/software-mansion/react-native-gesture-handler',
      },
      {
        name: 'React Native Reanimated',
        license: 'MIT',
        repository: 'https://github.com/software-mansion/react-native-reanimated',
      },
      {
        name: 'React Native Screens',
        license: 'MIT',
        repository: 'https://github.com/software-mansion/react-native-screens',
      },
      {
        name: 'React Native WebView',
        license: 'MIT',
        repository: 'https://github.com/react-native-webview/react-native-webview',
      },
      {
        name: 'React Native Safe Area Context',
        license: 'MIT',
        repository: 'https://github.com/th3rdwave/react-native-safe-area-context',
      },
      {
        name: 'React Native Body Highlighter',
        license: 'MIT',
        repository: 'https://github.com/nicoss54/react-native-body-highlighter',
      },
      {
        name: 'React Native Worklets',
        license: 'MIT',
        repository: 'https://github.com/software-mansion/react-native-reanimated',
      },
      {
        name: '@react-native-community/slider',
        license: 'MIT',
        repository: 'https://github.com/callstack/react-native-slider',
      },
      {
        name: 'react-native-ble-plx',
        license: 'Apache-2.0',
        repository: 'https://github.com/dotintent/react-native-ble-plx',
      },
      {
        name: 'react-native-cloud-storage',
        license: 'MIT',
        repository: 'https://github.com/kuatsu/react-native-cloud-storage',
      },
      {
        name: 'react-native-health-connect',
        license: 'MIT',
        repository: 'https://github.com/matinzd/react-native-health-connect',
      },
      {
        name: 'react-native-iap',
        license: 'MIT',
        repository: 'https://github.com/hyodotdev/openiap',
      },
      {
        name: 'react-native-nitro-modules',
        license: 'MIT',
        repository: 'https://github.com/mrousavy/nitro',
      },
    ],
  },
  {
    title: 'Networking & utilities',
    titleKey: 'licenses.sectionNetworkingUtilities',
    entries: [
      { name: 'i18next', license: 'MIT', repository: 'https://github.com/i18next/i18next' },
      {
        name: '@mantine/core',
        license: 'MIT',
        repository: 'https://github.com/mantinedev/mantine',
      },
      {
        name: '@mantine/dates',
        license: 'MIT',
        repository: 'https://github.com/mantinedev/mantine',
      },
      {
        name: 'dayjs',
        license: 'MIT',
        repository: 'https://github.com/iamkun/dayjs',
      },
      {
        name: '@mantine/hooks',
        license: 'MIT',
        repository: 'https://github.com/mantinedev/mantine',
      },
      {
        name: '@mantine/notifications',
        license: 'MIT',
        repository: 'https://github.com/mantinedev/mantine',
      },
      {
        name: 'react-i18next',
        license: 'MIT',
        repository: 'https://github.com/i18next/react-i18next',
      },
      {
        name: 'intl-pluralrules',
        license: 'ISC',
        repository: 'https://github.com/eemeli/intl-pluralrules',
      },
      { name: 'd3-shape', license: 'ISC', repository: 'https://github.com/d3/d3-shape' },
      {
        name: '@ubjs/core',
        license: 'MPL-2.0',
        repository: 'https://github.com/jhugman/uniffi-bindgen-react-native',
      },
    ],
  },
  {
    title: 'Native engine (tracematch)',
    titleKey: 'licenses.sectionNativeEngine',
    description: 'Rust dependencies compiled into the native route matching engine.',
    entries: [
      {
        name: 'UniFFI',
        license: 'MPL-2.0',
        repository: 'https://github.com/mozilla/uniffi-rs',
        description: 'FFI bindings generator. Source available at repository.',
      },
      {
        name: 'geo / geo-types',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/georust/geo',
      },
      {
        name: 'rstar',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/georust/rstar',
      },
      { name: 'tokio', license: 'MIT', repository: 'https://github.com/tokio-rs/tokio' },
      {
        name: 'serde',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/serde-rs/serde',
      },
      {
        name: 'rayon',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/rayon-rs/rayon',
      },
      {
        name: 'rustls',
        license: 'Apache-2.0 OR ISC OR MIT',
        repository: 'https://github.com/rustls/rustls',
      },
      {
        name: 'ring',
        license: 'Apache-2.0 AND ISC',
        repository: 'https://github.com/briansmith/ring',
      },
      {
        name: 'reqwest',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/seanmonstar/reqwest',
      },
      { name: 'rusqlite', license: 'MIT', repository: 'https://github.com/rusqlite/rusqlite' },
      {
        name: 'rusqlite_migration',
        license: 'MIT',
        repository: 'https://github.com/cljoly/rusqlite_migration',
      },
      {
        name: 'fitparser',
        license: 'MIT',
        repository: 'https://github.com/stadelmanma/fitparse-rs',
        description: 'Garmin FIT file parsing.',
      },
      {
        name: 'str0m',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/algesten/str0m',
        description: 'WebRTC for the link to a browser.',
      },
      {
        name: 'hmac',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/RustCrypto/MACs',
      },
      {
        name: 'sha2',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/RustCrypto/hashes',
      },
      {
        name: 'argon2',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/RustCrypto/password-hashes',
        description: 'Argon2id key derivation for sealed backups.',
      },
      {
        name: 'aes-gcm',
        license: 'Apache-2.0 OR MIT',
        repository: 'https://github.com/RustCrypto/AEADs',
        description: 'AES-256-GCM encryption for sealed backups.',
      },
      {
        name: 'getrandom',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/rust-random/getrandom',
        description: 'Operating system random bytes for backup keys.',
      },
      {
        name: 'zeroize',
        license: 'Apache-2.0 OR MIT',
        repository: 'https://github.com/RustCrypto/utils',
        description: 'Clears backup keys from memory.',
      },
      {
        name: 'unicode-normalization',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/unicode-rs/unicode-normalization',
        description: 'Puts a typed backup secret in one Unicode form.',
      },
      {
        name: 'chrono',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/chronotope/chrono',
      },
      {
        name: 'png',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/image-rs/image-png',
      },
      {
        name: 'crc32fast',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/srijs/rust-crc32fast',
      },
      {
        name: 'tempfile',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/Stebalien/tempfile',
      },
      { name: 'rmp-serde', license: 'MIT', repository: 'https://github.com/3Hren/msgpack-rust' },
      {
        name: 'postcard',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/jamesmunns/postcard',
      },
      {
        name: 'flate2',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/rust-lang/flate2-rs',
      },
      { name: 'tokio-util', license: 'MIT', repository: 'https://github.com/tokio-rs/tokio' },
      {
        name: 'futures',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/rust-lang/futures-rs',
      },
      {
        name: 'base64',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/marshallpierce/rust-base64',
      },
      {
        name: 'thiserror',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/dtolnay/thiserror',
      },
      {
        name: 'serde_json',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/serde-rs/json',
      },
      { name: 'lru', license: 'MIT', repository: 'https://github.com/jeromefroe/lru-rs' },
      { name: 'zip', license: 'MIT', repository: 'https://github.com/zip-rs/zip2' },
      { name: 'quick-xml', license: 'MIT', repository: 'https://github.com/tafia/quick-xml' },
      { name: 'log', license: 'MIT OR Apache-2.0', repository: 'https://github.com/rust-lang/log' },
      {
        name: 'libc',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/rust-lang/libc',
      },
      {
        name: 'android_logger',
        license: 'MIT OR Apache-2.0',
        repository: 'https://github.com/rust-mobile/android_logger-rs',
      },
      { name: 'jni', license: 'MIT OR Apache-2.0', repository: 'https://github.com/jni-rs/jni-rs' },
      { name: 'oslog', license: 'MIT', repository: 'https://github.com/steven-joruk/oslog' },
      {
        name: 'polyline',
        license: 'MIT',
        repository: 'https://github.com/georust/polyline',
      },
    ],
  },
  {
    title: 'Special licences',
    titleKey: 'licenses.sectionSpecialLicenses',
    description: 'Dependencies with non-MIT/Apache licenses.',
    entries: [
      {
        name: 'ICU4X (icu_* crates)',
        license: 'Unicode-3.0',
        repository: 'https://github.com/unicode-org/icu4x',
        description: 'Unicode internationalization library.',
      },
      {
        name: 'earcutr',
        license: 'ISC',
        repository: 'https://github.com/nicolo-ribaudo/earcutr',
        description: 'Polygon triangulation.',
      },
      {
        name: 'webpki-roots',
        license: 'CDLA-Permissive-2.0',
        repository: 'https://github.com/rustls/webpki-roots',
        description: 'Mozilla CA certificate bundle.',
      },
      {
        name: 'subtle',
        license: 'BSD-3-Clause',
        repository: 'https://github.com/dalek-cryptography/subtle',
        description: 'Constant-time operations.',
      },
      {
        name: 'zerocopy',
        license: 'BSD-2-Clause OR Apache-2.0 OR MIT',
        repository: 'https://github.com/google/zerocopy',
      },
      {
        name: 'foldhash',
        license: 'Zlib',
        repository: 'https://github.com/orlp/foldhash',
      },
      {
        name: 'Manrope',
        license: 'OFL-1.1',
        repository: 'https://github.com/sharanda/manrope',
        description: 'The app typeface. Copyright 2018 The Manrope Project Authors.',
      },
    ],
  },
  {
    title: 'Map data',
    titleKey: 'licenses.sectionMapData',
    description: 'Map tiles and geographic data providers.',
    entries: mapDataLicenceEntries(),
  },
  {
    title: 'Address data',
    titleKey: 'licenses.sectionAddressData',
    description: 'Country allocations for the internet addresses of linked browsers.',
    entries: [
      {
        name: 'Regional internet registry statistics',
        license: COUNTRY_SOURCE_LICENCE,
        repository: 'https://ftp.apnic.net/stats/apnic/delegated-apnic-extended-latest',
        description:
          'The delegated-extended statistics of AFRINIC, APNIC, ARIN, LACNIC and the RIPE NCC, which record the country each address block was allocated to. A connection shows the country of its address, looked up on the phone from a table built from them.',
      },
    ],
  },
];

const LICENSE_TEXTS: Record<string, string> = {
  MIT: `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.`,

  'Apache-2.0': `Licensed under the Apache License, Version 2.0. You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0`,

  ISC: `Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.`,

  'BSD-3-Clause': `Redistribution and use in source and binary forms, with or without modification, are permitted provided that the conditions in the license are met.`,

  'BSD-2-Clause': `Redistribution and use in source and binary forms, with or without modification, are permitted provided that the conditions in the license are met.`,

  'MPL-2.0': `This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. Source code is available at the linked repository.`,

  'Unicode-3.0': `Licensed under the Unicode License Agreement. See https://www.unicode.org/license.txt`,

  Zlib: `This software is provided 'as-is', without any express or implied warranty. Permission is granted to use this software for any purpose.`,

  'CDLA-Permissive-2.0': `Community Data License Agreement - Permissive, Version 2.0. Permits use, modification, and sharing of data.`,

  ODbL: `Open Database License. You are free to share, create, and adapt, as long as you attribute and share-alike.`,

  'CC-BY-NC-SA 4.0': `Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License.`,

  'Public Domain': `This data is in the public domain and free to use without restriction.`,

  'CC BY 4.0': `Creative Commons Attribution 4.0 International License. You are free to share and adapt the material for any purpose, as long as you give appropriate credit. See https://creativecommons.org/licenses/by/4.0/`,

  'CC0 1.0': `Creative Commons CC0 1.0 Universal Public Domain Dedication. The data may be used for any purpose without restriction. See https://creativecommons.org/publicdomain/zero/1.0/`,
};

interface LicenseSectionCardProps {
  section: LicenseSection;
  isDark: boolean;
  testID: string;
}

function LicenseSectionCard({ section, isDark, testID }: LicenseSectionCardProps) {
  const [expanded, setExpanded] = useState(false);
  const { t } = useTranslation();
  const themeColors = isDark ? darkColors : colors;

  return (
    <View style={styles.sectionFrame}>
      <Card variant="flat" padding="none">
        <CollapsibleSection
          testID={testID}
          title={section.titleKey ? t(section.titleKey) : section.title}
          expanded={expanded}
          onToggle={setExpanded}
          headerRight={
            <Txt style={[styles.entryCount, { color: themeColors.textSecondary }]}>
              {section.entries.length}
            </Txt>
          }
        >
          <View style={styles.sectionContent}>
            {section.description ? (
              <Txt style={[styles.sectionDescription, { color: themeColors.textSecondary }]}>
                {section.description}
              </Txt>
            ) : null}
            {section.entries.map((entry, index) => (
              <LicenseEntryRow
                key={entry.name}
                testID={`license-entry-${index}`}
                entry={entry}
                isDark={isDark}
                isLast={index === section.entries.length - 1}
              />
            ))}
          </View>
        </CollapsibleSection>
      </Card>
    </View>
  );
}

interface LicenseEntryRowProps {
  entry: LicenseEntry;
  isDark: boolean;
  isLast: boolean;
  testID?: string;
}

function LicenseEntryRow({ entry, isDark, isLast, testID }: LicenseEntryRowProps) {
  const { t } = useTranslation();
  const [showLicense, setShowLicense] = useState(false);
  const themeColors = isDark ? darkColors : colors;

  const handlePress = () => {
    if (entry.repository) {
      void openExternal(entry.repository);
    }
  };

  const toggleLicense = () => {
    setShowLicense(!showLicense);
  };

  // Get the primary license for displaying license text
  const primaryLicense = entry.license.split(' OR ')[0].split(' AND ')[0];
  const licenseText = LICENSE_TEXTS[primaryLicense];

  return (
    <View testID={testID} style={[styles.entryContainer, !isLast && styles.entryBorder(isDark)]}>
      <Row
        testID={testID ? `${testID}-row` : undefined}
        onPress={toggleLicense}
        behaviour="act"
        inset="none"
        accessibilityLabel={`${entry.name}: ${entry.license}`}
        accessory={
          entry.repository ? (
            <IconButton
              accessibilityRole="link"
              accessibilityLabel={`${t('licenses.openRepository')}: ${entry.name}`}
              onPress={handlePress}
            >
              <Icon name="open-in-new" size={iconSize.md} color={themeColors.textSecondary} />
            </IconButton>
          ) : undefined
        }
      >
        <View style={styles.entryInfo}>
          <Txt style={[styles.entryName, { color: themeColors.textPrimary }]}>{entry.name}</Txt>
          <Txt
            style={[
              styles.entryLicense,
              { color: isDark ? darkColors.actionLink : colors.actionLink },
            ]}
          >
            {entry.license}
          </Txt>
        </View>
      </Row>
      {entry.description ? (
        <Txt style={[styles.entryDescription, { color: themeColors.textSecondary }]}>
          {entry.description}
        </Txt>
      ) : null}
      {showLicense && licenseText ? (
        <Animated.View entering={FadeIn} style={styles.licenseTextContainer(isDark)}>
          <Txt style={[styles.licenseText, { color: themeColors.textSecondary }]}>
            {licenseText}
          </Txt>
        </Animated.View>
      ) : null}
    </View>
  );
}

function LicensesScreenContent() {
  const { t } = useTranslation();
  const { isDark, colors: themeColors } = useTheme();

  return (
    <ScreenSafeAreaView testID="licenses-screen">
      <ScreenScrollView contentContainerStyle={styles.content}>
        {/* Intro text */}
        <View style={styles.introContainer}>
          <Txt style={[styles.introText, { color: themeColors.textSecondary }]}>
            {t('licenses.intro')}
          </Txt>
        </View>

        {/* License sections */}
        {LICENSE_DATA.map((section, index) => (
          <LicenseSectionCard
            key={section.title}
            testID={`license-section-${index}`}
            section={section}
            isDark={isDark}
          />
        ))}

        {/* Footer */}
        <View style={styles.footer}>
          <Txt style={[styles.footerText, { color: themeColors.textSecondary }]}>
            {t('licenses.footer')}
          </Txt>
        </View>
      </ScreenScrollView>
    </ScreenSafeAreaView>
  );
}

const styles = {
  content: {
    paddingBottom: spacing.xl,
  },
  introContainer: {
    paddingHorizontal: layout.screenPadding,
    paddingBottom: spacing.md,
  },
  introText: {
    ...typography.bodySmall,
  },
  sectionFrame: {
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing.sm,
  },
  entryCount: {
    ...typography.caption,
    marginRight: spacing.sm,
    backgroundColor: colorWithOpacity(colors.iconMuted, opacity.tint3),
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xxs,
    borderRadius: layout.borderRadiusXs,
    overflow: 'hidden' as const,
  },
  sectionContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  sectionDescription: {
    ...typography.bodySmall,
    marginBottom: spacing.sm,
  },
  entryContainer: {
    paddingVertical: spacing.sm,
  },
  entryBorder: (isDark: boolean) => ({
    borderBottomWidth: stroke.hairline,
    borderBottomColor: isDark ? darkColors.border : colors.border,
  }),
  entryInfo: {
    flex: 1,
  },
  entryName: {
    ...typography.bodyBold,
  },
  entryLicense: {
    ...typography.caption,
    marginTop: spacing.xxs,
  },
  entryDescription: {
    ...typography.caption,
    marginTop: spacing.xs,
  },
  licenseTextContainer: (isDark: boolean) => ({
    marginTop: spacing.sm,
    padding: spacing.sm,
    backgroundColor: colorWithOpacity(ink.black, isDark ? opacity.tint4 : opacity.tint1),
    borderRadius: layout.borderRadiusXs,
  }),
  licenseText: {
    ...typography.caption,
  },
  footer: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
  },
  footerText: {
    ...typography.caption,
    textAlign: 'center' as const,
  },
};

export default withScreenBoundary(LicensesScreenContent, 'Licenses');
