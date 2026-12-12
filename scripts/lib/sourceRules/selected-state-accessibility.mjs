// A chip whose look depends on a selected or active flag also says so to a
// screen reader, since a tint is not a cue everyone can see. It holds the
// selector components that were converted, and a file added to the list joins
// them.
export default {
  catches:
    'a chip or pill whose selection shows only as a tint, so a screen reader never hears which one is chosen',
  pathspec: ['src'],
  check(sources) {
    const out = [];
    const chipFiles = [
      'src/features/activity/components/ChartTypeSelector.tsx',
      'src/features/routes/components/preview/PreviewCentrePicker.tsx',
    ];
    let found = 0;
    for (const [file, text] of sources) {
      if (!chipFiles.includes(file)) continue;
      found += 1;
      for (const match of text.matchAll(/<(TouchableOpacity|Pressable|AnimatedPressable)\b/g)) {
        let depth = 0;
        let tag = null;
        for (let i = match.index; i < text.length; i += 1) {
          const c = text[i];
          if (c === '{') depth += 1;
          else if (c === '}') depth -= 1;
          else if (c === '>' && depth === 0 && text[i - 1] !== '=') {
            tag = text.slice(match.index, i);
            break;
          }
        }
        if (tag === null || tag.includes('{...props}')) continue;
        if (!/\b(?:isSelected|selected|isActive|active|bgColor)\b/.test(tag)) continue;
        if (tag.includes('accessibilityState')) continue;
        const line = text.slice(0, match.index).split('\n').length;
        out.push(
          `${file}:${line}  styles itself by a selected or active flag with no accessibilityState`
        );
      }
    }
    if (found < chipFiles.length) out.push(`found ${found} of ${chipFiles.length} chip files`);
    return out;
  },
  fix: 'add accessibilityRole and accessibilityState={{ selected }} to the pressable',
};
