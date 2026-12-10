# Design

Mode: **Operate**. Scanability, consistency and density outrank expression. The brand lives in precise details. Compact density in the style of Seline Analytics; v8/v9 look kept: graphite surfaces, azure primary, calm.

## Tokens
Light and dark both ship; dark follows the system, a toggle in Settings overrides. All colours are tokens; no raw hex in components.

| Role | Light | Dark |
|---|---|---|
| bg | #F2F4F8 | #090C11 |
| surface | #FFFFFF | #10141B |
| container 1/2/3 | #F7F9FC / #EBEFF5 / #DEE4EE | #13181F / #192029 / #232B37 |
| text / text-2 | #0B1220 / #3B4556 | #EEF2F8 / #A9B4C6 |
| line / line-2 | #C7CFDC / #E3E8EF | #323C4C / #1F2733 |
| primary | #0B57D0 | #8AB4FF |
| selected row | primary 11% over surface | primary 14% over surface |
| gain / loss / warn | #0A7A3D / #C42525 / #8F5600 | #3DD68C / #FF6B6B / #FFB547 |
| hold / watch | #3B4556 / #0B57D0 | #C7D0DE / #8AB4FF |

Verdict words are the engine's call words, in English in both languages (market terms the owners use): **Sell** = loss, **Trim** and **Weak** = warn (each its own word; Weak never prints as Trim), **Buy** / **Add** = gain, **Watch** = watch. The engine's Hold reads **Hold** on a stock we hold and **No action** on one we only watch or that is an idea (`verdictKey(verdict, held)`; words `stock.verdict.keep` and `stock.verdict.keep.held`). Funds use the fund call words: Keep, Add, Stop adding, Switch, Review. Always the word beside the colour.

Change mark: amber (`--mark`) means one thing only, "changed since you last looked": a small dot before the name, one soft glow when it first shows, the change as numbers (`Hold→Sell`, `44→34%`). No thick yellow edges or bands.

## Type
Google Sans Flex, falling back to Noto Sans Bengali then system-ui. Body 14 px / 20 px; table cells 13 px; numbers tabular and right-aligned; page title 22 px; section title 15 px semibold; small note 12 px. Minimum text 12 px on desktop, 13 px on phone. Fonts are served with the app (`src/theme/fonts.css`, `font-display: swap`, Latin and Bengali subsets only).

## Space and shape
4-px grid. Card padding 16 px. Sections and tools-tab cards keep 12 px gaps so more fits on one screen. List row 44 px tall (touch-safe). Radius 12 px cards, 8 px controls, 999 px chips. One-pixel lines, shadow only for the open search menu.

## Layout
- Left rail 240 px (collapses to icons at 1100, to a bottom bar of five at 760). Top bar 64 px with search (`/`), language and theme.
- **Page head** (`shell/PageHead.tsx`) on every tab: a small label and the headline on the left, as-of lines and the page's buttons (Print) on the right, banners under it, a line below. It sits above the page's content, never inside the list. On a phone the right side drops under the headline.
- **Rail order:** Watchlist, Ideas, Market & News, Holdings (the `today` pane, same screen as before), then the tools. `/` opens Watchlist.
- **List-and-pane** on Watchlist, Ideas, Market and news and Holdings: the list is `clamp(340px, 34%, 460px)` (one variable, `--lp-split`), the pane takes the rest, both start level under the page head. The list column holds the filter chips (a chip with nothing behind it is hidden), sort and List / Table, compact colour-coded rows, foldable group headers (Sell, Trim, Weak, Buy, No action). The pane is dense (chart, key numbers, then Our view, Results, News, Promoters and Filings flowing down two columns, one under 640 px), the first row is pre-selected so the pane is never empty, the pane never changes size, one URL per stock so Back works, arrow keys step the list, "Open full page" for the long view. On phone: list, then the full page.
- **Market and news**: the market card in the page head; opened it never scrolls: the four headline indices each with a 30-day chart, the six other indices that moved most, flows, five movers each way and the three strongest and weakest sectors. Then one card per stock that has a story, up to three headlines each with source, time and a good / bad / mixed tag ("+N more" past three); stocks with no story are one count line ("N of your stocks have no news today"), so India and World news follow the cards. Today / Archive and Strongest first / Latest sit above the cards.
- **Ideas** show the first 30 candidates left after the owner's holdings are taken out of the 60 the rank Job ships.
- **Feedback**: the ask box, then All / Archived tabs. The owner sees Archive (or Restore) and Delete on each ask; Delete asks "Delete this ask for good?" inline first. The father sees no buttons.
- Tools-tabs (Feedback, What changed, Admin) are workbenches of cards on a 12-column grid, reused card vocabulary. Admin is a console: at a glance, cards (running jobs, a grid of job cards, failed ones first and the newest failure first; asks are on Feedback, not here), never tables; a Details part holds the filterable lists. The same glance is the morning email. There is no Settings screen: the monthly budget and target mix live on Portfolio; language, theme and text size in the top bar.

## Components
Row, chip, verdict badge, stat tile (number, plain sentence), chart card (height `clamp(240px, 42cqi, 360px)` of the pane's width; the forecast takes at most 15% of the width and its likely line and inner band always fit the price scale; range buttons 1M 6M 1Y 5Y, toggles for averages, volume, levels), range bar, freshness bar, change dot, EN tag (marks an untranslated sentence), empty state (a value we never collect is not drawn at all; a value we collect that is empty today gets one short honest line, such as "No figure for this stock yet: …"). Android "desktop site" mode must not enlarge text (`text-size-adjust: 100%`).

## Motion
Motion that never shifts layout. Allowed: colour and opacity fades; entrance fade with a rise of at most 6 px (transform), staggered up to 40 ms per item; numbers counting up; bars filling (scaleX); chart lines drawing in; running-job bars moving; a one-time amber glow on a changed row; hover lift of 1 to 2 px with a soft shadow on clickable cards. 150 to 400 ms ease-out, nothing loops except work in progress. No spring on lists. Cumulative layout shift rules below still hold. Reduced motion removes all.

## Stability rules (testable)
- Cumulative layout shift at most 0.02 on every page at 1440, 1100 and 400.
- Every chart, image and card has reserved width and height before data arrives; skeletons match the final size.
- Hover, focus and selection change colour or outline only, never size.
- No area inside the page scrolls on its own, except the list column on list-and-pane screens.
- One scroll direction on phone.

## Bans
Cards inside cards, icon-only buttons without a label, modals and floating sheets for primary data, jargon without a plain sentence, spinners that resize content, truncated numbers.
