// The small grey "<Label> as of <Day time>" line under a screen's title. The Pane works the text out (the route's
// data-as-of time when the answer was kept from earlier, else the dataset's own time) and the screen places the line.
import { createContext, useContext } from "react";

export const AsOfContext = createContext<string | null>(null);

export function AsOfLine() {
  const text = useContext(AsOfContext);
  return text ? (
    <p className="k-note k-asof" data-testid="asof">
      {text}
    </p>
  ) : null;
}
