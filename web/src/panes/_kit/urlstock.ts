// The stock the address names (`?s=SYMBOL`): search and stock links set it; a list tab selects that stock in its pane.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

export const symbolFromUrl = () =>
  new URLSearchParams(window.location.search).get("s")?.trim().toUpperCase() ?? "";

/** The phone width, where a stock opens full screen (the same break as stock.css). */
export const isPhone = () => window.matchMedia?.("(max-width: 700px)").matches ?? false;

/** The width under which a list screen shows the list or the pane, not both (the shell frame's break). */
export const isNarrow = () => window.matchMedia?.("(max-width: 760px)").matches ?? false;

/** The symbol in the address, kept current when search or a link moves it without a page load. */
export function useUrlStock(): string {
  const [symbol, setSymbol] = useState(symbolFromUrl);
  const router = useRouter({ warn: false });
  useEffect(() => {
    const on = () => setSymbol(symbolFromUrl());
    window.addEventListener("popstate", on);
    const off = router?.subscribe("onResolved", on);
    return () => {
      window.removeEventListener("popstate", on);
      off?.();
    };
  }, [router]);
  return symbol;
}
