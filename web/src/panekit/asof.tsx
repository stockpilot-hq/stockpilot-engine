// The small grey "<Label> as of <Day time>" line under a screen's title. The Pane works the text out (the route's
// data-as-of time when the answer was kept from earlier, else the dataset's own time) and the screen places the line.
import { createContext, useContext } from "react";

export const AsOfContext = createContext<string | null>(null);

/** `floating`: the line sits in the gap above the screen's content and takes no height (a screen with no title row of its own). */
export function AsOfLine({ floating = false }: { floating?: boolean }) {
  const text = useContext(AsOfContext);
  return text ? (
    <p className={floating ? "k-note k-asof k-asof-float" : "k-note k-asof"} data-testid="asof">
      {text}
    </p>
  ) : null;
}
