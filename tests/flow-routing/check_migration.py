"""Verify the playbook migration against the pinned archive and pilot checkout."""

import argparse
import csv
import hashlib
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[2]
PILOT = "b15c34066b6fbf80ce136ce57b5f610471467c6f"
UPSTREAM = "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
ARCHIVE_SHA = "9b976ca8802495a748c311e643ffe32dbf573815de5027dfe49aae5130ccd0d9"
FLOW = "skills/shipwright-flow/SKILL.md"
HANDOFF = "references/flow-handoff.md"
ROUTE = re.compile(r"^\| (.+?) \| `\./playbooks/([a-z-]+\.md)` \| `([a-z-]+)` \|$", re.M)
STEP = re.compile(r"^([1-9]\d*)\. \*\*`([a-z-]+)`\*\*\.", re.M)
STEP_LINE = re.compile(r"^[1-9]\d*\. ", re.M)
SKILL = re.compile(r"skills/[^/]+/SKILL\.md")


def read(path):
    return path.read_text(encoding="utf-8")


def git(*args):
    output = subprocess.check_output(["git", *args], cwd=ROOT, text=True, encoding="utf-8")
    return output.replace("\r\n", "\n")


def upstream_playbooks(archive, disposition):
    assert hashlib.sha256(archive.read_bytes()).hexdigest() == ARCHIVE_SHA, "Archive SHA-256"
    with ZipFile(archive) as pinned:
        assert pinned.comment.decode("ascii") == UPSTREAM, "Archive revision"
        prefix = f"plugins-{UPSTREAM}/pstack/"
        source = {name.removeprefix(prefix + "skills/poteto-mode/playbooks/")
                  for name in pinned.namelist()
                  if name.startswith(prefix + "skills/poteto-mode/playbooks/") and name.endswith(".md")}
        license_text = pinned.read(prefix + "LICENSE").decode("utf-8")
    with disposition.open(encoding="utf-8-sig", newline="") as table:
        planned = [row["upstream_id"] for row in csv.DictReader(table, delimiter="\t")
                   if row["kind"] == "playbook" and row["decision"] == "adapt"]
    assert len(planned) == len(source) == 22 and set(planned) == source, (planned, source)
    return source, license_text


def check_routes(root, upstream, license_text):
    flow = root / FLOW
    bank = flow.parent / "playbooks"
    notice = read(bank / "attribution.md")
    assert UPSTREAM in notice and ARCHIVE_SHA in notice, "Missing upstream pin in attribution"
    _, heading, body = notice.partition("\nMIT License\n")
    assert heading and (heading + body).split() == license_text.split(), "MIT notice"
    routes = ROUTE.findall(read(flow))
    bank_names = {path.name for path in bank.glob("*.md")} - {"attribution.md"}
    route_names = {name for _, name, _ in routes}
    assert len(routes) == len(upstream) and route_names == bank_names == upstream, (route_names, bank_names, upstream)
    pilot_routes = {name: step for _, name, step in ROUTE.findall(git("show", f"{PILOT}:{FLOW}"))}
    for outcome, name, entry in routes:
        method = read(bank / name)
        steps = STEP.findall(method)
        numbers = [int(number) for number, _ in steps]
        ids = [step for _, step in steps]
        assert len(STEP_LINE.findall(method)) == len(ids), (name, "every numbered step needs an ID")
        assert numbers == list(range(1, len(ids) + 1)) and len(ids) == len(set(ids)), (name, steps)
        assert ids and ids[0] == entry, (name, entry, ids)
        if name in pilot_routes:
            pilot_ids = [step for _, step in STEP.findall(git("show", f"{PILOT}:{(bank / name).relative_to(root).as_posix()}"))]
            assert pilot_ids == ids, (name, "pilot step IDs must survive the migration")
        print(f"{name} [{', '.join(ids)}] {outcome}")


PROJECT_ENTRIES = {
    "skills/shipwright-architect/SKILL.md",
    "skills/shipwright-prove-create/SKILL.md",
    "skills/shipwright-prove-maintain/SKILL.md",
    "skills/shipwright-reflect/SKILL.md",
    "skills/shipwright-rules/SKILL.md",
    "skills/shipwright-trail/SKILL.md",
    "skills/shipwright-verify-create/SKILL.md",
    "skills/shipwright-verify-maintain/SKILL.md",
}
STATECHART = "skills/shipwright-statechart/SKILL.md"
SETUP = "skills/shipwright-setup/SKILL.md"
DELIVERY_ENTRIES = {
    f"skills/shipwright-{name}/SKILL.md"
    for name in ("fix", "land", "recap", "review", "ship", "signoff", "test", "watch")
}


def check_public_entries(root, project_verification, setup_models, orca_dispatch=False, delivery=False):
    baseline = {name for name in git("ls-tree", "-r", "--name-only", PILOT, "skills").splitlines()
                if SKILL.fullmatch(name)}
    installed = {path.relative_to(root).as_posix() for path in (root / "skills").glob("*/SKILL.md")}
    expected_names = baseline | ({STATECHART} if project_verification else set())
    assert len(baseline) == 51 and installed == expected_names, (installed - expected_names, expected_names - installed)
    updated_entries = {FLOW}
    if delivery:
        updated_entries.update(DELIVERY_ENTRIES)
        assert "../../references/delivery.md" in read(root / FLOW), "Missing explicit delivery procedure"
    if project_verification:
        updated_entries.update(PROJECT_ENTRIES | {STATECHART})
    if setup_models:
        updated_entries.add(SETUP)
        assert (root / SETUP).with_name("resolve_models.py").is_file(), "Missing setup model resolver"
    if orca_dispatch:
        for caller in ("build", "swarm", "arena"):
            entry = f"skills/shipwright-{caller}/SKILL.md"
            updated_entries.add(entry)
            assert "../../adapters/dispatch.md" in read(root / entry), (entry, "Missing shared dispatch")
        assert (root / "adapters/orca/skills/shipwright-orca/SKILL.md").is_file(), "Missing private adapter"
    for name in sorted(expected_names):
        expected = Path(name).parent.name
        body = read(root / name)
        assert re.match(rf"^---\nname: {re.escape(expected)}\n", body), (name, expected)
        if name not in updated_entries:
            assert body == git("show", f"{PILOT}:{name}"), (name, "direct skill changed")
    original = git("show", f"{PILOT}:{HANDOFF}")
    handoff = read(root / HANDOFF)
    if project_verification:
        assert handoff.startswith(original + "\n"), "Version 1 handoff changed"
        assert "./project-work.md" in handoff, "Flow must load project reads"
        assert (root / "references/project-work.md").is_file()
    else:
        assert handoff == original, "Version 1 handoff changed"
    return len(installed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("disposition", type=Path)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--project-verification", action="store_true")
    parser.add_argument("--setup-models", action="store_true")
    parser.add_argument("--orca-dispatch", action="store_true")
    parser.add_argument("--delivery", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()
    names, license_text = upstream_playbooks(args.archive, args.disposition)
    check_routes(root, names, license_text)
    count = check_public_entries(root, args.project_verification, args.setup_models, args.orca_dispatch, args.delivery)
    print(f"PASS: 22 pinned routes with ordered step IDs, {count} public entries, intact handoff v1 and MIT notice.")


if __name__ == "__main__":
    main()
