// The one page header of every tab: what the page is (a small label over the headline) on the left, how fresh it is (small grey lines) and the
// page's own buttons on the right, then an optional row of banners. It sits above the page's content, full width, with a line under it, so it
// never runs into a list. On a phone the right side drops under the headline.
import type { ReactNode } from "react";

export function PageHead({
  eyebrow,
  title,
  notes,
  actions,
  children,
}: {
  /** The small uppercase label over the headline: the tab's name or the day. */
  eyebrow?: ReactNode;
  /** The headline: the page's one answer ("Sell X and 2 more") or its question. */
  title: ReactNode;
  /** Small grey lines on the right: as-of times, counts. */
  notes?: ReactNode;
  /** The page's own buttons (Print). */
  actions?: ReactNode;
  /** Banners under the headline (calls are old, what changed). */
  children?: ReactNode;
}) {
  return (
    <header className="ph" data-testid="page-head">
      <div className="ph-main">
        {eyebrow ? <p className="ph-eyebrow">{eyebrow}</p> : null}
        <h1 className="ph-title">{title}</h1>
      </div>
      {notes || actions ? (
        <div className="ph-side">
          {notes ? <div className="ph-notes">{notes}</div> : null}
          {actions ? <div className="ph-acts">{actions}</div> : null}
        </div>
      ) : null}
      {children ? <div className="ph-extra">{children}</div> : null}
    </header>
  );
}
