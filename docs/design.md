# Review application design

Scout is a local workbench for developers answering one question: did a user complete the reviewed goal, and what evidence supports the result?

Palette: graphite #252b28, muted gray #69716c, canvas #fcfcfb, white #ffffff, and restrained forest green #3e624f. Failures use #b34b44. Thin borders and small radii distinguish related evidence without turning every number into a separate card.
Typography: bundled IBM Plex Sans for interface text and IBM Plex Mono for identifiers and timing. Fonts are served locally with their SIL Open Font License; the interface makes no external font requests.
Layout: grouped 232px navigation, compact project header, and aligned content columns. The overview pairs a task-by-task execution ledger with a review queue and an actual captured screenshot. Repeated findings are grouped by task, kind, and reason, with occurrence counts and a link to the recorded evidence. Evidence detail gives the screenshot/video stage most of the space alongside a chronological activity rail.
Identity: a three-bar Scout mark, consistent outlined navigation icons, and compact status labels. Execution evidence provides the visual interest. No invented metrics or seeded results.

Harness checks remain distinct from independent agent attempts. The overview leads with the latest execution and unresolved findings; empty states offer direct actions. Catalog approval remains a distinct action after displaying both the public goal and private verification contract.

On narrow screens, navigation scrolls horizontally, catalog/history rows become readable stacked records, and evidence panels stack. Visible keyboard focus, current-page semantics, reduced-motion support, and native modal dialogs preserve access across input methods.

Repository analysis uses the same workbench vocabulary: a folder and scope form, source inventory, and a coverage ledger with expandable preconditions/checks and file/line evidence links. Architecture and open questions have separate views. Progress, previous-plan status, omitted source, and the draft handoff stay visible without suggesting that recommendations have already run.
