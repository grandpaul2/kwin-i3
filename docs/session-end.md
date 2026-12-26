# kwin-i3: the end of a session

This project's part of a session's end. It runs after the shared steps. Where those are not installed, also
rewrite `OPEN.md`, write what was learned in its doc, commit and push.

1. **What was learned**: write a KWin trap in `docs/kwin-notes.md`, a decision in the doc that
   `docs/README.md` names, and a working rule in `AGENTS.md`. A routine fix needs its commit message and
   nothing more.
2. **`OPEN.md`**: each finding of the session (a red test, a capture, a review comment) is fixed, closed as
   won't-fix with a written reason, or a line in `OPEN.md`. Work that waits on something outside the repo
   goes in `LATER.md` (its header has the rules). A change that went live this session is done unless a
   problem was reported with it.
3. **Tidy**:
   - `src/` has no debug trace lines: `git diff src/ | grep -n TRACE` is empty. `./build.sh` leaves
     `package/` the same as what will be committed.
   - `git worktree list` shows this checkout only. Look at what a leftover worktree contains, then
     `git worktree remove --force` it.
   - `pgrep -af 'tests/live/|testkwin.sh'` is empty. Stop a leftover test run by its PID.
   - Delete the captures handled this session from `~/.local/state/kwin-i3/captures/`: those fixed, and
     those whose `OPEN.md` item does not keep them. Keep the ones not reached, and write a line for each in
     `OPEN.md`.
4. **The live desktop**: if `package/` differs from what KWin last loaded, report it. Reload with the
   desktop owner's go.

The report adds: whether the desktop runs what is committed.
