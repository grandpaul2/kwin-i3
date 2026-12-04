# OPEN — kwin-i3's unfinished work for now

**State, not history**: rewrite it as things change, never append. If it isn't here or in
`LATER.md` (work held until the Stage ends), it isn't open.
Every item leaves **done**, **won't-fix with a written reason**, or **as a line here with a next
action** ("none" is not one: an accepted item goes, its reason kept where the decision lives).
Waiting is not a next action either ("when it shows again", "when someone has used it"): such an
item goes, its facts kept in their homes, and a capture or a red brings it back as a new item.

Last reconciled: **2026-12-03** (the `stable` branch started at v1.1.0 on 2026-10-31; each move
after `docs/testing.md` P6's gate: green on the host and on Arch and PikaOS). `stable` is at
`v1.7.0` (2026-11-25, 88fdb83).

## Stage

**Now the beta**: before any release, the repo is public without an announcement, so a few early
users can run it: people new to Plasma who found other tiling scripts buggy, on Arch-based
(Plasma 6.8) and Debian-unstable-based (Plasma 6.7.4) distributions, on NVIDIA. Their bugs are
fixed as they come, hardening kwin-i3. The Stage's rules hold through the beta (lean testing,
`docs/testing.md`; fuzz and fault runs in `LATER.md`). Their desktops are theirs: their go to
reload (`AGENTS.md`). They run the `stable` branch, moved to main when main has passed
`docs/testing.md` P6 (the maintainer's use and word that it works, every scenario on the host and in both
containers), and tagged `v1.N.0`; a fix for their bug reaches `stable` sooner, as `v1.N.M`. A
public release is not decided yet (`LATER.md`).

## Heading

Flesh out what is there: more configurable and more reliable, so it works on any machine, set up
by someone who has never seen it. **Not** more of i3, but for what Plasma can't replace
(`docs/plan.md`'s test, rule 2: the scratchpad): the goal is i3's feel and basic window
management, with Plasma doing the rest. The scope and its reasons: `docs/plan.md`, "Scope"; the
audience and the lines drawn: `docs/philosophy.md`.

## Open

**79. The install and first run, built to `plan.md`'s "Install and first run"** (2026-11-01;
takes in item 26). Built: `make install` and `make uninstall`; the key override (`behaviour.md` §8, "Shared keys");
Plasma's own settings as rows on Workspaces and Window Rules, with the banner, their save and `make uninstall`'s
give-back (`behaviour.md` §11); the README's Install to match. Next: the install walked as a new user on stock CachyOS and PikaOS (`tools/box.sh`), step
by step, from `git clone` to the banner's Review…; and with the plugins not built: what the
banners and the Keys tab's greyed override then say. With it, one wording to settle:
`tools/install.sh`'s closing lines say the page's banner "names any Plasma setting kwin-i3
needs", where the README's Install step 4 has the banner for per-screen workspaces only and the
animations row optional; the two to say the same.

**91. The first training video** (2026-11-05). Built: `tools/video/` (`README.md` there), which
records a script inside the test KWin with Plasma, real apps and real input, and composes the mp4
with captions and keys. Scene 1 of the first video is scripted
(`tools/video/scripts/01-first-steps.txt`: open, focus by key and mouse, close, the split keys and
their indicator, the launcher). The video is one lesson built up like a language: each new key
used at once in a sentence, the most important ones again in later scenes. Next: settle whether
the split indicator, 1 px, reads on video (if not, a 2 px frame for the videos, i3's own border
width); then the later scenes, scripted with the maintainer: switching workspaces and moving a
window to one, then by mouse moving a tile, tabbed, stacked, swap, float and unfloat (the tool
needs a drag step for these, `behaviour.md` G1, G5, G9-G13). Music and narration come after the
video is scripted.

**96. Client requests KWin applies that i3 ignores** (2026-11-07). An audit of the seam behind
`behaviour.md` V11 found the same shape in several places: KWin applies a client's request, or a
side effect of one, and kwin-i3 follows it where i3 refuses. Open, each its own diagnosis and spec, in order: (b) KWin
carrying a window's transients to its desktop, and a modal dialog's parent with it (V13, `+`
with no reason): followed, where i3 moves the one container; (c) a client's own minimize (xdg
`set_minimized`, `WM_CHANGE_STATE`), which i3 rejects (`handlers.c:849-858`), where V7's reason
has it as the user's; (d) a client's maximize of a floating window, kept (V8 and R14 cover
tiling only); a fullscreen *floating* window's own move to another output, followed, where i3
ignores every request of a fullscreen container. Not yet traced: `_NET_WM_FULLSCREEN_MONITORS`
(V3's reason doesn't hold on X11), Wayland `set_fullscreen` with an output, a client's
`_NET_NUMBER_OF_DESKTOPS` (D6). V9 to say KWin 6.8.2 ignores a client's `_NET_WM_DESKTOP` and
sticky messages. Next: (b)'s diagnosis.

**119. Millisecond stamps in the test sink** (2026-11-15, from the release's 86 red; the rest of
the item is in `docs/testing.md` and `kwin-notes.md`). `tools/logsink.py` stamps `HH:MM:SS `,
which about 35 scenarios, `tests/fuzz/fuzz.py` and `tools/capture-read` (`[9:]`, a live capture's
`state.txt` too) read as 9 characters. Next: the stamp to `HH:MM:SS.mmm `, every `^.{9}`,
`cut -c10-`/`-c15-`/`-c17-` and `[9:]` moved by 4, `capture-read` reading old captures as well,
then `make test`.

**128. An X11 window's aspect ratio and size increments, for a floating size** (2026-11-25, from
item 121). i3's `floating_check_size` holds them (`floating.c:131-179`); kwin-i3 holds a floating
window's own minimum and maximum only (`behaviour.md` R20), as KWin keeps neither field for a
script and Wayland has neither. The helper could read an X11 window's `WM_NORMAL_HINTS` itself
and tell the script. Next: a spec (the helper reads them, the script's `checkSize` and
`sizeLimit` apply them, X11 only).

**129. A container floated whole keeps the focus when it moves to another output** (2026-12-03,
foundation sweep). `behaviour.md` T14 says "keeping focus", as i3's `floating_maybe_reassign_ws`
(`floating.c:490-519`); `nudgeFloating` and `floatedMovedTo` call `model.moveToWorkspace` and
the focus goes to the source workspace's next window. A lone floating window is right
(`joinShownWorkspace`). Next: a spec.

**130. Release gives back hidden scratchpad windows** (2026-12-03, foundation sweep). `release`
leaves a `__i3_scratch` window minimized and on all desktops (`sendOne` set both), against §12
P5's "KWin's state put back". Next: a spec (un-minimize, back on the focused workspace's desktop,
as `toShown`), with P5's wording.

**131. The model's smaller departures found by the sweep** (2026-12-03), each a spec of its own or
a row saying why: (a) one fullscreen window per workspace kept only for the moved con itself, not
a split holding one (`moveToWorkspace` `fsWin`, `moveToOutputDirected`; i3 `con.c:1403-1417`
searches inside, T10, T24); (b) Scratchpad Show of a shown container from another workspace
focuses its last focused window, i3 its oldest (`scratchpad.c:166-176`, T30); (c) a Meta press on
a tiling window with nowhere to drop is swallowed without focusing it, where i3 focuses
(`click.c:251-254`, `:277`; G4, as G3 already activates); (d) the helper reads `tilingDrag` by
substring, so a hand-edited bad value turns both drags off, not the default (§13,
`tilingdrag.cpp` `loadConfig`). Next: (a)'s spec.

**132. The widget's words and an old setting** (2026-12-03, foundation sweep). (a) The widget
still reads the old "Numbers only" (`numbersOnly`: `main.xml`, `main.qml`, `configGeneral.qml`,
the note after Q12), against `plan.md`'s "no migration": drop all four. (b) Its tooltips and
metadata say "shown" for i3's **visible** (`definitions.md`). (c) Its Style list's bare "i3" isn't
obvious cold (the README calls it "i3 (i3bar's buttons and colours)"). (d) The Keys tab's "On a key
conflict, kwin-i3's key wins:" names kwin-i3 in a control, against `style-settings-page.md`. (c)
and (d) are the page's and widget's look, judged live. Next: (a) and (b) as one widget change.
