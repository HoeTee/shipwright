# Pre-PR checklist

Check every item before opening the PR. If an item cannot be met, change the README or delete that sentence. The rule text is in `../SKILL.md`. When the two conflict, `SKILL.md` wins.

## Truth

- [ ] Every claim maps to a repo file or a result measured this time.
- [ ] Every claimed platform was install-tested, or the sentence was deleted.
- [ ] No invented manifests. Missing files were added, or the matching claims deleted.
- [ ] No pending, no placeholders.

## Layout

- [ ] The order is Header, Hero, Workflow, core table, Anatomy, Quick start, Evidence, FAQ, Philosophy, comparison, license.
- [ ] Header centered. Square logo next to the big title. One tagline. Badges are flat-square.
- [ ] Hero wide and short. Key numbers large. Text vertically centered. Little empty space. Readable on a phone.
- [ ] Workflow is horizontal cards. Two rows if they do not fit. Each stage once. The loop is `Review ⇄ Fix`. If there is a GIF, a static PNG sits next to it.
- [ ] Core table has three columns: what you are doing, command or skill, core principle. Title in the README's language. Not `main path`.
- [ ] Anatomy is in a code block. It has the box for one unit and the real tree with counts. Every line maps to a file. Lines are narrow.
- [ ] Quick start leads with the single fastest install command. Other platforms each have a full section.
- [ ] No `<details>`. No mermaid. No `Repository guide`.
- [ ] The evidence section is not called `Numbers`.
- [ ] FAQ is a `- **Question?** answer` list. Question and answer on the same item. No per-question headings, no folding.
- [ ] Philosophy is 3 to 5 themes. Bold title plus a few colloquial sentences. No sources.
- [ ] In the comparison table this project is the last row. When a fair comparison is not possible, it is `Built on`, one project per line.
- [ ] License in one line. MIT repos write `MIT © owner/repo`, using this repo's names.

## Evidence

- [ ] All numbers come from measurements of this repo. No numbers from other projects.
- [ ] The README has only a few key numbers and one or two hero images. Methods and per-item details are in the linked report.
- [ ] An image has one big number and one line stating what was measured.
- [ ] Optionally one chart of runs that delivered tests, and one before-and-after labeled "one example". Without data, leave them out.
- [ ] Statistics with too small a sample are deleted. Obscure raw scores became one honest sentence, or were deleted.

## Images

- [ ] PNGs are rendered from HTML with headless Chromium. HTML sources sit next to the images.
- [ ] GIFs are made with ffmpeg.
- [ ] All images share one color scheme. Large text, little empty space. alt text states the numbers in the image.

## Writing

- [ ] Except Philosophy, sentences are short and literal.
- [ ] Each translation is written in that language. Same structure and images as the original. Paths, commands, and file names stay English.
- [ ] No promotional or filler sentences.

## Deliver

- [ ] This round of feedback has only one PR.
- [ ] The PR description lists the changes, the numbers, and each number's source file. Images are attached as artifacts.
- [ ] The owner merges only after CI is green. This round does not merge.
- [ ] After merge, separately check that images and links render. This item is not ticked before opening the PR.
