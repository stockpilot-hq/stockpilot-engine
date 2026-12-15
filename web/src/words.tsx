import { createContext, useContext } from "react";
import type { Lang, Words } from "./areas";
import { getLang } from "./theme/theme";
import { makeT, type T, v } from "./words/t";

const Ctx = createContext<Words>({});
export const WordsProvider = Ctx.Provider;
/** t("area.key") gives the text, or the key itself so a missing word is visible, never blank. */
export function useWords() {
  const w = useContext(Ctx);
  return (key: string) => w[key] ?? key;
}
export type { Lang, T };
export { v };
/** The typed `t`: `t("today.title")`, `t(key, { day: v.day(d) })`. Formats in the language the words were loaded for. */
export function useT(): T {
  const w = useContext(Ctx);
  return makeT(w, getLang());
}
