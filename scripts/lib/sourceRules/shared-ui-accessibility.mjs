// Every pressable in the shared components carries a role and a label, so a
// screen that adopts one inherits both, and that includes a `PressTarget`,
// which the shared controls render through. A tag spreading `{...props}`
// takes them from its caller. A file with tab children also declares the tablist
// that lets a screen reader count them.
export default {
  catches:
    'a shared pressable with no accessibility role or label, inherited by every screen that adopts it',
  pathspec: ['src/shared/ui'],
  check(sources) {
    const out = [];
    let found = 0;
    for (const [file, text] of sources) {
      if (!/^src\/shared\/ui\/[^/]+\.tsx$/.test(file)) continue;
      if (
        /accessibilityRole=["']tab["']/.test(text) &&
        !/accessibilityRole=["']tablist["']/.test(text)
      )
        out.push(
          `${file}:1  has accessibilityRole="tab" children and no accessibilityRole="tablist" container`
        );
      for (const match of text.matchAll(
        /<(TouchableOpacity|Pressable|PressTarget|AnimatedPressable|Text)\b/g
      )) {
        // The opening tag ends at the first `>` outside a brace-delimited prop.
        let depth = 0;
        let tag = null;
        for (let i = match.index; i < text.length; i += 1) {
          const c = text[i];
          if (c === '{') depth += 1;
          else if (c === '}') depth -= 1;
          else if (c === '>' && depth === 0) {
            tag = text.slice(match.index, i);
            break;
          }
        }
        if (tag === null) continue;
        // A Text is a control only when it takes a press.
        if (match[1] === 'Text' && !tag.includes('onPress')) continue;
        found += 1;
        if (tag.includes('{...props}')) continue;
        const line = text.slice(0, match.index).split('\n').length;
        if (!tag.includes('accessibilityRole'))
          out.push(`${file}:${line}  has no accessibilityRole`);
        if (!tag.includes('accessibilityLabel'))
          out.push(`${file}:${line}  has no accessibilityLabel or accessibilityLabelledBy`);
      }
    }
    if (found <= 10)
      out.push(`found ${found} pressables under src/shared/ui, so this rule reads nothing`);
    return out;
  },
  fix: 'give the pressable an accessibilityRole and an accessibilityLabel that says what it does',
};
