// The Stock page: one stock, chosen by `?s=SYMBOL`, full screen. It is the phone's view only; a wider screen is sent to the
// Watchlist tab by the route (meta.ts), which selects the stock in its pane (or says it is not in the list). Its sections read the API; see StockDetail.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { Pane } from "../../areas";
import { useT } from "../../words";
import type { DetailSlot } from "../_kit/ListPage";
import { StockDetail } from "./StockDetail";
import "./stock.css";
import { meta } from "./meta";

const symbolFromUrl = () => new URLSearchParams(window.location.search).get("s")?.trim() ?? "";

/** The pane beside a list page (Today, Watchlist, Ideas): the stock's sections, from the API. The list kit is given this, never imports it. */
export const stockDetail: DetailSlot = {
  of: (st) => <StockDetail symbol={st.symbol} />,
  bySymbol: (symbol) => <StockDetail key={symbol} symbol={symbol} />,
};

export function StockPane() {
  const t = useT();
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
