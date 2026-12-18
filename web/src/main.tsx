// Shared and generic: never edited to add an area. Panes and words are found by folder.
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  redirect,
} from "@tanstack/react-router";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { discoverWords, lazyPanes, type Pane } from "./areas";
import { makeClient, persistClient } from "./cache/persist";
import { Bannered, installErrorReporting, sendSignedOutToSignIn } from "./panekit";
import { morePane, Shell } from "./shell";
import "./shell/shell.css";
import { registerApp } from "./sw/register";
import "./theme/fonts.css";
import "./theme/tokens.css";
import { applyStored, getLang } from "./theme/theme";
import { WordsProvider } from "./words";

applyStored();
// Each pane's code is its own chunk (web/vite.config.ts), loaded on first visit.
const found = lazyPanes(
  import.meta.glob("./panes/*/meta.ts", { eager: true }),
  import.meta.glob<{ default: Pane }>("./panes/*/index.tsx"),
  lazy,
);
const byId = new Map(found.map((p) => [p.id, p]));
// The rail order of the screens; any other pane found by folder follows, and `/` opens the first.
const RAIL = ["watchlist", "ideas", "market", "today", "admin"];
const panes = [
  ...RAIL.flatMap((id) => byId.get(id) ?? []),
  ...found.filter((p) => !RAIL.includes(p.id)),
  morePane,
];
const wordFiles = import.meta.glob("./words/*.json", { eager: true }) as Record<
  string,
  { default: Record<string, string> }
>;
const queryClient = makeClient();
persistClient(queryClient);
installErrorReporting();
void sendSignedOutToSignIn();
registerApp();
const words = discoverWords(wordFiles, getLang());

const root = createRootRoute({
  component: () => (
    <WordsProvider value={words}>
      <Shell panes={panes} />
    </WordsProvider>
  ),
});
const children = panes.map((p) =>
  createRoute({
    getParentRoute: () => root,
    path: p.path,
    beforeLoad: p.beforeLoad,
    // Every screen sits behind its banner flag (panekit/Banner.tsx).
    component: () => (
      <Bannered screen={p.id}>
        <Suspense fallback={<p className="pane-state loading">…</p>}>
          <p.Component />
        </Suspense>
      </Bannered>
    ),
  }),
);
const home = createRoute({
  getParentRoute: () => root,
  path: "/",
  beforeLoad: () => {
    if (panes[0]) throw redirect({ to: panes[0].path });
  },
});
const router = createRouter({ routeTree: root.addChildren([home, ...children]) });

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
