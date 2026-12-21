/**
 * Scenario: the five sliders cover the range the detector was validated over,
 * and nothing else could be reached at all. A preset has to set all five, and
 * a typed value has to be told apart from one the detector stops acting on.
 */

import {
  DETECTION_PARAM_RANGES,
  DETECTION_PRESETS,
  DETECTION_PRESET_NAMES,
  parseParamInput,
  type DetectionParamKey,
} from '@/features/routes/lib/detectionParams';
import { UNIFIED_CONFIG } from '@/shared/native/unifiedConfig.generated';

const KEYS = Object.keys(DETECTION_PARAM_RANGES) as DetectionParamKey[];

describe('the tested ranges', () => {
  it('covers every parameter the preview takes', () => {
    expect(KEYS.sort()).toEqual(Object.keys(UNIFIED_CONFIG).sort());
  });

  it('holds the configuration the detector is validated at', () => {
    for (const key of KEYS) {
      const { min, max } = DETECTION_PARAM_RANGES[key];
      expect(UNIFIED_CONFIG[key]).toBeGreaterThanOrEqual(min);
      expect(UNIFIED_CONFIG[key]).toBeLessThanOrEqual(max);
    }
  });
});

describe('a typed value', () => {
  it('is taken past the slider, which is the point of typing it', () => {
    expect(parseParamInput('maxSectionLength', '500000')).toBe(500000);
    expect(parseParamInput('divergenceThreshold', '0.8')).toBe(0.8);
  });

  it('is refused when it is not a number the detector could be given', () => {
    for (const text of ['', ' ', 'abc', '0', '-5', 'NaN', 'Infinity']) {
      expect(parseParamInput('minSectionLength', text)).toBeNull();
    }
  });

  it('reads a decimal comma, which half the locales type', () => {
    expect(parseParamInput('divergenceThreshold', '0,35')).toBeCloseTo(0.35);
  });

  it('is rounded where the parameter counts things', () => {
    expect(parseParamInput('minActivities', '3.6')).toBe(4);
    expect(parseParamInput('minSectionLength', '150.5')).toBe(150.5);
  });
});

describe('the presets', () => {
  it('stay inside the tested range, because nothing outside it has been run', () => {
    for (const name of DETECTION_PRESET_NAMES) {
      for (const key of KEYS) {
        const { min, max } = DETECTION_PARAM_RANGES[key];
        expect(DETECTION_PRESETS[name][key]).toBeGreaterThanOrEqual(min);
        expect(DETECTION_PRESETS[name][key]).toBeLessThanOrEqual(max);
      }
    }
  });

  it('leaves the default as the configuration Rust declares', () => {
    expect(DETECTION_PRESETS.default).toEqual({ ...UNIFIED_CONFIG });
  });
});
