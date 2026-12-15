// Admin's Screens card: one switch per screen. Off puts the screen "under maintenance" (banner.<id>).
import { bannerKey, isBannered, SCREEN_SECTIONS } from "@stockpilot/contract";
import { useMutation } from "@tanstack/react-query";
import { keyOf, useT } from "../../words";
import { notice } from "../_kit/notice";

const SCREENS = [
  "today",
  "portfolio",
  "market",
  "watchlist",
  "stock",
  "ideas",
  "funds",
  "record",
  "feedback",
  "itr",
] as const;

export function Screens({
  flags,
  again,
}: {
  flags: Record<string, boolean> | undefined;
  again: () => void;
}) {
  const t = useT();
  const set = useMutation({
    mutationFn: async (v: { key: string; enabled: boolean }) => {
      const r = await fetch("/api/admin/flags", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(v),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    },
    onSuccess: () => {
      again();
    },
    onError: (e) => notice.say(String((e as Error).message)),
  });
  const toggle = (key: string, label: string, shown: boolean, off: boolean) => (
    <button
      type="button"
      role="switch"
      aria-checked={shown}
      aria-label={label}
      className="ac-sw"
      disabled={!flags || set.isPending || off}
      onClick={() => set.mutate({ key, enabled: shown })}
    >
      <i />
    </button>
  );
  return (
    <section className="ad-screens" data-testid="admin-screens">
      <h2>{t("admin.screens.title")}</h2>
      <p className="k-note">{t("admin.screens.body")}</p>
      <ul>
        {SCREENS.map((id) => {
          const shown = !isBannered(flags ?? {}, id);
          return (
            <li key={id} data-screen={id}>
              <span>{t(`shell.nav.${id}`)}</span>
              {toggle(bannerKey(id), t(`shell.nav.${id}`), shown, false)}
              {(SCREEN_SECTIONS[id] ?? []).length > 0 ? (
                <ul className="ad-sections">
                  {(SCREEN_SECTIONS[id] ?? []).map((sec) => {
                    const on = !isBannered(flags ?? {}, id, sec);
                    const label = `${t(`shell.nav.${id}`)}: ${t(keyOf(`admin.sec.${id}.${sec}`))}`;
                    return (
                      <li key={sec} data-section={`${id}.${sec}`}>
                        <span>{t(keyOf(`admin.sec.${id}.${sec}`))}</span>
                        {toggle(bannerKey(id, sec), label, on, !shown)}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
