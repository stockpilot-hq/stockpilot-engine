// Discovery by folder: a new area drops its folders in and touches no shared file.
import type { FunctionComponent } from "react";

export type Pane = {
  id: string;
  path: string;
  /** Words key in the area's words file for the rail label. */
  titleKey: string;
  /** Runs before the route's code loads or renders; throws a redirect to send the visit elsewhere. */
  beforeLoad?: () => void;
  Component: FunctionComponent;
};

export type Words = Record<string, string>;
export type Lang = "en" | "bn";

/** What the shell needs about a pane before its code is loaded. */
export type PaneMeta = Omit<Pane, "Component">;

/** Every `web/src/panes/<area>/meta.ts` exports `meta`; the pane's code (`index.tsx`, default export a Pane) loads on first
 * visit, as its own chunk. `lazy` wraps the loader (React.lazy in the app). */
export function lazyPanes(
  metas: Record<string, { meta: PaneMeta }>,
  loaders: Record<string, () => Promise<{ default: Pane }>>,
  lazy: (load: () => Promise<{ default: FunctionComponent }>) => FunctionComponent,
): Pane[] {
  return Object.entries(metas)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([file, m]) => {
      const load = loaders[file.replace(/meta\.ts$/, "index.tsx")];
      return load
        ? [
            {
              ...m.meta,
              Component: lazy(() => load().then((p) => ({ default: p.default.Component }))),
            },
          ]
        : [];
    });
}

/** Every `web/src/words/<area>.<lang>.json` is a flat key->text map; keys are namespaced by area. */
export function discoverWords(modules: Record<string, { default: Words }>, lang: Lang): Words {
  const out: Words = {};
  for (const [file, m] of Object.entries(modules)) {
    const name = file.split("/").pop() ?? "";
    if (!name.endsWith(`.${lang}.json`)) continue;
    const area = name.slice(0, -`.${lang}.json`.length);
    for (const [k, v] of Object.entries(m.default)) out[`${area}.${k}`] = v;
  }
  return out;
}
