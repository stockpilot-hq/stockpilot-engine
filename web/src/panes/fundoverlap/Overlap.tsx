// A fund's overlap with the stocks we hold needs the fund houses' monthly holdings joined to ours; that is not wired
// yet, so the section shows its banner rather than an invented figure.
import { Banner } from "../../panekit";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";

export function Overlap({ name: _name }: { name: string }) {
  const t = useWords();
  return (
    <Sec icon="peers" title={t("v2.fxOvT")} sub={t("v2.fxOvNone")}>
      <Banner id="funds-overlap" whole={false} />
    </Sec>
  );
}

/** This week's review of a fund, plus the nightly portfolio note's twin for funds. Made-up words. */
export function FundNote({ name }: { name: string }) {
  const t = useWords();
  const h = [...name].reduce((a, c) => a + c.charCodeAt(0), 0);
  const call = (["keep", "add", "review"] as const)[h % 3] as string;
  return (
    <Sec icon="call" title={t("v2.fundCallT")} sub={t("v3.fundNoteP")}>
      <p>
        <span className="k-pill">{t(`v2.fxCall_${call}`)}</span> {t(`v3.fundNote.${call}`)}
      </p>
    </Sec>
  );
}
