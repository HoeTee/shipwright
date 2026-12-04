# Shipwright

Shipwright provides 52 public skills for understanding, planning, building, reviewing, and verifying a change. Start with `shipwright-flow` to select a playbook. Keep the complete plugin folder together so skills can resolve their shared references, scripts, assets, and private Orca adapter.

## Local installation

Extract the ZIP for your host into a persistent directory. Each plugin root contains `distribution.json` with the exact version and source commit.

| Host | Install or test the extracted package | Start a task |
| --- | --- | --- |
| Codex | Run `codex plugin marketplace add "<extracted Codex marketplace>"` and `codex plugin add shipwright@shipwright-local` in the intended Codex profile. For an existing market with that name, update its existing entry to the versioned package directory. Then start a new session. | `$shipwright:shipwright-flow` |
| Claude Code | Run `claude --plugin-dir "<extracted Claude Code folder>"` for a session-local test. To persist it, run `claude plugin marketplace add "<extracted Claude Code folder>"` and `claude plugin install shipwright@shipwright-local`, then start a new session. The historical remote one-command install form requires Claude Code 2.1.292 or newer. | `/shipwright:shipwright-flow` |
| Cursor | Copy the entire extracted Cursor folder to `~/.cursor/plugins/local/shipwright` (`%USERPROFILE%\.cursor\plugins\local\shipwright` on Windows). Reload the window and check Customize → Plugins. Local imports must be allowed by the account or organization policy. | Ask the agent to use `shipwright-flow`. |
| OpenCode | Add the absolute path to the extracted OpenCode folder's `skills/` directory to your OpenCode configuration. Use forward slashes in a Windows JSON path. The included `opencode.json` can be used for discovery when running from the package folder. | Ask the agent to use `shipwright-flow`. |

For OpenCode, merge the path into the existing skill list in your user or project config:

```json
{
  "skills": ["C:/path/to/shipwright/skills"]
}
```

The OpenCode `skills/index.json` catalogs the public skill folders. Use the local package for normal operation so references and tooling outside the catalog remain available. Run `opencode debug skill` to inspect discovery. The optional `scripts/run_opencode_verified.py` wrapper checks verification completion for an OpenCode CLI run.

[Codex plugin packaging](https://developers.openai.com/plugins/build/plugins) · [Claude Code manifest](https://code.claude.com/docs/en/plugins/manifest-reference) · [Cursor plugin template](https://github.com/cursor/plugin-template) · [OpenCode skill discovery](https://opencode.ai/docs/skills/)

## Verification and recovery

Use Python 3.11 or newer for Shipwright's Python tools and Node.js 20 or newer for HTML reports. Project-specific checks may require the project's own toolchain.

Run `python "<plugin-root>/scripts/check_distribution.py" --root "<plugin-root>"` to check packaged resources and manifest paths. The [verification lifecycle](references/verification-lifecycle.md) describes how to record checks and resume work. See the [delivery procedure](references/delivery.md) for the explicit delivery checks.

Shipwright registers zero hooks. For a legacy Codex profile, preview retired Shipwright hook rows with `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG`. During an authorized upgrade, preserve the prior package and run the same command with `--apply` against the explicit profile while its host is stopped.

The private Orca adapter is loaded through the [shared dispatch procedure](adapters/dispatch.md) when an eligible Orca coordinator is present.

See [LICENSE](LICENSE), the [Pstack attribution](skills/shipwright-flow/playbooks/attribution.md), and the [vendored renderer notices](scripts/vendor/answer-me-with-html/README.md).
