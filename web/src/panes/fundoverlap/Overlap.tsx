// A fund's overlap with the stocks we hold needs the fund houses' monthly holdings joined to ours; that is not wired
// yet, so the section shows its banner rather than an invented figure.
import { Banner } from "../../panekit";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";

export function Overlap({ name: _name }: { name: string }) {
  const t = useWords();
  return (
    <Sec icon="peers" title={t("fundoverlap.fxOvT")} sub={t("fundoverlap.fxOvNone")}>
      <Banner id="funds-overlap" whole={false} />
    </Sec>
  );
}
