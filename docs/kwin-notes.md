# KWin as found: the traps

What KWin 6.7.5 (and Plasma around it) actually does where it surprises, read from its source
or probed in the test KWin. Read the section for the
part of KWin you are about to touch before you touch it. kwin-i3's *answer* to each lives in
`behaviour.md`; this page is KWin's side only.

Sources: KWin's source for the installed version (`rpm -q kwin` / `pacman -Q kwin`, then
`invent.kde.org/plasma/kwin/-/raw/v<version>/src/...`; `git clone --depth 1 --branch v6.7.5`
works too). Plasma 6.8 dropped the X11 session, not Xwayland's windows (`X11Window` is still in
6.8.2). Add a line when you find one; correct a line in place.

## Tiles (`src/tiles/tile.cpp`, `customtile.cpp`)

- `Tile::manage` lists a window but places it (`requestTile`) only if the tile's desktop is current;
  on a hidden desktop `w.tile` stays null, and a second `manage()` returns early for a listed window.
- `Tile::isActive`: only a tile on its output's **shown** desktop resizes its windows. Pick tiles by
  the window's own output: another output's tile takes the call and changes nothing.
- `requestTile(nullptr)` (unmanage) restores the window's pre-tile geometry, fullscreen or not.
  On Wayland the script can't read that restore in the call: `frameGeometry` changes only on the
  client's commit when the size changes (`xdgshellwindow.cpp` `moveResizeInternal`), and neither
  `geometryRestore` nor `moveResizeGeometry` is a script property.
  A plugin can set it (`Window::setGeometryRestore`, public): set before an interactive move of a
  tiled window starts, the tile exit takes it, the pointer keeping its fraction (`window.cpp:3858-3870`).
  The script's `tileChanged` is `commitTile`'s, on a Wayland client's ack (`xdgshellwindow.cpp:667-669`),
  after that size is drawn.
- **No maximized hint for a tiled window**: `maximize` takes the window out of its tile
  (`XdgToplevelWindow::maximize` → `exitQuickTileMode`, 6.8.4 `xdgshellwindow.cpp:1795-1797`), so
  kwin-i3 can't tell a tiled window it is maximized as i3 does (`x.c:837-868`), and KDE apps save
  their tiled size (`behaviour.md`, "A floating window's size").
- `setPadding` / `setRelativeGeometry` moveResize every window listed in the tile, fullscreen or
  not; KWin keeps a fullscreen window listed in its tile until a rebuild.
- `Tile::manage` refuses a fullscreen window (`isResizable` is false while fullscreen is requested).
- A window's scripting `tile` is the **requested** tile (`window.h` `READ requestedTile`), cleared
  by the unmanage itself, not on the client's ack: safe to decide from (probed with a SIGSTOPped client).
- A plugin's `quickTileMode()` is the **committed** tile, which a Wayland client takes only on its
  ack (`commitTile`); `requestedQuickTileMode()` is the request. A floating window tiled while its
  client is stopped stays committed None: a test of `quickTileMode()` alone sees it floating
  (probed on 6.8.2: the helper declined a Meta press on it, and KWin's own move took it). The
  plugins decide from either (`plugin/customtiled.h`). The mirror stays: a window just floated
  reads requested None, committed still Custom, so it counts tiled until its client's ack.
- Every tile has a hidden minimum of 15% of the screen (`tile.h` `m_minimumSize`), inherited by
  children. A tile minimum also blocks the in-between steps of moving several edges, so sizes never
  settle: clear minimums while setting sizes.
- Setting one tile's `relativeGeometry` moves its neighbours' shared edges: one pass in order can
  leave a stale edge. `CustomTile::setRelativeGeometry` pins a changed edge with no tile beyond it
  to 0 or 1 and compares exactly, and clamps a root to (0,0,1,1): no negative inset.
  `setSizesStable` repeats up to four passes. The warning names each tile still moving, the rect
  asked and the one KWin kept.
- **A tile's rect stores its four edges** (`core/rect.h` `RectF`: `m_left`, `m_right`, ...), but a
  script reads and writes x, y, width and height: KWin builds a written rect's right edge as
  `x + width`, and a script reads `width` as `right - left`, rounded. For edges that aren't short
  binary fractions the edge read back, or written back, is often an ulp off (on 2560 px, for 384
  of the 2556 split positions). KWin compares edges exactly and pins an outer one that
  "changed" to 0 or 1 (above), where `windowGeometry` gives the window the full padding: 1 px
  short, on some passes and not others, so every window of a workspace shifted by a pixel at a
  split, a layout change or a focus change inside a tab group. So every edge kwin-i3 writes is a
  multiple of 2^-20 (`grid()`), the root's included: every sum and difference is then exact, an
  edge reads back as written, and nothing is pinned. KWin's own edge moves (`setLeft`,
  `intersected`, a split's halves) keep the grid. A tile already pinned stays so under any write:
  `edgesIntact` (exact) fails and the workspace is rebuilt once.
- Padding is one number per tile (`tile.h:33`). `windowGeometry` gives an edge at the screen's
  border (relative 0 or 1) the full padding, others half (`tile.cpp:171-178`). Edges are rounded to
  whole logical pixels first, so an odd padding puts every window on a half pixel (text shifts on
  redraw). A padded tile has no anchors, so apps are never told "tiled".
- A side pinned all the same (a user's drag of an outer side) is measured from the root's edge
  (`windowRect`, `pinned`), and the window put back when KWin's own request for the short rect
  lands after the pass (`refitOnFrameChange`), until the next pass rebuilds the tiles.
- App minimum sizes exclude the decoration.

- **A leaf tile holds several windows** at the same geometry (`Tile::manage` keeps a list): KWin
  lays them over one another, the stacking order deciding which shows. Activating one raises it;
  closing one leaves the others listed. An **empty** leaf tile stays (KWin removes no tile by
  itself), and its minimum can be zeroed like any other's. kwin-i3's tabbed and stacked groups
  rest on both (probed in the test KWin: a bar tile, then one leaf holding three windows).
- A vertical tile can't sit in a vertical parent (`split()` adds a sibling instead): a group's
  bar-over-content pair merges into a vertical parent, and its bar's px come from its own kids.
- Scripts have `workspace.raiseWindow(w)` (6.7.5 `workspace_wrapper.h:471`): above all others in
  its layer, so not above a kept-above (floating) window.
- **A tile held across a pass is gone**: kwin-i3's passes make new tiles, so a `w.tile` kept in a
  variable reads `undefined` after one, and two tiles are never compared by identity. Ask the
  question another way (whose root it hangs from: `workspace.rootTile(output, desktop)`).
- **A cancelled interactive move re-tiles by position** (6.8.3 `window.cpp:1069-1076`): back to
  the start geometry, then `setQuickTileMode(Custom, start centre)`, which picks whatever custom
  tile is under that point now, not the one the move started from. A release at a screen edge
  sets a quick tile instead, one whose root is no custom root tile. **The pick is among the root's
  descendants only** (`RootTile::pick`, `customtile.cpp:458-481`), and kwin-i3 tiles a window
  alone on its workspace in the root tile itself: a cancel finds no tile and untiles it
  (`window.cpp:3780-3786`), to its restore geometry (probed). `endInteractiveMoveResize` of a move
  that never stepped leaves it in its tile.

## Windows and Wayland clients (`window.cpp`, `xdgshellwindow.cpp`)

- **A hidden Wayland window (its desktop not current on its output) gets no frame callbacks, never
  acknowledges a configure, and KWin applies no size change to it until it does.** Never ask a
  hidden window for a new size. A hidden Electron client never acks a move either: `sendToOutput`
  is then a no-op forever.
- A same-size move is applied synchronously inside the caller (`moveResizeInternal`); a resize waits
  for the client's commit, so a check right after a resize reads the old frame.
  `frameGeometryAboutToChange` fires first either way, even when nothing changes, and
  `Window::moveResize` has no equality guard: the same rect written again to a client that
  doesn't answer is a new configure and a new announcement each time, which the hold takes for a
  layout change and waits out (so `refit` asks once per frame and tile). Windows of one
  layout change land 2-13 ms apart (240 Hz monitor). So a position worked out against a window's
  frame just after it was told a new one is against the old (a floated group's bar drawn
  mid-window): work from the rect it was told. A `moveResize` outside an interactive resize sends
  every new size on with no pacing (6.7.5 `xdgshellwindow.cpp:262-279`), and no Resizing state.
- KWin sends no configure when the size asked is the size the window has (a swap of two equal halves
  only moves them): an answer still in flight lands after a refit that saw "fits". A watch for late
  frames must be scoped to the tile it was set for.
- A client may set its own size and KWin accepts it after the fact (Firefox does; GTK 3/4 test
  clients can't); an oversize is clamped to the monitor.
- `configure_bounds` is sent only with a 0x0 configure (`sendRoleConfigure`) and never again when
  the decoration goes; plain GTK 4 clamps even an explicit tiled size to them.
- Fullscreen: `isFullScreen()` is the *applied* state. On the commit, the frame changes **before**
  the flag (`handleNextWindowGeometry`, then `handleStatesAcknowledged`), both going in and coming
  out: look again a moment later (kwin-i3 waits 150 ms). A pending fullscreen request makes
  a Wayland window's `resizeable` false (`isRequestedFullScreen`) while `fullScreen` is still
  false, and `Tile::manage` then refuses it, before letting go of any tile it was in; `resizeable`
  has no change signal, and a request cancelled before the ack fires no `fullScreenChanged`.
  X11 has no pending state, but its `resizeable` is also false for a Motif no-resize window
  without NET support and for a forced position. A fullscreen window is on the top layer only
  while active (`isActiveFullScreen`).
- `PlacementTracker::restore` (6.8.2) saves each window's state per set of outputs and puts it back
  at every output change (a fullscreen included) when the window's state is unchanged since it was
  saved or last restored, or when its output went away. Every monitor asleep is a set of its own
  (KWin's 1920x1080 placeholder output): leaving it re-requests a fullscreen saved for the real
  monitors, which a probe reproduces with three outputs swapping {0,1} for {2} and back. KWin
  refuses to disable the last output from a config change, so the placeholder itself can't be.
  The placeholder's saved state outlives the session that saved it: a window not fullscreen the
  last time every monitor slept is sent "not fullscreen" as they go (a suspend: the client
  answers only on waking), then "fullscreen" again on waking. A page's own fullscreen (a video in
  Firefox or Chromium) ends at the first and doesn't come back with the second: the window wakes
  in the browser's fullscreen of the whole page. A script can cancel the first unseen (6.7.4 and
  6.8.3): `restore` runs in `updateOutputs` just before `outputsChanged` (the script's
  `screensChanged`, same call stack), and a Wayland client's configure waits on a 0 ms timer
  (`scheduleConfigure`), so `fullScreen = true` there reaches the client as no change. The window
  then reads `fullScreen` true and `resizeable` true (`isResizable` is false only while fullscreen
  is requested). Probed with real Firefox 160 and Chromium 157 swapping two outputs for one.
  The other way too: a window once fullscreen in a set of outputs is saved so for it (`restore` ends
  by saving the *requested* state, and `fullScreenChanged` corrects only the set in use), so every
  later entry to that set asks for fullscreen again, however long ago the window left it on the real
  monitors. A client frozen by the suspend answers on waking, after the outputs are back. The
  request is withdrawn the same way, `fullScreen = false` in `screensChanged` (6.8.4); KWin then
  puts back its saved rect from before that fullscreen, and its saved state stays, so it asks at every entry.
  Monitors that keep their hot-plug line in standby never reach the placeholder.
  To a script the placeholder is an output named `Placeholder-1` (6.7.4, 6.8.4
  `placeholderoutput.cpp`), and each way the outputs change in one
  `screensChanged`: every real output out as it comes in, and all of them back as it goes (NVIDIA;
  KDE bug 527654). More `screensChanged` come around it with the outputs and their rects unchanged:
  KWin restores nothing at those (`outputLayoutId`).
- A monitor unplugged under a fullscreen X11 window in its tile: the window passes through its
  pre-tile size (the tile's unmanage) and KWin puts it fullscreen on the remaining monitor in the
  same millisecond; on replug it comes back covering its own (probed on 6.8.2). Nothing for
  kwin-i3 to refit.
- `PlacementTracker` re-requests fullscreen, and puts a returning monitor's windows back on it,
  **after** a script's replug reconcile.
- **An X11 `_NET_WM_MOVERESIZE` warps the pointer to the request's root point, then starts the
  move** (6.8.3 `events.cpp:615-636`, `performMousePressCommand(MouseMove)` at
  `window.cpp:2150-2168`). A second request while the first move runs warps again: that motion is a
  step of the first move (the position is set before the filters, `pointer_input.cpp:268-286`, and
  a zero delta still steps through snapping, `window.cpp:1697-1715`), which untiles a tiled window
  (`:1206-1223`); then it ends the first move as a success, not a cancel (`:2155-2157`), and
  starts another. Steam sends two in one batch (probed with two requests from a test client).
  The request is ignored unless KWin holds the button it names (`events.cpp:622-630`); in a test,
  press it within one `inject.py` call, which is one libei device.
- An X11 client's own move request (`X11Window::configureRequest`) is run as an interactive
  output change: a window landing on another output has its desktop swapped for that output's
  current one (`finishInteractiveOutputChange`, `window.cpp:4593`), and kwin-i3 hears
  `outputChanged`, then `desktopsChanged`. KWin ignores the request from a window in a tile
  (`requestedQuickTileMode() != None`; a custom tile is `Custom`), but only from a window that
  doesn't want no decoration (`m_wantsNoDecoration`, Motif hints: a borderless game in its tile is
  moved). A fullscreen window's ConfigureRequest is refused before any of this
  (`configureRequestEvent`, `events.cpp:451`); its `_NET_MOVERESIZE_WINDOW` is not
  (`NETMoveResizeWindow` calls `configureRequest` directly). `sendToOutput` (Move to Screen) lands
  a fullscreen window covering the new output (`ensureSpecialStateGeometry`) before its desktop
  swap; a client's own move lands where it asked. No signal tells a script which of the two moved
  a window: `desktopsChanged` carries no cause.
- `Tile::manage` lists a window but requests the tile (`requestTile`) only when the tile's desktop
  is current on its output (`tile.cpp:377-425`): a window listed in a hidden workspace's tile has
  `w.tile` null and no quick-tile mode, so KWin runs its client's move requests.
  A window tiled while shown keeps its requested tile when its desktop is hidden (`w.tile` set,
  its moves still refused); only one tiled while hidden is exposed. Its move to another output
  appends that output's current desktop and removes the old output's current one, which isn't
  its own: it ends on two desktops (probe, 6.8.2). The order a script hears for any move to
  another output: `outputChanged`, then `desktopsChanged`, in one turn.
- A Wayland transient is type `Normal` (check `isDialog` / `isModal` / `transientFor`).
  Every app's Wayland window is: KWin sets a type only from Plasma's shell roles, and Qt uses the
  xdg-dialog protocol only for a modal window. A dialog with no parent and no modality looks like
  a main window (`behaviour.md` R7).
  `normalWindow` is type Normal only: an X11 dialog/utility/splash isn't one.
- `Window::setDesktops` ties a window and its transients both ways (`window.cpp:730-742`), but only
  on a later `setDesktops` on the dialog, not when it opens. Moving a window with a modal dialog
  moves both and briefly gives them two desktops. Give a modal dialog a desktop directly.
  The order (6.8.4 `window.cpp:695-735`): the window's own desktops, then `setDesktops` on every
  transient (their `desktopsChanged` first), then, for a modal window, on its main windows; the
  window's own signal last. A non-modal transient given a desktop of its own afterwards keeps it and
  moves only its own transients.
- GTK maps a dialog child before its parent window (the dialog's `windowAdded` comes first).
- `isHidden()` leaves Show Desktop out; `isShown()` counts it (`window.cpp:4518/4521`). A hit test
  needs `isShown()` and `isOnCurrentActivity()`. A script has neither `isShown` nor the Show Desktop
  flag, but hears `hiddenByShowDesktopChanged` (no argument; probed). Show Desktop hides every
  window but docks, desktops, their transients, unmanaged and input-method ones
  (`breaksShowingDesktop`, `workspace.cpp:1743`), and one of those opening ends it. `isOnCurrentDesktop` is per output.
- A window given a desktop its monitor doesn't show is hidden.
- `Window`'s delayed-move API (`dontInteractiveMoveResize`, `start/stopDelayedInteractiveMoveResize`)
  is `protected`: a plugin can't cancel a move KWin armed, and a title-bar press arms one by a timer.
- Shift held during KWin's interactive move means "drop into a custom tile" on release.
- KWin's window actions (Meta+left move, Meta+right resize) fire only when the modifiers equal
  `CommandAllModifier` exactly (6.7.5 `input.cpp:1299`): Meta+Shift+left reaches the app.
- With xkb's `grp:alt_shift_toggle` (Alt+Shift switches the layout) and the window-action
  modifier set to Alt, an Alt+Shift+left press doesn't arrive as Alt+Shift: the layout switches
  and nothing floats (probed on 6.8.2). Alt+left and Alt+right are unaffected.
- An app's own move request (`xdg_toplevel.move`, a header bar's drag) is run as KWin's own move
  command (`handleMoveRequested`, `xdgshellwindow.cpp:1045`): no input filter sees it, as for Move
  Window and the window menu's Move. `endInteractiveMoveResize` and `cancelInteractiveMoveResize`
  (public) stop one, but not inside `interactiveMoveResizeStarted`: `startInteractiveMoveResize`
  goes on after the emit (6.8.3 `window.cpp:1055-1057`), so queue it a turn. A cancel puts the
  quick-tile mode back, except in a root tile (above); the first step of a move takes it off
  (`:1220-1222`).
- Spectacle's region overlay is a Normal fullscreen window per output, class `org.kde.spectacle`.
- KWin shows a script no X11-only property: Plasma's notifications are told by class `org.kde.plasmashell`.
- `noBorder`'s change signal is `decorationPolicyChanged`; there is no `noBorderChanged` (`window.h:504`).
  On Wayland the title bar arrives with the client's answer to the configure
  (`configureDecoration`, `xdgshellwindow.cpp:1635`): right after the flag flips, frame = client. A
  tile's frame then keeps its size and the client shrinks by the title bar, so only
  `clientGeometryChanged` shows it, not `frameGeometryChanged` (probed on 6.7.5).
- A Wayland window is transient only when its app names a parent (`set_parent`, or a portal's
  `parent_window` through xdg-foreign, `xdgshellwindow.cpp:1165`). There is no dialog type, so a
  parentless portal dialog (Firefox's screen-share picker) arrives as a plain `Normal` window.
- `resourceName` (i3's class instance) can be empty for a native Wayland window (KeePassXC's, on
  6.7 and 6.8); `resourceClass` (the app id) is always there. Anything keyed on the
  instance needs the class as a fallback.
- **A launcher doesn't say its windows' class.** A Wayland window's is its app id, by convention the
  desktop file's name (`xdgshellwindow.cpp:857`), even where the launcher has a `StartupWMClass` (most of
  KDE's do: Dolphin's says `dolphin`, its windows are `org.kde.dolphin`); an X11 window's is
  WM_CLASS with its case kept (`x11window.cpp:2967`: `XTerm`). Probed on 6.8.4.
- KRunner's own query lists the open windows to any D-Bus client: `/WindowsRunner` `Match("")` gives every
  normal window, minimized ones too, as `0_{uuid}` (and every desktop), then `getWindowInfo`.

## Activation and focus (`activation.cpp`, `workspace.cpp`)

- `addWaylandWindow` activates every new window (focus stealing Low) **before** scripts get
  `windowAdded`; `activateWindow` switches that output's desktop first (SwitchToOtherDesktop): a
  capture shows SHOWN, ACTIVE, ADD within 2 ms. A script can hand focus back synchronously from the handler,
  but a new modal dialog whose parent hasn't mapped yet is activated again right after (the same
  millisecond, before the next pass): a second `windowActivated` that is still the opening's, not
  a request (scenario 87, part 4; `opening` in `src/kwin.js`).
- `activateWindow` activates a window's modal dialog in its place (`findModal`): the parent never
  gets `windowActivated`, and with the dialog active already nothing is emitted at all
  (`setActiveWindow` returns first): what a script asked for and what KWin did differ in silence.
- A parent resized by its tile (a rebuild after a sibling's fullscreen ended) is followed, the
  same millisecond, by KWin activating its open modal dialog, which had opened without the focus
  (seen in scenario 32's `leave_fullscreen`; not read in the source). It is not the dialog's own activation request, which never came without the resize.
- Every activation (xdg-activation, Alt+Tab, a task manager click, a script) goes through one
  `activateWindow` and one `ActivationDesktopPolicy`; a script can't tell them apart. DoNothing
  breaks Alt+Tab and the task manager.
- A new xdg toplevel takes `currentDesktop()` of KWin's active output, which follows every pointer
  motion (`pointer_input.cpp:950`) and every activation.
- Closing: `closed()` fires, then KWin activates a successor (`activateNextWindow`: the window under
  the pointer if NextFocusPrefersMouse, else its focus chain), then `windowRemoved`.
- `doMinimize` activates the next window **before** `minimizedChanged`. Only if the window is still the
  active one (`activateNextWindow`, `activation.cpp:435`): a script that activates another window
  first, then minimizes, keeps that window active, and KWin picks nothing (probed, 6.8.3).
- **A minimize takes the window's non-modal transients first**: `setMinimized` sets the flag, then
  `doMinimize` minimizes them (`xdgshellwindow.cpp:672-680`, `updateMinimizedOfTransients`), then
  emits the window's own `minimizedChanged` (6.8.4 `window.cpp:840-856`): each dialog's signal comes
  before its parent's, with the parent's flag already set.
- **Restoring a window restores every minimized transient of it**, one hidden on its own included
  (`updateMinimizedOfTransients`, `workspace.cpp:2312-2318`).
- **A minimize undone inside `minimizedChanged`** (6.8.4): the same call stack, so no frame between.
  Squash is redirected at its start and shows nothing; Magic Lamp plays its whole restore
  (`magiclamp.cpp:408-426`). Who asked for a minimize never reaches a script.
- **A minimized window on all desktops, activated** (Alt+Tab, the task manager, a script):
  `minimizedChanged` (un-minimized) comes first, then `windowActivated`, and no desktop switches.
  A bare `minimized = false` un-minimizes without activating anything (probed, 6.8.3).
- **A window restored under a still pointer is activated under focus follows mouse** (probed
  6.8.3), against KWin's own intent (`window.cpp:2930-2935`: an enter focuses only if the pointer
  moved since `focusMousePosition`). The touch and tablet handlers run the same
  `InputDeviceHandler::update` as the pointer on every minimize change, stacking change and desktop
  switch (`input.cpp:3617-3619`), and each writes its own position into the one
  `focusMousePosition` (`:3711`, `:3718`), so the pointer's next enter at a still position counts as
  a move. Focus policy alone decides it: click to focus, nothing; `nextFocusPrefersMouse` plays no
  part (probed, branch `probe-show-focus`). kwin-i3 sets the activation aside after a scratchpad
  show (`behaviour.md` B5).
- **A refused minimize** (`isMinimizable()` false: a special window not transient, an applet
  popup, a KWin rule): `setMinimized` returns before `minimizedChanged`, so the flag a script
  wrote stays false (`window.cpp:847`; from the source: the probe's Force rule never matched).
- After a monitor unplug KWin can activate a window whose desktop its monitor no longer shows.
- `activateWindow` of a window Show Desktop hides turns Show Desktop off; Plasma's edit mode turns
  it on. Scripts can't read Show Desktop (no property), but `callDBus` to `/KWin`
  `org.freedesktop.DBus.Properties.Get` works. D-Bus `showDesktop(bool)` lasts only while the caller
  stays on the bus; tests toggle the "Show Desktop" shortcut instead.
- **A full-screen effect starting or ending turns Show Desktop off** (`setActiveFullScreenEffect`,
  `effecthandler.cpp:440-454`), and the off activates the focus chain's window. Slide is one while it
  animates: Show Desktop turned on during a desktop switch's slide ends when the slide does (gdb on
  the test KWin, 6.7.5: the load's own switch).
- `Workspace::switchToOutput` focuses a window on that screen (or the desktop); it doesn't move the pointer.
- A brand-new output shows `initialDesktopForNewOutput`: the activity's last desktop for it, else 1.
- A press on, or focus follows mouse into, the window that is already active activates nothing:
  no `windowActivated`, and a script gets no press signal of its own. A press that matters while
  the active window stays active (i3's focus parent: the container's window pressed) has to come
  from the helper's input filter (`SetFocusParent`, "Window Pressed").

- With no other window left (an empty desktop), KWin activates xwaylandvideobridge's invisible
  idle window, a Normal window on Fedora's Plasma. It never asked for the keyboard, so it doesn't
  hold it: an active override-redirect window read as "holds the keyboard" ignored every key there
  (`Rules.fallbackOnly`). Seen on 6.8.2; the same bridge runs on 6.7.

## The pointer and focus follows mouse (`pointer_input.cpp`, `input.cpp`; `docs/pointer.md`)

- Hover is `findToplevel`: the topmost window whose **input region** (inside its buffer, not its
  frame) hits, recomputed on every motion, press and **stacking change**. Custom-frame apps (VS Code,
  Chromium/Electron, GTK header bars) keep a ~10 px invisible resize band past their frame.
- Focus follows the mouse only on pointer *motion* across a window edge. A window appearing under a
  still pointer isn't under it: KWin keeps the window it last entered.
- **Any stacking change during a motion (a raise) makes KWin re-enter at the stored position, and
  FFM takes it as "not moved": no focus, and the pointer counts as inside from then on.** Adding or
  removing an internal window is a stacking change: move such windows, never add/remove them.
- At an output crossing, `cursorPosChanged` comes first, `activeScreen` is already the new output,
  and FFM's activation comes the next turn.
- **FFM activates a turn after the enter, never inside it**, delay 0 included
  (`Window::pointerEnterEvent` → `Workspace::requestDelayFocus`, a `QTimer`; 6.8.2
  `window.cpp:2917-2936`, `workspace.cpp:1720`). A press sent right after a move can land before or
  after the activation: a test that moves onto another window and presses races it (on a loaded
  machine the activation often wins). Whether the move is an enter at all depends on the window
  KWin last hit-tested under the still pointer, re-tested only on a stacking change, never on a
  resize: a pointer left on a seam counts as inside the window that was there at the last
  stacking change. Move, wait for the activation, then press without moving.
- Over a decoration the pointer has no focus window (`InputDeviceHandler::updateFocus`): neither
  hover nor click focuses there unless a filter before the decoration filter does it.
- KWin updates no focus or decoration while a button is held (`focusUpdatesBlocked`).
- `DelayFocusInterval` 0 closes panel popups (KDE bug 511162).
- A wxGTK dropdown (KiCad 10.0.8) closes as the click that opened it is released, natively and
  under XWayland alike, with kwin-i3's script unloaded too: not kwin-i3's (KiCad issue 24418,
  wxWidgets 23942, KWin and Sway, not GNOME). Unsetting `GDK_CORE_DEVICE_EVENTS` doesn't help.
- `InternalWindow`s count as clients (`isClient()` true): `windowUnderMouse` after a close counts
  them, and FFM focuses them at a stacking change. `Qt::Tool` holds `Qt::Popup`'s bit (KWin closes
  it as a popup). Asking a closed internal window for `hitTest` crashes KWin.

- A window has one `output` (the one holding most of it), but it is drawn wherever its frame
  reaches while it is on its own output's current desktop (`Window::isOnCurrentDesktop`,
  `window.cpp:817`; `WindowItem::updateVisibility`), and KWin's pointer hit test
  (`InputRedirection::findToplevel`, `input.cpp:3450`, 6.7.5) has no output test: a floating
  window reaching onto another output is under the pointer there.

## Keys (`xkb.cpp`, kglobalacceld)

- Shortcuts match the symbol the layout types; Shift is dropped when it made a non-letter symbol,
  kept on letters: Meta+Shift+1 is Meta+!, Meta+Shift+C stays (`modifiersRelevantForGlobalShortcuts`).
- `registerShortcut` on a taken key "succeeds" and both actions show the key, but a press runs only
  the active holder with the **lowest serial**; serials are given at first registration and kept
  in `~/.local/state/kglobalshortcutsstaterc` (Plasma's own actions beat a script's). An inactive
  holder (app not running) doesn't block. Freed from its holder, the key works at once.
- **A key filter ahead of `GlobalShortcut` wins a shared key without touching anyone's
  shortcuts**: the filters run in order and the first that takes an event ends it (6.7.5
  `input.h:154-166`; order `LockScreen`, `ScreenEdge`, `TabBox`, `GlobalShortcut`, `:367-372`), so
  a filter that takes the press and runs the script's action (`invokeShortcut`) keeps it from the
  holder with the lower serial (probed: stock Quick Tile Left and kwin-i3's Focus Left both on
  Meta+Left, the filter's press ran Focus Left). KWin's own shortcut filter skips while a window
  inhibits shortcuts (`waylandServer()->isKeyboardShortcutsInhibited()`, `input.cpp:1077-1084`):
  such a filter must too. **But a press kept from kglobalacceld breaks Meta alone**: its
  modifier-only state (Meta opens the launcher on release) resets only on a non-modifier key event
  reaching it (kglobalacceld 6.7.5 `globalshortcutsregistry.cpp:498-519`), and nothing a plugin can
  reach resets it (`GlobalShortcutsManager` isn't exported; 6.8.2 calls `KGlobalAccelD`
  directly). Taken outright, Meta+Left's release of Meta opened the launcher (probed); its
  release let through fixed only Left-up-first. What works on both versions: the filter sets the
  press's `key` to `Qt::Key_unknown` and lets it on (the shortcut filter passes `event->key` to
  kglobalacceld, 6.7.5 and 6.8.2 `input.cpp:1080`), so kglobalacceld resets and matches nothing;
  a second filter right after `GlobalShortcut` takes it (`addFilteredKey`) before any window
  sees it. Probed: no launcher in either release order, and no window got the key.
- **KWin 6.8 doesn't parent its `Scripting` object**: 6.7.5 creates it with the workspace as
  parent (`workspace.cpp:336`), 6.8.2 holds it in a `unique_ptr` (`:343`), so a search of the
  workspace's children finds no script and no script's actions there. Both register it at
  `/Scripting` and create each script as its child (`scripting.cpp:682`, `:868` / `:671`, `:816`):
  `QDBusConnection::sessionBus().objectRegisteredAt("/Scripting")`, a lookup in KWin's own process,
  finds it on both (the key override's table).
- **Filters of one weight run newest first**: `installInputEventFilter` inserts at the
  `lower_bound` of its weight (6.7.5 `input.cpp:2952`), so a plugin's filter at `TabBox` runs
  before KWin's own TabBox filter.
- `doRegister` of `<app>.desktop` then `invokeShortcut _launch` launches the app even with no
  `X-KDE-Shortcuts`.
- Window actions (`[MouseBindings] CommandAll*`) take exactly one modifier, Meta or Alt.
- On stock Plasma, Meta+R is Spectacle's region recording and Meta+D is Peek at Desktop.
- KWin names the layout `""` where the system sets none (Arch's default); its long name is still
  "English (US)".

## Scripting (`scripting.cpp`)

- **A rect read from a window or tile is a live reference, not a copy** (Qt 6.11's QJSEngine wraps a
  value-type property lazily, `qv4qobjectwrapper.cpp:299-306`): `var g = w.frameGeometry` read
  after the window changes gives the new rect. Copy its fields to keep it across a KWin call. An
  X11 window's frame changes inside the call; a Wayland window's too for a move or an unchanged
  size, only a size change waiting for the client's ack. So `unmanageFrom` copies the
  restored rect before writing it back: written back live, a fullscreen X11 window shrank on a rebuild.
- `callDBus` converts arguments by `QJSValue::toVariant()` (`scripting.cpp:345`): no unsigned ints,
  no typed arrays, so typed methods (kglobalaccel's `a(ai)`, `Notify`'s `susssasa{sv}i`) are refused.
  It calls back only on a reply: on an error or a dead service it logs and never calls; guard with a timeout.
  A `callDBus` to `org.kde.KWin` (a plugin's object) is synchronous and in-process (QtDBus
  loopback, `sendWithReplyLocal`): the plugin holds the new state when the call returns.
- The test bus (`tools/testkwin.sh`'s `bus.conf`) has dbus-daemon's built-in limits
  (`max_replies_per_connection` 128, where the session bus has 50000), and its stderr filters
  the daemon's own warnings out: a burst of calls awaiting replies can be refused there silently.
- `readConfig(key, def)` gives `def` only for a missing key: one present but empty reads as `""`
  (probed), so an emptied text setting stays empty.
- `print()` goes nowhere readable on a desktop; read state through kwin-i3's dump (`docs/debugging.md`).
- A JS `Error().stack` stops at the nearest native boundary: in a signal handler it never shows who
  caused the signal.
- `var x` in the same scope as `function x()` overwrites the function.
- `workspace.screensChanged` is `Workspace::outputsChanged`, emitted at the end of every
  `updateOutputs` (6.7.5 `workspace.cpp:1490`), which runs on every applied output configuration
  (hotplug, geometry, scale, mode: `:541`). Inside it `updateOutputOrder` emits
  `screenOrderChanged` **first** (`:1422`), so a handler there sees a new output before
  `screensChanged` does; `screenOrderChanged` also fires alone (`:633`, `:691`).
- `currentDesktopChanged(previous, current, output)` is emitted after KWin has stored the new
  desktop (`virtualdesktops.cpp:588`): `currentDesktopForScreen` is current inside the handler.
- `workspace.createDesktop` is synchronous, tiles the new desktop at once, and **saves** the count
  to kwinrc. Removing a desktop renumbers the rest. With per-output desktops off, `setCurrent`
  switches every output.
- KPackage caches the script list at KWin's first look: a package linked after KWin started is
  never seen until a login. KWin rescans on every `Scripting.start` / reconfigure and **unloads** a
  listed package that isn't enabled.
- KWin 6.7.5's generic script config form (`kcm_kwin4_genericscripted`) saves and tells KWin
  nothing; kwin-i3 has no such form (its metadata names its own page for the cog).
- Live recovery: a one-off script via `loadScript` + `start` + `unloadScript`; a bad `loadScript`
  path still registers a name (unload it).
- A declarative (QML) script's `KNotification` does reach Plasma; the desktop portal refuses KWin as
  a caller (`/proc/<kwin>/root` unreadable).

## Config and D-Bus

- **`reconfigure` returns before the script is loaded again**: `isScriptLoaded` called at once
  after an `unloadScript` and a `reconfigure` says `false`; a moment later, `true`. The reload's
  check waits for it (polling a few times over a second), never reading the first answer.

- **A plugin's KConfigWatcher key changes only with `kwriteconfig6 --notify`**: a plain write plus
  `reconfigure` doesn't reach it, and the watcher then ignores a later `--notify` of the same value.
  `--notify` itself can lose its signal under load or on a slow machine: tests send it with
  `gdbus emit` (`tests/live/lib.sh` `set_layouts`).
- A plugin's config subscriptions must be the plugin's own, not KDE's shared `KConfigWatcher`
  (a live KWin crash, `tests/live/64-plugin-reload.sh`).
- KWin's drop-in `Environment=QT_PLUGIN_PATH` *replaces* the session's, and apps KWin launches
  (global-shortcut launches) inherit KWin's environment.
- Read-only live window list: `busctl --user call org.kde.KWin /WindowsRunner org.kde.krunner1 Match
  s <text>` for ids, then `org.kde.KWin getWindowInfo s <uuid>`.
- busctl's JSON for `a(ai)` nests each sequence one level deeper (`[[k,0,0,0]]`).
- **KWin's `reconfigure` loads an effect switched on in `[Plugins]` but doesn't unload one
  switched off** (`EffectsHandler::reconfigure` is `queryAndLoadAll`): unload it over D-Bus
  (`/Effects` `unloadEffect`), as Plasma's Animations page does. That page's rows are effect
  groups (`X-KWin-Exclusive-Category`, or `exclusiveGroup` in a built-in's metadata), "None" being
  all of a group off; 6.7.5: open/close scale (on), glide, fade; maximize; minimize squash (on),
  magic lamp; full screen; desktop switching slide (on), fade desktop; peek at desktop window
  aperture (on), eye on screen.
- **Turning `PerOutputVirtualDesktops` off is not a plain revert**: it sets every output's current
  desktop to the active output's (6.7.5 `virtualdesktops.cpp:984-998`, 6.8.2 `:990-1003`). Turning
  it on is harmless; both take effect at once.
- The screen-edge drag's tile and maximize are kwinrc `[Windows] ElectricBorderTiling` and
  `ElectricBorderMaximize` (both on by default), not `[ElectricBorders]`. Shift held at a move's
  release quick-tiles the window into a custom tile (6.7.5 `window.cpp:1108`, 6.8.2 `:1095`), with
  no setting to turn it off.
- A focus stealing prevention level of Medium or above stops a new window taking focus
  (`workspace.cpp:931-934`: activated if `mayActivate` or the level is Low or None).
- **A script can write KWin's live options, and kwinrc stays as it is** (probed, 6.7.5):
  `options.focusPolicy` (an enum, by number: 0 click, 1 follow mouse), `delayFocusInterval`,
  `nextFocusPrefersMouse`, `focusStealingPreventionLevel`, `electricBorderTiling` and
  `electricBorderMaximize` each hold when written. A `reconfigure` sets every one back to kwinrc's
  (`Options::updateSettings`, `options.cpp:657`) and then emits `options.configChanged`, where a
  script writes them again. Under click to focus the focus delay is forced to 0
  (`setDelayFocusInterval`, `options.cpp:221-224`): write the policy before the delay. Under
  FocusUnderMouse or FocusStrictlyUnderMouse the focus stealing level is forced to None
  (`options.cpp:334-336`): write the policy first. The window actions likewise (probe, 6.7.5):
  `commandAll1` written holds and a reconfigure puts kwinrc's back. It is a `MouseCommand` by
  number (`options.h:456-484`, counted from 0): 11 is `MouseActivateRaiseAndMove`, 12
  `MouseActivateRaiseAndUnrestrictedMove` (no snapping, nothing kept on screen);
  `keyCmdAllModKey` has a WRITE too. Disabling a script on the KWin Scripts page reconfigures
  nothing (`kcms/scripts/module.cpp` `save` calls `/Scripting start`), so what it wrote stays live
  until the next reconfigure.

## Plugins and effects (`plugin/`)

- **Inside KWin, Qt's fonts are not Plasma's settings live**: kwin_wayland runs on its own QPA
  (`main_wayland.cpp:320`), so `QGuiApplication::font()` is Plasma's General font as KWin last read it (a live update unconfirmed),
  and the Window title font (`kdeglobals [WM] activeFont`, what Breeze's title bars use through
  `QFontDatabase::systemFont(TitleFont)`, `decorations/settings.cpp:175`) is read from `kdeglobals`
  by the effect itself, watched with `KConfigWatcher` and on D-Bus: Plasma's fonts page writes
  `kdeglobals` without KConfig's notify and sends `org.kde.KDEPlatformTheme.refreshFonts` on
  `/KDEPlatformTheme` instead (plasma-workspace `kcms/fonts/fonts.cpp:132-136`). With `activeFont` unset, the fallback follows
  a General font change only once KWin's own copy has; a GL texture is freed only where GL is
  current (a bar's `width = -1`, drawn again at the next paint).
- **Both plugins are version-locked to the exact KWin release** (6.8.3 `src/plugin.h`: the IID is
  `org.kde.kwin.PluginFactoryInterface` / `EffectPluginFactory` + `KWIN_PLUGIN_VERSION_STRING`,
  major.minor.patch, "a binary extension must be recompiled with every new KWin release"). A stale
  build is refused with a journal line (`has mismatching plugin version`, `was built for a
  different version of KWin`), never a crash. The running version: `/KWin supportInformation`'s
  "KWin version:" line; a build's: its IID's tail (`grep -ao`).
- **A package keeps its headers' timestamps** (Fedora's `config-kwin.h` dated days before the
  update), so after a KWin update make sees nothing newer than the old objects and relinks them,
  still for the old version. `plugin/CMakeLists.txt` makes the version a compile definition: a
  changed definition recompiles every object, but re-mocs none (CMake's AUTOMOC rule, under make
  and Ninja, runs only when a header moc read is newer than its timestamp), and moc's output
  carries the IID: so a new version removes the autogen timestamps too.
- A plugin reloaded (an install, KWin's own effect reload) starts with nothing the script told the
  last instance (the saved trees, the floating set, the bars): each asks a reconfigure at load,
  and the script compares Stats with what it told and tells it again (`checkFrame`). A script
  that tells only what changed never repairs a loss on its own.
- An effect's paint hooks run only while its `isActive()` says so: anything it draws (kwini3hold's
  ring, a group's bar) must keep it active, or it silently draws nothing (a shown bar counts, in
  the looks without a ring too).
- A held snapshot is drawn at the window's old frame (the paint data's translate and scale), so
  anything drawn relative to that window must use its old values too until the hold releases.
- **What an effect draws in `paintWindow` follows only the paint data** (translate, scale,
  opacity). An `OffscreenEffect` (Glide, Wobbly, Magic Lamp, Fall Apart) renders the window's
  item tree into a texture sized to `expandedGeometry` and draws it on its own deformed quads
  (6.7.5 `offscreeneffect.cpp:109-143`, `:236-261`; Glide's matrix `glide.cpp:109-151`), which no
  other effect can read. A child item of the window's `WindowItem` goes into that texture and
  deforms with the window: an `OutlinedBorderItem` (exported, in 6.7.0 and 6.8.2) around the
  frame, outside it, widens `expandedGeometry` by its thickness and tilts whole under Glide
  (probed, test KWin with `KWIN_EFFECTS_FORCE_ANIMATIONS=1`). The renderer draws only its own
  item types (image, outlined border, surface, decoration, shadow): a subclass of `Item` draws
  nothing. Such an item is the effect's to own and delete (an `Item` deletes no child), and a
  change to it must be told as the window's damage, or an offscreen effect keeps drawing its stale
  copy (`offscreeneffect.cpp:73-74`); and it can't match the ring's device-pixel edges at a
  fractional scale nor its square corners. So kwini3hold draws no ring while Glide opens a window
  (`behaviour.md` L18), seen by an item effect on the window item (`Item::hasEffects`, held from
  Glide's `windowAdded` to its last frame).
- **The Animations page's exclusive groups are the page's only** (6.7.5
  `kcms/common/effectsmodel.cpp:193-194`):
  KWin's loader loads two of Scale, Glide and Fade side by side if `[Plugins]` says so, and the
  first to take a window's add grab animates it.
- KWin's exported CMake targets name `Qt6::Widgets` (`KWinTargets.cmake`): a plugin that uses no
  widget still finds the component, or its configure fails.
  Unloading one in a running KWin leaves its library loaded: anything it connected must end with it.
  A filter left installed after its object dies crashes KWin on a later mouse move; only a relogin
  cleans it. Never install filters in a destructor.
- **Input filter order** (`/usr/include/kwin/input.h`): … TabBox, GlobalShortcut, Effects, …,
  Decoration, WindowAction … A filter at Effects never sees a bound key; key filters that must see
  shortcuts go before GlobalShortcut. An InputEventFilter can't hold an event and replay it.
  A filter ahead of yours can take a button's release (the lock screen), so a grab ended only by
  that release never ends: KWin updates the held buttons before running the filters
  (6.7.5 `pointer_input.cpp:302`, then `:317`), so the next event's `buttons` tells it was lost.
- **KWin scissors no effect's own GL draws** (`itemrenderer_opengl.cpp` enables the scissor only
  inside `renderItem`): an overlay drawn in `paintWindow` or `paintScreen` must clip itself to the
  paint's `deviceRegion`, or a partial repaint blends it again over pixels already holding it.
- A blocking D-Bus call in a plugin stalls the whole compositor: only async calls.
- An effect's override cursor shows only while it holds the mouse (`startMouseInterception`); then
  the effects filter takes pointer events before Decoration-order filters. Overview, Grid and
  Window View (`QuickSceneEffect`) hold it the whole time they run (`quickeffect.cpp` 6.7.5:564,
  released at 637), so kwin-i3's Meta+click drag and resize never see a click under them.
- An effect's paint hooks stop once `isActive()` is false: resets go on signals.
- An effect with no `requestedEffectChainPosition` sits at 0, before Slide (50), and draws with data
  Slide never offset.
- `CrossFadeEffect::redirect` snapshots synchronously through the active chain: an active CrossFade
  subclass must bypass itself while snapshotting or the snapshot is blank (KWin draws the window
  while snapshotting from 6.8.4, dcfb7711; the bypass stays for older KWins).
- `OffscreenQuickView` is exported but 6.7.5 gives no texture access: only a `QuickSceneEffect` can
  draw a scene; otherwise upload a QPainter image as a `GLTexture`.
- A GL texture is freed only where GL is current (mark stale, clear in the paint). A QHash copy
  detaches on write (two copies of held refs: a use after free).
- Corners: KWin rounds a window only from its decoration's radius (reset on every `setDecoration`);
  a plugin can call `Window::setBorderRadius`. `ShaderTrait::Border` rounds the outer edge by the
  thickness even at radius 0. Breeze's radius is fixed (5 px) and Breeze draws a 1 px outline
  *outside* `frameGeometry`.
- An effect-only repaint of a small strip can stay stale on NVIDIA monitors while KWin paints it
  right (screenshots look clean; cause below the compositor): tie visual changes to repaints that
  happen anyway, no timer-driven animations.
- Qt's single-shot QTimer is coarse (±5 %). `useractions.h` isn't buildable from the devel headers.
- A plugin can see modifier releases via `InputRedirection::keyboardModifiersChanged` (`input.h:273`); the helper doesn't use it.
- kconfig_compiler: a newline inside a kcfg `<default>` isn't safe.

## KWin 6.8 (found on Arch's 6.8.2)

- `Effect::paintScreen`, `paintWindow` and `drawWindow` return `bool` (`[[nodiscard]]`): false
  when painting failed (a GPU reset), and the effect then stops at once (`effect/effect.h`).
  No header macro gives KWin's version; CMake's `find_package(KWin)` sets `KWin_VERSION`.
- `GLShader::setUniform(QColor)` premultiplies RGB by alpha (`glshader.cpp:465`; 6.7.5 passed it
  as is, `:478`): blend a translucent uniform colour with `GL_ONE`, not `GL_SRC_ALPHA`.
- ScreenShot2 sends QImage format 16 (RGBX8888, bytes R,G,B,X) where 6.7 sent ARGB32 (B,G,R,A),
  and no longer checks the caller's permission in the D-Bus interface itself.
- Plasma's X11 session is gone. On Arch, `plasma-meta` pulls in Plasma Login Manager but enables
  no service: SDDM stays until switched by hand.
- `kwin_wayland --virtual` needs a GPU render node in 6.8: with none it logs "Found no render
  device!" and runs with compositing off (supportInformation: "Compositing is not active"), and
  no window is ever resized to its tile, only placed (a container with no `/dev/dri`:
  the scenarios that need resized tiles fail). Arch's `kwin_wayland` carries `cap_sys_nice=ep`, which rootless podman
  won't exec. Both handled in `tools/box.sh`.
- plasmawindowed (the widget in a window, 67) resizes itself once just after it tiles, to its whole
  row of thumbnails (4936 px wide at x -548); kwin-i3's refit puts it back within milliseconds. A
  test reading its geometry waits for it back in its tile (6.7 doesn't).
- The window actions' stock defaults change: `[MouseBindings] CommandAll1` is `Activate, raise
  and move` and `CommandAll3` `Activate, raise and resize` (`kwin.kcfg:49,55`; the latter new,
  `options.cpp:843`), where 6.7.5 has `Move` and `Resize`: a floating window moved with Meta+left
  takes the focus on 6.8, as i3's (`click.c:277`), and keeps the old focus on 6.7.

## Plasma

- **The desktop style's ComboBox measures every entry on each count change** (qqc2-desktop-style
  `org/kde/desktop/ComboBox.qml:46-52`, to size its popup): a box with a few hundred entries costs
  ~35 ms to build, every such box on a page at once. The settings page gives a rule's application
  box its list only while in use (`kcm/ui/WindowRules.qml`); a shared C++ model doesn't help.
- **kcmutils' `SettingStateBinding` is a `Loader`** (kcmutils 6.31 `SettingStateBinding.qml:25`):
  its `parent` is the control it sits in, so `settingName: parent.settingName` works only where
  that control declares `settingName`; inside a stock ComboBox or SpinBox it names no setting (a
  "Unable to assign [undefined]" warning, no highlight). Name the row by its id.
- **A KWin script's cog loads its `X-KDE-ConfigModule` with the script's metadata** (KCMUtils 6.19
  `kpluginmodel.cpp:41-58` `findConfig`: the script's raw JSON paired with the plugin's file), so
  a QML KCM loaded that way looks for `qrc:/kcm/<the script's id>/main.qml` and shows "Could not
  find resource". `kcm/kcm.cpp` `ownMetaData` reads its own from the plugin's file (an offscreen
  `KCMultiDialog` probe: red before, green after).
- **Kirigami's FormLayout stacks every label above its control** once its widest label plus its
  widest row no longer fit: one long label (or one wide row) anywhere in the form does it to every
  row. A form of short settings and a wide table is two FormLayouts, each fitting alone.
- `kcmshell6` logs to the journal unless `QT_FORCE_STDERR_LOGGING=1`; with
  `QT_MESSAGE_PATTERN="%{time process} %{message}"` and `console.warn` in the QML it times a page's
  build, from a worktree's build put first in `QT_PLUGIN_PATH`.

- **plasmashell's scripting and a widget's config** (plasma-workspace 6.8.4
  `shell/scripting/applet.cpp`): `readConfig(key, def)` ignores the widget's own `main.xml`
  default, so pass it (an unset key otherwise reads as the given `def`); `writeConfig` saves
  through the widget's config scheme and the widget redraws at once, no restart (checked live).
  `widget.index` sets its place on a panel (`widget.cpp:112-140`, the panel's `AppletOrder`).
- **A font set in points reports `pixelSize` -1** in QML and C++ alike, Plasma's General font
  (`Kirigami.Theme.defaultFont`) included; a size needed in pixels is `pt / 72 × the logical DPI`
  (`Screen.logicalPixelDensity * 25.4`), as QFont converts it. `Qt.font({pointSize})` doesn't help.
- plasmashell's panel configuration view is a layer-shell surface in scope `dock`; the desktop view
  `desktop`; the edit-mode toolbar is QML inside the desktop view. "Show Panel Configuration" is
  libplasma's `configure` action.
- A *floating* panel switched to a no-strut visibility mode moves the work area only at its next
  surface commit (`behaviour.md` Y1).
- Wrapping a Kirigami `FormLayout` control in a `RowLayout` moves its label off it; give the control
  its own `Accessible.name` and the label `buddyFor` (Kirigami 6.31 sets `labelledBy` on the row).
- Effects treat Keep Above windows apart, so with kwin-i3 every floating window (`behaviour.md`
  L12): Dim Inactive leaves them undimmed unless its "Keep above windows" (`DimKeepAbove`) is
  ticked, off by default (6.7.5 `diminactive.cpp:184`, `diminactive.kcfg:17-18`); Slide Back
  neither slides them nor slides others away from them (`slideback.cpp:94`, `:167`, `:307`).
- **The Overview shows every client window on the desktop, minimized ones too, except one with
  `skipSwitcher`** (6.8.3 `scripting/windowmodel.cpp:245-309` `WindowFilterModel`, which filters
  by desktop, output, type and minimized only; `plugins/private/qml/WindowHeapDelegate.qml:34`
  `activeHidden`), and animates each from its frame on screen: windows sharing one tile (a
  tabbed or stacked group) fly out of one pile and back. Its z-order is KWin's stacking order.
- xwaylandvideobridge's idle window ("Wayland to X Recording bridge") takes pointer input it should
  pass through (KDE bugs 525007, 524544): a resize grab there moves nothing. kwin-i3 leaves it as the
  distribution ships it.
- On NVIDIA (a driver with kernel suspend notifiers), waking from suspend can
  reset the GPU: the kernel logs `nvidia-drm … Failed to register auto-value-update`, and seconds
  later Firefox logs `[GFX1-]: Handle DeviceReset` and redraws its windows from scratch, a flash on
  every screen it fills. Firefox can also stop answering for minutes first (KWin's "Not
  Responding" in its caption, kwini3hold's `TIMED OUT waiting for` it). Below the window manager,
  i3's too: a capture just after `PM: suspend exit` in `journalctl -b` showing this, with
  kwin-i3's log quiet, is this.
- **An Alacritty window can vanish as the machine goes to sleep**: a client's crash, not a lost
  tab. The journal has `alacritty … panicked at … seat/pointer/mod.rs` ("failed to get pointer
  data.") within 0.1 s of `PM: suspend entry`; systemd logs the exit (status 101) only on waking.
  From winit's source (0.30.13, in Alacritty 0.17.0): the seat loses its pointer, winit releases
  it, and a pointer event still queued finds no data (`seat/pointer/mod.rs:409`). The same panics
  are reported on Hyprland (alacritty #8424). kwin-i3's log shows `CLOSE` just after `OUTPUT …
  lost`, its model right. Whether its workspace switch as the outputs go supplies the queued
  event isn't known. A tmux session in the window survives. Run through XWayland, Alacritty never
  enters that code (not yet watched through a suspend); its windows are then X11 ones, of the same
  class.
- **Plasma 6.8's OSDs (volume, brightness) can show cut off**, their top part only: plasmashell
  sizes the OSD's own surface too short (KDE bug 527636, since 6.8.0, often after an output
  change or a resume; the candidate fix is plasma-workspace MR 7278). A capture taken while it
  shows has the OSD as an override-redirect `org.kde.plasmashell` window with `client=` equal to
  `frame=` and a height at its minimum (278x20 on 6.8.2), with nothing in kwin-i3's log for it:
  this bug, not kwin-i3.
- The logout screen (`org.kde.LogoutPrompt`, the global theme's `logout/Logout.qml`; Breeze in
  plasma-workspace 6.7.5): `promptLogout`, `promptShutDown` and `promptReboot` show that one action
  and Cancel, and **do it unasked after a 30 s countdown**; `promptAll` shows every action (Sleep
  and Hibernate only where the machine can, `spdMethods`), with no countdown, Shut Down focused.
  Escape or a click outside cancels. Read from the source.
- **PowerDevil ignores a suspend, silently, while `org.kde.Shutdown` is on the session bus**
  (`suspendsession.cpp` `triggerImpl`), which is Meta+Shift+E with `endSession=sleep`. The name is D-Bus
  activated, so merely introspecting it starts `plasma-shutdown`, which then idles there for good; only
  a logout asked of it and cancelled makes it quit. `systemctl suspend` doesn't ask PowerDevil. The cure: end
  that process (`busctl --user status org.kde.Shutdown` names it). Seen on 6.8.4.
- **A Plasma Style's `colors` file is blended over `kdeglobals` key by key**: libplasma opens it
  as `KSharedConfig::openConfig(file)`, `FullConfig`, which includes `IncludeGlobals` (libplasma
  6.8.4 `theme_p.cpp:377-394`). A style that sets only a few keys therefore keeps the user's
  colour scheme for the rest, live. The exception is a `[Colors:X][Inactive]` subgroup:
  KColorScheme reads one alone, with its built-in defaults for missing keys
  (`kcolorscheme.cpp:344-356`).
- **The panel's text and its popups' text are one colour**: neither the panel containment nor the
  shell sets a `Kirigami.Theme.colorSet`, so both use the Window set. No Plasma Style can give
  a panel a text colour of its own.
- **A changed file in the Plasma Style in use isn't picked up**: libplasma watches only
  `plasmarc` and reloads only for a new name (`theme_p.cpp:120-123`, `:362-364`).
  `plasma-apply-desktoptheme` with the current name does nothing. The working reload is the name
  set to `default`, then back, each written with Notify, with a call answered on plasmashell's
  main thread between the two (an `evaluateScript`). Without that gap, plasmashell can read the
  final name twice and skip the reload.
- **KSvg colours an SVG from the scheme only inside `<style id="current-color-scheme">`**
  (ksvg 6.32 `svg.cpp:108-130`): `class="ColorScheme-Background"` with `fill:currentColor` alone
  draws black.
- **QtSvg draws an 8-digit hex `fill` opaque** (SVG Tiny 1.2 has no `#rrggbbaa`): a colour's alpha
  goes in `fill-opacity`, which QtSvg 6.11 renders about one step in 255 low on half the values.
- **A Plasma Style's `[BlurBehindEffect] enabled` (its `plasmarc`) is one flag for the panel and
  every Plasma Dialog and window** (libplasma 6.8.4 `theme_p.cpp:344-351`; read in plasma-workspace
  `panelview.cpp:1387`, libplasma `dialog.cpp:239`, `plasmawindow.cpp:157`): no switch for the
  panel alone, and the panel's mask is also its input region (`panelview.cpp:1395-1413`).
- **A panel's length by script**: `panel.lengthMode`, `"fill"`, `"fit"` or `"custom"`, a quoted
  string (plasma-workspace 6.8.4 `shell/scripting/panel.cpp:172-206`; anything else is fill);
  custom's lengths, offset and alignment stay in the panel's config under fill.
- **plasmashell keeps an applet's QML from its start**: `kpackagetool6 -u` installs the new one,
  but a running plasmashell shows the old until it restarts
  (`systemctl --user restart plasma-plasmashell`).

## The test KWin (`tools/testkwin.sh`)

- Focus follows the mouse there: a pointer left over where windows are being laid out hands
  KWin's focus to whatever lands under it (a tab hidden by the time of the check, once: shown
  while its group was being built), and the next key acts from there. Park it (`point 20 20`)
  before building a layout a check depends on. A settled group never does it: with the pointer
  anywhere over `T[f V[g]]`, a window h opened into V took f into its tile behind it, f stayed
  lowest in the stacking and KWin activated only h (probed).
  A floated window's ring is the window beneath it to KWin's hover: a pointer that never moved,
  left where a floated container's ring lands (the screen's centre is the seam of a floated
  two-window split), activates that window at the next stacking change (the raise of a focus
  pass inside the container). Moved onto the ring, the helper focuses the ring's window (§9 F2).
- It runs no animations: on its software renderer `animationsSupported()` is false, so Scale,
  Glide, Slide and the rest don't load, unless `KWIN_EFFECTS_FORCE_ANIMATIONS=1` is set (6.7.5
  `effect/effecthandler.cpp:1415-1423`). Its screenshots render the whole scene, so a missed
  repaint never shows there either: a bug in what the screen repaints is seen only live.
- It has two outputs, and an empty workspace other than 1 may open on Virtual-1: a probe of what
  stays on one monitor (a sticky window's push) switches to a workspace shown on that monitor
  (3 from 1), not to 2.
- A scenario's bare `wait` waits for every background job, the test clients too, which never
  exit: the run times out at 110 s. Wait on the one PID (`held=$!`, `wait "$held"`).

- Its KWin logs to the user journal as `kwin_wayland`, with its own PID, and most of its lines
  don't name the test (a scenario's "No such object path '/kwini3hold'" while the effect loads):
  read the live KWin's lines by its PID (`docs/session-start.md`).
- `tools/a11y.py box` finds a control only among the rows a list view has created: one far down
  a long list (the Keys page's End session) isn't there until the list scrolls near it, so `box`
  says "no control named". Set the page's scroll bar first (`a11y.scroll_bars`), then `box`.
- It inherits the starting shell's environment: over ssh there is no `XDG_CURRENT_DESKTOP=KDE`, so Qt
  loads no KDE platform theme (other fonts and style, a 36 px title bar). `testkwin.sh` sets the
  session variables.
- Its private bus starts no services; kglobalaccel runs inside KWin. plasmashell runs if
  `/usr/libexec/kactivitymanagerd` is started first, and is driven with
  `busctl --user call org.kde.plasmashell /PlasmaShell org.kde.PlasmaShell evaluateScript s '...'`
  (panel `hiding`: none, autohide, dodgewindows, windowsgobelow; `shell/scripting/panel.cpp:321`).
- It can be recorded: KWin refuses `zkde_screencast_unstable_v1` only to sandboxed clients
  (6.8.2 `wayland_server.cpp`, `restrictedInterfaces`), so a plain client gets a PipeWire node (a
  recorder that did this is in git history, `tools/video/`). The stream sends a frame per repaint,
  none while nothing changes, so a recording stops at the last change; GStreamer's `-e` file is finished only on SIGINT.
- With its private config empty, apps draw dark text on a dark palette until a colour scheme or
  look-and-feel is applied (`plasma-apply-lookandfeel -a org.kde.breezedark.desktop`).
- A launch through kglobalaccel (Meta+Return's terminal) inherits KWin's own environment, `HOME`
  and working directory included, not the caller's (set both before `testkwin.sh`).
- `org.kde.kwin.Scripting.loadScript` is overloaded (`s`, `ss`): dbus-python's introspection picks
  `s` and aborts on two arguments; pass `signature="ss"`.
- It renders on the real GPU: antialiased pixels differ by vendor (an arc pixel: NVIDIA 55,48,48,
  AMD 68,33,33).
- `kscreen-doctor output.X.enable` leaves the returning output primary; set `output.X.priority.2` with it.
- A test under focus-follows-mouse can't park the pointer without moving the focus there.
- `ei-send` must ping/pong after each command (libei) or the disconnect beats the events; keep the
  10 ms pace, drags need it. `ei-send` has no scroll verb.
- alacritty reads `~/.config/alacritty` whatever `XDG_CONFIG_HOME` says (tests pass
  `--config-file /dev/null`).
- A worktree has no plugin build: `make plugin` in it, or the plugin scenarios skip silently. A test
  KWin with the plugins needs `KI3_PLUGIN=plugin/build/bin`, or every look falls back to title bars.
- ECM with no version picks Qt 5 wherever Qt 5's cmake files exist, and a failed configure leaves
  `plugin/build` caching it (delete it).
- kwin-i3 decides "no effect" one second after load, with a layout pass: a test that counts passes
  waits for the `FRAME` log line first.
- Real i3 runs off-screen for a comparison: Xvfb + i3 + xterm.
- The journal mixes test KWins' lines with the live one's: split by `_PID=$(pgrep -xo kwin_wayland)`.
- zsh doesn't split an unquoted variable (a scenario list in one variable runs as one name), and
  has no `${!name}`: a script using either runs under `bash -c`.
- The scenarios hide their tools' errors (`>/dev/null 2>&1`): a tool missing from a container shows
  only as a check failing ("the second monitor is gone"). Arch's kwin pulls in kscreen-doctor,
  plasmawindowed, gdbus and kpackagetool6; PikaOS's doesn't (`tools/box/Containerfile.pika`). A red
  only in one container: `command -v` its tools first.
- `check "msg" VAR=x cmd` in a live test runs `VAR=x` as a command: wrap it in a function.
- **gdb on KWin**: `kwin_wayland` has `cap_sys_nice`, so it isn't dumpable and refuses `gdb -p`
  (ptrace_scope 0 or not), and a copy without the capability aborts (no Qt platform plugin from
  another directory). Start it under gdb instead: exec under ptrace drops file capabilities. For a
  probe, `testkwin.sh`'s `kwin_wayland` as `gdb -q -batch -x CMDS --args kwin_wayland`, with
  `set breakpoint pending on`, a `break KWin::...` with `commands` / `bt 30` / `continue`, then
  `run`; the stacks land in `$KI3_TMP/kwin.out`. `libkwin`'s exported names are enough (probed).
- The same non-dumpable flag refuses `/proc/PID/smaps_rollup`; `/proc/PID/status` (VmRSS, RssAnon,
  RssFile, RssShmem) and `/proc/PID/stat` still read. The test log (`$KI3_LOG`) has whole seconds:
  the milliseconds are only in kwin-i3's in-memory log (A capture).
