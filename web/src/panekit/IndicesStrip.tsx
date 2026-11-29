// The data pattern on its smallest pane: one typed route, the freshness chip, and the four states.
// Market and news mounts this (or replaces it); it is also the copy-from example in panes/README.md.
import { type IndicesResponse, screenRoutes } from "@stockpilot/contract";
import { useWords } from "../words";
import { Pane } from "./Pane";

export function IndicesStrip() {
  const t = useWords();
  return (
    <Pane<IndicesResponse>
      id="indices"
      title={t("panes.indices.title")}
      route={screenRoutes.indices}
      updatedAt={(d) => d.as_of}
      windowHours={72}
      isEmpty={(d) => d.indices.length === 0}
    >
      {(d) => (
        <ul className="indices">
          {d.indices.map((i) => (
            <li key={i.id}>
              <b>{i.name}</b>{" "}
              {i.close === null ? t("panes.indices.none") : i.close.toLocaleString("en-IN")}{" "}
              {i.change_pct === null ? (
                <span className="k-note">{t("panes.indices.noChange")}</span>
              ) : (
                <span>
                  {t(
                    i.change_pct > 0
                      ? "panes.indices.up"
                      : i.change_pct < 0
                        ? "panes.indices.down"
                        : "panes.indices.flat",
                  ).replace("{pct}", String(Math.abs(i.change_pct)))}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Pane>
  );
}
