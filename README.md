# AI 2027 Signal

An independent, evidence-led tracker comparing the **AI 2027** scenario with observed AI progress.

## Editorial model

Every weekly update is a Markdown file in `content/updates/`. Frontmatter contains the machine-readable verdict; the body contains the short editorial explanation. The website never presents the score as a scientific probability: it is an auditable editorial synthesis of cited evidence.

### Add an update

Copy `content/updates/_template.md`, name it `YYYY-MM-DD.md`, fill every field, then run:

```bash
npm run check
npm run build
```

Commit to `main`. GitHub Actions validates, builds, and deploys the site to GitHub Pages.
Evidence URLs must use HTTPS and must not contain embedded credentials.

## Score rubric

- `0–24`: materially behind the scenario
- `25–44`: behind
- `45–59`: mixed / broadly near
- `60–74`: ahead
- `75–100`: materially ahead

Track scores use the same scale. Each claim needs a primary source where possible; secondary reporting is allowed only when the primary artifact is unavailable.

## Source provenance

The build labels each citation by its publisher type, not by whether the claim is true or independent. Publisher classifications use exact hosts in `scripts/source-provenance.mjs`; an unreviewed host remains visibly labeled `Other source`. Add a lookalike-host regression in `scripts/check-build.mjs` whenever a host is classified so a deceptive subdomain cannot inherit the label.

## Local development

```bash
npm run dev
```

No runtime framework or external client dependency is used. The build script turns Markdown frontmatter into static JSON; GitHub Pages serves the result.

The same build also publishes `feed.xml`, a dependency-free Atom feed with one entry per dated assessment. Feed readers discover it through the page metadata.

## Independence

This project is not affiliated with the AI Futures Project or the authors of AI 2027. It summarizes and critiques a public scenario; it does not reproduce the original article.
