# Observable agent trace reference

`scripts/agent_trace.py` records local metadata. Verification state remains the only acceptance owner.
The recorder starts no process, opens no network connection, and calls no model.
`references/agent-trace.schema.json` defines the shared Python and Node event envelope.

## Public Python API

`context(project, run_id=None, session_id=None, turn_id=None)` returns a correlation dictionary.
Its fields are `run_id`, `trace_id`, and the supplied session and turn IDs.
An explicit `run_id` takes precedence over `SHIPWRIGHT_TRACE_RUN_ID`.
Without either, both `session_id` and `turn_id` produce a deterministic opaque run ID.
An unscoped call returns `{}` and does not create runtime files.
`SHIPWRIGHT_TRACE=0`, `false`, or `off` disables both Python and Node producers, including explicit run IDs.

The fallback ID is `r-` followed by the first 32 hexadecimal SHA-256 characters of compact UTF-8 JSON.
The JSON array contains the resolved absolute project path, session ID, and turn ID.
The run ID contains no task name, evaluation group, or answer.
Child and recovery processes use the root `SHIPWRIGHT_TRACE_RUN_ID` to retain the same run.

`emit(project, event, **fields)` returns the recorded `event_id`, or `None` when disabled or collection fails.
It accepts explicit context fields from `context` and the optional fields below.
It generates missing event and span IDs, a UTC timestamp, and a process writer ID.
Unknown fields are omitted and make the record partial.
Invalid nested objects are omitted and produce an integrity error.
Collection failure never changes verification results or asks a model to repair tracing.

`summarize(project, run_id)` reads the bounded writer files and returns a dictionary.
It changes neither producer files nor verification state.
Invalid paths or an unreadable project can raise an ordinary local input error.
Malformed producer files become report flags.

Example producer usage follows.

```python
import agent_trace

correlation = agent_trace.context(project, session_id=session_id, turn_id=turn_id)
agent_trace.emit(
	project,
	"check.end",
	**correlation,
	execution_id=execution_id,
	status="failed",
	metadata={"exit_code": 1, "tests_failed": 1},
	evidence_refs=[canonical_record_path],
)
```

## Event fields

Every event has `schema_version: 1`, `run_id`, `trace_id`, `event_id`, `span_id`, `event`,
`timestamp`, `writer_id`, and `integrity`.
Event names match `[a-z][a-z0-9_.-]{0,63}`.
Run IDs match `[A-Za-z0-9][A-Za-z0-9_-]{0,95}` and form one path component.

The optional string fields are `parent_span_id`, `session_id`, `turn_id`, `role`, `phase`,
`status`, `tool_call_id`, `provider_request_id`, `execution_id`, `tool`, and `model`.
`generation` and `duration_ms` are finite nonnegative numbers.
Strings have a maximum of 512 characters.
The recorder redacts recognized bearer credentials, common provider token formats,
credential assignments, and credentials embedded in URLs.
The allowlist and omission of bodies are the primary content restriction.
Redaction does not make arbitrary text safe to store in a reference field.

`parent_span_id` requires an observed parent span.
Timestamps order the display and never establish a causal link.
Sessions, roles, retries, and tools retain observed IDs when the host supplies them.
The recorder does not infer model requests from tool activity.

`evidence_refs` accepts up to 32 path strings or objects containing `path` and `sha256`.
`input_refs` accepts up to 32 objects containing any of `kind`, `ref`, `digest`, `bytes`,
`first_event_id`, `tool_call_id`, and `source_version`.
`bytes` is a nonnegative integer and never becomes a token estimate.
References identify controlled artifacts. They do not embed the referenced contents.
Explicit Read-tool requests record the requested path and a bounded version digest when accessible within the project or plugin roots.
These pre-tool references do not prove a successful read or inclusion in the final model request.
Shell reads and unavailable paths remain unknown. Final input attribution requires separate host or gateway observations.

`metadata` accepts the following keys.

| Purpose | Keys |
| --- | --- |
| Actions and inputs | `command_digest`, `command_ref`, `cwd_ref`, `skill_path`, `source_path`, `source_version`, `input_digest`, `content_digest`, `content_bytes` |
| Results | `exit_code`, `tests_total`, `tests_passed`, `tests_failed`, `tests_skipped`, `outcome`, `missing`, `coverage` |
| Correlation | `retry_of`, `attempt`, `provider`, `request_digest`, `response_digest`, `task_id` |
| Collection | `reason_code`, `collection_error`, `lost_events`, `record_limit`, `byte_limit`, `budget_remaining` |

Values are bounded strings, integers, booleans, null, or up to 32 bounded strings.
`budget_remaining` instead accepts finite nonnegative seconds, including fractional seconds, or null.
The schema rejects additional metadata keys and nested arbitrary objects.
Command bodies and previews, stdout, stderr, prompts, responses, authentication headers,
environment dumps, hidden answers, and model reasoning have no accepted fields.
Full command results remain in their original controlled evidence artifacts.

`integrity` contains `status`, `errors`, and `lost_events`.
The status is `complete` or `partial`.
Errors are bounded code strings and lost events are a nonnegative observed count.

## Observed usage

`usage` requires `observed: true` and a `source` of `provider`, `host`, `gateway`, or `import`.
`source_ref` identifies the observed usage artifact.
The four counts are `input_tokens`, `output_tokens`, `cache_read_input_tokens`, and
`cache_write_input_tokens`.
Each count is a nonnegative integer or null. Missing counts become null.
Unknown counts never become zero.

Every counted request has an observed `provider_request_id`.
Multiple records for that ID count once, including observations from different sources.
Compatible missing fields can be filled by another observation of the same request.
Conflicting values make the affected count unknown and add `conflicting_usage`.
Retries with different provider request IDs count separately.

Input already includes cached input. `total_tokens` is input plus output.
Cache counts remain separate and are never added to input again.
The report includes subtotals of known observations, totals, sources, and role totals.
A missing request ID, missing usage, or a conflict prevents a complete total.
There is no per-file token allocation without observed provider attribution.

## Storage and limits

The run directory is `.shipwright/runtime/traces/<run-id>`.
Producer files occupy `writers/writer-00.jsonl` through `writers/writer-63.jsonl`.
A process acquires an unused file with exclusive creation and owns it for that run.
It never reuses an existing writer file.
The writer ID includes its runtime, PID, and a random suffix.
Python and Node claim the same slots without sharing an append target.

An event is at most 16 KiB. A writer file is at most 256 KiB.
The fixed 64 writer slots bound conforming producer data to 16 MiB per run.
The writer reserves space for a terminal `trace.incomplete` event when capacity is reached.
Existing events remain intact. New events are dropped after the terminal marker.
The reader independently bounds writers, records, bytes, and event count.

The recorder rejects symlink or junction traversal outside the project or run directory.
It also rejects linked writer files and symlink replacements.
These checks restrict local trace paths. They do not provide process isolation from a
hostile process that has the same filesystem privileges and can race directory operations.
Evaluation execution isolation remains an external controller responsibility.

A write failure returns `None` and prints one generic stderr warning per process and run.
If later writing succeeds, the next event reports the observed loss.
An in-process summary also reports pending losses.
If a process terminates while storage is unwritable, it cannot guarantee a durable loss marker.
External usage reconciliation remains necessary.

Runtime files are observational artifacts. Project fingerprinting must exclude this runtime
directory so recording a trace cannot invalidate canonical verification evidence.

## CLI report and ingest

The report command prints JSON.

```powershell
python scripts/agent_trace.py report --project C:/work/project --run-id r-example
```

`--write` atomically writes derived `events.jsonl` and `summary.json` in the run directory.
It does not alter the writer files.
The merged file contains valid, deduplicated events ordered for display.
Corrupt input is reported and never copied as raw content.
`--require-complete` exits with code 1 when observation is incomplete.
Local argument or filesystem errors exit with code 2.

The report flags missing start or end events, unknown usage or cache fields, missing parents,
unlinked model events, conflicting IDs or usage, corrupt or truncated records,
capacity limits, collection losses, and unreadable writers.
`run_outcome` is separate from trace completeness.
A completely observed failed attempt still contributes its recorded usage.
An observed run failure appears as `run_failed` without invalidating collection completeness.

`complete` describes consistency of the observed event set.
It does not prove that every host or provider request was captured.
A cost comparison requires external reconciliation of all roles, retries, recovery, and
auxiliary requests against a controlled provider or host usage source.
A trace with missing usage, association, or collection records cannot prove a cost win.

The ingest command accepts one normalized JSON metadata object from stdin or `--file`.
It makes no provider call.

```powershell
python scripts/agent_trace.py ingest --project C:/work/project --run-id r-example --file observed-usage.json
```

The object has `schema_version: 1`, `provider_request_id`, `model`, and `usage`.
Optional fields are `role`, `session_id`, `turn_id`, `span_id`, `parent_span_id`, and `evidence_refs`.
Imported usage requires `source_ref`.
Unknown envelope or usage keys, including raw request or response payloads, are rejected.
The entire import is limited to 16 KiB.
Exit code 0 means recorded, 1 means collection failed, and 2 means invalid local input.

Example normalized import follows. These numbers are synthetic fixture data.

```json
{
	"schema_version": 1,
	"provider_request_id": "observed-request-id",
	"model": "observed-model-route",
	"role": "author",
	"usage": {
		"observed": true,
		"source": "gateway",
		"source_ref": "controlled-usage/record-1.json",
		"input_tokens": 100,
		"output_tokens": 20,
		"cache_read_input_tokens": 80,
		"cache_write_input_tokens": null
	}
}
```

`scripts/trace_to_sqlite.py`, when supplied by an evaluation harness, remains a CPU profile
analysis tool. This module does not change or reinterpret CPU profiling artifacts.
