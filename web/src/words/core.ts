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

/** Keys in `area.key` form that no source names. A source naming `area.prefix.` (a dynamic key) covers every key under it. */
export function unusedWords(keys: string[], sources: string[]): string[] {
  const refs = new Set<string>();
  for (const s of sources)
    for (const m of s.matchAll(/["'`]([A-Za-z_][A-Za-z0-9_]*\.[A-Za-z0-9_.]*)/g))
      refs.add(m[1] ?? "");
  const prefixes = [...refs].filter((r) => r.endsWith("."));
  return keys.filter((k) => !refs.has(k) && !prefixes.some((p) => k.startsWith(p)));
}
