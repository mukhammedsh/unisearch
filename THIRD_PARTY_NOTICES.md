# Third Party Notices

This project uses or references the following third-party icon, font, and brand assets.

## 1. Heroicons

- Name: Heroicons
- Author / Publisher: Tailwind Labs
- Project: https://heroicons.com/
- Source repository: https://github.com/tailwindlabs/heroicons
- License: MIT
- License text: [Heroicons MIT license](backend/data/university_assets/HEROICONS-LICENSE.txt)
- How this project uses it:
  - UI action icons and state icons rendered via `frontend/javascript/icons.js`
  - Source SVG data is synced from the official `@heroicons/react` `24/outline` package
  - Used across navigation, filters, tabs, badges, toasts, and other interface controls
- Integration note:
  - Icons are embedded as inline SVG generated from the upstream Heroicons package and styled through `currentColor`
  - The project uses a unified `24/outline`-style visual language for UI icons

## 2. flag-icons

- Name: flag-icons
- Author / Publisher: Panayiotis Lipiridis (Lipis)
- Project site: https://flagicons.lipis.dev/
- Source repository: https://github.com/lipis/flag-icons
- License: MIT
- License text: [flag-icons MIT license](frontend/images/flags/LICENSE.txt)
- How this project uses it:
  - Country flag SVG assets stored under `frontend/images/flags`
  - Rendered through `frontend/javascript/utils/format.js` in `getFlagImg()`
- Integration note:
  - These assets are kept as a separate country-flag set and are not part of the main UI icon system
  - The local SVG files use the `flag-icons-*` identifier pattern that matches the upstream `flag-icons` project and retain the upstream MIT license text alongside the bundled flags

## 3. GitHub and Telegram Contact Marks (Simple Icons)

- SVG source: Simple Icons (https://github.com/simple-icons/simple-icons), SVG files distributed under CC0-1.0
- Assets location:
  - `frontend/images/contact/github.svg`
  - `frontend/images/contact/telegram.svg`
- Rights & Trademark note:
  - Simple Icons' CC0-1.0 dedication applies only to the SVG file artwork and does **not** grant rights to the underlying brand trademarks.
  - The GitHub logomark / Invertocat is a trademark of GitHub, Inc. (brand guidelines: https://github.com/logos and https://brand.github.com/foundations/logo).
  - The Telegram logo is a trademark of Telegram Messenger Inc.
  - Both marks are governed by their owners' trademark and brand usage rules and are excluded from the repository's MIT License.
- How this project uses them:
  - Rendered as monochrome CSS mask icons (`currentColor`) next to the repository link (GitHub) and `@unisearch_kz` channel link (Telegram) in the Contact section of `frontend/about.html` (`frontend/css/about.css`)
  - The shared footer links to the GitHub repository with the text label "GitHub" without displaying the logomark
- Integration note:
  - Both icons are used solely for nominative identification of UniSearch's own GitHub repository and Telegram channel, remain visually secondary to the UniSearch brand, preserve original proportions, and do not imply endorsement or affiliation

## 4. University Trademarks, Logos, and Campus Imagery

- Subject: University names, official emblems, logos, and campus photographs
- Assets location:
  - `backend/data/university_assets/thumbnails/` (and `thumbnails-medium/`, `thumbnails-small/`)
- Rights & Ownership:
  - University names, logos, crests, and emblems are registered or unregistered trademarks and intellectual property of their respective academic institutions.
  - Campus photographs are the intellectual property of their respective photographers, copyright holders, or academic institutions.
  - The root MIT License of this project does **NOT** apply to any third-party university trademarks, logos, or campus photographs.
- Use in UniSearch:
  - The catalog identifies each institution by its name and campus photographs. UniSearch does not display university logos.
  - Campus photographs are freely licensed files from Wikimedia Commons (CC0, public domain, CC BY or CC BY-SA), cropped and resized. Each photograph's author, license and Commons file page are listed in `backend/data/university_assets/credits.json` and shown as a credit on university covers and comparison headers; see `backend/data/university_assets/README.md`. Cropped and resized derivative images created from CC BY-SA files remain distributed under the same respective CC BY-SA license.
  - Use of these assets does not imply any official affiliation with, endorsement by, or sponsorship from the respective academic institutions.
- Notice & Takedown Policy:
  - If you are an authorized university representative, a photographer, or a copyright holder of any media asset and wish to request attribution credit, correction, or removal, please contact us at **unisearch.sup@gmail.com** or open a GitHub Issue.
  - We review each request and reply by email. A disputed asset is removed while the request is reviewed.

## 5. Inter

- Name: Inter
- Author / Publisher: The Inter Project Authors (Rasmus Andersson)
- Project: https://rsms.me/inter/
- Source repository: https://github.com/rsms/inter
- Distributed through: the `@fontsource-variable/inter` npm package, version 5.3.0
- License: SIL Open Font License 1.1 (OFL-1.1)
- License text: `frontend/fonts/inter/OFL.txt`
- How this project uses it:
  - Self-hosted variable font files stored under `frontend/fonts/inter/` (latin, latin-ext, cyrillic, cyrillic-ext subsets)
  - Declared with `@font-face` in `frontend/css/shared/01-foundation.css` and used through `--font-sans` and `--font-display`
- Integration note:
  - The font files are served unmodified, so the OFL license text and copyright notice must stay next to them
  - The OFL permits use and redistribution, including commercial use, but the font may not be sold on its own

## 6. Leaflet and Leaflet.markercluster

- Leaflet 1.9.4: https://github.com/Leaflet/Leaflet, BSD 2-Clause License, copyright Volodymyr Agafonkin and CloudMade
- Leaflet.markercluster 1.4.1: https://github.com/Leaflet/Leaflet.markercluster, MIT License
- How this project uses them:
  - The catalog map loads both libraries from unpkg with Subresource Integrity hashes in `frontend/javascript/pages/universities.js`
  - The distributed files keep their upstream license headers; the projects are not copied into this repository

## 7. OpenStreetMap map data and tiles

- Data: © OpenStreetMap contributors, Open Database License (ODbL): https://www.openstreetmap.org/copyright
- Tiles: the standard tile layer from `tile.openstreetmap.org`, used under the OpenStreetMap Foundation Tile Usage Policy: https://operations.osmfoundation.org/policies/tiles/
- How this project uses it:
  - The catalog map shows the tiles with a visible "© OpenStreetMap contributors" attribution that links to the copyright page
  - Heavy or bulk tile use, prefetching, and offline tile download are not permitted by the tile policy; move to another tile provider if traffic grows

## 8. QS World University Rankings

- Publisher: QS Quacquarelli Symonds Ltd.
- Terms: https://www.topuniversities.com/terms-conditions
- Permission relied on: the terms allow reproducing, distributing and displaying QS World University Rankings data as displayed on topuniversities.com, provided that the original source attribution, the copyright notice and the phrase "With permission from QS Quacquarelli Symonds" appear alongside it, with hyperlinks retained. The data may not be reconfigured.
- How this project uses it:
  - `backend/data/universities.json` stores each university's published QS World University Rankings 2026 position (`rank`, `rank_meta`) unchanged; universities QS does not publish carry no position
  - The catalog, university and comparison pages show the position and name QS as the source, and their footer carries the notice "Source: QS Quacquarelli Symonds (www.qs.com). With permission from QS Quacquarelli Symonds. Copyright © QS Quacquarelli Symonds Ltd." with a link to www.qs.com
- Limits:
  - The permission covers this non-commercial use. Any commercial use of the rankings (advertising, paid features, selling data) needs written permission from QS via content@qs.com
  - Only the published position is shown; QS indicator scores and full ranking tables are not copied

## 9. Bootstrap Icons and Mona Sans (UniSearch Logos)

- Brand icon mark: Bootstrap Icons (`mortarboard-fill`)
  - Author / Publisher: The Bootstrap Authors
  - Project site: https://icons.getbootstrap.com/
  - Source repository: https://github.com/twbs/icons
  - License: MIT
  - License text: [Bootstrap Icons MIT license](frontend/images/BOOTSTRAP-ICONS-LICENSE.txt)
- Brand wordmark outlines: Mona Sans (`Expanded Black`)
  - Author / Publisher: The Mona Sans Project Authors (GitHub / Degarism)
  - Source repository: https://github.com/github/mona-sans
  - License: SIL Open Font License 1.1 (OFL-1.1)
  - License text: [Mona Sans SIL OFL 1.1 license](frontend/images/MONA-SANS-OFL.txt)
- How this project uses them:
  - Combined into the vector brand logos (`frontend/images/darklogo.svg`, `frontend/images/whitelogo.svg`, `frontend/images/minilogo.svg`) and the rendered social preview (`frontend/images/unisearch-preview.png`)
  - Only static vector paths for the logo letterforms (`UNI SEARCH` / `US`) are embedded; no Mona Sans font binaries are distributed in the repository

## 10. ExchangeRate-API

- Provider: ExchangeRate-API (Open Access endpoint: `https://open.er-api.com/v6/latest/USD`)
- Website & Terms: https://www.exchangerate-api.com/docs/free
- Attribution requirement:
  - Free Open Access usage requires a visible attribution link to `https://www.exchangerate-api.com`
- How this project uses it:
  - The backend fetches public USD exchange rates and returns an attribution string in `backend/app/routers/currency.py`; user profile data is never sent
  - The currency settings dialog in `frontend/javascript/components.js` displays "Rates provided by ExchangeRate-API" with a direct link to `https://www.exchangerate-api.com`

## 11. intfloat/multilingual-e5-base

- Name: multilingual-e5-base
- Author / Publisher: Microsoft / UniLM (`intfloat`)
- Model card: https://huggingface.co/intfloat/multilingual-e5-base
- License: MIT
- How this project uses it:
  - Optional dense multilingual embedding model used by `backend/app/services/ml_scoring.py` to match applicant interest descriptions against university programs
  - Model weights are not committed to this repository; they are downloaded from Hugging Face at Docker image build or runtime when ML semantic scoring is enabled

## Summary

- Main UI icon pack: Heroicons (MIT; legal banner preserved in minified frontend bundles)
- Brand logo assets: Bootstrap Icons `mortarboard-fill` (MIT) and Mona Sans vector outlines (SIL OFL 1.1)
- UI typeface: Inter (SIL OFL 1.1)
- Country flags: flag-icons (MIT)
- Map libraries: Leaflet (BSD 2-Clause) and Leaflet.markercluster (MIT)
- Map data and tiles: OpenStreetMap (ODbL, attribution required; Tile Usage Policy)
- Currency rates: ExchangeRate-API Open Access (link attribution shown in currency settings)
- Optional ML semantic model: `intfloat/multilingual-e5-base` (MIT, fetched from Hugging Face, not bundled in repo)
- Global ranks: QS World University Rankings, shown with QS's required source notice; commercial use needs QS's written permission
- Contact brand marks (GitHub, Telegram): SVG files sourced from Simple Icons (CC0-1.0); underlying marks remain trademarks of GitHub, Inc. and Telegram Messenger Inc., used only next to UniSearch's own contact links on the About page (footer uses a text link for GitHub)
- University media: UniSearch identifies institutions by name and credited campus photographs; their logos, crests, and emblems are not displayed. Campus photographs remain the property of their respective rights holders, are excluded from the MIT License, and are reused under the listed Wikimedia Commons licenses (with CC BY-SA derivatives remaining under CC BY-SA) with attribution and a Notice & Takedown procedure.
