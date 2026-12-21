---
name: foundation-sweep
description: kwin-i3's foundation sweep - read the foundation docs against each other, behaviour.md against i3 4.24's source, and the code against behaviour.md; settle what the docs settle, fix it, and bring the maintainer the rest as worked recommendations. Run every so often, or after a stretch of building.
---

# The foundation sweep

The foundations (`docs/definitions.md`, `docs/philosophy.md`, `docs/plan.md`) and their
precedents (`docs/behaviour.md`'s rows, `plan.md`'s standing decisions) decide what kwin-i3 does;
they are the defaults where the maintainer hasn't spoken, and the maintainer's decisions are
recorded in them (`philosophy.md`, "How a decision is made"). Building
drifts away from them: a stretch of work that follows i3 more closely, a rule changed in code
but not in its doc, a fact copied into a second home. The sweep finds that drift, settles each
piece from the docs, and brings the maintainer what the docs can't settle, each worked into
a recommendation. A difference from i3 is a finding only when it has no reason written down:
the target is i3's look and feel, not its code (`philosophy.md`, "How it treats i3").

It runs in six steps. Steps 1 and 3 use agents (and step 5's round two); the rest is the
session's own work, ending with an evaluation of the sweep itself. Any agent can follow it: where it says "agent", use whatever sub-agent your harness has; never an
orchestrator whose cost can't be bounded at launch.

## 0. Prepare

1. **i3's source, pinned**: the 4.24 release (`plan.md`, "i3 means the 4.24 release"), checked
   out once outside the repo:
   `git clone -q --depth 1 --branch 4.24 https://github.com/i3/i3 ~/.cache/i3-4.24`
   (`git -C ~/.cache/i3-4.24 describe --tags` says `4.24`). Every i3 citation is
   `src/<file>.c:<line>` in that tree.
2. **KWin's source, the installed version** (`rpm -q kwin`, `pacman -Q kwin`), for any reason (a)
   "KWin can't" a finding questions: `invent.kde.org/plasma/kwin/-/raw/v<version>/src/...`, a
   file fetched once into the working directory and named in the briefs, not by each agent.
   `docs/kwin-notes.md` first: most of what KWin can't do is already there.
3. **The base**: the last sweep is the last commit whose subject starts `Foundation sweep:`
   (`git log -1 --grep='^Foundation sweep:' --format=%h`; before any, the first commit,
   `git rev-list --max-parents=0 HEAD`). `git log --oneline BASE..HEAD` and
   `git diff --stat BASE..HEAD -- docs src plugin kcm widget` show what changed since; each
   brief gets that list, so agents read the whole area but look hardest where it moved.
4. **A working directory outside the repo** (the session's scratch directory) holding one file
   per area, so the findings survive the session's context. Nothing from it enters the tree
   (`docs/README.md`: a review is not kept as a file).
5. **The mechanical checks**, before any agent: `python3 .claude/skills/foundation-sweep/check.py`
   from the repo root (read-only; it takes about a second). It finds what a script can: a ≠ row naming no reason,
   an = row whose note carries a ≠, history and stamps in the standing docs, a broken table row,
   `behaviour.md` §11 against the code's defaults, and an i3 name cited (`` `name` (`file.c:N`) ``)
   that isn't at or around its lines (B still reads every citation the script can't). Fix those first, as settled at step 1; what
   is left goes to every finder as `CHECKED`, already found: the cheapest findings, and ones the agents
   miss. A new mechanical
   check, once a sweep shows one is possible, goes into `check.py`.

## 1. Find (agents, in the background)

One agent per area, launched together; the briefs are in `briefs.md` beside this file, each
given the base, the change list, the i3 path, the check's output and the output file. Five areas
by default, **each fact with one owner**, so nothing is found twice:

| area | reads | against |
|---|---|---|
| A. The foundations | `definitions.md`, `philosophy.md`, `plan.md`, `docs/README.md`, `AGENTS.md`'s rules; the words a user reads (`README.md`, `CONTRIBUTING.md`, the settings page `kcm/ui/`, the widget) | each other, i3's source, the code for the user's words; not `behaviour.md`'s tables |
| B. The i3 side | every `behaviour.md` row with an i3 mark (=, ≠, +); **every i3 citation**, in any doc | i3 4.24's source; `plan.md`'s reasons (a)-(h) |
| C1. The model | `src/tree.js`, `outputs.js`, `workspaces.js`, `rules.js`, `placement.js`, `settings.js` | `behaviour.md` §2-4, **§11 (its only reader)** |
| C2. The KWin seam | `src/kwin.js` but the tiling drag | `behaviour.md` §5, §6, §10, §12-14 |
| C3. The plugins | `plugin/*.cpp`, and `src/kwin.js`'s tiling drag and resize (their script side) | `behaviour.md` §1, §7-9 |

Fewer when little changed: merge C1 into C2, and C3 into C2 when `git diff --stat BASE..HEAD --
plugin` is under 200 lines; never more than six finders. The C areas compare
code with rows, a mechanical reading: run them on a cheaper model than the session's (Sonnet
where the harness offers it) and let the evaluation say whether they missed more. Each
area's file is read as its agent finishes.

**A finding** (every agent writes them in this shape):

```
### <area><n>. <one line>
- class: conflict | home | i3 | reason | code | words | word | hole
- where: <doc:line or row id>, <the other doc:line, row or src function>
- says / is: what the doc says; what is true, with the evidence (i3 file:line, src function,
  KWin file:line)
- severity: high (misleads a decision or a user, or the code breaks a rule) | medium | low
- settles by: step 1-3 of "How a decision is made" and how, or "step 4" (the maintainer) and why not 1-3
```

The classes: **conflict** two docs say opposite things; **home** a fact in two homes or the
wrong one (`docs/README.md`); **i3** i3 misstated or a citation wrong; **reason** a ≠ with no
reason (a)-(h), a reason that doesn't hold, or an = that is a ≠; **code** the code and
`behaviour.md` disagree; **words** what a user reads isn't true of the code; **word** a word not
`definitions.md`'s; **hole** a case the foundations don't settle, or settle two ways.

## 2. Settle (the session)

Merge duplicates across areas. Then, for each finding, run `philosophy.md`'s steps 1-3 yourself:

- **Settled by the docs, or by i3's source for something in scope**: it is a fix. Doc wrong:
  edit the doc. Code wrong: an `OPEN.md` item (one per behaviour) with i3's file:line and the
  doc row it breaks, or one stage of a build plan if there are many.
- **A gap the sources close** (the premise, i3's source, what KWin allows, the precedents
  settle it): the missing principle written into its home, as a proposal in the report.
- **The rest** (two foundations that conflict, a gap nothing closes, the product's direction):
  the maintainer's, each brought as a worked recommendation.

## 3. Check (agents)

Every finding of severity high, every finding settled as a code fix, every reason finding and
every finding for the maintainer goes to a **checker**: one agent not shown the finder's conclusion, given
only the claim and its citations, reading only the sources they cite, not the foundations
(`briefs.md`, "Checker"). A refuted finding goes; a partial one is restated as checked. Doc-only
findings the session can check with a grep are checked as it fixes them. The checker is cheap next
to a wrong fix: it narrows claims before they reach the maintainer.

## 4. Report to the maintainer

In the conversation, not a file. Short, numbered once, each number one topic:

1. **For the maintainer**, grouped by the foundation they would change. Each: the two
   sides, cited; i3's way (file:line); the precedents (row ids, decision numbers); the reasons
   (a)-(h) that bear; **the recommendation, written as the edit to the foundation**, with cost
   against value.
2. **The gaps closed from the sources**: each one line, the principle written and where.
3. **Fixed without asking**: counts per class and per doc, one line each; the notable ones named.
4. **Code mismatches**: the `OPEN.md` items or build-plan stages proposed, a line each. Code
   changes need the go; nothing goes live without the desktop owner's go.

## 5. Fix, then review again

- **Docs**: commit as settled, grouped by doc, the commit saying why; the conflicts' edits once
  the maintainer answers. A rule change edits its foundation in the same commit
  (`philosophy.md`, "The foundations stay true"), and **every doc that restates the rule**: grep
  for it (AGENTS.md restates `philosophy.md`'s decision steps; a restatement left behind is the
  commonest round-two finding). A row marked "being fixed" names its `OPEN.md` item,
  and the item names the row. Then `check.py` again: clean before round two.
- **Code**: by `AGENTS.md` and `docs/testing.md`'s lean runs: the go, the build, `make unit` and
  the changed scenarios, the go to reload. Long runs in the background with a recurring check.
- **Round two**: one fresh agent reads the edited foundations and the changed rows
  (`briefs.md`, "Round two"); its high findings are settled and fixed the same way. Two rounds
  at most; a third round's finding goes into `OPEN.md`.
- **Close**: the last commit's subject starts `Foundation sweep:` and says what the sweep
  covered (the base, the areas, the counts): the next sweep's base.

## 6. Evaluate the sweep

A sweep runs only once in a while, so each one is judged at its end, and the judgement improves
this skill for the next. Keep a tally from step 1 on, in the working directory, so the numbers
are measured, not remembered. Per area:

- **Yield**: findings, and how many survived settling and checking as real (fixed, a gap
  closed, a question for the maintainer). A finder whose findings were mostly refuted, duplicates or low needs a
  sharper brief; one that found nothing may cover too little or too much.
- **Precision**: refuted by the checker, or found wrong while fixing; the kind of mistake
  (cited from memory, read the wrong function, an inference stated as fact).
- **Misses**: what round two, the fixing, or the maintainer found that its area should have
  caught. A miss is the strongest signal: name the brief line that would have caught it.
- **Settling**: the conflicts the maintainer answered against the recommendation, and the
  findings settled at steps 1-3 that the maintainer would have settled otherwise. Either means
  a foundation, or the settling rule here, is unclear.
- **Cost**, weighed as heavily as yield: each agent's tokens and time (the harness reports them
  at the end), the tokens per real finding by area, and where they went: reading every
  foundation doc in every agent, whole files where the change since the base was small, sources
  fetched again by each agent (KWin's), a strong model on a mechanical comparison. Each sweep
  proposes at least one saving, with its estimated effect on cost and on misses.

Then a short evaluation in the conversation: what worked, what didn't, and **each proposed change
to `SKILL.md` or `briefs.md` as the edit itself** (an area split or merged, a brief line added
or cut, a class or a step changed, the budget). With the maintainer's go, the edits go in the
same `Foundation sweep:` commit. The tally itself stays out of the tree; only the improved skill
lands.

## Budget

Five finders, one checker, one round-two reader: seven agents, in small batches, each read by the
session. For a sweep over a few hundred commits, about 1.1-1.2M tokens: the finders about 200-300k
each, the checker and round two about 150k each; the mechanical checks, one owner per fact and a
cheaper model for the C areas keep it there.
