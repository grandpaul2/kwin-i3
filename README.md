# kwin-i3

i3's window management as one KWin script and two small KWin plugins, for Plasma 6.7+ on
Wayland: i3's window tree, workspaces that live on an output, i3's keys, and the 1 px frame,
inside an ordinary Plasma session. The script runs the tree, the workspaces, the keys and
floating; the plugins do what a script cannot: the frame around tiling windows (drawn outside
them, with floating windows keeping your own decoration), the mouse (i3's tiling drag and
resize, focus on the frame), the resize mode, keys for your keyboard layout, and atomic layout
changes. The script runs without them, and the settings page says at its top when they aren't loaded.

**Status: complete**, and public as is: no support is promised, and it is updated on the
maintainer's own schedule. Install the `stable` branch: each version there has been in daily use
on `main` first and passed the tests on Plasma 6.7 and 6.8. The core of i3 is here, tabbed and
stacked layouts included; what is left out is deliberate (urgency, marks): the goal is i3's feel
inside Plasma, not all of i3 (`docs/plan.md`, "Scope"). `CHANGELOG.md` says what changed,
`OPEN.md` what is open, `CONTRIBUTING.md` what to expect of a bug report or a pull request.

Why one script rather than a tiling script plus a workspace script: i3's tree has to be the single
truth, so that windows move *among each other* instead of being contents of fixed divisions.
`docs/plan.md` has the scope and the decisions, `docs/behaviour.md` what it does, row by row.

## Keys

The defaults are i3's with `$mod` = Meta, registered as KWin global shortcuts named
`kwin-i3 <verb>`, so System Settings > Shortcuts can rebind any of them.

| keys | does |
|---|---|
| Meta+1 … Meta+0 | show workspace N (on the output it lives on). Workspace N is virtual desktop N; one that doesn't exist yet is created, as i3 creates workspaces, and kept (KWin saves the count) |
| Meta+Shift+1 … 0, and the shifted symbols | move the window to workspace N |
| Meta+arrows, Meta+J/K/L/; | focus left/down/up/right, i3's tree-based focus, across outputs at the edge (the pointer follows to the other output, as i3's `mouse_warping output`; a key, a workspace switch or an activation moves it, never a window closing) |
| Meta+Shift+arrows, Meta+Shift+J/K/L/; (or Meta+:) | move the window left/down/up/right, i3's `tree_move`, to the next output at the edge |
| Meta+H / Meta+V | split horizontal / vertical |
| Meta+E | toggle the split's orientation; in a tabbed or stacked group, back to the split it was |
| Meta+W / Meta+S | make the window's container **tabbed** / **stacked**: its windows share its place, one shown, under a bar of their titles (plugins) that a click or a scroll switches; left/right walk the tabs, up/down the stacked rows |
| Meta+A | focus the parent container (i3's `focus parent`): a split or a group then moves, splits or turns tabbed as one |
| Meta+Shift+Space | floating toggle |
| Meta+Space | focus mode toggle (tiling / floating) |
| Meta+Shift+minus | send the window to the **scratchpad** (with Meta+A, its container or the workspace's windows): it floats and hides, its dialogs with it (Plasma shows it minimized, on every desktop) |
| Meta+minus | show the scratchpad: the hidden window sent longest ago comes to the workspace you are on, centred; press again to hide it, again for the next. Restoring one from the task manager or Alt+Tab brings it here too; Floating Toggle tiles it out of the scratchpad. On a layout where Shift+minus isn't `_`, rebind the first |
| Meta+R, then J/K/L/; or the arrows | i3's **resize mode** (plugins): Meta+R enters, a banner on the focused window says so; J/Left shrink the width, ;/Right grow it, L/Up shrink the height, K/Down grow it, by 10 % (holding a key repeats); kwin-i3's other keys do nothing, Plasma's own shortcuts (volume, screenshot) still run; Return, Escape or Meta+R leave. The four resize actions have no flat key; bind one on the Keys page if you want |
| Meta+Return, Meta+D | the default terminal (System Settings ▸ Default Applications; plugins), KRunner |
| Meta+Shift+E | end session: log out (Plasma asks first), or sleep, shut down or Plasma's logout screen, as set on the Keys page |
| Meta+F | fullscreen (per output, as i3; runs KWin's own action, on any window) |
| Meta+Shift+Q | close the focused window, or every window in a focused container or workspace (i3's `kill`; Alt+F4 still works) |
| Meta+Shift+C | **reload settings** (i3's reload): KWin reconfigures and kwin-i3 takes the new values, re-tiling nothing that didn't change |
| Meta+Ctrl+Shift+Q | **release**: hand every window back to KWin and stop, the safety valve |

The digit row and the `;` key mean a key position, as i3's default config does: on a layout that
isn't US they need the helper plugin (below), or setting by hand.

With no key, as in i3 (bind them in System Settings > Shortcuts > KWin, "kwin-i3: …", or on the
settings page): **workspace back and forth** (the workspace focused before) and **move to
workspace back and forth**; **workspace next / prev** (among those in use, wrapping) and their
**on output** forms; and for each direction, **focus output**, **move to output** (the window to
that output's visible workspace; the focus stays) and **move workspace to output** (the whole
workspace; the output it leaves shows the one it showed before), each also as **next** and
**primary** output; and **workspace N** and **move to workspace N** with no back and forth; and **focus child**
(Focus Parent's way back down). The setting
`workspaceAutoBackAndForth` makes Meta+N for the workspace you are on go back, as i3's
`workspace_auto_back_and_forth`. And **move to workspace next / prev** (and on output): the
focused window to that workspace; the focus stays.

A new window opens on the workspace you are on when it appears. i3 sends a program it started
itself back to the workspace it was launched from; kwin-i3 doesn't (a window another program
starts, such as a game from its launcher, opened where you were in i3 too).

Mouse (Meta here is Plasma's window-action modifier, System Settings ▸ Window Management ▸ Window
Behavior ▸ Window Actions ▸ Modifier key: Meta by default; set it to Alt and every press below
takes Alt, though with Alt+Shift switching the keyboard layout an Alt+Shift press switches it instead):
- **Meta+left-drag on a tiling window** is i3's tiling drag (needs the helper plugin): the window
  stays put while a highlight shows where it would land, under a move cursor. Near another
  window's edge it goes beside that window; in the thin strip at an edge it goes beside the whole
  row or column that shares that edge. The middle is outlined and cut in three, each third
  named: the top makes the two a **tabbed** group, the middle a **stacked** one, the bottom
  **swaps** them (i3 makes groups only by key); dropped in the middle of a window already in a
  group, it joins it.
  Any button's release drops it there; any key cancels. With tiling windows showing their own title bars (`tiledLook`), dragging a tiling window's title
  bar does the same, and so does dragging a tab out of a group's bar. Meta+drag on a tab drags
  that tab at once without switching to it; a right-drag on a tab (or a left one, with title-bar
  drags off) resizes the group against the window above it, as i3.
- **Meta+Shift+left-drag floats or tiles** (beyond i3, whose Shift would swap at the middle; here
  the middle's bottom third swaps). On a tiling window it pulls the window out, to float where it
  is dropped (Escape puts it back). On a floating window, or a group floated whole, it is the drag
  above, and the window or group is tiled where it is dropped; the middle's bottom third reads
  Beside, after that window. Once per press: with the keys held, a second press does nothing
  until Meta or Shift is let go. After Meta+A (focus parent), Meta+Shift+drag on one of
  the highlighted windows floats them all as one: an outline shows where, and they float there.
  With focus follows mouse, the pointer entering another window first focuses that window alone,
  as in i3, so press where the pointer already is.
  Meta+Shift+Space does the same from the keyboard, as in i3. With
  title-bar drags only (the `tilingDrag` setting), the press goes to the app. Without the helper
  plugin, Meta+left-drag is KWin's own move, which floats the window where it is dropped.
- **A tiling window doesn't move any other way**, as in i3: dragging an app's own title bar (a
  browser's tab strip, a GNOME app's header bar), KWin's Move Window key or the window menu's Move
  leave it in its tile (helper plugin). Meta+Shift+drag or Meta+Shift+Space floats it first.
- **Meta+right-drag on a tiling window**, or in the gap beside one, is i3's tiling resize (helper
  plugin): the pointer jumps onto the nearest edge, a bar follows it, and the sizes change on
  release, against the nearest container with a neighbour on that side, as in i3 (nothing if
  there is none). A plain press in a gap does the same: the gaps are kwin-i3's. Without the helper it is KWin's own resize, kept in the tree.
- **Meta+left-drag and Meta+right-drag on a floating window** move and resize it: KWin's own.
  A split or group floated whole moves and resizes as one, an outline showing where while you
  drag, the windows placed once when you let go.

With the plugins, the 1 px frame is its window's, as i3's border is: hover and a click on it focus
the window, and a drag on it resizes against the neighbour on that side (no title-bar move, no
resize cursor until the drag starts).

## Requirements

- Plasma 6.7 or later, in a Wayland session. Tested on Plasma 6.8 (Fedora, one and two outputs) and
  6.7; built and tested headless on Arch and PikaOS (Plasma 6.7.4). One activity.
- `git`, `make`, and the packages to build the plugins and the settings page:

| distribution | packages |
|---|---|
| Fedora | `make gcc-c++ cmake extra-cmake-modules kwin-devel vulkan-headers kf6-kcmutils-devel kf6-ki18n-devel kdialog` |
| Arch, CachyOS | `base-devel cmake extra-cmake-modules vulkan-headers kdialog` (KWin's headers come with `kwin` itself) |
| PikaOS, Debian | `build-essential cmake extra-cmake-modules pkg-config kwin-dev libvulkan-dev libdrm-dev libkdecorations3-dev libxkbcommon-dev libkf6kcmutils-dev libkf6i18n-dev libkf6service-dev kdialog` (`kwin-dev` doesn't pull in `libdrm-dev`, `libkdecorations3-dev` or `libxkbcommon-dev`, though KWin's cmake files need them) |

- For the tests only: `libei-devel` (real input), `python3-gobject` + `gtk4` (the test client),
  `python3-dbus`, `python3-xlib`, `python3-pillow` (screenshots), `node` (unit tests). On Arch:
  `libei`, `python-gobject`, `gtk4`, `python-dbus`, `python-xlib`, `python-pillow`, `nodejs`.

## Install

About ten minutes in a terminal, with one log-out in the middle. **Never alongside another tiling
script** (Krohnkite, Polonium, …): two scripts would place the same windows, so turn the other one
off first (System Settings > Window Management > KWin Scripts); `make install` stops if Krohnkite, Polonium or Bismuth is on (it checks those three).
Nothing in Plasma is changed without your say, and `make uninstall` takes it all out again.

1. **Get it**, into `~/kwin-i3` (the steps below assume that path):
   `git clone -b stable https://github.com/grandpaul2/kwin-i3 ~/kwin-i3 && cd ~/kwin-i3`.
   `stable` is the tested version; `main` is where the work lands first.
2. **Install**: `make install`. It links the script into KWin and turns it on, builds and
   installs the plugins (they draw the frame and run the mouse: the table below), the settings
   page and the i3bar look's Plasma Style (unused until you pick it), and changes none of Plasma's
   settings (`make uninstall` lists and removes everything it wrote). The first time it may say KWin didn't load the plugins yet:
   they load at the next login.
3. **Log out and in.** KWin reads a newly linked script, and the plugins' and settings page's
   paths, only at login. kwin-i3 is running when your windows tile; its settings are in System
   Settings > Window Management.
4. **Plasma's settings**: while kwin-i3 runs it decides what i3 decides, leaving Plasma's own
   settings as they are: focus follows the mouse at once (the **Tiling** tab turns it off), a
   new window takes the focus, no tiling or maximizing at screen edges, Meta and a drag focus the
   window it moves, and a key kwin-i3 shares with Plasma's shortcuts (Meta+arrows for quick
   tiling, Meta+D, Meta+V, Meta+R, Meta+E, Meta+L, Meta+W for the Overview, Meta+0,
   Meta+Shift+Left/Right) runs kwin-i3's command, with Meta+T kept from Plasma's tile editor
   (the **Keys** tab's "On a key conflict, these keys win", which needs the plugins; the
   Overview stays on the screen's top-left corner and Grid View on Meta+G). Plasma's own values
   are back when kwin-i3 is released or removed. Three things kwin-i3 can't decide this way are
   rows on the settings page (System Settings > Window Management > kwin-i3): each screen
   switching workspaces alone, on the **Workspaces** tab (with it off, a workspace switch changes
   every monitor; the page says so in a banner, with **Review…**); and, optional, window
   animations set to None, on the **Window Rules** tab (opening and closing, maximizing,
   minimizing, full screen and desktop switching; i3 has none; the animation speed stays as it
   is); and, optional, the panels' i3bar look, on the **Appearance** tab ("Optional: the i3bar look",
   below). These are **Plasma's settings, not kwin-i3's**: tick each one you want, then **Apply**,
   the same as changing them in System Settings. kwin-i3 keeps
   what each was: untick it and Apply to put it back (one you changed since stays as you set it).
   **With two or more monitors**, give each workspace its screen too (the
   **Workspaces** tab): when a monitor goes away, unplugged or only for a moment (a cable,
   a monitor waking), its workspaces move to another for good, as in i3. A workspace given a screen,
   with the other as its second, moves back when its screen returns.
5. **A terminal on Meta+Return**: kwin-i3 opens your default terminal (System Settings > Default
   Applications > Terminal emulator).
6. **A key for bug reports**: System Settings > Shortcuts > Add New > Command or Script,
   `~/kwin-i3/tools/capture`, on a key you don't use (Meta+Shift+B is free on a stock Plasma). Press it
   right after something goes wrong: it asks for a note and saves what kwin-i3 saw in the seconds
   before to `~/.local/state/kwin-i3/captures/<time>/`: its log, a screenshot of every screen, and
   the open windows' titles. To report it, look the folder over, then attach it (zipped) to an issue; no reply is
   promised (`CONTRIBUTING.md`).

**After a Plasma update**: nothing to do. The plugins work only with the KWin version they were
built against, so kwin-i3 rebuilds them itself, in the background, as soon as the update lands,
and the next login loads them. If that fails (a missing package, a build error), a notification
says why; until you fix it and run `cd ~/kwin-i3 && make plugin-install`, tiling windows have
their title bars back and a key kwin-i3 shares with Plasma runs Plasma's shortcut (Meta+1 … 0 the
task manager's entries, Meta+L locks the screen). The settings page and the script need nothing. **To
update kwin-i3**: `cd ~/kwin-i3 && git pull && make install` (it reloads kwin-i3, re-tiling the
windows once). `CHANGELOG.md` says what each version changed. A clone made before `stable` existed is on
`main`: `git checkout stable` once moves it. To go back to an earlier version:
`git checkout v1.N.M` (the tags), then `make install`.

**To stop it**: Meta+Ctrl+Shift+Q releases every window until kwin-i3 is loaded again. **To remove
it**: `cd ~/kwin-i3 && make uninstall`, then log out and in. It gives back every Plasma setting the
settings page changed (one you changed since stays as you set it),
turns kwin-i3 off, and deletes everything the install wrote, naming each file. Your kwin-i3 settings and bug captures stay, for a later
install; it says where. Then delete `~/kwin-i3` and, if you made one, the bug-report key
(Install step 6).

With the script alone (no plugins), windows keep Plasma's decoration (Breeze, title bars and all),
and the keys, the tree, the workspaces and floating work, except that a key kwin-i3 shares with
Plasma's shortcuts runs Plasma's (the key override is the helper's); the settings page says at
its top when the plugins aren't loaded.

### The plugins

| plugin | adds | without it |
|---|---|---|
| `kwini3hold` (an effect) | the tiling drag's highlight and move cursor; i3's 1 px frame around tiling windows (width and colours in the settings), blue on the active one: tiling windows lose their title bars and the frame is drawn in the room the tiles leave, outside the window, so none of the app is covered. Floating windows keep your decoration (Breeze or any theme). And atomic layout changes: windows that move together land in the same frame | tiling windows keep their title bars; on a fast output, a frame or two of wallpaper where a window is about to land |
| `kwini3helper` (a KWin plugin) | **the tiling drag and resize** (Meta+drag, a title-bar drag, Meta+right-drag; see "Mouse" above); focus on the frame: hover on it focuses its window, a click on it activates and raises, as on i3's border (and nothing reaches the desktop beneath); **panel popups forgive a stray pointer**: while one has the focus, focus follows mouse waits 1.5 s, so crossing the gap of a floating panel doesn't close it (every other focus change stays as you set it); and **keys for your keyboard layout**: Meta+1 … 0, Meta+Shift+1 … 0 and the `;` keys follow the key position on any layout (KWin matches the symbol a key types, so on German Meta+Shift+2 is Meta+"), refitted when you switch layouts; keys you set yourself are left alone; and **the key override**: with "On a key conflict, these keys win" on (the default), a key kwin-i3 shares with Plasma's shortcuts runs kwin-i3's command, and Meta+T doesn't open Plasma's tile editor | with focus follows mouse and no delay, a floating panel's popups close when the pointer crosses the gap (turn off the panel's floating); on a layout that isn't US, set those keys on the settings page; a shared key runs Plasma's shortcut |

`make plugin-install` builds both, puts them under `~/.local/lib/kwin-i3/qt6plugins` (a hash in
each file name: KWin never unloads a library), loads them into the running KWin, and writes a
systemd drop-in for KWin's unit (`QT_PLUGIN_PATH`). The drop-in takes effect at the next login,
once. Loading the effect re-tiles every window once (the frame's room). The first install can
also print "KWin did not load the effect … (not seen yet, or built for another KWin version?)":
KWin finds the effect only through the drop-in, so it loads at that next login. If `cmake` fails to configure (a missing package), delete
`plugin/build` before trying again: it keeps what it found, Qt 5 included.

**The upkeep**: both plugins are refused by any KWin version other than the one they were built
against, so `make install` also sets up a user service that rebuilds them after every Plasma
update (`kwin-i3-plugins.path` and `.service` in `~/.config/systemd/user`; `make uninstall`
removes them). A failure is a notification naming its cause; `make plugin-install` is the fix by
hand. One source builds against 6.7 and 6.8 (6.8 changed the
effects' paint calls), so the update needs only that.

**Plain GTK 4 apps** (GTK 4 without libadwaita, with Plasma's title bar) learn their largest size
from KWin only when they first appear, with the title bar counted; kwin-i3 asks KWin to tell them
again once the title bar is gone, so they fill their tile.

To reload the script after a change: `busctl --user call org.kde.KWin /Scripting
org.kde.kwin.Scripting unloadScript s kwin-i3`, then `busctl --user call org.kde.KWin /KWin org.kde.KWin reconfigure`. It re-tiles every
window once.

### The settings page

kwin-i3's own page in System Settings > Window Management: every setting a user would change
(internal values stay in kwinrc), in tabs as Plasma's Window Behavior page: Tiling, Gaps, Workspaces (with Plasma's per-screen
workspace switching), Window Rules (with Plasma's window animations), Appearance
and **Keys** (kwin-i3's keys rebound in one list instead of KWin's). A key another shortcut also holds
is set all the same: which of the two runs is the key override's (the Keys tab, "On a key
conflict, these keys win", on by default). Apply takes effect at once, with or without the plugins.
**Defaults** resets only the tab shown: kwin-i3's settings to their defaults, and a Plasma
setting there back to what it was before kwin-i3 changed it.

`make kcm-install` builds it (needs `kf6-kcmutils-devel` and `kf6-ki18n-devel`) and puts it in
`~/.local/lib/kwin-i3/kcm-plugins`, with `~/.config/environment.d/kwin-i3.conf` adding that to the
session's `QT_PLUGIN_PATH`: it shows in System Settings after the next login, once. It links no
KWin library, so a Plasma update doesn't turn it off.

### Optional: the workspace widget

Plasma's pager draws every desktop as all your outputs side by side, and every desktop, used or
not; with per-output desktops a workspace lives on one output, so half of each thumbnail is
empty. kwin-i3's widget, **kwin-i3 Workspaces**, shows every workspace in use (windows on it, or an
output showing it, as i3bar does), each at its own output's shape with its windows, the visible
ones marked (more strongly on the output with focus); a click is Meta+N, a scroll goes to the
next or previous one. `make widget-install` (QML only: nothing to build, nothing to redo after a
Plasma update), then on the panel: right-click the pager, *Show Alternatives*, *kwin-i3
Workspaces* (or *Add Widgets*). It is meant to sit just right of the application launcher, where
the pager is on a new panel. One added from *Add Widgets* lands at the panel's right end: to move
it, right-click the panel, *Show Panel Configuration*, and drag it there (anywhere else works too).
Its setting, *Style*: i3 (i3bar's colours, the default), i3 (theme colours),
Thumbnails, Text or Dots, the two i3 styles i3bar's buttons. Its labels are
Plasma's general font, sized by the panel: a taller panel, larger labels. *Use a custom font*
(i3bar's `bar { font }`, for icons or other scripts in workspace names) sets a font and size of
your own instead. A workspace's
name is its desktop's, one name shown in the widget, the pager and the Overview: name one by
right-clicking it in the widget, *Rename Workspace*, or in kwin-i3's settings, Workspaces, *Name*
(or System Settings > Virtual Desktops). A named one is labelled with its name as typed ("mail", or "2:mail" if you type the number). The widget is kwin-i3's: without kwin-i3 running, a
click does nothing (use Plasma's pager there).

### Optional: the i3bar look

i3bar's bar is a flat black strip at the screen's edge. To give Plasma's panels that look, tick
kwin-i3's settings, Appearance, *Panels look like i3bar*, and Apply: it sets the Plasma Style *kwin-i3
(i3bar)* (a flat, square panel without a shadow, over your colour scheme) and each horizontal panel
24 px high, the screen's full width and not floating, with its workspace widget in the *i3* style, i3bar's
buttons. Panels keep their edge and screen, and what is on them. *Bar colour* below it picks the panels'
colour: i3's black, the colour scheme's, or your own, which may be see-through (blurred while
Desktop Effects' Blur is on). The panels' text stays the colour
scheme's, so on a light scheme black doesn't read (the page says so) and the colour scheme's
does. Popups and tooltips keep your colour scheme, with i3's blue for a selection. Unticked and applied, the earlier style, panel settings and
widget style come back; `make uninstall` gives them back too.

## Configuration

kwin-i3 is the window manager: its workspaces, outputs and keyboard focus apply to every window
in its tree. A window has one of i3's kinds. **Tiling**: the tree places it. **Floating**: you
place it, with its own title bar, as a Plasma window; kwin-i3 keeps it on its workspace and above
the tiling windows, and moves it by key. **Dock**: Plasma's panels. **Override-redirect**: popups,
menus, notifications, KRunner and Plasma's system windows, which no window manager places;
kwin-i3 never tiles, floats, moves or resizes them, as i3 doesn't.

kwin-i3's page in System Settings > Window Management (above; the cog beside kwin-i3 in KWin
Scripts opens it too), or by hand in `~/.config/kwinrc`, all in `[Script-kwin-i3]`. On the page,
Apply applies at once. After a hand edit, press **Meta+Shift+C**, or log in again: the reload key
asks KWin to reconfigure, as i3's reload does. Everything, the script and the
two plugins, takes its new values on that reconfigure; a `kwriteconfig6 --notify` write still
reaches the plugins directly.

| group and key | default | meaning |
|---|---|---|
| `[Script-kwin-i3] forWindow` | Spectacle, the password prompt, KRuler, plasmashell's ordinary windows and the desktop portal's dialogs (a screen-share picker, a file chooser), and a browser's pop-out video (Firefox's and Chromium's, by their English titles) float | i3's `for_window` rules, one per line (or `;`-separated): `[criteria] floating enable` or `floating disable`. Criteria: `class`, `instance`, `title`, `window_role`, `window_type` (`normal`, `dialog`, `utility`, `toolbar`, `splash`, `notification`), `workspace` (its number), `floating`, `tiling`, `all`. A value is a regular expression, quoted or bare as in i3 (`[class=Firefox]`); `window_type` takes one of its words, and `floating`, `tiling` and `all` take none. All in one rule must match. A rule runs at most once per window, when it opens or changes title or class (`docs/behaviour.md` §3) |
| `[Script-kwin-i3] assign` | empty | i3's `assign` rules: `[criteria] → 5` opens matching windows on workspace 5 (shown or not, without switching an output); `[criteria] output DP-6` on that output's visible workspace |
| `[Script-kwin-i3] floatingMinimumSize`, `floatingMaximumSize` | `75x50`, `0x0` | i3's `floating_minimum_size`/`floating_maximum_size`: a window becoming floating is sized within them; `0x0` means i3's default (75x50; all outputs together), `-1x-1` no limit |
| `[Script-kwin-i3] gapsInner` | `0` | px between two tiling windows (i3's `gaps inner`, its default), 0-100, even: the pickers step by 2 and an odd value counts as the even one below (half a gap on each window would put windows on half pixels) |
| `[Script-kwin-i3] gapsOuter` | `0` | px added at the output's edge (i3's `gaps outer`: the edge gap is inner + outer), -100-200; below 0 takes from the edge, down to half the inner gap (KWin's limit) |
| `[Script-kwin-i3] gapsTop`, `gapsRight`, `gapsBottom`, `gapsLeft` | `-1` | that edge's outer gap instead of `gapsOuter` (i3's `gaps top` …), 0-200; -1 means `gapsOuter` |
| `[Script-kwin-i3] workspaceGaps` | empty | i3's `workspace N gaps …` lines, in place of the gaps above on that workspace (as i3): `3 gaps inner 10, 5 gaps outer 0` (one per line, or `;`- or `,`-separated; `inner`, `outer`, `horizontal`, `vertical`, `top`, `right`, `bottom`, `left`) |
| `[Script-kwin-i3] smartGaps` | `off` | i3's `smart_gaps`: `on` (no gaps on a workspace with one tiling window), `inverse_outer` (the edge gaps only on such a workspace), `off` |
| `[Script-kwin-i3] hideEdgeBorders` | `none` | i3's `hide_edge_borders`: `smart` (no frame on a window alone on its workspace), `smart_no_gaps` (the same, only with no edge gap there), `vertical`, `horizontal`, `both` (no frame on those sides of a window at the output's edge, with no gap between windows; the frame's width stays empty there), `none` |
| `[Script-kwin-i3] resizeStep` | `10` | % per resize key in the mode, 1-50 (i3's `resize ... 10 ppt`) |
| `[Script-kwin-i3] floatingStep` | `10` | px a floating window moves (Meta+Shift+arrow) or resizes (the mode's keys), 1-200 (i3's `move left 10 px`) |
| `[Script-kwin-i3] autoSplit` | `false` | `true`: once two windows share a split, a new window opens below the focused one if that is taller than wide, beside it otherwise; Split H or Split V pressed first decides instead |
| `[Script-kwin-i3] workspaceLayout` | `default` | how a new workspace's windows open: `default` (split), `stacking`, `tabbed`: in one stacked or tabbed group (i3's `workspace_layout`; workspaces that exist keep theirs) |
| `[Script-kwin-i3] defaultOrientation` | `auto` | how a new workspace splits: `auto` (side by side unless the output is taller than wide), `horizontal`, `vertical` (i3's `default_orientation`; workspaces that exist keep theirs) |
| `[Script-kwin-i3] focusWrapping` | `yes` | i3's `focus_wrapping`: `yes` (at the edge, to the next output, else wrap), `no` (never wrap, still cross outputs), `force` (always wrap inside the container), `workspace` (wrap, never leave the workspace) |
| `[Script-kwin-i3] allowMinimize` | `true` | `false`: a minimize is refused, whether you or an app asks, as i3 refuses it; the scratchpad still hides windows |
| `[Script-kwin-i3] tilingDrag` | `modifier titlebar` | i3's `tiling_drag`: which presses drag a tiling window to a new place in the layout (plugins): `modifier` (Meta+left anywhere in it), `titlebar` (a left press on its title bar), both, or `off` (a tiling window stays put) |
| `[Script-kwin-i3] popupDuringFullscreen` | `smart` | i3's `popup_during_fullscreen`: with a fullscreen window on the workspace, a new window opens behind it and the fullscreen window keeps the focus, except (`smart`) the fullscreen window's own dialogs; `ignore`, no exception (save a modal dialog of the fullscreen window itself, which KWin activates in its place); `leave_fullscreen`, any dialog ends the fullscreen instead; `all`, any floating window shows over it. A window that opens fullscreen itself always takes over |
| `[Script-kwin-i3] focusFollowsMouse` | `true` | i3's `focus_follows_mouse`: the pointer entering a window focuses it; `false`, click to focus |
| `[Script-kwin-i3] mouseWarping` | `output` | i3's `mouse_warping`: `output` (when the focus moves to another output by a key, a workspace switch or an activation, the pointer goes to the focused window's centre, unless it is on that output already), `none` (the pointer never moves by itself) |
| `[Script-kwin-i3] endSession` | `logout` | what Meta+Shift+E (i3's exit) does: `logout` (Plasma's log out prompt), `sleep` (at once), `shutdown` (Plasma's shut down prompt), `ask` (Plasma's logout screen, every choice). The prompts go ahead after 30 seconds unless cancelled |
| `[Script-kwin-i3] workspaceOutputs` | empty | i3's `workspace N output A B …`: `1=DP-4 HDMI-A-1, 2=DP-6` (connector names, `kscreen-doctor -o`; a list per workspace, the first connected output wins). At login each output shows the lowest workspace free and not set to another output; an empty workspace with a workspace output opens on its output; an output that appears takes the workspaces set to it and shows its lowest, else a free one. An output that goes away leaves its workspaces on the first output for good: only a workspace output brings one back, as in i3. A reload moves no workspace that exists |
| `[Script-kwin-i3] workspaceAutoBackAndForth` | false | i3's `workspace_auto_back_and_forth`: Meta+N for the focused workspace shows the one focused before; Meta+Shift+N for it sends the window there |
| `[Script-kwin-i3] keysOverride` | `true` | a key kwin-i3 shares with a Plasma shortcut runs kwin-i3's command, as i3 grabs its own keys, and Meta+T is held from KWin's tile editor (plugins); `false`, the Plasma shortcut runs |
| `[Script-kwin-i3] barColour`, `barCustomColour` | `i3`, `#000000` | the panels' colour while the settings page's "Panels look like i3bar" is on (i3's `bar { colors { background } }`): `i3` (black), `scheme` (the colour scheme's), `custom` (`barCustomColour`, `#rrggbb`, or `#rrggbbaa` to see through it, as i3bar's `-t`); the page draws it at Apply, and `make install` again |
| `[Script-kwin-i3] debugLog` | `false` | also send every log line over D-Bus to `tools/logsink.py` as it happens (the test KWin's log; nothing listens on a desktop). Either way the last 2000 lines are kept in memory for `Dump State` and `tools/capture` (`docs/debugging.md`) |
| `[Script-kwin-i3] holdEnabled` | `true` | the atomic-layout effect's kill switch (plugins) |
| `[Script-kwin-i3] holdTimeoutMs` | `200` | how long the old layout may be held for a slow window, 10-2000 ms (Sway's too) |
| `[Script-kwin-i3] frameWidth` | `1` | the frame's width, 1-10 px (i3's `default_border pixel N`; plugins): the tiles leave that much room on each side of a window |
| `[Script-kwin-i3] frameActive` | `#4c7899` | the frame's colour on the focused window (i3's `client.focused`) |
| `[Script-kwin-i3] frameInactive` | `#333333` | on every other window, the other output's focused one included (i3's `client.unfocused`; its `focused_inactive` is left out) |
| `[Script-kwin-i3] frameIndicatorActive`, `frameIndicatorInactive` | `#3daee9`, empty | on a window alone in its split (or on its workspace), after a split key and until the focus leaves it, the side where the next window opens, right or bottom, in this colour per class (i3's `indicator`, which i3 shows always); empty: the class's frame colour |
| `[Script-kwin-i3] tiledLook` | `frame` | how tiling windows look: `frame` (i3's frame, no title bar), `titlebars` (each keeps its own title bar, as a Plasma window; the maximize button does nothing, as in sway), `bare` (neither; nothing marks the focused window, KWin's Dim Inactive effect can, with its "Keep above windows" ticked, as floating windows are kept above). Plugins: without them, `titlebars` whatever this says |
| `[Script-kwin-i3] roundedCorners` | `false` | tiling windows' corners rounded 5 px, as Breeze's, the frame following them, in `frame` and `bare` (plugins: without them tiling windows keep their title bars, and with them their theme's corners). Floating windows keep their theme's corners either way |
| `[Script-kwin-i3] frameOnFloating` | `false` | floating windows lose their title bar too and get the frame in the same colours (plugins; not a window that draws its own title bar). How kwin-i3 remembers a floating window across a reload: with the plugins, the effect keeps the set; without them, KWin's keep-above flag, which kwin-i3 sets on every floating window and treats as its own (a window you keep above yourself, in no tile when kwin-i3 loads, is adopted as floating) |

**An app that floats at its old tiling size**: a floated window comes back at the size it opened
with, as in i3, but an app that saves its own size (most KDE apps) and last closed tiling opens
asking for that tiled size. i3's answer is a `for_window … resize set` line; here it is a Plasma
window rule, which KWin applies before the window shows: System Settings > Window Management >
Window Rules > Add New…, *Window class* the app's (Detect Window Properties finds it), then Add
Properties: *Size* and *Position*, each "Apply Initially" with the values you want. Tiling ignores
it (the window still fills its tile); floated, the window comes back at that size and place. Not
"Force": that would fight the tiles.

**tmux's session name on a tab**: a tab shows its window's title, as in i3, so a terminal running
tmux shows whatever title tmux gives it. To show the session name, add to your tmux config
(`~/.config/tmux/tmux.conf` or `~/.tmux.conf`):

```
set -g set-titles on
set -g set-titles-string '#S: #T'
```

then `tmux source-file` that file. `#S` is the session's name, `#T` the title the program in the
pane sets. Most terminals take a title from the program inside them (Alacritty does by default).
A tab holding a split lists its windows by app, as i3 does (`V[alacritty alacritty]`), so the
session names show only on a tab holding one terminal.

Dialogs, transients, modals, splash and utility windows and non-resizable windows float; a
window on all desktops is i3's sticky floating: it floats and follows the workspace its output shows (`docs/behaviour.md` §3; the unbound action Sticky Toggle, as i3's `sticky toggle`); panels, the desktop,
popups and Plasma's system windows are never in it (i3's dock, root and override-redirect kinds). kwin-i3 assumes one activity: windows on other activities aren't
handled (`docs/behaviour.md` R15).

On Wayland a dialog carries no type, so one that names no parent window, isn't modal and can be
resized opens tiling (some of KDE's warnings do). Meta+Shift+Space floats it.

Plasma's panels: the common setups work as they are (any edge, floating or not, any visibility,
a panel on each output); windows tile in the space a panel leaves. If something looks off after
you change a panel's settings, adjust the panel, or log in again.

## Working on it

```
make test        # unit tests (node) + live tests (each in its own headless KWin)
make build       # src/ -> package/contents/code/main.js (edit src/, never the built file)
make plugin      # the two plugins, into plugin/build
make tools       # tools/bin/ei-send, the input tool (make test builds it; tests/live/run.sh alone doesn't)
make lint-tools  # the pinned JS formatter and linter, into node_modules (once per checkout)
make format      # every language's formatter, rewriting (before each commit)
make lint        # the formatters' check and the linters (docs/testing.md, "Formatting and lint")
```

The live tests never touch the running desktop: `tools/testkwin.sh` starts a private KWin with two
virtual 1280x720 outputs, its own D-Bus session and its own config. `tools/testclient.py` opens the
awkward windows (fixed size, large minimum, dialog, slow to appear, retitled); `tools/inject.py`
sends real input through libei; `tools/shot.py` reads pixels. A bug seen on the desktop becomes a
file with `tools/capture` (the recent log and kwini3hold's events, the state, a screenshot, a
note; read with `tools/capture-read`, `docs/debugging.md`).
A red scenario leaves its output and kwin-i3's log in `tests/live/out/`. `AGENTS.md` has
the working rules, `docs/testing.md` which runs a change needs.

Docs: `docs/README.md` is the map. `docs/philosophy.md` (what it is for), `docs/plan.md` (scope
and decisions), `docs/behaviour.md` (what it does, exactly).

## License

GPL-2.0-or-later (`LICENSE`). `src/tree.js` ports i3's tree code, which is BSD-licensed; `NOTICE`
carries its notice and the other credits.
