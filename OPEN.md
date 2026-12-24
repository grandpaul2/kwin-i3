# OPEN — kwin-i3's unfinished work

**State, not history**: rewrite it as things change, never append. If it isn't here or in
`LATER.md` (work held), it isn't open.
Every item leaves **done**, **won't-fix with a written reason**, or **as a line here with a next
action** ("none" is not one: an accepted item goes, its reason kept where the decision lives).
Waiting is not a next action either ("when it shows again", "when someone has used it"): such an
item goes, its facts kept in their homes, and a capture or a red brings it back as a new item.

Last reconciled: **2026-12-23**. `stable` is at `v1.8.0` (2026-12-14).

kwin-i3 is complete (`docs/philosophy.md`, "How it is offered"). What opens an item now: a bug
met in use, a Plasma or KWin update that breaks something, or the maintainer's own idea. The
scope and its reasons: `docs/plan.md`, "Scope".

## Open

**96. Client requests KWin applies that i3 ignores** (2026-11-07). An audit of the seam behind
`behaviour.md` V11 found the same shape in several places: KWin applies a client's request, or a
side effect of one, and kwin-i3 follows it where i3 refuses. Open, each its own diagnosis and spec, in order (a modal dialog carried with its window is item 146): (c) a client's own minimize (xdg
`set_minimized`, `WM_CHANGE_STATE`), which i3 rejects (`handlers.c:849-858`), where V7's reason
has it as the user's (a shown scratchpad window's is V7's send back to the scratchpad, whoever
asks; a refusal here would take that case too); (d) a client's maximize of a floating window, kept (V8 and R14 cover
tiling only); a fullscreen *floating* window's own move to another output, followed, where i3
ignores every request of a fullscreen container. Not yet traced: `_NET_WM_FULLSCREEN_MONITORS`
(V3's reason doesn't hold on X11), Wayland `set_fullscreen` with an output, a client's
`_NET_NUMBER_OF_DESKTOPS` (D6). V9 to say KWin 6.8.2 ignores a client's `_NET_WM_DESKTOP` and
sticky messages. Next: (c)'s diagnosis.

**146. A window moved with its modal dialog arrives unfocused** (2026-12-20). Move to Workspace N
on a window whose modal dialog is up (§5 A8): KWin carries the dialog, and N's most recent focus is
then the dialog, where i3's is the window moved (`con_move_to_workspace`). Neither the dialog's nor
the window's `desktopsChanged` tells which of the two was moved (KWin may emit either first,
`window.cpp:717-729`), and KWin's own focus on a move can put the dialog first again
(`requestFocus`). Nothing is out of reach. Next: a spec telling the moved one from the carried one by
a flag set where kwin-i3 moves a window and read by the other's handler in the same turn, and its
review (`spec-carried-dialogs-review.md` findings 1 and 3).

**148. `make test` no longer fits five minutes** (2026-12-22). Stopped at 290 s, it was still in its
last two scenarios of the alone tail (86; 87 not begun), where `docs/testing.md` P3 says ~4 min and
rule 2 allows 5; a run cut so also leaves its test KWin running. Next: split it in two targets, the
batch and the `# timing: alone` tail, each its own run, and P3 to name both.
