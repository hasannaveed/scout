# Review application design

Interface is a local workbench for developers answering one question: did a user complete the reviewed goal, and what evidence supports the result?

Palette: ink #203047, slate #66758a, canvas #f3f6fb, white #ffffff, cobalt #315beb, teal #168273. Functional failures use #be4255.
Typography: restrained Trebuchet MS display headings, system sans-serif body, monospace for IDs and timing. No external font requests.
Layout: persistent 224px navigation, compact project header, generous content column; evidence detail splits a large screenshot/video stage from a scrollable chronological rail. Mobile navigation becomes horizontal and the evidence panels stack.
Signature: a segmented outcome strip shows every actual attempt in order, with links to its evidence. No invented metrics or seeded results.

The initial dashboard concept overemphasized aggregate pass rates. Revised: separate harness checks from independent agent attempts, put the most recent execution and unresolved findings first, and show empty states with direct actions. Catalog approval is a distinct action after displaying both the public goal and private verification contract.
