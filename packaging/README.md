# Build the local distributions

From the Shipwright Git checkout, use Python 3.11 or newer and Git. Pass the full SHA of the release commit that supplies the recipe and payload. The output path must be new.

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output C:/path/to/new-release-dir
```

The build exports tracked files from the requested commit. It emits four extracted trees, four ZIP files, SHA-256 file manifests, and a `release.json` summary. Each ZIP contains its extracted tree at the archive root. Paths use forward slashes. File manifests sort paths by their UTF-8 bytes and record each SHA-256, a tab, the relative path, and a line feed. The tree fingerprint hashes that manifest. ZIPs use fixed timestamps and permissions with stored entries.

## Provenance

The accepted product starts at `c86d34b1c25d2061181b98cf43819a3c96ad8a31`, descended from recovered Codex package `131a211f61cdbf64f14cbecf66841f3643708eeb`. The package manifests retain the accepted product SHA as historical provenance and record the exact input as `source_commit`. The build checks the public skill directories against the input commit catalog at `skills/index.json`. A shallow checkout of the input commit is enough to build all four packages. It packages the retained runtime and documentation, with public discovery confined to `skills/`.

The recovered baseline omitted its original multi-host build recipe. This recipe reconstructs Codex marketplace wiring from the registered local market and uses the archived Shipwright `1.1.1-local.1` Claude Code and Cursor manifests as reference for their host-specific wiring. Claude uses its default `skills/` scan. Cursor declares the public skills path and uses the retained icon. The reconstruction excludes retired hook declarations, old bootstrap material, and the old Cursor flow-first rule. OpenCode reuses the accepted index builder and packages the complete payload with a local skills path.

See the distribution report in the Orca Run for the baseline archive hashes, manifest reference paths, and actual host validation.
