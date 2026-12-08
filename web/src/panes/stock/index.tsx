// The Stock page: one stock, chosen by `?s=SYMBOL`, full screen. It is the phone's view only; a wider screen is sent to the
// Watchlist tab, which selects the stock in its pane (or says it is not in the list). Its sections read the API; see StockDetail.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { Pane } from "../../areas";
import { useWords } from "../../words";
import type { StockView } from "../_kit/types";
import { isPhone } from "../_kit/urlstock";
import { StockDetail } from "./StockDetail";
import "./stock.css";
import { meta } from "./meta";

const symbolFromUrl = () => new URLSearchParams(window.location.search).get("s")?.trim() ?? "";

/** The page body for a row picked on Today, Holdings or Watchlist: the same sections, from the API. */
export function Detail({ st }: { st: StockView; bars?: unknown; onPick?: (id: string) => void }) {
  return <StockDetail symbol={st.symbol} />;
}

export function StockPane() {
  const t = useWords();
  const [symbol, setSymbol] = useState(symbolFromUrl);
  const router = useRouter({ warn: false });
  useEffect(() => {
    const on = () => setSymbol(symbolFromUrl());
    window.addEventListener("popstate", on);
    // A link or the search box moving to another stock changes the address without a popstate.
    const off = router?.subscribe("onResolved", on);
    return () => {
      window.removeEventListener("popstate", on);
      off?.();
    };
  }, [router]);
  // Beside the list a stock is a pane, not a page: send a wider screen into a tab.
  useEffect(() => {
    if (symbol && !isPhone())
      void router?.navigate({ to: "/watchlist", search: { s: symbol } as never, replace: true });
  }, [symbol, router]);
  return (
    <div className="sk-solo">
      {symbol ? (
        <StockDetail key={symbol} symbol={symbol} />
      ) : (
        <section className="pane" data-pane="stock">
          <h2>{t("stock.title")}</h2>
          <p className="pane-state empty" data-testid="stock-none">
            {t("stock.d.none")}
          </p>
        </section>
      )}
    </div>
  );
}

const pane: Pane = { ...meta, Component: StockPane };
export default pane;
