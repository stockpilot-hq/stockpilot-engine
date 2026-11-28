// Worth following: one list per idea (Top 10, Just missed, has our view, falling, busy today) and the Table screener.
// It is not wired to /api/lists yet: until it is, the page says so and shows no stocks. The screen sits behind its
// banner (Admin, Screens), which is on by default.
import type { Pane } from "../../areas";
import { useWords } from "../../words";
import { ListPage } from "../_kit/ListPage";

function Worth() {
  const t = useWords();
  return (
    <ListPage
      live
      eyebrow={t("v2.follow")}
      title={t("v2.follow")}
      sub=""
      rows={[]}
      chips={[{ id: "all", label: t("v2.all"), test: () => true }]}
      groupOf={() => ({ id: "watch", label: t("v3.watchOut"), cls: "r-watch" })}
      groupOrder={["watch"]}
      tableCols={["sector"]}
      empty={t("v2.noneHere")}
    />
  );
}
const pane: Pane = { id: "worth", path: "/worth", titleKey: "shell.nav.worth", Component: Worth };
export default pane;
