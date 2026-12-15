"""Evaluate a Flow step or a worker choice against observed host capabilities."""

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile, gettempdir


HOSTS = {"codex", "opencode", "claude", "cursor", "antigravity"}
HOST_ALIASES = {"agy": "antigravity"}
EFFORTS = ("minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent")
ALIASES = {"auto", "inherit-parent"}
MEDIA = {"speech", "embedding", "video", "image"}
ROLES = {"planning", "implementation", "review", "competition"} | MEDIA
PROFILE_ROW = re.compile(rb"^<!-- shipwright-setup:v1 (.+) -->\r?\n?$")
ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._:/@+ -]{0,159}\Z")
DATE_STAMP = re.compile(r"-(?:19|20)\d{6}(?=$|-)")
DOTTED_VERSION = re.compile(r"(?:^|[^0-9])(\d+)\.(\d+)(?:\.(\d+))?(?=$|[^0-9])")
HYPHEN_VERSION = re.compile(r"(?:^|-)(\d{1,2})-(\d{1,2})(?=$|-)")
SINGLE_VERSION = re.compile(r"(?:^|-|r|v)(\d{1,2})(?=$|-)")
BRAND_ORDER = {"claude": 0, "gemini": 1, "gpt": 2, "glm": 3, "deepseek": 4, "other": 5}
TRANSIENT = {"timeout", "rate-limited", "service-error"}
FAILURES = TRANSIENT | {
    "unauthorized", "effort-unavailable", "model-unavailable", "empty-output", "rejected-output",
}
FALLBACK_POLICIES = {"auto", "ask-human"}
POLICY_FIELDS = {
    "worker-orchestrator": "worker_orchestrator",
    "worker-agent": "worker_agent",
    "fallback-policy": "fallback_policy",
    "exclude-models": "exclude_models",
    "orca-seats": "orca_seats",
    "orca seats": "orca_seats",
}


def normalize_host(host):
    # The launcher name and the product name share one host record.
    return HOST_ALIASES.get(host, host) if isinstance(host, str) else host


def profile_path(host, home=None):
    home = Path.home() if home is None else home
    host = normalize_host(host)
    directory = ".claude/rules" if host == "claude" else ".agents"
    return home / directory / "shipwright-models.md"


def identifier(value):
    if not isinstance(value, str) or not ID.fullmatch(value) or "://" in value or "--" in value:
        raise ValueError("expected an identifier or configuration reference")
    return value


def profile_rows(contents):
    for line in contents.splitlines(keepends=True):
        match = PROFILE_ROW.fullmatch(line)
        if match:
            try:
                row = json.loads(match[1])
            except ValueError:
                continue
            if isinstance(row, dict) and isinstance(row.get("key"), list) and "value" in row and all(
                isinstance(part, str) for part in row["key"]
            ):
                yield row


def save_rows(path, changes):
    if not changes:
        return
    path = path.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    lock_name = sha256(os.path.normcase(str(path)).encode()).hexdigest()
    lock_path = Path(gettempdir()) / ("shipwright-setup-" + lock_name + ".lock")
    with lock_path.open("a+b") as lock:
        # The OS releases the advisory lock when the process exits.
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        update_rows(path, changes)


def update_rows(path, changes):
    current = path.read_bytes() if path.exists() else b"# shipwright model configuration\n"
    current_rows = {tuple(row["key"]): row["value"] for row in profile_rows(current)}
    pending = {key: value for key, value in changes.items() if current_rows.get(key) != value}
    if not pending:
        return
    lines = [
        line for line in current.splitlines(keepends=True)
        if not any(tuple(row["key"]) in pending for row in profile_rows(line))
    ]
    updated = b"".join(lines)
    if updated and not updated.endswith(b"\n"):
        updated += b"\n"
    for key, value in pending.items():
        payload = json.dumps({"key": key, "value": value}, separators=(",", ":")).encode()
        updated += b"<!-- shipwright-setup:v1 " + payload + b" -->\n"
    with NamedTemporaryFile(dir=path.parent, delete=False) as staged:
        staged.write(updated)
    try:
        if path.exists():
            os.chmod(staged.name, path.stat().st_mode & 0o777)
        os.replace(staged.name, path)
    finally:
        Path(staged.name).unlink(missing_ok=True)


def assess(request, key, rows, changes):
    # Each need is a capability plus its context, such as "local" or "git:login:github".
    needs = {identifier(need) for need in request.get("needs", [])}
    refresh = set(request.get("refresh", []))
    observations = request.get("observed", {})
    missing, gaps = [], []
    for need in sorted(needs):
        capability_key = (*key, "capability", need)
        if need in observations:
            if observations[need] is True:
                changes[capability_key] = True
            else:
                gaps.append(need)
                if capability_key in rows:
                    changes[capability_key] = False
        elif need in refresh or rows.get(capability_key) is not True:
            missing.append(need)
    status = "setup-required" if missing else "limited" if gaps else "ready"
    return {"status": status, "missing": missing, "gaps": gaps}


def directory(status, body):
    if status == 401:
        return {"status": "unauthorized", "ids": []}
    if status != 200:
        return {"status": "unavailable", "ids": []}
    try:
        ids = list(dict.fromkeys(identifier(row["id"]) for row in body["data"]))
        if ids:
            return {"status": "ok", "ids": ids}
    except (TypeError, KeyError, ValueError):
        pass
    return {"status": "invalid-directory", "ids": []}


def model_entry(row):
    # Project only fields that belong to the settings and dispatch contract.
    result = {field: identifier(row[field]) for field in ("catalog_id", "model", "connection", "source")}
    requested = row.get("requested_id", row["catalog_id"])
    result["requested_id"] = identifier(requested) if requested is not None else None
    result["effective_ids"] = sorted({identifier(model) for model in row.get("effective_ids", [row["model"]])})
    result["capabilities"] = sorted({identifier(capability) for capability in row.get("capabilities", [])})
    raw_efforts = row.get("efforts", [])
    known_efforts = [effort for effort in EFFORTS if effort in raw_efforts]
    extra_efforts = [identifier(effort) for effort in dict.fromkeys(raw_efforts) if effort not in EFFORTS]
    result["efforts"] = known_efforts + extra_efforts
    result["independent"] = row.get("independent") is True
    result["isolated_write"] = row.get("isolated_write") is True
    result["model_override_verified"] = row.get("model_override_verified") is True
    if row.get("agent") is not None:
        result["agent"] = identifier(row["agent"])
    if "credential_ref" in row:
        result["credential_ref"] = identifier(row["credential_ref"])
    return result


def extract_version(slug):
    cleaned = DATE_STAMP.sub("", slug)
    dotted = DOTTED_VERSION.search(cleaned)
    if dotted:
        return (-int(dotted[1]), -int(dotted[2]), -int(dotted[3] or 0))
    hyphen = HYPHEN_VERSION.search(cleaned)
    if hyphen:
        return (-int(hyphen[1]), -int(hyphen[2]), 0)
    single = SINGLE_VERSION.search(cleaned)
    if single:
        return (-int(single[1]), 0, 0)
    return (1, 0, 0)


def parse_model(model):
    slug = model.lower().rsplit("/", 1)[-1]
    ver = extract_version(slug)
    if "claude" in slug:
        if "opus" in slug:
            tier = "opus"
        elif "sonnet" in slug:
            tier = "sonnet"
        elif "haiku" in slug:
            tier = "haiku"
        else:
            tier = "other"
        return ("claude", tier, ver)
    if "gemini" in slug:
        if "neon" in slug:
            tier = "neon"
        elif "pro" in slug or "ultra" in slug:
            tier = "pro"
        elif "flash-lite" in slug or "lite" in slug:
            tier = "flash-lite"
        elif "flash" in slug:
            tier = "flash"
        else:
            tier = "other"
        return ("gemini", tier, ver)
    if slug.startswith("gpt") or "-gpt-" in slug:
        if "astra" in slug:
            tier = "astra"
        elif "sol" in slug:
            tier = "sol"
        elif "luna" in slug:
            tier = "luna"
        elif "terra" in slug:
            tier = "terra"
        else:
            tier = "other"
        return ("gpt", tier, ver)
    if slug.startswith("glm") or "-glm-" in slug:
        if "flash" in slug or "air" in slug or "lite" in slug:
            tier = "flash"
        else:
            tier = "main"
        return ("glm", tier, ver)
    if slug.startswith("deepseek") or "-deepseek-" in slug:
        if "flash" in slug:
            tier = "flash"
        elif "pro" in slug or "reasoner" in slug or re.search(r"(^|-)r\d+", slug):
            tier = "pro"
        else:
            tier = "other"
        return ("deepseek", tier, ver)
    return ("other", "other", ver)


def version_label(ver):
    if ver == (1, 0, 0):
        return ""
    major, minor, patch = -ver[0], -ver[1], -ver[2]
    if patch:
        return f"{major}.{minor}.{patch}"
    if minor:
        return f"{major}.{minor}"
    return str(major)


def family(model):
    slug = model.lower().rsplit("/", 1)[-1]
    brand, tier, ver = parse_model(slug)
    vlabel = version_label(ver)
    if brand == "deepseek" and tier == "flash":
        return "deepseek-flash"
    if brand == "gpt" and tier in {"astra", "sol", "luna", "terra"}:
        return f"gpt-{vlabel}-{tier}" if vlabel else f"gpt-{tier}"
    if brand == "glm":
        base = f"glm-{vlabel}" if vlabel else "glm"
        return f"{base}-flash" if tier == "flash" else base
    if brand in {"claude", "gemini"} and tier != "other":
        return f"{brand}-{tier}-{vlabel}" if vlabel else f"{brand}-{tier}"
    return slug


def matches_excluded(row, excluded_patterns):
    if not excluded_patterns:
        return False
    values = [
        value.lower() for value in (
            row["model"], row["catalog_id"], row["requested_id"], *row["effective_ids"]
        ) if value
    ]
    for pattern in excluded_patterns:
        pat = pattern.lower()
        regex = re.compile(rf"(^|[^a-z0-9]){re.escape(pat)}([^a-z0-9]|$)")
        if any(val == pat or regex.search(val) for val in values):
            return True
    return False


def same_planning_tier(candidate_model, planning_model):
    if not planning_model:
        return False
    c_brand, c_tier, _ = parse_model(candidate_model)
    p_brand, p_tier, _ = parse_model(planning_model)
    if p_brand == "gpt" and p_tier == "astra":
        return c_brand == "gpt" and c_tier == "astra"
    if p_brand == "claude" and p_tier == "opus":
        return c_brand == "claude" and c_tier == "opus"
    if p_brand == "gemini" and p_tier in {"neon", "pro"}:
        return c_brand == "gemini" and c_tier in {"neon", "pro"}
    return family(candidate_model) == family(planning_model)


def planning_rank(row):
    brand, tier, ver = parse_model(row["model"])
    if brand == "claude" and tier == "opus":
        return (0, 0, ver)
    if brand == "gemini" and tier == "neon":
        return (1, 0, ver)
    if brand == "gemini" and tier == "pro":
        return (1, 1, ver)
    if brand == "gpt" and tier == "astra":
        return (2, 0, ver)
    if brand == "glm" and tier == "main":
        return (3, 0, ver)
    if brand == "deepseek" and tier == "flash":
        return (4, 0, ver)
    if brand == "claude" and tier == "sonnet":
        return (5, 0, ver)
    if brand == "gpt" and tier == "sol":
        return (5, 1, ver)
    if brand == "deepseek" and tier == "pro":
        return (5, 2, ver)
    if brand == "gemini" and tier == "flash":
        return (5, 3, ver)
    if brand == "glm" and tier == "flash":
        return (5, 4, ver)
    if brand != "other":
        return (5, 5 + BRAND_ORDER[brand], ver)
    return (6, 0, ver)


def implementation_rank(row, planning_model=None, single_brand=False, single_model=False, explicitly_preferred=False):
    brand, tier, ver = parse_model(row["model"])
    if single_model:
        return planning_rank(row)
    if single_brand:
        b_idx = BRAND_ORDER[brand]
        if brand == "claude":
            sub = {"sonnet": 0, "haiku": 1}.get(tier, 2)
        elif brand == "gemini":
            sub = {"flash": 0, "flash-lite": 1}.get(tier, 2)
        elif brand == "gpt":
            sub = {"sol": 0, "luna": 1, "terra": 2}.get(tier, 3)
        elif brand == "glm":
            sub = {"flash": 0, "main": 1}.get(tier, 2)
        elif brand == "deepseek":
            sub = {"flash": 0, "pro": 1}.get(tier, 2)
        else:
            sub = 0
        return (b_idx, sub, ver)
    # Normal implementation pool: Claude and Gemini are reserved for planning unless explicitly preferred.
    if brand in {"claude", "gemini"}:
        if explicitly_preferred:
            return (99, BRAND_ORDER[brand], ver)
        return None
    if brand == "gpt" and tier == "astra":
        # GPT Astra is eligible for implementation only when planning did not use GPT Astra (or explicitly preferred).
        if planning_model and same_planning_tier(row["model"], planning_model) and not explicitly_preferred:
            return None
        return (0, 0, ver)
    if brand == "gpt" and tier == "sol":
        return (1, 0, ver)
    if brand == "glm" and tier == "main":
        return (2, 0, ver)
    if brand == "deepseek" and tier == "flash":
        return (3, 0, ver)
    if brand == "gpt" and tier == "luna":
        return (4, 0, ver)
    if brand == "gpt" and tier == "terra":
        return (4, 1, ver)
    if brand == "glm" and tier == "flash":
        return (4, 2, ver)
    if brand == "gpt":
        return (4, 3, ver)
    if brand == "deepseek":
        return (4, 4, ver)
    return (5, 0, ver)


def rank(row, request, explicitly_preferred=False, excluded_patterns=(), planning_model=None,
         single_brand=False, single_model=False):
    if matches_excluded(row, excluded_patterns):
        return None
    role = request["role"]
    source = row["source"]
    if role in MEDIA:
        configured = request.get("plan_model") or {}
        return (0, 0, ()) if (
            source == "volcengine" and configured.get("connection") == row["connection"]
            and configured.get("model") == row["model"]
        ) else None
    if source not in {"trusted-relay", "native", "volcengine"}:
        return None
    if role in {"planning", "review", "competition"}:
        return planning_rank(row)
    return implementation_rank(
        row, planning_model=planning_model, single_brand=single_brand,
        single_model=single_model, explicitly_preferred=explicitly_preferred,
    )


def effort_rank(effort, row_efforts=()):
    if effort is None:
        return 0
    if effort in EFFORTS:
        return EFFORTS.index(effort) + 1
    if effort in row_efforts:
        return len(EFFORTS) + row_efforts.index(effort) + 1
    return len(EFFORTS) + 1


def resolve_efforts(row_efforts, role, request, inherited):
    if inherited or not row_efforts:
        return [None]
    session_effort = request.get("session_effort")
    if session_effort is None:
        session_effort = request.get("parent_effort")
    if session_effort is not None:
        session_effort = identifier(session_effort)
        if session_effort in row_efforts:
            target_idx = row_efforts.index(session_effort)
        elif session_effort in EFFORTS:
            wanted = EFFORTS.index(session_effort)
            at_or_below = [
                idx for idx, level in enumerate(row_efforts)
                if level in EFFORTS and EFFORTS.index(level) <= wanted
            ]
            target_idx = at_or_below[-1] if at_or_below else 0
        else:
            target_idx = len(row_efforts) - 1
        return list(reversed(row_efforts[:target_idx + 1]))
    if role in {"planning", "review", "competition"} or request.get("complex") is True:
        return list(reversed(row_efforts))
    target_idx = len(row_efforts) - 2 if len(row_efforts) >= 2 else 0
    return list(reversed(row_efforts[:target_idx + 1]))


def preference_index(row, concrete_preferences):
    keys = [row["catalog_id"], row["requested_id"], row["model"]]
    for idx, pref in enumerate(concrete_preferences):
        if pref in keys:
            return idx
    return None


def feasible_rows(entries, request, preferences, excluded_patterns=()):
    role = request["role"]
    required = {"text", *request.get("capabilities", [])} if role not in MEDIA else {role}
    if "worktree-write" in required:
        required.update({"tools", "worktree-read"})
    cross_family = request.get("cross_family") is True
    parent = request.get("parent_model")
    comparison = request.get("comparison_models", [parent] if parent else [])
    if cross_family and not comparison:
        return []
    excluded_families = {family(model) for model in comparison} if cross_family else set()
    rows = []
    for row in entries:
        if matches_excluded(row, excluded_patterns):
            continue
        if not required <= set(row["capabilities"]):
            continue
        if role not in MEDIA and not row["independent"]:
            continue
        if "worktree-write" in required and (
            not row["isolated_write"] or request.get("worktree_write_verified") is not True
        ):
            continue
        if family(row["model"]) in excluded_families:
            continue
        matches_parent = row["model"] == parent and row["connection"] == request.get("parent_connection")
        inherited = (
            not cross_family and role not in MEDIA and matches_parent
            and request.get("inherit_verified") is True
            and (row["requested_id"] is None or bool(ALIASES.intersection(preferences)))
        )
        if not inherited and (
            row["requested_id"] is None or (request["host"] == "cursor" and not row["model_override_verified"])
        ):
            continue
        rows.append((row, inherited))
    return rows


def infer_planning_model(rows, request, excluded_patterns=()):
    explicit = request.get("planning_model")
    if explicit is not None:
        return identifier(explicit)
    if request.get("inherit_verified") is not True and request.get("parent_model") is not None:
        return identifier(request["parent_model"])
    plan_req = {**request, "role": "planning"}
    ranked = []
    for row, _ in rows:
        score = rank(row, plan_req, excluded_patterns=excluded_patterns)
        if score is not None:
            ranked.append((score, row["model"]))
    if not ranked:
        return None
    ranked.sort(key=lambda item: item[0])
    return ranked[0][1]


def build_candidates(rows, request, concrete_preferences, excluded_patterns=(), planning_model=None,
                     preferred_agent="opencode", single_brand=False, single_model=False):
    role = request["role"]
    ordered = []
    for row, inherited in rows:
        explicit_idx = preference_index(row, concrete_preferences)
        if (
            role == "implementation" and not single_model and not inherited
            and explicit_idx is None and planning_model
            and same_planning_tier(row["model"], planning_model)
        ):
            continue
        preference = rank(
            row, request, explicitly_preferred=explicit_idx is not None,
            excluded_patterns=excluded_patterns, planning_model=planning_model,
            single_brand=single_brand, single_model=single_model,
        )
        if preference is None:
            continue
        efforts = resolve_efforts(row["efforts"], role, request, inherited)
        explicit_order = (0, explicit_idx) if explicit_idx is not None else (1, len(concrete_preferences))
        for effort in efforts:
            result = {
                "catalog_id": row["catalog_id"], "requested_id": None if inherited else row["requested_id"],
                "expected_model": row["model"], "effective_ids": row["effective_ids"],
                "connection": row["connection"], "effort": effort,
            }
            if "agent" in row:
                result["agent"] = row["agent"]
            order = (
                not inherited,
                explicit_order,
                preference,
                row.get("agent") != preferred_agent,
                -effort_rank(effort, row["efforts"]),
                row["source"] != "trusted-relay",
            )
            ordered.append((order, result))
    return [result for _, result in sorted(ordered, key=lambda item: item[0])]


def candidates_with_gaps(entries, request, preferences, policy=None):
    policy = policy or {}
    excluded = list(policy.get("exclude_models", []))
    raw_req_excluded = request.get("exclude_models")
    if raw_req_excluded is not None:
        if not isinstance(raw_req_excluded, list):
            raise ValueError("expected a list of excluded models")
        excluded.extend(identifier(item) for item in raw_req_excluded)
    preferred_agent = policy.get("worker_agent") or "opencode"
    concrete_preferences = [pref for pref in preferences if pref not in ALIASES]
    rows = feasible_rows(entries, request, preferences, excluded_patterns=excluded)
    role = request["role"]
    if role != "implementation":
        return build_candidates(
            rows, request, concrete_preferences, excluded_patterns=excluded,
            preferred_agent=preferred_agent,
        ), []
    planning_model = infer_planning_model(rows, request, excluded_patterns=excluded)
    primary = build_candidates(
        rows, request, concrete_preferences, excluded_patterns=excluded,
        planning_model=planning_model, preferred_agent=preferred_agent,
    )
    if primary:
        return primary, []
    two_tier = build_candidates(
        rows, request, concrete_preferences, excluded_patterns=excluded,
        planning_model=planning_model, preferred_agent=preferred_agent,
        single_brand=True,
    )
    if two_tier:
        return two_tier, []
    reused = build_candidates(
        rows, request, concrete_preferences, excluded_patterns=excluded,
        planning_model=planning_model, preferred_agent=preferred_agent,
        single_model=True,
    )
    if reused:
        return reused, ["single-model-environment"]
    return [], []


def candidates(entries, request, preferences, policy=None):
    options, _ = candidates_with_gaps(entries, request, preferences, policy=policy)
    return options


def choose(options, attempts, rejected_connections=(), fallback_policy="auto"):
    if fallback_policy not in FALLBACK_POLICIES:
        raise ValueError("unknown fallback policy")
    skipped_connections = set(rejected_connections)
    unavailable_models, unavailable_efforts = set(), set()
    retries = {}
    previous_failure = {}
    for index, attempt in enumerate(attempts):
        status = attempt["status"]
        receipt_fields = ("catalog_id", "requested_id", "effective_id", "connection", "effort")
        receipt = {field: identifier(attempt[field]) if attempt.get(field) is not None else None
                   for field in receipt_fields}
        matched = next((option for option in options if all(
            receipt[field] == option[field] for field in receipt_fields if field != "effective_id"
        )), None)
        if status == "accepted" and matched and receipt["effective_id"] in matched["effective_ids"]:
            return {"status": "accepted", "receipt": receipt}
        reason = "unverified-effective-model" if status == "accepted" else status
        if receipt["connection"] is None or receipt["catalog_id"] is None or (
            status not in FAILURES and status != "accepted"
        ):
            raise ValueError("invalid attempt status or missing dispatch identity")
        if attempt.get("side_effects") != "none":
            return {"status": "reconcile", "reason": reason, "receipt": receipt}
        previous_failure = {"reason": reason, "receipt": receipt}
        connection = receipt["connection"]
        model = (connection, receipt["catalog_id"])
        variant = (*model, receipt["effort"])
        if status == "unauthorized":
            skipped_connections.add(connection)
        elif status == "effort-unavailable":
            unavailable_efforts.add(variant)
        elif status in TRANSIENT:
            retries[connection] = retries.get(connection, 0) + 1
            if fallback_policy == "auto":
                if matched and retries[connection] == 1:
                    # Decide from the last receipt so a delayed second receipt cannot trigger a third call.
                    if index == len(attempts) - 1 and connection not in skipped_connections:
                        return {"status": "retry", "reason": reason, "selection": matched, "receipt": receipt}
                else:
                    skipped_connections.add(connection)
        else:
            unavailable_models.add(model)
    remaining = [
        option for option in options
        if option["connection"] not in skipped_connections
        and (option["connection"], option["catalog_id"]) not in unavailable_models
        and (option["connection"], option["catalog_id"], option["effort"]) not in unavailable_efforts
    ]
    if fallback_policy == "ask-human" and previous_failure:
        return {
            "status": "human-decision-required",
            "fallback_policy": "ask-human",
            **previous_failure,
            "next_candidates": remaining,
        }
    if remaining:
        return {"status": "selected", "selection": remaining[0], **previous_failure}
    return {"status": "unavailable", "reason": "no-eligible-model", **previous_failure}


def host_number(health, name):
    value = health.get(name)
    if value is None:
        return False, None
    finite = type(value) in {int, float} and value == value and value not in (float("inf"), float("-inf"))
    return True, value if finite else None


def host_flag(health, name):
    value = health.get(name)
    return value if isinstance(value, bool) else None


def host_identifiers(value):
    if value is None:
        return None
    if not isinstance(value, list):
        raise ValueError("expected a list of identifiers")
    return {identifier(item) for item in value}


def live_catalog(value):
    if value is None:
        return None
    if isinstance(value, dict):
        rows = list(value.items())
    elif isinstance(value, list) and all(isinstance(row, dict) for row in value):
        rows = [(row.get("slug"), row.get("supported_reasoning_levels", [])) for row in value]
    else:
        raise ValueError("expected a live model catalog")
    if not all(isinstance(levels, list) for _, levels in rows):
        raise ValueError("expected supported reasoning levels")
    return {identifier(slug): {identifier(level) for level in levels} for slug, levels in rows}


def chosen(health, selection, names, *fallbacks):
    for name in names:
        value = health.get(name)
        if value is not None:
            return identifier(value)
    for fallback in fallbacks:
        value = selection.get(fallback)
        if value is not None:
            return value
    return None


def evaluate_host_health(host, health, result):
    if not isinstance(health, dict):
        raise ValueError("expected a host_health object")
    strict = health.get("strict") is True
    selection = result["selection"] if isinstance(result.get("selection"), dict) else {}
    warnings, checks, block = [], {}, None

    def warn(code, message, remediation):
        warnings.append({"code": code, "message": message, "remediation": remediation})

    def opencode_checks():
        # Every host that dispatches coding work to OpenCode reads the same compaction and skills signals.
        _, context = host_number(health, "limit_context")
        output_found, output = host_number(health, "limit_output")
        if health.get("custom_provider") is True:
            checks["limit_context_ok"] = context is not None and context > 0
            if not checks["limit_context_ok"]:
                warn("opencode_missing_limit_context",
                     "A custom provider model has no positive limit.context, so automatic compaction can be silently disabled.",
                     "Set limit.context on the custom provider model in the OpenCode configuration, for example 1000000, then check again.")
            if output_found:
                checks["limit_output_ok"] = output is not None and output > 0
                if not checks["limit_output_ok"]:
                    warn("opencode_invalid_limit_output",
                         "A custom provider model has a non-positive limit.output.",
                         "Set limit.output on the custom provider model to a positive number, or remove it to use the host default, then check again.")
        readable = host_flag(health, "skills_paths_readable")
        if readable is not None:
            checks["skills_paths_readable"] = readable
            if not readable:
                warn("opencode_skills_path_unreadable",
                     "A configured skills path is not readable by OpenCode.",
                     "Check the skills paths in the OpenCode configuration, correct the path or its permissions, then check again.")

    if host == "opencode":
        opencode_checks()
    elif host == "codex":
        catalog = live_catalog(health.get("live_models"))
        model = chosen(health, selection, ("requested_id", "selected_model"), "requested_id", "expected_model")
        effort = chosen(health, selection, ("selected_effort", "effort"), "effort")
        if catalog is not None and model is not None:
            checks["codex_model_in_live_catalog"] = model in catalog
            if model not in catalog:
                warn("codex_model_not_in_live_catalog",
                     f"Model {model} is not in the live Codex catalog.",
                     "Run codex debug models, choose a listed slug, update the catalog and role preference, then check again.")
                if selection:
                    block = "effort-or-model-not-in-live-catalog"
            elif effort is not None:
                checks["codex_effort_supported"] = effort in catalog[model]
                if effort not in catalog[model]:
                    warn("codex_effort_unsupported",
                         f"Effort {effort} is not a supported reasoning level of {model} in the live Codex catalog.",
                         "Choose a reasoning level that codex debug models reports for this model, or lower the effort, then check again.")
                    if selection:
                        block = "codex_effort_unsupported"
        home = host_flag(health, "codex_home_matches_host")
        if home is not None:
            checks["codex_home_matches_host"] = home
            if not home:
                warn("codex_home_mismatch",
                     "CODEX_HOME does not match the Codex host being checked.",
                     "Check from the Codex host that uses the expected CODEX_HOME, or update the recorded profile, then check again.")
    elif host == "claude":
        supported = host_identifiers(health.get("supported_models"))
        model = chosen(health, selection, ("selected_model", "requested_id"), "requested_id", "expected_model")
        if supported is not None and model is not None:
            checks["claude_model_available"] = model in supported
            if model not in supported:
                warn("claude_model_unavailable",
                     f"Model {model} is not available in /model or supportedModels().",
                     "Choose a model that /model or the SDK lists, or make it available in this Claude Code host, then check again.")
        ready = host_flag(health, "agent_tool_ready")
        if ready is not None:
            checks["agent_tool_ready"] = ready
            if not ready:
                warn("claude_agent_tool_unavailable",
                     "The Agent subagent tool is not ready in this Claude Code session.",
                     "Check from a session where the Agent tool is available, or use a verified SDK worker path, then check again.")
    elif host == "antigravity":
        # Gemini plans, reviews and synthesizes in the main session; OpenCode is the coding worker it launches.
        ready = host_flag(health, "opencode_cli_ready")
        if ready is not None:
            checks["opencode_cli_ready"] = ready
            if not ready:
                warn("antigravity_opencode_cli_unavailable",
                     "The OpenCode CLI that Antigravity launches as its coding worker is not available.",
                     "Install or restore the OpenCode CLI on the PATH of the Antigravity host, confirm opencode --version runs there, then check again.")
        if health.get("worker_agent") is not None:
            worker = identifier(health["worker_agent"])
            checks["opencode_worker_configured"] = worker == "opencode"
            if worker != "opencode":
                warn("antigravity_unexpected_worker_agent",
                     f"Antigravity launches {worker} as its coding worker instead of OpenCode.",
                     "Set the Antigravity coding worker agent to opencode so implementation follows the same role and catalog policy, then check again.")
        opencode_checks()
    escalated = bool(warnings) and (strict or block is not None)
    if escalated and ("missing" in result or result.get("status") in {"selected", "retry", "unavailable"}):
        if "missing" in result:
            result["status"] = "setup-required"
        else:
            result.pop("selection", None)
            result["reason"] = block or "host-health-failed"
            result["status"] = "setup-required"
        result["remediation"] = [warning["remediation"] for warning in warnings]
    result["warnings"] = warnings
    result["host_health"] = {
        "status": "ready" if not warnings else "setup-required" if escalated else "warning",
        "checks": checks,
    }


def parse_policy_value(field, raw_value):
    if field == "exclude_models":
        items = [identifier(item.strip()) for item in raw_value.split(",") if item.strip()]
        if not items:
            raise ValueError("expected at least one excluded model identifier")
        return items
    if field == "orca_seats":
        seats = []
        for raw_seat in raw_value.split(","):
            seat = raw_seat.strip()
            if not seat:
                continue
            words = seat.split()
            if not 1 <= len(words) <= 3 or any(word.startswith("-") for word in words):
                raise ValueError("expected 1 to 3 non-flag tokens per orca seat")
            seats.append(" ".join(identifier(word) for word in words))
        if not seats:
            raise ValueError("expected at least one orca seat")
        return seats
    parsed = identifier(raw_value.strip())
    if field == "fallback_policy" and parsed not in FALLBACK_POLICIES:
        raise ValueError("unknown fallback policy")
    return parsed


def parse_dispatch_policy(contents, host=None):
    if not contents:
        return {}
    global_policy, scoped_policy = {}, {}
    target_host = normalize_host(host) if host else None
    for raw in contents.decode("utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or line.startswith("<!--"):
            continue
        name, separator, value = line.partition(":")
        if not separator:
            continue
        raw_key = name.strip().lower()
        prefix, dot, suffix = raw_key.partition(".")
        if dot:
            key_host = normalize_host(prefix)
            if key_host not in HOSTS:
                continue
            field = POLICY_FIELDS.get(suffix)
            if not field:
                continue
            parsed = parse_policy_value(field, value)
            if target_host is None or key_host == target_host:
                if target_host is not None:
                    scoped_policy[field] = parsed
            continue
        field = POLICY_FIELDS.get(raw_key)
        if not field:
            continue
        parsed = parse_policy_value(field, value)
        global_policy[field] = parsed
    return {**global_policy, **scoped_policy}


def run(request, path, write=False, project_settings=None):
    host = normalize_host(request["host"])
    if host not in HOSTS:
        raise ValueError("unknown host")
    key = (host, identifier(request.get("profile", "default")))
    current = path.read_bytes() if path.exists() else b""
    project_bytes = project_settings.read_bytes() if project_settings and project_settings.exists() else b""
    shared_claude = b""
    if host == "claude":
        old = path.parent.parent.parent / ".agents" / path.name
        if old.is_file():
            shared_claude = old.read_bytes()
    policy = {
        **parse_dispatch_policy(shared_claude, host),
        **parse_dispatch_policy(current, host),
        **parse_dispatch_policy(project_bytes, host),
    }
    if request.get("fallback_policy") is not None:
        explicit_policy = identifier(request["fallback_policy"])
        if explicit_policy not in FALLBACK_POLICIES:
            raise ValueError("unknown fallback policy")
        policy["fallback_policy"] = explicit_policy
    rows = {tuple(row["key"]): row["value"] for row in profile_rows(current)}
    changes = {}
    if "role" in request:
        role = request["role"]
        if role not in ROLES:
            raise ValueError("unknown role")
        catalog_key = (*key, "models", role)
        discovery = request.get("catalog")
        if discovery is not None:
            entries = [model_entry(row) for row in discovery.get("verified_entries", [])]
            if discovery["status"] == "ok":
                entries.extend(model_entry(row) for row in discovery["entries"])
            if entries and discovery["status"] == "ok":
                changes[catalog_key] = entries
        else:
            entries = [model_entry(row) for row in rows.get(catalog_key, [])]
        reason = discovery["status"] if discovery and discovery["status"] != "ok" else "empty-catalog"
        role_line = request.get("role_line")
        preferences = (
            legacy_preferences(project_bytes, role_line, host)
            or legacy_preferences(current, role_line, host)
        )
        if not preferences and shared_claude and role_line:
            preferences = legacy_preferences(shared_claude, role_line, host)
        if "seat" in request:
            seat = request["seat"]
            if type(seat) is not int or seat < 0:
                raise ValueError("expected a zero-based panel seat")
            preferences = preferences[seat:seat + 1]
        options, model_gaps = candidates_with_gaps(entries, request, preferences, policy=policy)
        attempts = request.get("attempts", [])
        if not entries and not attempts:
            result = {"status": "setup-required" if discovery is None else "unavailable", "reason": reason}
        elif role not in MEDIA and request.get("worker_tool") is not True and not attempts:
            result = {"status": "unavailable", "reason": "no-verified-worker-tool"}
        else:
            if role not in MEDIA and request.get("worker_tool") is not True:
                options = []
            rejected = set(request.get("rejected_connections", []))
            if discovery and discovery["status"] == "unauthorized":
                rejected.add(discovery["connection"])
            result = choose(options, attempts, rejected, fallback_policy=policy.get("fallback_policy", "auto"))
            if model_gaps and result.get("status") in {"selected", "retry"}:
                result["gaps"] = model_gaps
    else:
        result = assess(request, key, rows, changes)
    if policy:
        result["dispatch_policy"] = policy
    if "host_health" in request:
        health = request["host_health"]
        if isinstance(health, dict) and request.get("strict_host_health") is True:
            health = {**health, "strict": True}
        evaluate_host_health(host, health, result)
    if write:
        save_rows(path, changes)
    return result


def legacy_preferences(contents, role_line, host=None):
    if not role_line or not contents:
        return []
    target_host = normalize_host(host) if host else None
    scoped, generic = [], []
    for line in contents.decode("utf-8-sig").splitlines():
        name, separator, value = line.partition(":")
        if not separator:
            continue
        key = name.strip()
        items = [item.strip() for item in value.split(",") if item.strip()]
        if key == role_line:
            generic = items
        elif target_host and "." in key:
            prefix, _, suffix = key.partition(".")
            if normalize_host(prefix.lower()) == target_host and suffix == role_line:
                scoped = items
    return scoped or generic


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("check", "setup", "directory"))
    parser.add_argument("--settings", type=Path, help="explicit settings override, for example an isolated fixture")
    parser.add_argument("--project-settings", type=Path,
                        help="optional project-level .agents/shipwright-models.md override")
    args = parser.parse_args()
    try:
        request = json.load(sys.stdin.buffer)
        if args.action == "directory":
            result = directory(request["http_status"], request.get("body"))
        else:
            path = args.settings or profile_path(request["host"])
            result = run(request, path, write=args.action == "setup", project_settings=args.project_settings)
        print(json.dumps(result))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        print('{"status":"invalid-input-or-settings"}')
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
