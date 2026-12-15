// The pane kit's one interface is `panekit/index.ts`. A file outside the kit that names any other file of it (static, type or dynamic import)
// is a deep import; the kit's own files are not checked.
const KIT_FILE =
  /(?:from\s*|import\s*\(\s*|import\s+)["'][^"']*\bpanekit\/(?!index["'])[^"']+["']/g;

export const deepKitImports = (files: { path: string; text: string }[]) =>
  files
    .filter((f) => !f.path.startsWith("panekit/") && f.text.match(KIT_FILE) !== null)
    .map(({ path }) => ({ path }));

// The kit (`panekit/` and `panes/_kit/`) is below the panes: a kit file that imports a pane folder would close a cycle, because every
// pane imports the kit. A page that needs a pane's content is given it as a slot.
const SPECIFIER = /(?:from\s*|import\s*\(\s*|import\s+)["']([^"']+)["']/g;
const isKit = (path: string) => path.startsWith("panekit/") || path.startsWith("panes/_kit/");

const resolve = (from: string, spec: string) => {
  const out = from.split("/").slice(0, -1);
  for (const part of spec.split("/")) {
    if (part === "..") out.pop();
    else if (part !== ".") out.push(part);
  }
  return out.join("/");
};

export const kitImportsPane = (files: { path: string; text: string }[]) =>
  files
    .filter((f) => isKit(f.path) && !/\.test\.tsx?$/.test(f.path))
    .flatMap((f) =>
      [...f.text.matchAll(SPECIFIER)]
        .map((m) => m[1] ?? "")
        .filter((spec) => spec.startsWith("."))
        .map((spec) => ({ path: f.path, imports: resolve(f.path, spec) }))
        .filter(({ imports }) => /^panes\/(?!_kit(?:\/|$))[^/]+/.test(imports)),
    );
