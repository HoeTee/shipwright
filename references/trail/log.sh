#!/usr/bin/env bash
# Append a well-formed row to a show-me-your-work decision log (TSV).
# Usage: log.sh <logfile> <phase> <decision> <why> <evidence> <result>
set -euo pipefail

if [ "$#" -ne 6 ]; then
	printf 'usage: log.sh <logfile> <phase> <decision> <why> <evidence> <result>\n' >&2
	exit 1
fi

logfile="$1"
shift

logdir="$(dirname "$logfile")"
if [ -n "$logdir" ] && [ "$logdir" != "." ] && [ ! -d "$logdir" ]; then
	mkdir -p "$logdir"
fi

# Use `>>` here, never `>`. A network mount can fail this test for a log
# that exists. Then the cost is one stray header line, not the rows.
if [ ! -s "$logfile" ]; then
	printf 'ts\tphase\tdecision\twhy\tevidence\tresult\n' >> "$logfile"
fi

# Keep a log inside a git worktree out of `git status` without editing `.gitignore`.
# A log that is already tracked or ignored is left alone; failures warn instead of dropping the row.
logdir_abs="$(cd "$(dirname "$logfile")" && pwd)"
if command -v git >/dev/null 2>&1 &&
	git -C "$logdir_abs" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
	logname="$(basename "$logfile")"
	if ! git -C "$logdir_abs" ls-files --error-unmatch -- "$logname" >/dev/null 2>&1 &&
		! git -C "$logdir_abs" check-ignore -q -- "$logname"; then
		{
			exclude="$(git -C "$logdir_abs" rev-parse --path-format=absolute --git-path info/exclude)" &&
				mkdir -p "$(dirname "$exclude")" &&
				printf '/%s%s\n' "$(git -C "$logdir_abs" rev-parse --show-prefix)" "$logname" >> "$exclude"
		} 2>/dev/null ||
			printf 'log.sh: could not add %s to info/exclude, so git status lists it\n' "$logfile" >&2
	fi
fi

ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# Strip tabs/newlines/CR so cells stay on one line, and prefix any cell
# whose first char a spreadsheet would parse as a formula (=, +, -, @, ")
# with a single quote. The skill expects this log to be read in
# spreadsheets, so attacker-controlled evidence (PR titles, filenames,
# generated text) must not become formula execution when a reviewer
# opens the file.
clean() {
	local v
	v=$(printf '%s' "$1" | tr '\t\n\r' '   ')
	case "$v" in
		=*|+*|-*|@*|\"*) printf "'%s" "$v" ;;
		*) printf '%s' "$v" ;;
	esac
}
printf '%s\t%s\t%s\t%s\t%s\t%s\n' \
	"$ts" "$(clean "$1")" "$(clean "$2")" "$(clean "$3")" "$(clean "$4")" "$(clean "$5")" \
	>> "$logfile"
