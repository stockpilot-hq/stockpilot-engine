// Hold: the front door's read-only switch (docs/hold.md). `/api/hold` is served by the front door, no database.
// While it is on: a banner on every page and the write buttons (marked `data-write`) are disabled.
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useWords } from "../words";

export type HoldStatus = {
  on: boolean;
  kind: "manual" | "limit" | null;
  until: string | null;
  minutes: number;
};
const OFF: HoldStatus = { on: false, kind: null, until: null, minutes: 0 };

export function useHold(): HoldStatus {
  const q = useQuery({
    queryKey: ["hold"],
    queryFn: async () => {
      const r = await fetch("/api/hold");
      if (!r.ok) throw new Error(`hold ${r.status}`);
      return (await r.json()) as HoldStatus;
    },
    // Poll gently while on so the banner clears itself; a failed read means "no hold", never a blocked page.
    refetchInterval: (query) => (query.state.data?.on ? 30_000 : 120_000),
    retry: false,
  });
  return q.data ?? OFF;
}

const IST_MS = 5.5 * 3600 * 1000;
/** "5:30 am IST" for an ISO instant. */
export function istClock(iso: string): string {
  const d = new Date(Date.parse(iso) + IST_MS);
  const h = d.getUTCHours();
  return `${((h + 11) % 12) + 1}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"} IST`;
}

export function HoldBanner() {
  const t = useWords();
  const hold = useHold();
  useEffect(() => {
    const root = document.documentElement;
    if (!hold.on) return void root.removeAttribute("data-hold");
    root.setAttribute("data-hold", "on");
    // A held write button does nothing, even from the keyboard.
    const stop = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.("[data-write]")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("click", stop, true);
    return () => {
      document.removeEventListener("click", stop, true);
      root.removeAttribute("data-hold");
    };
  }, [hold.on]);
  if (!hold.on || !hold.until) return null;
  const text =
    hold.kind === "limit"
      ? t("shell.hold.limit").replace("{t}", istClock(hold.until))
      : t("shell.hold.manual").replace("{n}", String(hold.minutes));
  return (
    <output className="hold-banner" data-testid="hold-banner">
      {text}
    </output>
  );
}
