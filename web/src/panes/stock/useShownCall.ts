// The call a stock shows everywhere (the Shown call): the portfolio rule's word where one acts on it (Trim for size, Sell on a broken stop),
// else the call's own. The rule needs the owner's holdings and the stock list, so they are read only for a stock the owner holds; the Today
// pane has the list in its cache already.
import {
  ownerLens,
  ruleCalls,
  type ShownCall,
  shownCall,
  type TodayCall,
} from "@stockpilot/contract";
import { useScreen } from "../../panekit";
import { useOwnerData } from "../_kit/ownerData";

/** The Shown call of `symbol` for its own `verdict`, with the rule's why; `held` picks the held variant of a Hold. Until the rule is read it is the call's own word. */
export function useShownCall(
  symbol: string,
  verdict: string | null,
  held = false,
  thin = false,
): ShownCall & { why: TodayCall["why"] | null } {
  const owner = useOwnerData().data;
  const isHeld = owner ? ownerLens(owner).heldQuantity({ symbol, isin: null }) !== null : false;
  const list = useScreen("today", { enabled: isHeld }).data?.body.sections.stocks?.stocks;
  const acted = owner && list ? ruleCalls(list, owner).get(symbol) : undefined;
  return { ...shownCall({ verdict, rule: acted?.rule, held, thin }), why: acted?.why ?? null };
}
