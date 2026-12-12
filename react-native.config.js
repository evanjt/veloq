const path = require('path');

module.exports = {
  dependencies: {
    // The iCloud backup carrier is iOS only, so Android links none of its native code.
    'react-native-cloud-storage': {
      platforms: {
        android: null,
      },
    },
    // The Health Connect client needs API 26, above the Android minimum. Its native
    // code is left out of Android builds while the source is off; its JavaScript
    // loads only when a read or a permission request asks for it.
    'react-native-health-connect': {
      platforms: {
        android: null,
      },
    },
    veloqrs: {
      root: path.resolve(__dirname, 'modules/veloqrs'),
      platforms: {
        ios: {
          podspecPath: 'ios/Veloqrs.podspec',
        },
        android: {
          sourceDir: 'android',
          packageImportPath: 'import com.veloq.VeloqrsPackage;',
          packageInstance: 'new VeloqrsPackage()',
          libraryName: 'Veloqrs',
        },
      },
    },
  },
};
