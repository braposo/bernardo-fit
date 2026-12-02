# CV achievements first

Before: `master` at 306338e, re-captured at b8b4383 after merging master (byte-identical images). After: `codex/cv-achievements-first`.

Both captures render the same synthetic two-page CV fixture (`tests/fixtures/two-page-cv.mjs`) through the general CV builder, with network requests blocked (system fonts), animations disabled and the fit page's "Show full CV" disclosure open. Each image is cropped to the SingleStore entry.

- `*-cv-*`: the `/cv` page HTML, which is also the PDF source (`renderApplicationCvHtml`).
- `*-fit-*`: the full CV on the fit page and shared report (`renderPublicApplication`).
- Desktop 1280×900 and mobile 390×844, device scale factor 1.
