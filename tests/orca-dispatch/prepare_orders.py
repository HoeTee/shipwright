"""Render a coordinator-owned Orders acceptance assignment outside the checkout."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
ORDERS = "tests/orca-dispatch/orders"
PLAYBOOK = "skills/shipwright-flow/playbooks/feature.md"
MODES = {
    "filter": ("filter.js", "Implement the Status select filter using each row's hidden property.",
               "Paid shows 101 and 103, Pending shows 102, and All restores every order."),
    "export": ("export.js", "Implement the Export CSV button; export only visible Orders rows and "
               "use each row's data-status for the CSV status column.",
               "The browser downloads orders.csv with the visible IDs in table order."),
    "combined": ("", "Verify the integration commit from the real Orders UI and save browser evidence.",
                 "Paid and Pending show exactly the downloaded CSV IDs and All restores every order."),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=MODES)
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--base", required=True)
    parser.add_argument("--model-request", type=Path, required=True)
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--evidence", type=Path, required=True)
    parser.add_argument("--dep", action="append", default=[])
    parser.add_argument("--contains", action="append", default=[])
    args = parser.parse_args()
    if args.mode == "combined" and (len(set(args.dep)) != 2 or len(set(args.contains)) != 2):
        parser.error("Combined verification requires both distinct Tasks and both feature commits")
    project = args.project.resolve()
    head = subprocess.check_output(["git", "-C", project, "rev-parse", "HEAD"], text=True).strip()
    if head != args.base:
        parser.error(f"Expected exact base {args.base}, observed HEAD {head}")
    for commit in args.contains:
        subprocess.run(["git", "-C", project, "merge-base", "--is-ancestor", commit, head], check=True)
    file, instruction, condition = MODES[args.mode]
    check = f"node {ORDERS}/verify.cjs {args.mode}"
    paths = [
        "skills/shipwright-flow/SKILL.md", "references/flow-handoff.md", PLAYBOOK,
        "references/project-work.md", "references/setup/models.md",
        "skills/shipwright-setup/resolve_models.py", "skills/shipwright-swarm/SKILL.md",
        "adapters/dispatch.md", "adapters/orca/dispatch.py", "adapters/orca/skills/shipwright-orca/SKILL.md",
    ]
    pins = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in paths}
    model = json.loads(args.model_request.read_text(encoding="utf-8-sig"))
    if not file:
        model["capabilities"] = [value for value in model["capabilities"] if value != "worktree-write"]
    assignment = {
        "feature": f"orders-{args.mode}", "agent": model["host"], "role": model["role"],
        "placement": {"mode": "new-top-level", "repo": args.repo, "reason": "the user named it"},
        "model_request": model, "model_settings": str(args.settings.resolve()),
        "instructions": f"{instruction} Run {check}. Save the pre-edit starting HEAD check and exact "
                        "browser output to the evidence directory. Report the result and candidate SHA. "
                        "Use locally installed Playwright and browser settings as documented in the fixture.",
        "deps": args.dep, "evidence_dir": str(args.evidence.resolve()),
        "brief": {
            "version": 1, "goal": instruction, "latest_instruction": condition,
            "authorization": {"read_only": not file, "scope": [f"{ORDERS}/{file}"] if file else [],
                              "operations": ["edit", "verify", "commit"] if file else ["verify"],
                              "constraints": ["Local candidate only", "Keep settings and evidence outside the project"]},
            "project": {"id": args.repo, "worktree": str(project), "baseline": head, "candidate": head},
            "bundle": {"root": str(ROOT), "files": pins},
            "route": {"playbook": PLAYBOOK, "step": "implement" if file else "verify"},
            "acceptance": {"conditions": [condition], "checks": [check], "evidence": [], "gaps": []},
        },
    }
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(assignment, output, indent=2)
        output.write("\n")


if __name__ == "__main__":
    main()
