// The pane kit's one interface is `panekit/index.ts`. A file outside the kit that names any other file of it (static, type or dynamic import)
// is a deep import; the kit's own files are not checked.
const KIT_FILE =
  /(?:from\s*|import\s*\(\s*|import\s+)["'][^"']*\bpanekit\/(?!index["'])[^"']+["']/g;

export const deepKitImports = (files: { path: string; text: string }[]) =>
  files
    .filter((f) => !f.path.startsWith("panekit/") && f.text.match(KIT_FILE) !== null)
    .map(({ path }) => ({ path }));
