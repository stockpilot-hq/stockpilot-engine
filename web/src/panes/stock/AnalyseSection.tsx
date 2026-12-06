// The Analyse button: the model's read of this stock on demand.
import { Bannered } from "../../panekit";
import { useWords } from "../../words";
import { Analyse } from "../_kit/Analyse";
import { Sec } from "../_kit/ui";

export function AnalyseSection({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Bannered screen="stock" section="analyse" quiet>
      <Sec icon="call" title={t("v3.analyseH")}>
        <Analyse symbol={symbol} />
      </Sec>
    </Bannered>
  );
}
