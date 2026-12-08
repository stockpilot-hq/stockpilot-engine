// The call word a stock shows everywhere: the portfolio rule's word where one acts on it (Trim for size, Sell on a broken stop), else the
// call's own. The rule needs the owner's holdings and the stock list, so they are read only for a stock the owner holds; the Today pane has the
// list in its cache already.
import { ownerLens, shownCall } from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { readScreenKept } from "../../panekit/readScreen";
import { useOwnerData } from "../_kit/ownerData";

type Shown = ReturnType<typeof shownCall>;

/** What the portfolio rules say of `symbol`; undefined until read, and for a stock the owner does not hold (the call's own word stands). */
export function useShownCall(symbol: string): Shown | undefined {
  const qc = useQueryClient();
  const owner = useOwnerData().data;
  const held = owner ? ownerLens(owner).heldQuantity({ symbol, isin: null }) !== null : false;
  const list = useQuery({
    queryKey: ["pane", "screen", "today"],
    queryFn: async () => ({ etag: null, data: await readScreenKept(qc, "today") }),
    enabled: held,
    retry: false,
  }).data?.data.body.sections.stocks?.stocks;
  return owner && list ? shownCall(list, owner, symbol) : undefined;
}
