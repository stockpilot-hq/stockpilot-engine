// The strip at the top of Today: how many stocks changed since the person last looked, and which. Nothing when nothing is unseen, or
// when no marks have been published yet.
import { useRouter } from "@tanstack/react-router";
import { fill } from "../../panekit/freshness";
import { useWords } from "../../words";
import "./marks.css";
import { useUnseenMarks } from "./useMarks";

const SHOWN = 4;

export function ChangedStrip() {
  const t = useWords();
  const router = useRouter({ warn: false });
  const unseen = useUnseenMarks();
  if (!unseen?.length) return null;
  const names = [...new Set(unseen.map((m) => m.name))];
  return (
    <section className="mk-strip" data-testid="changed-strip">
      <i className="change-mark" role="img" aria-label={t("marks.mark.label")} />
      <p>
        <b>
          {names.length === 1
            ? t("marks.strip.one")
            : fill(t("marks.strip.count"), { n: String(names.length) })}
        </b>
        {names.slice(0, SHOWN).map((n) => (
          <span key={n}>{n}</span>
        ))}
      </p>
      <a
        href="/marks"
        onClick={(e) => {
          if (!router || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey) return;
          e.preventDefault();
          void router.navigate({ to: "/marks" as never });
        }}
      >
        {t("marks.strip.all")}
      </a>
    </section>
  );
}
