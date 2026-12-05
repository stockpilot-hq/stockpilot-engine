// The word-table rules, pure so a unit test and the build guard share them.
// Every fixed word (a key in an area's English file) must exist in Bengali, and nothing extra may sit in Bengali.
export type WordFiles = Record<string, Record<string, string>>; // "<area>.<lang>" -> key -> text

export function missingBengali(en: Record<string, string>, bn: Record<string, string>): string[] {
  return Object.keys(en).filter((k) => !(bn[k] ?? "").trim());
}

/** Problems across all words files, e.g. `shell.search: no Bengali`. Empty means complete. */
export function wordProblems(files: WordFiles): string[] {
  const out: string[] = [];
  const areas = new Set(Object.keys(files).map((f) => f.replace(/\.(en|bn)$/, "")));
  for (const a of [...areas].sort()) {
    const en = files[`${a}.en`] ?? {};
    const bn = files[`${a}.bn`] ?? {};
    for (const k of missingBengali(en, bn)) out.push(`${a}.${k}: no Bengali`);
    for (const k of Object.keys(bn)) if (!(k in en)) out.push(`${a}.${k}: Bengali without English`);
  }
  return out;
}

/** Throws when any fixed word lacks Bengali. */
export function assertWordsComplete(files: WordFiles): void {
  const p = wordProblems(files);
  if (p.length) throw new Error(`words incomplete:\n${p.join("\n")}`);
}

/** English words (`<area>.<key>`) that no screen source names, either as the whole key or under a built prefix like `console.kind.${k}`. Sorted. */
export function unusedWords(keys: string[], sources: string[]): string[] {
  const text = sources.join("\n");
  const prefixes = new Set<string>();
  for (const m of text.matchAll(
    /["'`]([A-Za-z_][A-Za-z0-9_]*\.[A-Za-z0-9_.]*)(?:\$\{|["'`]\s*\+)/g,
  ))
    prefixes.add(m[1] ?? "");
  return keys
    .filter((k) => !text.includes(k) && ![...prefixes].some((p) => k.startsWith(p)))
    .sort();
}
