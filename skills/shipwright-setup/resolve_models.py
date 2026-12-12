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
EFFORTS = ("low", "medium", "high", "xhigh", "max", "ultra")
ALIASES = {"auto", "inherit-parent"}
TEXT_ORDER = ("glm-5.4", "glm-5.3", "deepseek-flash", "volcengine-text")
MEDIA = {"speech", "embedding", "video", "image"}
ROLES = {"planning", "implementation", "review", "competition"} | MEDIA
PROFILE_ROW = re.compile(rb"^<!-- shipwright-setup:v1 (.+) -->\r?\n?$")
ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._:/@+ -]{0,159}\Z")
GPT_FAMILY = re.compile(r"^gpt-(\d+(?:\.\d+)*)-(astra|sol)(?:-|$)")
GLM_FAMILY = re.compile(r"^glm-(\d+(?:\.\d+)*)(?:-|$)")
TRANSIENT = {"timeout", "rate-limited", "service-error"}
FAILURES = TRANSIENT | {
    "unauthorized", "effort-unavailable", "model-unavailable", "empty-output", "rejected-output",
}
FALLBACK_POLICIES = {"auto", "ask-human"}
POLICY_FIELDS = {
    "worker-orchestrator": "worker_orchestrator",
    "worker-agent": "worker_agent",
    "fallback-policy": "fallback_policy",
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
    result["efforts"] = [effort for effort in EFFORTS if effort in row.get("efforts", [])]
    result["independent"] = row.get("independent") is True
    result["isolated_write"] = row.get("isolated_write") is True
    result["model_override_verified"] = row.get("model_override_verified") is True
    if "credential_ref" in row:
        result["credential_ref"] = identifier(row["credential_ref"])
    return result


def version_key(text):
    return tuple(-int(part) for part in text.split("."))


def family(model):
    slug = model.lower()
    if slug.startswith("deepseek") and "flash" in slug:
        return "deepseek-flash"
    gpt = GPT_FAMILY.match(slug)
    if gpt:
        return f"gpt-{gpt[1]}-{gpt[2]}"
    glm = GLM_FAMILY.match(slug)
    if glm:
        return f"glm-{glm[1]}"
    return slug


def rank(row, request, explicitly_preferred=False):
    model = row["model"]
    def excluded(value):
        return value and re.search(r"(^|[^a-z])(claude|grok)", value.lower())

    if any(excluded(value) for value in (
        model, row["catalog_id"], row["requested_id"], *row["effective_ids"]
    )):
        return None
    role = request["role"]
    source = row["source"]
    model_family = family(model)
    if role in MEDIA:
        configured = request.get("plan_model") or {}
        return (0, ()) if (
            source == "volcengine" and configured.get("connection") == row["connection"]
            and configured.get("model") == model
        ) else None
    if source not in {"trusted-relay", "native", "volcengine"}:
        return None
    gpt = GPT_FAMILY.match(model_family)
    glm = GLM_FAMILY.match(model_family)
    if role in {"planning", "review", "competition"}:
        if gpt and gpt[2] == "astra":
            return (0, version_key(gpt[1]))
        if gpt and gpt[2] == "sol":
            return (1, version_key(gpt[1]))
        if glm:
            return (2, version_key(glm[1]))
        if model_family == "deepseek-flash":
            return (3, ())
        if source == "volcengine" and not model_family.startswith("gpt-"):
            return (4, ())
    else:
        if gpt and gpt[2] == "sol":
            return (0, version_key(gpt[1]))
        if glm:
            return (1, version_key(glm[1]))
        if model_family == "deepseek-flash":
            return (2, ())
        if source == "volcengine" and not model_family.startswith("gpt-"):
            return (3, ())
    if explicitly_preferred:
        return (99, ())
    return None


def preference_index(row, concrete_preferences):
    keys = [row["catalog_id"], row["requested_id"], row["model"]]
    for idx, pref in enumerate(concrete_preferences):
        if pref in keys:
            return idx
    return None


def candidates(entries, request, preferences):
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
    concrete_preferences = [pref for pref in preferences if pref not in ALIASES]
    ordered = []
    for row in entries:
        explicit_idx = preference_index(row, concrete_preferences)
        preference = rank(row, request, explicitly_preferred=explicit_idx is not None)
        if preference is None or not required <= set(row["capabilities"]):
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
        target = "medium" if role == "implementation" and not request.get("complex") else "ultra"
        levels = [level for level in reversed(row["efforts"]) if EFFORTS.index(level) <= EFFORTS.index(target)]
        efforts = [None] if inherited or not row["efforts"] else levels
        explicit_order = (0, explicit_idx) if explicit_idx is not None else (1, len(concrete_preferences))
        for effort in efforts:
            result = {
                "catalog_id": row["catalog_id"], "requested_id": None if inherited else row["requested_id"],
                "expected_model": row["model"], "effective_ids": row["effective_ids"],
                "connection": row["connection"], "effort": effort,
            }
            order = (not inherited, explicit_order, preference, -(EFFORTS.index(effort) + 1) if effort else 0,
                     row["source"] != "trusted-relay")
            ordered.append((order, result))
    return [result for _, result in sorted(ordered, key=lambda item: item[0])]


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
            parsed = identifier(value.strip())
            if field == "fallback_policy" and parsed not in FALLBACK_POLICIES:
                raise ValueError("unknown fallback policy")
            if target_host is None or key_host == target_host:
                if target_host is not None:
                    scoped_policy[field] = parsed
            continue
        field = POLICY_FIELDS.get(raw_key)
        if not field:
            continue
        parsed = identifier(value.strip())
        if field == "fallback_policy" and parsed not in FALLBACK_POLICIES:
            raise ValueError("unknown fallback policy")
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
        options = candidates(entries, request, preferences)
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
