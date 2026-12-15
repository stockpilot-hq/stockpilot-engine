// One mark as a plain sentence, in the person's language: "The call moved from Hold to Buy."
import { type MarkChange, shownCall } from "@stockpilot/contract";
import { fill } from "../../panekit";
import { useWords } from "../../words";

/** `held`: the owner holds the stock, so a Hold call reads "Hold" (else "No action"). */
export function MarkLine({ mark, held = false }: { mark: MarkChange; held?: boolean }) {
  const t = useWords();
  const word = (v: string | null) => {
    const { chipKey } = shownCall({ verdict: v, held });
    return chipKey ? t(`stock.verdict.${chipKey}`) : t("stock.meter.none");
  };
  const vars =
    mark.kind === "verdict"
      ? { from: word(mark.from), to: word(mark.to) }
      : { from: mark.from ?? "", to: mark.to ?? "" };
  return <span data-kind={mark.kind}>{fill(t(`marks.line.${mark.kind}`), vars)}</span>;
}
