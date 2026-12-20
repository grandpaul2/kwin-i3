# OPEN — kwin-i3's unfinished work

**State, not history**: rewrite it as things change, never append. If it isn't here or in
`LATER.md` (work held), it isn't open.
Every item leaves **done**, **won't-fix with a written reason**, or **as a line here with a next
action** ("none" is not one: an accepted item goes, its reason kept where the decision lives).
Waiting is not a next action either ("when it shows again", "when someone has used it"): such an
item goes, its facts kept in their homes, and a capture or a red brings it back as a new item.

Last reconciled: **2026-12-20**. `stable` is at `v1.8.0` (2026-12-14).

kwin-i3 is complete (`docs/philosophy.md`, "How it is offered"). What opens an item now: a bug
met in use, a Plasma or KWin update that breaks something, or the maintainer's own idea. The
scope and its reasons: `docs/plan.md`, "Scope".

## Open

**96. Client requests KWin applies that i3 ignores** (2026-11-07). An audit of the seam behind
`behaviour.md` V11 found the same shape in several places: KWin applies a client's request, or a
side effect of one, and kwin-i3 follows it where i3 refuses. Open, each its own diagnosis and spec, in order: (b) KWin
carrying a window's transients to its desktop, and a modal dialog's parent with it (V13, `+`
with no reason): followed, where i3 moves the one container; (c) a client's own minimize (xdg
`set_minimized`, `WM_CHANGE_STATE`), which i3 rejects (`handlers.c:849-858`), where V7's reason
has it as the user's (a shown scratchpad window's is V7's send back to the scratchpad, whoever
asks; a refusal here would take that case too); (d) a client's maximize of a floating window, kept (V8 and R14 cover
tiling only); a fullscreen *floating* window's own move to another output, followed, where i3
ignores every request of a fullscreen container. Not yet traced: `_NET_WM_FULLSCREEN_MONITORS`
(V3's reason doesn't hold on X11), Wayland `set_fullscreen` with an output, a client's
`_NET_NUMBER_OF_DESKTOPS` (D6). V9 to say KWin 6.8.2 ignores a client's `_NET_WM_DESKTOP` and
sticky messages. Next: (b)'s diagnosis.

**145. A resume may reset each output to its lowest workspace** (2026-12-16). KWin 6.8 on NVIDIA
removes every output on resume and adds it back (KDE bug 527654); if kwin-i3 reads that as a lost
output's return, M4 (i3's `init_ws_for_output`) shows its lowest workspace, not the one it
showed. Seen after a disable and enable of one output, which is M4 as written. Next: one sleep
and wake on the desktop, then a capture (Meta+Shift+B), to read whether `screensChanged` saw the
outputs go and come back; if it did, a spec for M4 showing a returning output's last workspace,
the ≠ with that reason.

**146. A window moved with its modal dialog arrives unfocused** (2026-12-20). Move to Workspace N
on a window whose modal dialog is up (§5 A8): KWin carries the dialog, and N's most recent focus is
then the dialog, where i3's is the window moved (`con_move_to_workspace`). The dialog's
`desktopsChanged` follow puts it ahead (`restoreAfterMove`). Seen in a test KWin; nothing is out of
reach. Next: a spec, the carried dialog taking its place behind its window in N's focus order.

**147. `53-hold`'s snapshot cost is red now and then** (2026-12-20): 7.4-7.8 ms against 4.2, on
two trees alike. It reads the slowest snapshot since the effect loaded, and the slow one is the
first ever, only when it comes about 30 ms after KWin's first window: a GTK window lands 26 px
short of its tile, is asked again (`BOUNDS`), and the second size opens a hold of its own. Every
later snapshot is under 1.4 ms. Next: decide from the event times whether `BOUNDS` should be inside
the newcomer's hold; if not, the check reads the snapshots after the first.

**137. Defaults from the maintainer's own setup** (2026-12-04). The look in use on the
maintainer's desktop reads as "a slightly cleaner, modern, slightly Plasma-fied i3": the i3bar
Plasma Style with the Panels row applied (the panel at the top, 24 px, full width, not floating),
the workspace widget in the i3 style (i3bar's colours) with its label at 12 pt in that 24 px bar,
the group title font at its default (a 22 px row), `gapsInner` 0, `roundedCorners` off; everything
else at its default. Next: a proposal weighing each as the default (a change to a default and its
row; the style and panel are Plasma's, so a default there is an optional row ticked by the user,
`docs/plan.md` "Install and first run").
