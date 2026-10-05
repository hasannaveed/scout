# Review application design

Scout is a local workbench for developers answering one question: did a user complete the reviewed goal, and what evidence supports the result?

Visual direction: the supplied July 29 dashboard reference informs the cool palette, generous rounded surfaces, light headings, and restrained accents. Scout retains its own navigation and evidence workflows.
Palette: slate frame #8d99b0, pale gray canvas #e9ecef, white surfaces #ffffff, navy ink #272e40, soft blue selection #e7f0f7, and orange identity #e44b27. Links use a darker blue for contrast; pass, failure, and warning states retain distinct semantic colors. White panels use 24px radii, while related metrics share one surface with thin dividers.
Typography: locally bundled IBM Plex Sans, with regular-weight 40px desktop headings and 32px mobile headings, plus IBM Plex Mono for identifiers and timing. Fonts are served locally with their SIL Open Font License; the interface makes no external font requests.
Layout: a rounded workspace on a slate frame, grouped 220px sticky navigation, an airy project header, and aligned content columns. The overview pairs a task-by-task execution ledger with a review queue and an actual captured screenshot. Repeated findings are grouped by task, kind, and reason, with occurrence counts and a link to the recorded evidence. Evidence detail gives the screenshot/video stage most of the space alongside a chronological activity rail.
Identity: a white three-bar Scout mark on an orange circle, consistent outlined navigation icons, navy pill actions, and softly colored status labels. A subtle shadow gives the latest execution visual priority. No invented metrics or seeded results.

Harness checks remain distinct from independent agent attempts. The overview leads with the latest execution and unresolved findings; empty states offer direct actions. Catalog approval remains a distinct action after displaying both the public goal and private verification contract.

On narrow screens, navigation scrolls horizontally, catalog/history rows become readable stacked records, and evidence panels stack. Visible keyboard focus, current-page semantics, reduced-motion support, and native modal dialogs preserve access across input methods.

Repository analysis uses the same workbench vocabulary: a folder and scope form, source inventory, and a coverage ledger with expandable preconditions/checks and file/line evidence links. Architecture and open questions have separate views. Progress, previous-plan status, omitted source, and the draft handoff stay visible without suggesting that recommendations have already run.
