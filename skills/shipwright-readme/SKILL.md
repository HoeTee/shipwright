---
name: shipwright-readme
description: "Write a project README from the repo's real files and measurements. Use for: writing or rewriting a project README and its translations. Do not use for: PR descriptions and commit messages, which go to write. Do not look in other repos for references."
---

# shipwright-readme

## When to use

When to use: writing or rewriting a project README, including translations with the same structure. shipwright-flow routes such tasks here. shipwright-write also hands off here when the whole page is a project README.

When not to use: PR descriptions, commit messages, code comments. Those use shipwright-write or shipwright-comments. This skill does not merge.

The rules on this page are complete. Do not open other repos to copy a README. The pre-PR checklist is in checklist (`references/checklist.md`). When the checklist and this page conflict, this page wins.

## Procedure

### Truth

1. Every claim maps to a repo file or a result you measured this time. If it does not, delete it.
2. When the README says a platform is supported, the install must really work. Run it when the environment allows. If it fails, fix it until it works, or delete the support claim.
3. When the repo lacks a file the platform needs, add that file or delete the sentence. Do not invent a manifest.
4. No pending. No placeholders.

### Layout

Top to bottom, in this order only.

1. Header. Centered. Square logo next to the big title. One short tagline. Badges in flat-square.
2. Hero. Wide and short. Key numbers on the image, in a large font. Text on the image vertically centered. Little empty space. Readable on a phone.
3. Workflow. Horizontal cards. If they do not fit on one row, wrap to two; do not cram them into one. Each stage appears once. Loops are drawn as `Review ⇄ Fix`. A short looping GIF is fine, with a static PNG too. When the GIF does not play, the image is still readable.
4. Core table. Three columns: what you are doing, which command or skill, core principle. The table title is in this README's language, e.g. `Core skills`. Do not write `main path`.
5. Anatomy. In one code block. First draw a box for one unit: frontmatter, sections, `references/`, `scripts/`. Then draw this repo's real tree, with counts. Every line maps to a real file. Keep each line narrow so it reads fully on a phone.
6. Quick start. First the single fastest install command. Then one section per other platform, with full steps. No `<details>` anywhere.
7. Evidence section. The English title is `Evidence`. Do not use `Numbers`. Translations use that language's word for evidence.
8. FAQ. A Markdown list. Each item is `- **Question?** answer`. Question and answer in the README's language, on the same item. No heading per question. No folding.
9. Philosophy. At most 3 to 5 themes. Theme names in bold. A few short, colloquial sentences under each, with attitude. Translations are colloquial too. Principles only. No sources, no naming who said it.
10. Comparison. Use a table instead of a vague `Credits`. Each row states what that project does and what this project adds. This project goes in the last row. When a fair comparison is not possible, retitle it `Built on`, one project per line.
11. License in one line. For an MIT repo write `MIT © owner/repo`, with `owner/repo` replaced by this repo's owner and name. When the license file is not MIT, use the name in the file, still one line.
12. No `Repository guide`. No mermaid.

### Evidence

1. Use only this repo's real data. The README holds a few key numbers and one or two hero images. Methods and per-task details go in the linked report.
2. An image has one big number plus one line stating what was measured.
3. Besides the hero images, you may add a chart of the share of runs that delivered tests, and one real before-and-after. Label the latter as one example. Without that data, leave them out.
4. Delete statistics the sample size cannot support. When one honest sentence can say it, do not keep an obscure raw score. Do not use other projects' numbers.

### Images

1. Write images as HTML first, then render to PNG with headless Chromium. When garden-skills' web-design-engineer is installed locally, you may use it for design. If not, write the HTML yourself. Do not treat that skill as a prerequisite.
2. GIFs use ffmpeg. All images use one color scheme.
3. Large text, little empty space. alt text states the numbers in the image. Keep the HTML source next to the image.

### Writing

1. Short, literal sentences. Write per ASD-STE100. Except Philosophy, which is colloquial.
2. Each translation is rewritten in that language, with the same structure and images as the original. Paths, commands, and file names stay English.
3. Delete promotional and filler sentences.

### Deliver

1. One PR per round of feedback. The repo owner merges after CI turns green.
2. The PR description lists what changed, which numbers were used, and which file each number came from. Images are attached as artifacts.
3. After merge, check that images and links render on the page. If something does not open, start another fix round, still one PR.

## Handoff

The README body is finished here. PR descriptions and commit messages go to shipwright-write. Opening the PR goes to shipwright-ship. Merging goes to shipwright-land, with a separate merge grant. After merge, come back to this skill for the render check.

## Stop

Do not open other repos for README references. Do not invent platforms, manifests, or numbers. No pending. Do not merge.
