# LATER — work held

Work worth doing that waits for something outside this repo. Rules:

- An item lives in **one** file: it moves to `OPEN.md` when the maintainer brings it back, and
  comes out of here then. Numbers are shared with `OPEN.md` (the next free one, never reused).
- Like `OPEN.md`, state, not history: rewrite an item as it changes.
- An idea nobody has asked for, or a problem read in the source and never seen, isn't held here:
  a real gap is a known limit in its doc (`docs/behaviour.md`, `docs/plan.md`).

## Upstream

Reports for KWin, KConfig and Firefox, held until the maintainer chooses to send them.

**KWin's touch and tablet handlers overwrite the pointer's focus position** (KWin 6.8.3, probed;
`kwin-notes.md`, "Activation and focus"): every minimize change, stacking change and desktop switch
runs `InputDeviceHandler::update` for each device, and each writes its own position into the one
`focusMousePosition`, so under focus follows mouse a window that appears under a still pointer is
activated, against `window.cpp:2930-2935`'s own intent. kwin-i3 guards the scratchpad's show
(`behaviour.md` B5). A KWin bug report, the probe on branch `probe-show-focus` as its steps.

**kwriteconfig6 --notify loses its signal**: it sends KConfig's
`ConfigChanged` with a fire-and-forget `QDBusConnection::send` (`kconfig.cpp`, `notifyClients`)
and exits; on a slower machine 4 writes in 30 reached the file but never the bus. A KConfig bug
report (flush before exit). The tests send the signal with gdbus instead (`tests/live/lib.sh`,
`set_layouts`).

**Firefox's screen share names no parent window** (from a capture):
the portal's picker came up a plain Normal window, not transient (KWin makes a Wayland window
transient only from `set_parent` or the portal's `parent_window` through xdg-foreign,
`xdgshellwindow.cpp:1165`), so it isn't attached to Firefox on any compositor. kwin-i3 floats the
portal's dialogs by a default rule (`behaviour.md` §3); a Mozilla bug report, once Firefox's
source confirms it passes `""`.

**A full-screen effect's end turns Show Desktop off** (probed):
`EffectsHandler::setActiveFullScreenEffect` calls `setShowingDesktop(false)` when an effect
starts and when it ends (`effecthandler.cpp:451`), so Show Desktop turned on during a desktop
switch's Slide is undone when the slide finishes, and the hidden window activated. Ending it when
an effect starts makes sense (Overview); when one ends, a KWin bug report.
