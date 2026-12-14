export type SpellingHintLevel = 0 | 1 | 2 | 3;

/** Letter positions are preserved, including repeated letters. Short words never reveal every letter. */
export function getSpellingHint(word: string, wrongAttempts: number): { level: SpellingHintLevel; mask: string; letterCount: number } | undefined {
  const chars = Array.from(word.normalize('NFKC'));
  const letterIndexes = chars.flatMap((character, index) => /\p{L}/u.test(character) ? [index] : []);
  if (!letterIndexes.length || wrongAttempts < 1) return undefined;
  const maxLevel = letterIndexes.length >= 4 ? 3 : letterIndexes.length >= 3 ? 2 : 1;
  const level = Math.min(maxLevel, Math.floor(wrongAttempts)) as 1 | 2 | 3;
  const visible = new Set<number>([letterIndexes[0]]);
  if (level >= 2 && letterIndexes.length >= 3) visible.add(letterIndexes.at(-1)!);
  if (level >= 3 && letterIndexes.length >= 3) {
    const middle = letterIndexes[Math.floor((letterIndexes.length - 1) / 2)];
    if (visible.size + 1 < letterIndexes.length) visible.add(middle);
  }
  return {
    level,
    mask: chars.map((character, index) => /\p{L}/u.test(character) ? (visible.has(index) ? character : '_') : character).join(''),
    letterCount: letterIndexes.length,
  };
}

/** @deprecated Kept as a compatibility wrapper for existing callers. */
export function getSpellingFirstHint(word: string): string | undefined {
  const hint = getSpellingHint(word, 1);
  if (!hint) return undefined;
  return `首字母是 ${Array.from(word.normalize('NFKC')).find(character => /\p{L}/u.test(character))}，单词共 ${hint.letterCount} 个字母。可以点击上方“听单词”重听发音，再重新输入完整单词。`;
}
