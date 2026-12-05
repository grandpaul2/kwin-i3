# OPEN — kwin-i3's unfinished work for now

**State, not history**: rewrite it as things change, never append. If it isn't here or in
`LATER.md` (work held until the Stage ends), it isn't open.
Every item leaves **done**, **won't-fix with a written reason**, or **as a line here with a next
action** ("none" is not one: an accepted item goes, its reason kept where the decision lives).
Waiting is not a next action either ("when it shows again", "when someone has used it"): such an
item goes, its facts kept in their homes, and a capture or a red brings it back as a new item.

Last reconciled: **2026-12-04** (the `stable` branch started at v1.1.0 on 2026-10-31; each move
after `docs/testing.md` P6's gate: green on the host and on Arch and PikaOS). `stable` is at
`v1.7.1` (2026-12-04, 72826cc).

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
animations row optional; the two to say the same. And the workspace widget placed by the install
instead of by hand (README): Plasma's scripting adds it at a panel's end (`panel.addWidget`, as
`tools/video/stage.sh`); its place, i3bar's (workspace buttons first, at the left), by the
panel's applet order, set by the scripting's `widget.index` (plasma-workspace 6.8.4
`shell/scripting/widget.cpp:112-140`, which rewrites the panel's `AppletOrder`); asked
and given back as the install's Plasma rows are.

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


**134. The settings page and the settings paradigm, reviewed as a whole** (2026-12-04).
Settings were added feature by feature, across new layers of integration: kwin-i3's page (the
Frame tab's Panels row and Group title font, placed provisionally), the widget's own Configure
page (Style; Font, i3bar's `bar { font }`, used by the i3 styles only), Plasma's settings changed
from kwin-i3's page (the Plasma rows, the panels' height from the widget's font), and Plasma's
own fonts (Window title, General) as the defaults. Open questions this review settles: which
layer each setting belongs to and why (kwin-i3's page, the widget's, Plasma's); whether the
widget's Font reaches its Text and Thumbnails styles (family and weight, their size fitted to the
shape); how the fonts fit together (the tabs, the widget, the panel's height, Plasma's clock).
Next: list every setting the code reads (`src/settings.js`, the helper's and the effect's kwinrc
keys, the Plasma rows, the widget's, Plasma's fonts it follows) against the page, §11's N rows
and `philosophy.md` "How it presents itself"; then bring one proposal: the paradigm (what goes
where), the page's organisation, and any rework (`docs/style-settings-page.md`, "Adding to the
page": a new tab or section is the maintainer's call).

**137. Defaults from the maintainer's own setup, and a choice of presets at install**
(2026-12-04). The look in use on the maintainer's desktop reads as "a slightly cleaner, modern,
slightly Plasma-fied i3": the i3bar Plasma Style with the Panels row applied (the panel at the
top, 24 px, not floating), the workspace widget in the i3 style (i3bar's colours) with its Font
2 pt over the General font (Noto Sans 12), the group title font at its default (a 22 px row),
`gapsInner` 0, `roundedCorners` off; everything else at its default. Next, after a day or two of
use: (a) weigh making these the defaults (each a change to a default and its row, and the
install's Plasma rows for the style and panel); (b) presets offered at install (`plan.md`
"Install and first run"), e.g. a modern one (Plasma's panel and style, the Thumbnails widget,
rounded corners, gaps) and an i3 purist one (the i3bar look, no gaps, square corners), each
named, asked and given back as the install's Plasma rows are. Ties in with item 134 (which layer
each setting belongs to).

**141. The i3bar look on any colours** (2026-12-04). The Plasma Style (`style/`) ships its own
`colors` (Breeze Dark's, with i3's highlight, `behaviour.md` H6, H7, H7a), and a Plasma Style
covers the whole shell (H7), so ticking "Panels look like i3bar" sets Breeze Dark on every popup,
tooltip and OSD, whatever colours the user had. Wanted: the bar alone black and i3bar's, the
rest of the shell the user's colour scheme. Next: map what Plasma allows (a Plasma Style without
`colors` follows the colour scheme; the panel SVG's own colours against the theme's
`ColorScope`; the widget's text on a black panel under a light scheme), then bring the
maintainer the strategy, a discussion before a spec.
