# Overview — Interface

Source: http://127.0.0.1:4310

To create a video from this capture, use the `product-launch-video` skill.

## What's in This Capture

| File | Contents |
|------|----------|
| `screenshots/contact-sheet.jpg` | **View this first.** All scroll screenshots in labeled grid — see the entire page at a glance |
| `screenshots/scroll-*.png` | Individual viewport screenshots if you need detail on a specific section. |
| `extracted/tokens.json` | Design tokens: 20 colors, 3 fonts, 6 headings, 4 CTAs |
| `extracted/design-styles.json` | Computed styles from live DOM: typography hierarchy, button/card/nav styles, spacing scale, border-radius, box shadows. Primary data source for DESIGN.md. |
| `extracted/asset-descriptions.md` | One-line description of every downloaded asset. Read this for asset selection — only open individual files for safe-zone checking. |
| `extracted/visible-text.txt` | Page text in DOM order, prefixed with HTML tag (`[h1]`, `[p]`, `[a]`). Use as context — rephrase freely. |
| `assets/contact-sheet.jpg` | All downloaded images in one labeled grid. |
| `assets/` | Individual downloaded images, SVGs, and font files. |

## Brand Summary

- **Colors**: #203047 (accent), #FFFFFF (bg-light), #315BEB (accent), #F3F6FB (bg-light), #657287 (neutral), #168273 (accent), #EAF6F1 (bg-light), #66758A (neutral), #F5CFD5 (surface-light), #E3E9F2 (bg-light)
- **Fonts**: Inter (400,550,600,700,750,900), Georgia (750), Trebuchet MS (700)
