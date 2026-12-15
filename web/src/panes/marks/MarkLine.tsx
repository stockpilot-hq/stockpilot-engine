// One mark as a plain sentence, in the person's language: "The call moved from Hold to Buy."
import { type MarkChange, shownCall } from "@stockpilot/contract";
import { useT } from "../../words";

/** `held`: the owner holds the stock, so a Hold call reads "Hold" (else "No action"). */
export function MarkLine({ mark, held = false }: { mark: MarkChange; held?: boolean }) {
  const t = useT();
  const word = (v: string | null) => {
    const { chipKey } = shownCall({ verdict: v, held });
    return chipKey ? t(`stock.verdict.${chipKey}`) : t("stock.meter.none");
  };
  const from = mark.from ?? "";
  const to = mark.to ?? "";
  const line = {
    verdict: () => t("marks.line.verdict", { from: word(mark.from), to: word(mark.to) }),
    chance: () => t("marks.line.chance", { from, to }),
    result: () => t("marks.line.result", { to }),
    announcement: () => t("marks.line.announcement", { to }),
    news: () => t("marks.line.news", { to }),
  }[mark.kind];
  return <span data-kind={mark.kind}>{line()}</span>;
}
