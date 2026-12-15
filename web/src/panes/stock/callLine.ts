// The call in one sentence, as the pane's header and Our view's lead both say it (RULES 19, 22): the model's own summary when it has read the
// stock, else the first sentence of our mechanical call, else that we have no view. One rule, so the two never disagree.
import { type StockEntry, shownCall } from "@stockpilot/contract";

type Lang = "en" | "bn";

/** The sentence, or null while the stock's entry is unknown. `noView` is the plain words for a stock with no call. */
export function callLine(e: StockEntry | undefined, lang: Lang, noView: string): string | null {
  if (!e) return null;
  if (e.call && shownCall({ verdict: e.call.verdict }).hasView) {
    const first = e.call.sentences[0];
    if (first) return first[lang] || first.en;
    return null;
  }
  return noView;
}
