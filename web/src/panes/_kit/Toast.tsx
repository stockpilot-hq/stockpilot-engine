import { useWords } from "../../words";
import { notice, useNotice } from "./notice";

/** The one place a notice shows: what a star, hide or never-show did (with Undo for eight seconds), or that a save failed. */
export function Toast() {
  const t = useWords();
  const shown = useNotice();
  if (!shown) return null;
  const { undo } = shown;
  return (
    <output className="k-toast">
      <span>{shown.text}</span>
      {undo ? (
        <button
          type="button"
          onClick={() => {
            undo();
            notice.clear();
          }}
        >
          {t("_kit.undo")}
        </button>
      ) : null}
    </output>
  );
}
