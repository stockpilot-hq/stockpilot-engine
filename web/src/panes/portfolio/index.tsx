// Portfolio: the value and gain, this month's money and the sector split, then one holdings table. Every figure is
// read from the API; a card with no data behind it (tax-free room, RSUs, coming up) is left out until it has some.
import type { Pane } from "../../areas";
import { Toast } from "../_kit/Toast";
import { Holdings } from "./Holdings";
import { Upload } from "./Upload";
import "./portfolio.css";

function PortfolioScreen() {
  return (
    <section className="pf">
      <Holdings />
      <Upload />
      <Toast />
    </section>
  );
}
const pane: Pane = {
  id: "portfolio",
  path: "/portfolio",
  titleKey: "shell.nav.portfolio",
  Component: PortfolioScreen,
};
export default pane;
