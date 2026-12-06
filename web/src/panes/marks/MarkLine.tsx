// One mark as a plain sentence, in the person's language: "The call moved from Hold to Buy."
import { callChip, type MarkChange, Verdict } from "@stockpilot/contract";
import { fill } from "../../panekit/freshness";
import { useWords } from "../../words";

export function MarkLine({ mark }: { mark: MarkChange }) {
  const t = useWords();
  const word = (v: string | null) => {
    const parsed = Verdict.safeParse(v);
    const chip = parsed.success ? callChip(parsed.data) : null;
    return chip ? t(`stock.verdict.${chip}`) : t("stock.meter.none");
  };
  const vars =
    mark.kind === "verdict"
      ? { from: word(mark.from), to: word(mark.to) }
      : { from: mark.from ?? "", to: mark.to ?? "" };
  return <span data-kind={mark.kind}>{fill(t(`marks.line.${mark.kind}`), vars)}</span>;
}
