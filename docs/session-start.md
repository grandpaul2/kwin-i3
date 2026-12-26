# kwin-i3: the start of a session

This project's part of a session's start. It runs after the shared steps. Where those are not installed,
first run `git fetch -q`, `git status -sb` and `git worktree list` (report a leftover worktree), and read
`OPEN.md` and the headings of `LATER.md`.

1. **GitHub**: run `gh issue list` and `gh pr list`. Report one line for each result. No reply is owed
   (`CONTRIBUTING.md`).
2. **The live desktop**, read-only. Skip this step on a machine that has no
   `~/.local/share/kwin/scripts/kwin-i3`.
   - Check that kwin-i3 runs: `busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting isScriptLoaded s kwin-i3`
   - List its errors since the live KWin started: `journalctl --user -b --no-pager -o short-iso _PID="$(pgrep -o -f '^/usr/bin/[k]win_wayland --wayland-fd')" | grep -E 'kwin-i3|main.js|kwini3' | tail -5`
     The command selects by the live KWin's PID, because test KWins log as `kwin_wayland` too. Compare the
     times with `git log`. Ignore a warning logged before the commit that fixed it.
3. **Captures on this machine**: `ls -t ~/.local/state/kwin-i3/captures/`, if the directory exists. Each is
   something the person at this desk saw go wrong. All are new except those an `OPEN.md` item names as
   kept: the session that handles a capture deletes it. Start a diagnosis with `tools/capture-read DIR`
   (`docs/debugging.md`). A fix starts as a spec, reviewed before any code (`AGENTS.md`, "How work lands").

The status adds: open issues and pull requests; whether kwin-i3 is loaded, and its errors since login; the
number of captures waiting and the newest one's time.
