# kwin-i3 — notes for agents

kwin-i3 is i3's window management as one KWin script and two KWin plugins. It is complete, and public as
is (`docs/philosophy.md`, "How it is offered"). This file holds every rule for an agent working here
(Claude Code, Codex, Cursor and others). `CLAUDE.md` loads it for Claude Code (`@AGENTS.md`). A person's
own preferences are in their global agent file and in a gitignored `CLAUDE.local.md`.

Definitions:

- **The maintainer** owns the project and decides what it does.
- **The desktop owner** is the person whose live desktop runs kwin-i3.
- **A go** is an explicit yes to a named change or action. An answer to a question is not a go.
- **The foundations** are `docs/philosophy.md`, `docs/plan.md` and `docs/behaviour.md`.
- **The hold** is kwini3hold, the effect that keeps the old layout on screen until the new one is drawn.
  Other terms are in `docs/definitions.md`. Row ids such as X7 and Y1 are rows of `behaviour.md`'s
  tables.

What to read:

- First: `docs/philosophy.md` (what the project is for, and for whom), `docs/plan.md` (the scope and its
  decisions), `docs/behaviour.md` (what the code does). `docs/README.md` says which doc holds which fact.
- Before changing code that touches a part of KWin: that part's section in `docs/kwin-notes.md`.
- `OPEN.md` lists unfinished work and `LATER.md` lists held work. They share one numbering, and their
  headers hold their rules. No other file lists open work.
- `CONTRIBUTING.md` says what an outside contributor can expect.

## How work lands

- The maintainer's sessions commit verified work to main and push it. `package/contents/code/main.js` is
  generated: on a conflict, run `make build` and commit the result. Do not merge it by hand.
- An outside pull request needs prior agreement (`CONTRIBUTING.md`). It follows this file. Its merge is
  the go.
- These need the maintainer's go: building a spec, a scope change, a new test, and a change to a
  foundation. The maintainer decides what the work does. Where they have not decided, the docs' defaults
  apply (`docs/philosophy.md`, "How a decision is made").
- Every change to `src/`, `plugin/`, `kcm/`'s C++, `widget/`, `style/` or `tools/capture`, bug fixes
  included, starts as a spec, and the spec is reviewed before any code is written. Exempt: changes to
  docs alone, and to the settings page's look, which the maintainer judges live.
- **A smaller change** is one feature or one fix, in the script or in one plugin. **A larger change** is
  any other, and any change whose size is in doubt.
- Specs and reviews are working notes. They stay outside the tree.

**A smaller change: one review**

1. **Spec.** It contains, in this order:
   - How i3 does it (source, file:line). Then each way the change differs from i3, with the reason
     (`docs/plan.md`'s reasons, the maintainer's decision among them). kwin-i3's own features are
     compared with i3 where they copy it: the widget's states, label and i3 styles copy i3bar. The rest
     of the widget is compared with Plasma's pager, except which windows a thumbnail draws: those on
     screen, as kwin-i3's tree shows them.
   - For a bug, the cause, named from evidence: the capture, a test-KWin trace or KWin's source.
   - What changes, and the `behaviour.md` rows and foundations it touches.
   - Every path the change runs through: other modifiers, the helper's filters, floating containers,
     other outputs, every animation and effect, with and without the plugins.
   - The runs that will check it: existing scenarios, or a new test if the maintainer gives a go.
   - The results of four searches: the faulty pattern across `src/` and `plugin/`; i3's whole path for
     it, including the parser (`parser-specs/`) and the shipped config (`etc/`); each KWin property or
     call the change makes, read in the installed KWin's source; and `tests/live` for the setting or
     function, before a scenario is named as its check.
2. **The spec's review.** Give an outside agent the spec and the code it touches, without your
   conclusions. Ask what is wrong, what breaks, what the smallest version is, and where the change
   differs from the cited i3 source without a reason. It writes its report to a file.
3. **The maintainer's go.** Tell the maintainer the review's verdict and the adjusted plan. A go on the
   spec covers everything it lists: foundation edits, probes and tests. Ask for a new go for anything
   the spec does not list, and for anything a later review changed.
4. **Build** in a worktree, to the spec. **Test** as `docs/testing.md` says. Put it **live** with the
   desktop owner's go ("Safety").

**A larger change: two reviews.** Steps 1 to 3 above, then:

4. **Build** in a worktree, to the spec.
5. **The diff's review.** Give an outside agent the spec and the diff, without your conclusions. Ask the
   same questions of the code. It writes its report to a file. Check each finding against the code, then
   fix it or answer it. Tell the maintainer what was found and what was done.
6. **Test** as `docs/testing.md` says. Put it **live** with the desktop owner's go ("Safety").

Also:

- A live change is done at the session's end unless a problem was reported. A person's confirmation is
  not an `OPEN.md` next action.
- Cite an `OPEN.md` number with its file: "`OPEN.md` item 14". The numbers have gaps.
- When the person asks to start or end a session, follow `docs/session-start.md` or
  `docs/session-end.md`. Where shared session steps are installed, those run these files.
- **The foundation sweep** reads the foundations, i3's source and the code against each other. Run it when
  the maintainer asks: `.claude/skills/foundation-sweep/` (Claude Code's `/foundation-sweep`; plain steps
  for other agents). Bring the maintainer only the conflicts between foundations.

## Safety: a live desktop runs this

These rules apply on every machine whose live desktop runs kwin-i3.

- **Test in `tools/testkwin.sh`**, which is headless and has its own bus and config. Do not test in a live
  KWin. Do not enable another tiling script beside kwin-i3.
- A machine's KWin loads `package/` from the checkout that `~/.local/share/kwin/scripts/kwin-i3` links to.
  `make build` in that checkout rewrites what KWin loads.
  - Run unmerged work, and any build with a fault or a debug trace, in a worktree: `git worktree add`,
    then `make tools` and `make plugin` in it. Do not run them on a branch in that checkout.
  - Do not start a build while `make test` runs from the same tree.
  - `make test` builds `src/` as it stands. Leave no trace lines in `src/`.
- **Nothing goes live without the desktop owner's go**, fixes included. A capture or a bug report asks for
  a diagnosis: the cause, a proposed fix and a test. The change needs a go. The reload needs another go.
- The reload re-tiles the windows once. Run in order:
  1. `busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting unloadScript s kwin-i3`
  2. `busctl --user call org.kde.KWin /KWin org.kde.KWin reconfigure`
  3. `isScriptLoaded`, to check it.
- These also reach the live desktop, and each needs a go: `make plugin-install` (loads into the running
  KWin), `make kcm-install` and `make widget-install`.
- Before showing a window on a live desktop, say so.
- To learn something about the live desktop, use a read-only query (D-Bus, the journal, config;
  `docs/kwin-notes.md`, "Config and D-Bus"), a test-KWin probe or the source. Ask a person to test at the
  desk when none of these can answer: what the person sees, or what they want.

## How a problem is worked

- **i3 first.** Open every answer about a bug, a capture, a design question or a plan with how i3 does it
  (source, file:line), how kwin-i3 copies it, and what KWin or Wayland prevents. Then give KWin's detail.
  Port i3 behaviour from i3's source (`src/move.c`, `src/tree.c`, `src/con.c`; the 4.24 release, not
  `next`), not from memory.
- **i3 by default.** The target is i3's look and feel as the maintainer sees it. The code does not have to
  match i3's code. A difference that the user sees needs a reason from `plan.md`. "Minor", "rare" and
  "nobody sees it" are not reasons. Without a reason, change it back to i3 or ask the maintainer. The
  look is the exception: matching Plasma is a reason, if it costs no performance.
- Workarounds where kwin-i3 meets KWin are expected (`docs/philosophy.md`, "Why on Plasma").
- Use i3's names for kinds of window: tiling, floating, dock, override-redirect. Sticky is a state of a
  floating window. The root window has no kind. Do not write "places itself" or "unmanaged".
- **Cause before fix.** Do not add a retry, a repaint or a second safeguard for a bug whose cause is not
  known. Find the cause from evidence: the capture; a test-KWin trace; KWin's source for
  the installed version (`rpm -q kwin`, then `invent.kde.org/plasma/kwin/-/raw/v<version>/src/...`); a
  web search; an independent agent's read. Then ask a person for a desk test.
- When a fix fails, or a second fix is proposed for the same problem, stop fixing. Map the whole problem:
  what i3 does, what KWin allows, measured. Then recommend an option with its cost and its value.
  Reverting is an option.
- When a test is red, probe until the cause is named and fixed. Do not record it as flaky. Exempt: a
  symptom of a trade the docs have accepted, such as the hold's 200 ms timeout letting a slow app flash on
  close. Check the docs' decisions first.
- Do not ask the maintainer a question they have answered, or one that the docs' defaults settle
  (`docs/philosophy.md`, "How a decision is made": the foundations, precedent, i3's source). In a plan,
  cite what settled each step. Bring the maintainer a question the defaults do not settle, or settle two
  ways, with a recommendation. Write the answer in the doc that holds that subject.
- When the maintainer decides against the defaults, state the case for the default once. Then follow the
  decision and record it. Style and feel are judged live, after building.
- When one piece of an agreed plan is rejected, remove that piece and change nothing else.
- Words a user reads (the settings page, the README, help text) are true of what the code does, and do not
  imply an opposite setting that does not exist.
- A settings control is understandable without prior knowledge. It asks for no window classes or regexes.
  It offers a list instead of a typed identifier. Its row has no side text.
- **The settings page is finished.** To add, move or remove anything on it, follow
  `docs/style-settings-page.md`, "Adding to the page": place and shape it from the page as it stands, and
  screenshot the whole tab before and after. It is done when the maintainer has judged it live.

## Finding bugs

- **A capture** is what `tools/capture` saves when its key is pressed (README, Install step 6): kwin-i3's
  log, kwini3hold's events, the pointer's events, the state, a screenshot and a note, in
  `~/.local/state/kwin-i3/captures/<time>/`. Read it first with `tools/capture-read DIR`, which prints one
  timeline in milliseconds with the key press last.
- kwin-i3's log is not in the journal. `debugLog` does nothing on a live desktop (`docs/debugging.md`).
- A capture, a bug report or a red test gets a diagnosis first: i3's behaviour, then the cause, named from
  evidence. Its fix is a smaller or a larger change ("How work lands"). Where a live test can show the
  fault, run that test before the fix and see it red.
- Bugs have been found where kwin-i3 meets KWin (hidden desktops, output unplug and replug, fullscreen,
  modal dialogs) more than in `tree.js`: `docs/kwin-notes.md`.

## Testing

`docs/testing.md` holds the rules and the list of runs. Testing exists to keep a change from breaking a
live desktop. Do no runs outside that list. No run takes over 5 minutes.

- Do not list a test as owed. The maintainer decides about a case the runs do not cover. A new test of any
  kind, a tool included, needs the maintainer's go and a stated case for it (rule 5 there).
- Before a rerun, rebuild what is under test: `make build` for the script, `make plugin` for the plugins,
  `make kcm` for the settings page's QML. Name the cause from the evidence first. Rerun once per fix.
- Before writing "no scenario drives it", search `tests/live` for every setting the change reads.

## Working rules

- Run `make format` before each commit. The formatters set the style (`docs/testing.md`, "Formatting and
  lint").
- Edit `src/`, then follow `docs/testing.md` P1. Change `docs/behaviour.md` in the same commit as the
  behaviour. `make build` (`build.sh`) writes `package/contents/code/main.js`: commit that file, and do
  not edit it by hand.
- Write a new KWin trap in `docs/kwin-notes.md`, and a decision in the doc that `docs/README.md` names.
  Write facts about the project in the repo, not in an agent's private memory.
- The repo is public and speaks for the project. Docs, comments, test labels and commit messages contain
  no names, no quotes from a conversation, no "X said" or "X decided", and no decision numbers or session
  stamps. They contain nothing about a person's machines, hardware, accounts or setup: that goes in the
  person's `CLAUDE.local.md`. State a rule as a rule. If it needs a reason, give the reason in one clause.
