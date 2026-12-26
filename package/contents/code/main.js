// Built by build.sh from src/ — do not edit; edit src/ and rebuild.
// ---- src/log.js
// Logging. KWin drops print() from scripts (the kwin_scripting category is off by default),
// so lines go over D-Bus to tools/logsink.py when [Script-kwin-i3] debugLog=true (src/settings.js
// sets DEBUG_LOG, at load and on a reload). Silent otherwise: if nothing owns the name, the call
// fails quietly. The last LOG_KEEP lines are kept in memory either way, for "Dump State"
// (tools/capture, docs/debugging.md).
var DEBUG_LOG = false;
var LOG_KEEP = 2000; // hours of ordinary use, GEOM and TILE lines included; a few hundred kB
var logRing = [];

function log(line) {
    // To the millisecond: a flash or a race sits inside one second.
    var now = new Date(),
        ms = String(now.getMilliseconds());
    logRing.push(
        now.toTimeString().slice(0, 8) +
            "." +
            "00".slice(ms.length - 1) +
            ms +
            " " +
            String(line).slice(0, 500)
    ); // captions can be URLs
    if (logRing.length > LOG_KEEP) logRing.shift();
    if (!DEBUG_LOG) return;
    callDBus(
        "net.local.kwini3.log",
        "/",
        "net.local.kwini3.log",
        "Log",
        String(line)
    );
}
// ---- src/settings.js
// Settings: every key in kwinrc's [Script-kwin-i3] group, with its type and default.
// The plugins read theirs too (the frame's, the hold's,
// tilingDrag), each with its own fallback for a value this table would refuse. The one table
// package/contents/config/main.xml (the settings page's class) and the README follow;
// tests/unit/settings.test.js holds the table and main.xml together.
//
// Read at load and again on every KWin reconfigure (options.configChanged; Meta+Shift+C asks for
// one; the settings page's Apply asks for one too): a script sees a new value only once KWin has
// reparsed its config, so a hand edit of kwinrc takes Meta+Shift+C, as i3's reload.
// load() returns the keys whose value changed.

var Settings = (function () {
    // The window rules in i3's syntax, one per line (src/rules.js parses them; docs/behaviour.md
    // §3, §11 N12-N15). The defaults float the Plasma tools i3 would float (Spectacle, the
    // password prompt, KRuler, plasmashell's ordinary windows, the desktop portal's dialogs: Qt
    // dialogs on X11, typeless and often parentless on Wayland) and a browser's pop-out video
    // (Firefox's, Chromium's: on X11 a utility window and one on all desktops, on Wayland neither;
    // an untranslated title is all that tells it); the system windows are built in.
    // Each rule names a whole class (one also seen without org.kde. is given both ways), as the
    // settings page shows names.
    var DEFAULT_RULES =
        '[class="^org\\.kde\\.spectacle$"] floating enable; ' +
        '[class="^org\\.kde\\.polkit-kde-authentication-agent-1$"] floating enable; ' +
        '[class="^org\\.kde\\.kruler$"] floating enable; ' +
        '[class="^kruler$"] floating enable; ' +
        '[class="^org\\.kde\\.plasmashell$" window_type="normal"] floating enable; ' +
        '[class="^plasmashell$" window_type="normal"] floating enable; ' +
        '[class="^org\\.freedesktop\\.impl\\.portal\\.desktop\\.kde$"] floating enable; ' +
        '[title="^Picture-in-Picture$"] floating enable; ' +
        '[title="^Picture in picture$"] floating enable';
    var TABLE = {
        forWindow: { type: "text", def: DEFAULT_RULES }, // for_window [criteria] floating enable|disable
        assign: { type: "text", def: "" }, // assign [criteria] → N | output X
        floatingMinimumSize: { type: "size", def: "75x50" }, // i3's floating_minimum_size
        floatingMaximumSize: { type: "size", def: "0x0" }, // floating_maximum_size: 0x0 all outputs together, -1x-1 none
        debugLog: { type: "bool", def: "false" },
        resizeStep: { type: "int", def: "10", min: 1, max: 50 }, // %, i3's "10 ppt"
        floatingStep: { type: "int", def: "10", min: 1, max: 200 }, // px a floating window moves or resizes, i3's "10 px"
        defaultOrientation: {
            type: "choice",
            def: "auto",
            choices: ["auto", "horizontal", "vertical"],
        },
        allowMinimize: { type: "bool", def: "true" }, // false: a minimize is undone at once, as i3 (V7)
        autoSplit: { type: "bool", def: "false" }, // a new window splits by the focused one's shape (§2 T1a)
        workspaceLayout: {
            type: "choice",
            def: "default",
            choices: ["default", "stacking", "tabbed"],
        }, // i3's workspace_layout (§11 N4)
        focusWrapping: {
            type: "choice",
            def: "yes",
            choices: ["yes", "no", "force", "workspace"],
        },
        mouseWarping: {
            type: "choice",
            def: "output",
            choices: ["output", "none"],
        }, // i3's mouse_warping (§5 A2)
        // i3's focus_follows_mouse: the pointer entering a window focuses it, at once (KWin's live
        // options, src/kwin.js winOptions).
        focusFollowsMouse: { type: "bool", def: "true" },
        // What Exit does (§8 K17): i3's exit is leaving the computer; Plasma has several ways to leave.
        endSession: {
            type: "choice",
            def: "logout",
            choices: ["logout", "sleep", "shutdown", "ask"],
        },
        // i3's popup_during_fullscreen (§10 V6): what a new window may do on a workspace with a fullscreen window.
        popupDuringFullscreen: {
            type: "choice",
            def: "smart",
            choices: ["smart", "ignore", "leave_fullscreen", "all"],
        },
        // i3's tiling_drag (§9 G3): which presses start the tiling drag; read by the helper from kwinrc.
        tilingDrag: {
            type: "choice",
            def: "modifier titlebar",
            choices: ["off", "modifier", "titlebar", "modifier titlebar"],
            // i3's other spellings (parser-specs/config.spec TILING_DRAG, cfg_tiling_drag): the
            // two words either way, and its off words. The helper reads it the same way.
            aliases: {
                "titlebar modifier": "modifier titlebar",
                0: "off",
                no: "off",
                false: "off",
                disable: "off",
                inactive: "off",
            },
        },
        workspaceOutputs: { type: "outputs", def: "" }, // "1=DP-4 HDMI-A-1, 2=DP-6": a list per number
        workspaceAutoBackAndForth: { type: "bool", def: "false" }, // i3's workspace_auto_back_and_forth
        gapsInner: { type: "int", def: "0", min: 0, max: 100 }, // px between windows, even (an odd one counts as the even below)
        gapsOuter: { type: "int", def: "0", min: -100, max: 200 }, // px more at the screen edge; negative takes from it (down to half the inner gap)
        // i3's gaps top|right|bottom|left (§11 N2): that side's outer gap, -1 for gapsOuter.
        gapsTop: { type: "int", def: "-1", min: -1, max: 200 },
        gapsRight: { type: "int", def: "-1", min: -1, max: 200 },
        gapsBottom: { type: "int", def: "-1", min: -1, max: 200 },
        gapsLeft: { type: "int", def: "-1", min: -1, max: 200 },
        workspaceGaps: { type: "wsgaps", def: "" }, // i3's "workspace N gaps inner|outer|… M", in place of the global ones
        smartGaps: {
            type: "choice",
            def: "off",
            choices: ["off", "on", "inverse_outer"],
        }, // i3's smart_gaps
        // i3's hide_edge_borders (§7 L6): smart and smart_no_gaps drop a lone window's ring; the
        // per-edge values hide the ring's side at the output's edge (the strip stays: KWin's reason).
        hideEdgeBorders: {
            type: "choice",
            def: "none",
            choices: [
                "none",
                "vertical",
                "horizontal",
                "both",
                "smart",
                "smart_no_gaps",
            ],
        },
        // The frame: drawn by kwini3hold, its room left by the script (frameWidth); here so the
        // page has them. i3's colour classes (§7 L3): focused and unfocused (focused_inactive left
        // out); the indicator is the side where the next window opens on a window alone in its
        // split (L4), an empty colour being the class's frame colour.
        frameWidth: { type: "int", def: "1", min: 1, max: 10 },
        frameActive: { type: "colour", def: "#4c7899" },
        frameInactive: { type: "colour", def: "#333333" },
        frameIndicatorActive: { type: "colour", def: "#3daee9" },
        frameIndicatorInactive: { type: "colour", def: "" },
        // i3's font for the tab and stacked headers, drawn by kwini3hold (it parses it: a Qt font
        // string, QFont::toString); empty, Plasma's window title font.
        titleFont: { type: "text", def: "" },
        // The frame on floating windows too, in the same colour classes (L11).
        frameOnFloating: { type: "bool", def: "false" },
        // How tiled windows look: i3's frame, their own title bars, or
        // neither. Without kwini3hold every one is "titlebars".
        tiledLook: {
            type: "choice",
            def: "frame",
            choices: ["frame", "titlebars", "bare"],
        },
        // Tiled windows' corners, rounded by kwini3hold.
        roundedCorners: { type: "bool", def: "false" },
        holdEnabled: { type: "bool", def: "true" },
        holdTimeoutMs: { type: "int", def: "200", min: 10, max: 2000 },
        // A key kwin-i3 and a Plasma shortcut share runs kwin-i3's command while on, as i3 grabs
        // its keys (the helper's key filter, plugin/keyoverride.h); off, Plasma's, as kglobalaccel
        // decides alone.
        keysOverride: { type: "bool", def: "true" },
        // i3bar's bar { colors { background } } for Plasma's panels: read by the settings page
        // only, which draws it into the Plasma Style "Panels look like i3bar" sets (behaviour.md
        // H1a); here as every key of the group is. i3: i3bar's default #000000; scheme: the colour
        // scheme's; custom: barCustomColour, i3's #rrggbb or #rrggbbaa (alpha as i3bar -t).
        barColour: {
            type: "choice",
            def: "i3",
            choices: ["i3", "scheme", "custom"],
        },
        barCustomColour: { type: "colourAlpha", def: "#000000" },
    };
    var values = {};

    // Every value is read as text (KConfig stores text) and parsed here, so a value the page
    // wrote and one written by hand read the same; one that doesn't parse is the default.
    function parse(t, text) {
        var type = t.type;
        if (type === "int") {
            if (!/^-?[0-9]+$/.test(text)) return null;
            var n = parseInt(text, 10);
            return n >= t.min && n <= t.max ? n : null;
        }
        if (type === "choice") {
            var c = text.replace(/\s+/g, " ");
            if (t.aliases && Object.prototype.hasOwnProperty.call(t.aliases, c))
                c = t.aliases[c];
            return t.choices.indexOf(c) >= 0 ? c : null;
        }
        // "WxH", 0 and -1 allowed (Rules.parseSize); i3 writes "75 x 50": spaces are taken and
        // the value given back without them.
        // Below -1 is no size (Rules.parseSize): refused here, so it logs its WARN.
        if (type === "size") {
            var sz = /^\s*(-?[0-9]+)\s*x\s*(-?[0-9]+)\s*$/.exec(text);
            return sz && +sz[1] >= -1 && +sz[2] >= -1
                ? sz[1] + "x" + sz[2]
                : null;
        }
        if (type === "text") return text; // the rules, parsed by Rules
        // i3's #rrggbbaa; ff is opaque, given back as #rrggbb.
        if (type === "colourAlpha") {
            var ca = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(text);
            if (!ca) return null;
            var aa = (ca[2] || "ff").toLowerCase();
            return "#" + ca[1].toLowerCase() + (aa === "ff" ? "" : aa);
        }
        if (type === "colour")
            return text === ""
                ? ""
                : /^#[0-9a-fA-F]{6}$/.test(text)
                  ? text.toLowerCase()
                  : null; // "": the effect's own fallback (an indicator: its class's colour)
        // i3's "workspace N gaps inner|outer|horizontal|vertical|top|right|bottom|left M" (gaps.c:
        // in place of the global ones, as gaps_for_workspace), one per line or separated by ";" or ",",
        // "workspace" optional: "3 gaps inner 10, 5 gaps outer 0" -> { 3: { inner: 10 }, 5: { top: 0,
        // right: 0, bottom: 0, left: 0 } }. An outer side may be negative, as the global one
        // (computeGaps holds it at half the inner gap). A malformed entry is skipped (and logged),
        // the rest still apply.
        if (type === "wsgaps") {
            var ws = {};
            text.split(/[\n;,]/).forEach(function (e) {
                e = e.trim();
                if (!e) return;
                var m =
                    /^(?:workspace\s+)?([0-9]+)\s+gaps\s+(inner|outer|horizontal|vertical|top|right|bottom|left)\s+(-?[0-9]+)$/.exec(
                        e
                    );
                if (!m || +m[1] < 1 || +m[1] > 10) {
                    log(
                        'WARN setting workspaceGaps: ignoring "' +
                            e +
                            '" (want N gaps inner|outer|horizontal|vertical|top|right|bottom|left M, N 1-10)'
                    );
                    return;
                }
                var g = ws[+m[1]] || (ws[+m[1]] = {}),
                    v = +m[3];
                var sides = {
                    inner: ["inner"],
                    outer: ["top", "right", "bottom", "left"],
                    horizontal: ["left", "right"],
                    vertical: ["top", "bottom"],
                }[m[2]] || [m[2]];
                sides.forEach(function (s) {
                    g[s] = v;
                });
            });
            return ws;
        }
        // i3's "workspace N output A B …": { N: [output names] }, the first connected one wins
        // (§4 W5). "1=DP-4 HDMI-A-1, 2=DP-6": names space-separated, so an output
        // name can't contain a space (i3's can't either). A malformed entry is skipped (and
        // logged), the rest still apply.
        if (type === "outputs") {
            var out = {};
            text.split(",").forEach(function (e) {
                e = e.trim();
                if (!e) return;
                var m = /^([0-9]+)\s*=\s*(\S+(?:\s+\S+)*)$/.exec(e);
                if (m && +m[1] >= 1 && +m[1] <= 10)
                    out[+m[1]] = m[2].split(/\s+/);
                else
                    log(
                        'WARN setting workspaceOutputs: ignoring "' +
                            e +
                            '" (want N=OUTPUT [OUTPUT …], N 1-10)'
                    );
            });
            return out;
        }
        if (type === "bool") {
            if (text === "true") return true;
            if (text === "false") return false;
            return null;
        }
        return text;
    }

    function load() {
        var changed = [];
        Object.keys(TABLE).forEach(function (key) {
            var t = TABLE[key];
            var v = parse(t, String(readConfig(key, t.def)).trim());
            if (v === null) {
                log(
                    "WARN setting " +
                        key +
                        ": not a valid " +
                        t.type +
                        ", using the default"
                );
                v = parse(t, t.def);
            }
            if (JSON.stringify(v) !== JSON.stringify(values[key]))
                changed.push(key);
            values[key] = v;
        });
        DEBUG_LOG = values.debugLog;
        return changed;
    }

    load();
    return {
        get: function (key) {
            return values[key];
        },
        load: load,
        table: TABLE,
    };
})();
// ---- src/tree.js
// The i3 tree: workspaces, split containers, leaves (windows), focus stacks, and the operations
// on them. A port of i3's own code (github.com/i3/i3: compared function by function
// with the 4.24 release); each function names the i3 function it ports. No KWin calls here, so node can load and test
// this file directly (tests/unit).
//
// Shapes (i3's Con, reduced to what kwin-i3 needs):
//   ws        { type: "ws", num, layout, wsLayout, lastSplit, nodes: [], floating: [], focus: [], parent: null }
//   split     { type: "con", win: null, layout, lastSplit, nodes: [], focus: [], parent, percent }
// layout: "h" | "v" (i3's splith, splitv) | "tabbed" | "stacked"; con_orientation makes tabbed
// horizontal and stacked vertical (orient). lastSplit: i3's last_split_layout, what a split toggle
// goes back to from tabbed or stacked. wsLayout: i3's workspace_layout, "default" | "tabbed" |
// "stacked", set by a layout change on an empty workspace.
//   leaf      { type: "con", win: <id>, layout: "h", nodes: [], focus: [], parent, percent, fullscreen,
//               floating: bool, sticky: bool }
//   floating  { type: "floating", win: null, nodes: [child], focus: [child], parent: <ws>, ... }
// A floating container is i3's CT_FLOATING_CON: in its workspace's `floating` list (i3's
// floating_head, bottom to top), holding one child, a leaf or a split. The child carries
// `floating` (i3's con->floating, con_is_floating); `sticky` is i3's con->sticky, set on a window
// (con_is_sticky looks down from the floating container). The focus is never on a floating
// container itself, only on what it holds (level_up, level_down).
// `focus` is i3's focus_head: the children most recently focused first; a workspace's also
// holds its floating containers.
// Above the workspaces, i3's levels (CT_ROOT, CT_OUTPUT, the output's content):
//   root      { type: "root", nodes: [output…], focus: [output…], parent: null }
//   output    { type: "output", name, rect, nodes: [content], focus: [content], shows, parent: root }
//   content   { type: "content", layout: "h", nodes: [ws…], focus: [ws…], parent: output }
// root.nodes is KWin's output order (primary first); focus runs up to the root, as con_focus, so
// root.focus orders the outputs and a content's focus its workspaces. A content's workspaces are
// in number order (_con_attach). The content's type stands in for i3's CT_CON named "content", so
// no split test takes it for a split. A workspace with no output has parent null: an empty one
// i3 would have closed (decision 9 keeps desktops).
// Differences from i3, on purpose:
//   - Workspaces are KWin's desktops and are never closed when empty; the caller makes one left
//     empty as new when it is next used (kwin.js wsModel).
//   - No dock areas, reason (d): docks are Plasma's panels, outside the area KWin gives kwin-i3.
//     (No shares above a workspace either, as in i3: render.c lays outputs and contents out by
//     rect, percent only in render_con_split.)
//   - The visible workspace is `output.shows`, the workspace KWin shows there, not i3's CF_OUTPUT
//     flag on the workspace, reason (a): KWin shows one desktop on several outputs (per-output
//     desktops off) and, for a turn, a workspace on an output it doesn't live on (an outside
//     switch); a flag on the workspace holds neither. The caller mirrors it (setShows, show).
//   - show(ws) reorders only the content's focus, not the global focus or the root's, reason
//     (a): KWin owns activation, and the global focus follows KWin's (focusWin).
//   - Fullscreen is i3's per-output fullscreen (CF_OUTPUT) only, a flag on the leaf.
//   - No marks or urgency (docs/plan.md, "Out").

var Tree = (function () {
    "use strict";

    var LEFT = "left",
        RIGHT = "right",
        UP = "up",
        DOWN = "down";

    function orientationOf(dir) {
        return dir === LEFT || dir === RIGHT ? "h" : "v";
    }
    function isBefore(dir) {
        return dir === LEFT || dir === UP;
    }

    function remove(list, item) {
        var i = list.indexOf(item);
        if (i >= 0) list.splice(i, 1);
        return i;
    }
    function insertAfter(list, ref, item) {
        list.splice(list.indexOf(ref) + 1, 0, item);
    }
    function insertBefore(list, ref, item) {
        list.splice(list.indexOf(ref), 0, item);
    }

    // i3's all_cons order (con_new appends each con): scratchpadShow's step 4 walks it.
    var conSeq = 0;
    function newCon(layout, win) {
        return {
            seq: ++conSeq,
            type: "con",
            win: win === undefined ? null : win,
            layout: layout || "h",
            lastSplit: "h",
            nodes: [],
            focus: [],
            parent: null,
            percent: 0,
            fullscreen: false,
            minimized: false,
            floating: false,
            sticky: false,
        };
    }
    // floating_enable's nc: a CT_FLOATING_CON, splith, not yet holding anything.
    function newFloatingCon() {
        return {
            seq: ++conSeq,
            type: "floating",
            scratchpadState: "none", // i3's scratchpad_state: "none", "fresh", "changed"
            win: null,
            layout: "h",
            lastSplit: "h",
            nodes: [],
            focus: [],
            parent: null,
            percent: 0,
            fullscreen: false,
            minimized: false,
            floating: false,
            sticky: false,
        };
    }

    function Model(env) {
        this.env = env || {};
        this.workspaces = {}; // num -> ws
        this.byWin = {}; // window id -> leaf or floating node
        this.focused = null; // i3's global `focused`
        this.previousWs = null; // i3's previous_workspace_name, as a number (back_and_forth)
        this.focusedWsNum = null; // the workspace focus was last set on (for previousWs)
        this.root = { type: "root", nodes: [], focus: [], parent: null };
        // i3's __i3_scratch (tree.c:49-56): an internal workspace, on no output, never shown
        // (workspace.c:441); not in `workspaces`, so no walk over the numbered ones meets it.
        this.scratch = {
            type: "ws",
            num: null,
            internal: true,
            layout: "h",
            wsLayout: "default",
            lastSplit: "h",
            nodes: [],
            floating: [],
            focus: [],
            parent: null,
            percent: 0,
            win: null,
            fullscreen: false,
        };
    }

    var M = Model.prototype;

    // ---- helpers (con.c) -------------------------------------------------------------------

    // A workspace, created on first use. i3's _workspace_apply_default_orientation makes it
    // horizontal unless the output is taller than wide; the caller says which.
    M.ws = function (num, layout) {
        var ws = this.workspaces[num];
        if (!ws) {
            ws = {
                type: "ws",
                num: num,
                layout: layout || "h",
                wsLayout: "default",
                lastSplit: "h",
                nodes: [],
                floating: [],
                focus: [],
                parent: null,
                percent: 0,
                win: null,
                fullscreen: false,
            };
            this.workspaces[num] = ws;
        }
        return ws;
    };

    // ---- outputs (randr.c, output.c, con.c) ------------------------------------------------

    function newOutput(name, rect) {
        var o = {
            type: "output",
            name: name,
            rect: rect,
            nodes: [],
            focus: [],
            shows: null,
            parent: null,
        };
        var c = {
            type: "content",
            layout: "h",
            nodes: [],
            focus: [],
            parent: o,
        }; // output_init_con
        o.nodes.push(c);
        o.focus.push(c);
        return o;
    }
    // KWin's outputs, [{ name, rect }] in its order (primary first): new ones added (at the tail
    // of the root's focus stack, as con_attach), every rect updated, the root's order set. Never
    // removes one: removeOutput does, once its workspaces have gone (move_content).
    M.setOutputs = function (list) {
        var root = this.root;
        list.forEach(function (l) {
            var o = null;
            root.nodes.forEach(function (x) {
                if (x.name === l.name) o = x;
            });
            if (!o) {
                o = newOutput(l.name, l.rect);
                o.parent = root;
                root.nodes.push(o);
                root.focus.push(o);
            }
            o.rect = {
                x: l.rect.x,
                y: l.rect.y,
                width: l.rect.width,
                height: l.rect.height,
            };
        });
        this.orderOutputs(
            list.map(function (l) {
                return l.name;
            })
        );
    };
    // The root's order by these names (KWin's screenOrder); outputs not named keep their place
    // after them. Adds and updates nothing.
    M.orderOutputs = function (names) {
        var root = this.root;
        var named = [],
            rest = [];
        names.forEach(function (n) {
            root.nodes.forEach(function (o) {
                if (o.name === n && named.indexOf(o) < 0) named.push(o);
            });
        });
        root.nodes.forEach(function (o) {
            if (named.indexOf(o) < 0) rest.push(o);
        });
        root.nodes = named.concat(rest);
    };
    // An output gone: its workspaces must have been placed elsewhere or unplaced first.
    M.removeOutput = function (name) {
        var o = this.output(name);
        if (!o) return;
        if (o.nodes[0].nodes.length)
            throw new Error(
                "removeOutput: " + name + " still holds workspaces"
            );
        remove(this.root.nodes, o);
        remove(this.root.focus, o);
        o.parent = null;
    };
    M.output = function (name) {
        for (var i = 0; i < this.root.nodes.length; i++)
            if (this.root.nodes[i].name === name) return this.root.nodes[i];
        return null;
    };
    M.outputs = function () {
        return this.root.nodes.slice();
    };
    M.content = function (output) {
        return output.nodes[0];
    }; // output_get_content
    // con_get_output for a workspace; an unplaced one is on the output that shows it, if any.
    M.outputOf = function (ws) {
        if (ws.parent) return ws.parent.parent;
        for (var i = 0; i < this.root.nodes.length; i++)
            if (this.root.nodes[i].shows === ws) return this.root.nodes[i];
        return null;
    };
    // con_detach, then _con_attach's workspace case (con.c:109-134, 216-221): among the content's
    // workspaces by number, at the tail of its focus stack. Callers show and focus.
    M.placeWorkspace = function (ws, output) {
        var content = output.nodes[0];
        if (ws.parent === content) return;
        this.unplaceWorkspace(ws);
        var i = 0;
        while (i < content.nodes.length && content.nodes[i].num <= ws.num) i++;
        content.nodes.splice(i, 0, ws);
        content.focus.push(ws);
        ws.parent = content;
    };
    // No output (an empty workspace i3 would have closed): its own tree is left as it is.
    M.unplaceWorkspace = function (ws) {
        if (!ws.parent) return;
        remove(ws.parent.nodes, ws);
        remove(ws.parent.focus, ws);
        ws.parent = null;
    };
    // The workspace KWin shows on an output (null: a desktop that is no workspace, or not made).
    M.setShows = function (output, ws) {
        output.shows = ws || null;
    };
    M.visibleOn = function (output) {
        return output.shows;
    };
    // workspace_show's focus step: the workspace heads its content's focus stack.
    M.show = function (ws) {
        if (!ws.parent) return;
        remove(ws.parent.focus, ws);
        ws.parent.focus.unshift(ws);
    };

    // get_output_next (randr.c:255-317): an output that way by origin, overlapping on the other
    // axis, the closest (far: the farthest); ties by the root's order.
    var OPPOSITE = { left: "right", right: "left", up: "down", down: "up" };
    M.outputNext = function (output, dir, far) {
        var a = output.rect,
            best = null,
            all = this.root.nodes;
        for (var i = 0; i < all.length; i++) {
            if (all[i] === output) continue;
            var o = all[i].rect;
            if (dir === LEFT || dir === RIGHT) {
                if (dir === RIGHT ? !(o.x > a.x) : !(o.x < a.x)) continue;
                if (o.y + o.height <= a.y || a.y + a.height <= o.y) continue;
            } else {
                if (dir === DOWN ? !(o.y > a.y) : !(o.y < a.y)) continue;
                if (o.x + o.width <= a.x || a.x + a.width <= o.x) continue;
            }
            if (!best) {
                best = all[i];
                continue;
            }
            var b = best.rect;
            var nearer =
                dir === RIGHT
                    ? o.x < b.x
                    : dir === LEFT
                      ? o.x > b.x
                      : dir === DOWN
                        ? o.y < b.y
                        : o.y > b.y;
            var farther =
                dir === RIGHT
                    ? o.x > b.x
                    : dir === LEFT
                      ? o.x < b.x
                      : dir === DOWN
                        ? o.y > b.y
                        : o.y < b.y;
            if (far ? farther : nearer) best = all[i];
        }
        return best;
    };
    // get_output_next_wrap (randr.c:221-247): none that way, the farthest the other way; none at
    // all, the output itself.
    M.outputNextWrap = function (output, dir) {
        return (
            this.outputNext(output, dir, false) ||
            this.outputNext(output, OPPOSITE[dir], true) ||
            output
        );
    };
    // The visible workspace on the output next to ws's (get_tree_next_workspace,
    // move_to_output_directed), or null.
    M.neighbourWs = function (ws, dir) {
        var o = this.outputOf(ws),
            t = o ? this.outputNext(o, dir, false) : null;
        return t ? this.visibleOn(t) : null;
    };
    // One line per output, for the dump and the tests: "DP-1 0,0 1920x1080 shows=1 focus=[1 3] ws=[1 3]".
    M.describeOutputs = function () {
        function nums(list) {
            return (
                "[" +
                list
                    .map(function (w) {
                        return w.num;
                    })
                    .join(" ") +
                "]"
            );
        }
        return this.root.nodes.map(function (o) {
            var r = o.rect,
                c = o.nodes[0];
            return (
                o.name +
                " " +
                r.x +
                "," +
                r.y +
                " " +
                r.width +
                "x" +
                r.height +
                " shows=" +
                (o.shows ? o.shows.num : "-") +
                " focus=" +
                nums(c.focus) +
                " ws=" +
                nums(c.nodes)
            );
        });
    };

    function wsOf(con) {
        // con_get_workspace
        while (con && con.type !== "ws") con = con.parent;
        return con;
    }
    function isLeaf(con) {
        return con.nodes.length === 0;
    } // con_is_leaf
    function isSplit(con) {
        return con.type === "con" && con.win === null;
    }
    function isTabbing(layout) {
        return layout === "tabbed" || layout === "stacked";
    }
    // con_orientation: tabbed containers behave as horizontal ones, stacked as vertical.
    function orient(con) {
        return con.layout === "stacked"
            ? "v"
            : con.layout === "tabbed"
              ? "h"
              : con.layout;
    }
    // A split of i3's two split layouts (splith, splitv), not a tabbed or stacked container.
    function isPlainSplit(con) {
        return isSplit(con) && !isTabbing(con.layout);
    }

    // con_is_hidden: inside a tabbed or stacked container, behind the tab it shows.
    function isHidden(con) {
        for (var cur = con; cur && cur.type !== "ws"; cur = cur.parent) {
            var p = cur.parent;
            if (p && isTabbing(p.layout) && firstTiling(p.focus) !== cur)
                return true;
        }
        return false;
    }
    // con_num_visible_children (con.c:1090-1110): the visible tiling windows under con, a tabbed
    // or stacked container's hidden tabs not counted; a minimized window is out of the layout (V7).
    function numVisibleChildren(con) {
        var n = 0;
        con.nodes.forEach(function (c) {
            if (c.win !== null) {
                if (!c.minimized && !isHidden(c)) n++;
            } else n += numVisibleChildren(c);
        });
        return n;
    }
    function isFloatingCon(con) {
        return con.type === "floating";
    } // CT_FLOATING_CON
    // con_is_floating. A workspace's `floating` is its floating_head, a list: never true here.
    function isFloating(con) {
        return con.floating === true;
    }
    function insideFloating(con) {
        // con_inside_floating
        for (var c = con; c && c.type !== "ws"; c = c.parent) {
            if (isFloatingCon(c)) return c;
            if (isFloating(c)) return c.parent;
        }
        return null;
    }
    function isSticky(con) {
        // con_is_sticky
        return !!con.sticky || con.nodes.some(isSticky);
    }
    function hasParent(con, parent) {
        // con_has_parent
        for (var c = con.parent; c; c = c.parent) if (c === parent) return true;
        return false;
    }

    // Breadth first, nodes_head then floating_head: a floating window, inside its floating
    // container, is met at depth 2, after the top-level tiled ones and before the tiled ones deeper.
    function fullscreenOn(ws) {
        // con_get_fullscreen_con(ws, CF_OUTPUT)
        var level = ws.nodes.concat(ws.floating);
        while (level.length) {
            for (var i = 0; i < level.length; i++)
                if (level[i].fullscreen) return level[i];
            level = [].concat.apply(
                [],
                level.map(function (c) {
                    return c.nodes;
                })
            );
        }
        return null;
    }

    // A minimized window is i3's scratchpad window (§5 C9, §10 V7): in the tree, out
    // of the layout, and never reached by the focus kwin-i3 chooses. A container counts while any
    // leaf in it is not minimized; a workspace always.
    function reachable(con) {
        if (con.type === "ws") return true;
        if (con.win !== null) return !con.minimized;
        for (var i = 0; i < con.nodes.length; i++)
            if (reachable(con.nodes[i])) return true;
        return false;
    }
    // The nearest reachable con in `list` from index i, stepping by d (-1 or 1); null for none.
    function stepReachable(list, i, d) {
        for (var j = i + d; j >= 0 && j < list.length; j += d)
            if (reachable(list[j])) return list[j];
        return null;
    }
    // How many of p's children are reachable, counting `con` (the one moving) whatever it is.
    function liveChildren(p, con) {
        return p.nodes.filter(function (c) {
            return c === con || reachable(c);
        }).length;
    }
    function firstReachable(list) {
        for (var i = 0; i < list.length; i++)
            if (reachable(list[i])) return list[i];
        return null;
    }

    // con_parent_with_orientation: the nearest ancestor with this orientation, or null at the
    // top of the workspace or at a floating container.
    // Aborts at a floating container, an output or its content (con.c:560-582).
    function parentWithOrientation(con, o) {
        var parent = con.parent;
        if (isFloatingCon(parent)) return null;
        while (parent && orient(parent) !== o) {
            parent = parent.parent;
            if (
                parent &&
                (isFloatingCon(parent) ||
                    parent.type === "output" ||
                    (parent.parent && parent.parent.type === "output"))
            )
                return null;
        }
        return parent || null;
    }

    function firstTiling(focus) {
        for (var i = 0; i < focus.length; i++)
            if (!isFloatingCon(focus[i]) && reachable(focus[i]))
                return focus[i];
        return null;
    }

    M.descendFocused = function (con) {
        // con_descend_focused
        var next = con;
        while (next !== this.focused && next.focus.length) {
            var child = firstReachable(next.focus);
            if (!child) break;
            next = child;
        }
        return next;
    };

    // The focus's own leaf: the focused container's focus stack to its end, where descendFocused
    // stops at the focused container.
    M.focusedLeaf = function () {
        var next = this.focused,
            child;
        while (next && (child = firstReachable(next.focus))) next = child;
        return next;
    };

    M.descendTilingFocused = function (con) {
        // con_descend_tiling_focused
        var next = con,
            before;
        if (next === this.focused) return next;
        do {
            before = next;
            var t = firstTiling(next.focus);
            if (t) next = t;
        } while (before !== next && next !== this.focused);
        return next;
    };

    // con_descend_direction: the leaf of a subtree met first when entering it moving `dir`;
    // across the grain, the most recently focused child.
    function descendDirection(con, dir) {
        var most,
            nodes = con.nodes.filter(reachable);
        if (isLeaf(con)) return con;
        if (dir === LEFT || dir === RIGHT) {
            if (orient(con) === "h")
                most = dir === RIGHT ? nodes[0] : nodes[nodes.length - 1];
            else most = firstTiling(con.focus);
        } else {
            if (orient(con) === "v")
                most = dir === UP ? nodes[nodes.length - 1] : nodes[0];
            else most = firstTiling(con.focus);
        }
        if (!most) return con;
        return descendDirection(most, dir);
    }

    // con_next_focused: what gets focus when `con` goes away. Minimized windows are skipped, as
    // i3's focus never reaches the scratchpad's; none left: the parent.
    M.nextFocused = function (con) {
        if (isFloating(con)) con = con.parent;
        var next = null,
            focus = con.parent.focus;
        for (var i = 0; i < focus.length && !next; i++)
            if (focus[i] !== con && reachable(focus[i])) next = focus[i];
        // A split left with only minimized windows stays (they keep their place), where i3's
        // scratchpad leaves an empty split that closes: the focus goes on up as from that split.
        if (!next && con.parent.type !== "ws" && con.parent.nodes.length > 1)
            return this.nextFocused(con.parent);
        if (!next) next = con.parent;
        while (next.focus.length) {
            var child = firstReachable(
                next.focus.filter(function (c) {
                    return c !== con;
                })
            );
            if (!child) break;
            next = child;
        }
        if (isFloatingCon(con) && next !== con.parent)
            next = this.descendFocused(next);
        return next;
    };

    // con_fix_percent: children without a share get the average share, then all are normalised.
    function fixPercent(con) {
        if (!con) return;
        var n = con.nodes.length,
            total = 0,
            withPercent = 0,
            i,
            c;
        if (!n) return;
        for (i = 0; i < n; i++) {
            c = con.nodes[i];
            if (c.percent > 0) {
                total += c.percent;
                withPercent++;
            }
        }
        if (withPercent !== n) {
            for (i = 0; i < n; i++) {
                c = con.nodes[i];
                if (c.percent <= 0) {
                    if (withPercent === 0) total += c.percent = 1.0;
                    else total += c.percent = total / withPercent;
                }
            }
        }
        if (total === 0) {
            for (i = 0; i < n; i++) con.nodes[i].percent = 1.0 / n;
        } else if (total !== 1.0) {
            for (i = 0; i < n; i++) con.nodes[i].percent /= total;
        }
    }

    // _con_attach: a tiling child goes after the most recently focused tiling child (unless
    // ignoreFocus), else at the end; a floating container at the end. Focus: at the tail.
    // A window attached to a workspace whose workspace_layout is tabbed or stacked goes into a new
    // container of that layout (workspace_attach_to), at the end of its lists.
    function attach(con, parent, ignoreFocus) {
        con.parent = parent;
        if (isFloatingCon(con)) {
            parent.floating.push(con);
        } else {
            var current = ignoreFocus ? null : firstTiling(parent.focus);
            if (
                con.win !== null &&
                parent.type === "ws" &&
                parent.wsLayout !== "default"
            ) {
                parent = workspaceAttachTo(parent);
                con.parent = parent;
                current = null;
            }
            if (current) insertAfter(parent.nodes, current, con);
            else parent.nodes.push(con);
        }
        parent.focus.push(con);
    }

    // workspace_attach_to: where a window joining workspace `ws` goes: the workspace itself, or a
    // new container of its workspace_layout.
    function workspaceAttachTo(ws) {
        if (ws.wsLayout === "default") return ws;
        var c = newCon(ws.wsLayout);
        attach(c, ws, false);
        fixPercent(ws);
        return c;
    }

    function detach(con) {
        // con_detach (keeps con.parent)
        remove(
            isFloatingCon(con) ? con.parent.floating : con.parent.nodes,
            con
        );
        remove(con.parent.focus, con);
    }

    // con_focus: to the head of every focus stack up to the workspace. con_activate also makes
    // it the global focus.
    function focusUp(con) {
        if (!con.parent) return;
        remove(con.parent.focus, con);
        con.parent.focus.unshift(con);
        focusUp(con.parent);
    }
    // The global focus changes only here, so this is where i3's workspace_show notes the
    // workspace focused before (whatever moved the focus: a key, the mouse, an activation).
    // The workspace is the one focus was on when it was set, not the focused window's now: a
    // move to another workspace takes the focused window away first (moveToWorkspace).
    // con_activate: con_focus, then con_raise: the floating container it is in goes to the tail
    // of its workspace's floating list, which is its stacking order (floating_raise_con,
    // floating.c:478).
    M.activate = function (con) {
        var to = wsOf(con),
            from = this.focusedWsNum;
        if (to && to.internal) return; // __i3_scratch is never focused (con.c:1438)
        focusUp(con);
        var fl = insideFloating(con);
        if (
            fl &&
            fl.parent &&
            fl.parent.floating[fl.parent.floating.length - 1] !== fl
        ) {
            remove(fl.parent.floating, fl);
            fl.parent.floating.push(fl);
        }
        this.focused = con;
        if (!to) return;
        if (from && from !== to.num) this.previousWs = from; // kept if it closes, as i3 keeps the name
        this.focusedWsNum = to.num;
    };

    function getFocusOrder(con) {
        return con.focus.slice();
    }
    function setFocusOrder(con, order) {
        // set_focus_order
        con.focus = order.filter(function (c) {
            return c.parent === con;
        });
    }

    // Move every tiling child of `from` into a new split `c` (keeping their focus order), which
    // then joins `from`. Shared by workspace_encapsulate, ws_force_orientation, con_set_layout.
    function wrapChildren(from, c, ignoreFocus) {
        c.parent = from;
        var order = getFocusOrder(from);
        while (from.nodes.length) {
            var child = from.nodes[0];
            detach(child);
            attach(child, c, true);
        }
        setFocusOrder(c, order);
        attach(c, from, ignoreFocus);
        return c;
    }

    // ---- open and close (tree.c) -----------------------------------------------------------

    // tree_open_con, for a window KWin has put on workspace `ws`: it goes after the focus of that
    // workspace. Focus does not change here; KWin's activation tells us later (focusWin).
    // `area` ({ width, height }: the workspace's, or null for i3's own): beside a window with a
    // sibling, the newcomer goes the way that window's shape asks, in a new split when its
    // container goes the other way (autoSplit). A window alone in its container keeps that
    // container's direction, which is how a split key pressed first decides.
    M.open = function (win, ws, area) {
        if (this.byWin[win]) return this.byWin[win]; // added twice: no ghost leaf
        var f =
            this.focused && wsOf(this.focused) === ws
                ? this.focused
                : this.descendFocused(ws);
        var con = f === ws ? ws : f.parent;
        if (isFloatingCon(con)) {
            // tree_open_con: the tiling focus's spot
            f = con = this.descendTilingFocused(ws);
            if (con !== ws) con = con.parent;
        }
        if (
            area &&
            isLeaf(f) &&
            !insideFloating(f) &&
            !isTabbing(con.layout) &&
            con.nodes.length > 1
        ) {
            var r = shareOf(f, area),
                o = r.height > r.width ? "v" : "h";
            if (con.layout !== o) {
                this.split(f, o);
                con = f.parent;
            }
        }
        var leaf = newCon("h", win);
        attach(leaf, con, false);
        fixPercent(con);
        this.byWin[win] = leaf;
        // manage.c, "fs != NULL, not focusing": under a fullscreen window the newcomer gets no
        // focus and goes second in its parent's focus stack, right after the first, so it is
        // what focus falls to when the fullscreen window closes (TAILQ_INSERT_AFTER(first)).
        if (fullscreenOn(ws) && con.focus[0] !== leaf) {
            remove(con.focus, leaf);
            con.focus.splice(1, 0, leaf);
        }
        return leaf;
    };

    // The size of a tiling con's place, from the shares alone: a window's own frame may not be
    // placed yet (several opening at once). Minimized windows are out of the layout (§10 V7);
    // gaps and a group's bar are left out.
    function shareOf(con, area) {
        if (con.type === "ws")
            return { width: area.width, height: area.height };
        var p = con.parent,
            r = shareOf(p, area);
        if (isTabbing(p.layout)) return r;
        var total = 0;
        p.nodes.forEach(function (c) {
            if (c === con || reachable(c)) total += c.percent;
        });
        var share = total > 0 ? con.percent / total : 1;
        if (p.layout === "h") r.width *= share;
        else r.height *= share;
        return r;
    }

    // A window that opens floating (dialogs, fixed size, rules): its floating container at the
    // head of the floating list, as floating_enable (floating.c:295), at the tail of the focus
    // stack; its activation raises it to the tail (con_activate). Returns the window's leaf.
    M.openFloating = function (win, ws) {
        if (this.byWin[win]) return this.byWin[win];
        // The window's con first, then its floating container, as i3's floating_enable makes the
        // CT_FLOATING_CON for a window that exists (floating.c:285): all_cons order (seq).
        var leaf = newCon("h", win);
        var nc = newFloatingCon();
        attach(nc, ws, false);
        remove(ws.floating, nc);
        ws.floating.unshift(nc);
        holdIn(nc, leaf);
        this.byWin[win] = leaf;
        return leaf;
    };

    // floating_enable step 3: con becomes the floating container's only child.
    function holdIn(nc, con) {
        nc.nodes.push(con);
        nc.focus.push(con);
        con.parent = nc;
        con.percent = 1.0;
        con.floating = true;
    }

    // i3's con->sticky (cmd_sticky), set on the window's con: its floating container is then
    // visible on every workspace of its output (con_is_sticky looks down from it), a split or a
    // group floated whole included. Only a window in a floating container carries it here: a
    // sticky window made tiling is taken off all desktops first (KWin's tiles belong to one
    // desktop, §3 X4).
    M.setSticky = function (con, on) {
        if (con && con.win !== null && insideFloating(con)) con.sticky = !!on;
        return con;
    };

    // output_push_sticky_windows (output.c:83-120) for one output: `ws` is what the output
    // shows now, `others` its other workspaces. Each sticky floating container on them moves to
    // ws (con_move_to_workspace with ignore_focus unless it holds `oldFocus`, the focus before
    // the caller's switch); the one that held the focus is activated again, then the focused
    // workspace's own focus is restored, so pushing never changes the focused workspace unless
    // the sticky window is on it (then it keeps the focus, as i3). Returns the windows moved.
    // In i3's order (output.c:90-117): the output's workspaces by their focus stack, and on each
    // its floating containers by its own focus stack.
    M.pushSticky = function (ws, others, oldFocus) {
        var self = this,
            moved = [],
            order = ws.parent ? ws.parent.focus : [];
        function rank(w) {
            var i = order.indexOf(w);
            return i < 0 ? order.length : i;
        }
        others
            .slice()
            .sort(function (a, b) {
                return rank(a) - rank(b);
            })
            .forEach(function (from) {
                if (from === ws) return;
                from.focus.slice().forEach(function (fc) {
                    if (!isFloatingCon(fc) || !isSticky(fc)) return;
                    var wasFocus = !!oldFocus && fc === oldFocus.parent;
                    self.moveToWorkspace(fc, ws, !wasFocus);
                    moved = moved.concat(windowsIn(fc));
                    if (wasFocus) {
                        var current = self.focused ? wsOf(self.focused) : null;
                        var into = self.descendFocused(fc);
                        if (focusPermits(self, into)) self.activate(into);
                        if (current)
                            self.activate(self.descendFocused(current));
                    }
                });
            });
        return moved;
    };

    // Every window leaf under con (con itself if it is one), in tree order.
    function windowsIn(con) {
        if (con.type !== "ws" && con.win !== null) return [con];
        return [].concat.apply([], con.nodes.map(windowsIn));
    }

    // _con_move_to_con's con_has_fullscreen (con.c:1403-1417): the con fullscreen, or any window
    // inside it (a split, a group, a floating container). i3 also looks for CF_GLOBAL, which the
    // model has none of (K11).
    function holdsFullscreen(con) {
        return windowsIn(con).some(function (c) {
            return c.fullscreen;
        });
    }

    // tree_close_internal, without the X11 part. `keepParent` is i3's dont_kill_parent.
    M.closeCon = function (con, keepParent) {
        var parent = con.parent,
            self = this;
        con.nodes.slice().forEach(function (child) {
            self.closeCon(child, true);
        });
        var next = con === this.focused ? this.nextFocused(con) : null;
        detach(con);
        if (!isFloatingCon(con)) fixPercent(parent);
        if (con.win !== null && this.byWin[con.win] === con)
            delete this.byWin[con.win];
        if (next) this.activate(next);
        if (!keepParent) this.onRemoveChild(parent);
    };

    M.close = function (win) {
        var con = this.byWin[win];
        if (con) this.closeCon(con, false);
    };

    // con_on_remove_child: an empty split or floating container closes itself, and so on
    // upwards. Workspaces stay.
    M.onRemoveChild = function (con) {
        if (!con || (con.type !== "con" && !isFloatingCon(con))) return;
        if (con.nodes.length === 0 && con.win === null)
            this.closeCon(con, false);
    };

    // ---- split and layout ------------------------------------------------------------------

    // tree_split
    M.split = function (con, o) {
        if (!con || isFloating(con)) return;
        if (con.type === "ws") {
            if (con.nodes.length < 2) {
                if (con.nodes.length === 0) con.wsLayout = "default";
                con.layout = o;
                return;
            }
            con = wrapChildren(con, newCon(con.layout), true); // workspace_encapsulate
        }
        var parent = con.parent;
        // A container that is its parent's only child just changes the parent's orientation; a
        // tabbed or stacked parent gets a new split inside it instead.
        if (parent.nodes.length === 1 && !isTabbing(parent.layout)) {
            parent.layout = o;
            return;
        }
        var c = newCon(o);
        parent.nodes[parent.nodes.indexOf(con)] = c;
        parent.focus[parent.focus.indexOf(con)] = c;
        c.parent = parent;
        c.percent = con.percent;
        con.percent = 0;
        attach(con, c, false);
    };

    // ws_force_orientation: wrap the workspace's contents in a split with its old layout, and
    // give the workspace the new one.
    function forceOrientation(ws, o) {
        var old = ws.layout,
            c = newCon(old);
        c.lastSplit = ws.lastSplit;
        ws.layout = o;
        wrapChildren(ws, c, false);
        fixPercent(ws);
    }

    // con_set_layout: the layout of con's parent (of con itself for a workspace): "h", "v",
    // "tabbed" or "stacked". On a workspace with windows, they are wrapped in a new container that
    // takes the layout; on an empty one, the layout is also its workspace_layout.
    M.setLayout = function (con, layout) {
        if (!con || isFloating(con)) return;
        if (con.type !== "ws") con = con.parent;
        if (con.layout === "h" || con.layout === "v")
            con.lastSplit = con.layout;
        if (con.type === "ws") {
            if (con.nodes.length === 0) {
                con.wsLayout = isTabbing(layout) ? layout : "default";
                con.layout = layout;
                return;
            }
            var c = newCon(layout);
            c.lastSplit = con.lastSplit;
            wrapChildren(con, c, false);
            this.flatten();
            return;
        }
        // i3 #3001: don't stack up redundant one-child containers.
        if (
            con.parent.type !== "ws" &&
            con.nodes.length === 1 &&
            con.parent.nodes.length === 1
        ) {
            var parent = con.parent,
                only = con.nodes[0];
            detach(only);
            attach(only, parent, true);
            parent.lastSplit = con.lastSplit;
            this.closeCon(con, true);
            con = parent;
        }
        con.layout = layout;
    };

    // con_toggle_layout(con, "split"): from a split to the other split; from tabbed or stacked,
    // back to the split it was.
    M.toggleSplit = function (con) {
        if (!con || isFloating(con)) return;
        var parent = con.type === "ws" ? con : con.parent;
        var layout = isTabbing(parent.layout)
            ? parent.lastSplit || "h"
            : parent.layout === "h"
              ? "v"
              : "h";
        this.setLayout(con, layout);
    };

    // level_up (cmd_focus_level "parent"): the focus goes to the parent container; from a
    // floating window to its workspace; never above the workspace. Returns the new focus or null.
    M.focusParent = function () {
        var f = this.focused;
        if (!f || f.type === "ws" || !f.parent) return null;
        // Past a floating container, straight to its workspace (level_up, tree.c:392).
        var up = isFloatingCon(f.parent) ? f.parent.parent : f.parent;
        // cmd_focus_level: not out of a fullscreen container (con_fullscreen_permits_focusing).
        if (!focusPermits(this, up)) return null;
        this.activate(up);
        return up;
    };

    // level_down (cmd_focus_level "child"): the focus goes to the focused container's most
    // recently focused child; a floating container is stepped through to what it holds
    // (tree.c:418). Nothing from a window. Returns the new focus or null.
    M.focusChild = function () {
        var f = this.focused;
        if (!f) return null;
        var next = firstReachable(f.focus);
        if (next && isFloatingCon(next)) next = firstReachable(next.focus);
        if (!next) return null;
        this.activate(next);
        return next;
    };

    // tree_flatten: remove a one-child split whose child is a split of the other orientation and
    // of its own parent's orientation (redundant pairs left behind by moves). i3 calls it only
    // after a move that re-parents and after con_set_layout on a workspace, not after a close.
    function flattenCon(model, con) {
        var parent = con.parent;
        if (isPlainSplit(con) && parent && con.nodes.length === 1) {
            var child = con.nodes[0];
            if (
                isPlainSplit(child) &&
                con.layout !== child.layout &&
                child.layout === orient(parent)
            ) {
                var focusNext = child.focus[0] || null;
                while (child.nodes.length) {
                    var cur = child.nodes[0];
                    detach(cur);
                    cur.parent = parent;
                    insertBefore(parent.nodes, con, cur);
                    parent.focus.push(cur);
                    cur.percent = con.percent;
                }
                if (focusNext && parent.focus[0] === con) {
                    remove(parent.focus, focusNext);
                    parent.focus.unshift(focusNext);
                }
                model.closeCon(con, true);
                return;
            }
        }
        con.nodes.slice().forEach(function (c) {
            flattenCon(model, c);
        });
        // tree.c:740-746: then the floating containers, so a redundant pair inside a split
        // floated whole goes too (a floating container's layout is h, as i3's, floating.c:292).
        if (con.type === "ws")
            con.floating.slice().forEach(function (c) {
                flattenCon(model, c);
            });
    }

    M.flatten = function () {
        for (var n in this.workspaces) flattenCon(this, this.workspaces[n]);
    };

    // ---- moving (move.c) -------------------------------------------------------------------

    // lowest_common_ancestor (move.c:20-45): two cons on placed workspaces always meet, at the
    // root at the latest; i3 asserts it, and so does this (a workspace holding a window always has
    // an output: kwin.js claims one for it).
    function lowestCommonAncestor(a, b) {
        for (var pa = a; pa; pa = pa.parent)
            for (var pb = b; pb; pb = pb.parent) if (pa === pb) return pa;
        throw new Error(
            "lowestCommonAncestor: no common ancestor (a workspace with no output)"
        );
    }
    function childContaining(ancestor, con) {
        var child = con;
        while (child && child.parent !== ancestor) child = child.parent;
        return child;
    }
    function isFocusedDescendant(con, ancestor) {
        for (var cur = con; cur !== ancestor; cur = cur.parent)
            if (cur.parent.focus[0] !== cur) return false;
        return true;
    }

    // insert_con_into: detach con and insert it before/after target, keeping the focus order.
    M.insertConInto = function (con, target, position) {
        var parent = target.parent,
            oldParent = con.parent;
        // On another workspace (a tiling drop onto another output) the meeting point is a
        // content or the root, whose focus order decides focus_before, as in i3.
        var lca = lowestCommonAncestor(con, parent);
        if (lca === con) return;
        var conAncestor = childContaining(lca, con);
        var targetAncestor = childContaining(lca, target);
        var movesFocus = isFocusedDescendant(con, conAncestor);
        var focusBefore;
        if (conAncestor === targetAncestor) {
            focusBefore = movesFocus;
        } else {
            var current = null;
            for (var i = 0; i < lca.focus.length; i++) {
                current = lca.focus[i];
                if (current === conAncestor || current === targetAncestor)
                    break;
            }
            focusBefore = current === conAncestor;
        }
        if (movesFocus && focusBefore) {
            var placeIdx = lca.focus.indexOf(conAncestor) - 1;
            var place = placeIdx >= 0 ? lca.focus[placeIdx] : null;
            remove(lca.focus, targetAncestor);
            if (place) insertAfter(lca.focus, place, targetAncestor);
            else lca.focus.unshift(targetAncestor);
        }
        detach(con);
        fixPercent(con.parent);
        con = intoWorkspaceLayout(con, parent);
        con.parent = parent;
        if (parent === lca) {
            if (focusBefore) insertBefore(parent.focus, target, con);
            else insertAfter(parent.focus, target, con);
        } else {
            if (focusBefore) parent.focus.unshift(con);
            else parent.focus.push(con);
        }
        if (position === "before") insertBefore(parent.nodes, target, con);
        else insertAfter(parent.nodes, target, con);
        con.percent = 0;
        fixPercent(parent);
        this.onRemoveChild(oldParent);
    };

    // insert_con_into (move.c:120-135): moving to a workspace respects its workspace_layout: con
    // goes into a new container of that layout, which is what is then placed. Returns what to place.
    function intoWorkspaceLayout(con, parent) {
        if (parent.type !== "ws" || parent.wsLayout === "default") return con;
        var split = workspaceAttachTo(parent);
        attach(con, split, false);
        con.percent = 0;
        fixPercent(split);
        detach(split);
        return split;
    }

    // attach_to_workspace: entering from the left/above puts it first, else last.
    M.attachToWorkspace = function (con, ws, dir) {
        detach(con);
        var oldParent = con.parent;
        con.parent = ws;
        if (dir === RIGHT || dir === DOWN) ws.nodes.unshift(con);
        else ws.nodes.push(con);
        ws.focus.push(con);
        con.percent = 0;
        fixPercent(ws);
        fixPercent(oldParent);
        this.onRemoveChild(oldParent);
    };

    // move_to_output_directed. Returns true if it moved.
    M.moveToOutputDirected = function (con, dir) {
        var ws = this.neighbourWs(wsOf(con), dir);
        if (!ws) return false;
        var movesFocus = this.focused === con;
        // One fullscreen window per workspace (setFullscreen), as moveToWorkspace keeps it.
        var fs = holdsFullscreen(con) ? fullscreenOn(ws) : null;
        if (fs) fs.fullscreen = false;
        this.attachToWorkspace(con, ws, dir);
        if (movesFocus) this.activate(con);
        this.flatten();
        return true;
    };

    // tree_move
    M.move = function (con, dir) {
        var position, target;
        if (!con || con.type === "ws" || isFloating(con)) return;
        // Minimized windows are out of the layout (§10 V7): never swapped with, never company.
        if (
            con.fullscreen ||
            (con.parent.type === "ws" && liveChildren(con.parent, con) === 1)
        ) {
            this.moveToOutputDirected(con, dir);
            return;
        }
        var o = orientationOf(dir);
        var same = parentWithOrientation(con, o);
        do {
            if (!same) {
                // Inside a floating container, at its edge: out of it, onto the workspace
                // (move.c:298, attach_to_workspace).
                if (insideFloating(con)) {
                    this.attachToWorkspace(con, wsOf(con), dir);
                    this.flatten();
                    return;
                }
                forceOrientation(wsOf(con), o);
                same = parentWithOrientation(con, o);
            }
            if (same === con.parent) {
                var siblings = con.parent.nodes,
                    idx = siblings.indexOf(con);
                var swap = stepReachable(siblings, idx, isBefore(dir) ? -1 : 1);
                if (swap) {
                    if (!isLeaf(swap)) {
                        target = descendDirection(swap, dir);
                        position =
                            orient(target.parent) !== o || isBefore(dir)
                                ? "after"
                                : "before";
                        this.insertConInto(con, target, position);
                        this.flatten();
                        return;
                    }
                    siblings[siblings.indexOf(swap)] = con; // swap with a leaf: no flatten
                    siblings[idx] = swap;
                    return;
                }
                if (con.parent === wsOf(con)) {
                    this.moveToOutputDirected(con, dir);
                    return;
                }
                same = parentWithOrientation(con.parent, o);
            }
        } while (same === null);

        var above = con;
        while (above.parent !== same) above = above.parent;
        if (!focusPermits(this, above.parent)) return;
        var aIdx = above.parent.nodes.indexOf(above);
        var next = stepReachable(
            above.parent.nodes,
            aIdx,
            isBefore(dir) ? -1 : 1
        );
        if (next && !isLeaf(next)) {
            target = descendDirection(next, dir);
            position =
                orient(target.parent) !== o || isBefore(dir)
                    ? "after"
                    : "before";
            this.insertConInto(con, target, position);
        } else if (
            !next &&
            con.parent.parent &&
            con.parent.parent.type === "ws" &&
            liveChildren(con.parent, con) === 1
        ) {
            // i3: "the lone child of a non-default layout container at the edge of the
            // workspace". Its test is layout != L_DEFAULT, which every split passes.
            this.moveToOutputDirected(con, dir);
            return;
        } else {
            this.insertConInto(con, above, isBefore(dir) ? "before" : "after");
        }
        this.flatten();
    };

    // con_move_to_workspace -> _con_move_to_con(behind_focused): lands after the focus of the
    // target workspace and becomes that workspace's focus; the global focus stays behind.
    // ignoreFocus (i3's ignore_focus, the sticky push): no focus bookkeeping at all, the con at
    // the tail of the target's focus stack (con_attach, step 6 skipped).
    M.moveToWorkspace = function (con, ws, ignoreFocus) {
        if (!con || con.type === "ws") return;
        var source = wsOf(con);
        if (ws === source) return;
        if (!ignoreFocus && !focusPermits(this, ws)) return; // _con_move_to_con, con.c:1319
        if (isFloating(con)) con = con.parent; // con.c:1325: the floating container
        // One fullscreen window per workspace (setFullscreen): the one moving wins.
        var fsWin = holdsFullscreen(con);
        var target = this.descendFocused(ws);
        var focusNext = null,
            old = this.focused,
            oldWs = old ? wsOf(old) : null;
        var oldHead = ws.parent ? ws.parent.focus[0] || null : null;
        if (!ignoreFocus && this.focused && wsOf(this.focused) === source) {
            focusNext = this.descendFocused(source);
            if (focusNext === con || hasParent(focusNext, con))
                focusNext = this.nextFocused(con);
        }
        if (target.type !== "ws") target = target.parent;
        if (isFloatingCon(target)) target = target.parent; // con.c:1381
        if (isFloatingCon(con)) target = ws; // con.c:1387
        var fs = fullscreenOn(ws);
        if (fsWin && fs) {
            fs.fullscreen = false;
            fs = null;
        }
        var parent = con.parent;
        detach(con);
        attach(con, target, false);
        fixPercent(parent);
        con.percent = 0;
        fixPercent(target);
        if (!ignoreFocus)
            restoreAfterMove(con, ws, !fs && !ws.internal, old, oldWs, oldHead);
        if (focusNext) this.activate(this.descendFocused(focusNext));
        this.onRemoveChild(parent);
    };

    // _con_move_to_con's steps 6 and 7 (con.c:1438-1462), for the focus stacks: con is focused
    // within its new workspace (step 6, `focus`: not under the target's fullscreen window); the
    // target output's previously focused workspace `oldHead` (its content's head before) gets
    // its place back, or the old focus when that workspace is the focused one; then the focused
    // workspace `oldWs` (i3's current_ws, con_get_workspace(focused) before the move) is focused
    // again up to the root (workspace_show). The global focus is the caller's.
    function restoreAfterMove(con, targetWs, focus, old, oldWs, oldHead) {
        if (focus) {
            focusUp(con);
            if (oldHead && oldHead === oldWs && old.type !== "ws") focusUp(old);
            else if (oldHead && oldHead !== targetWs) focusUp(oldHead);
        }
        if (oldWs) focusUp(oldWs);
    }

    // ---- tiling drag (tiling_drag.c, con.c) -------------------------------------------------
    // Rects come from the caller (kwin.js has the tiles):
    // rectOf(con) gives { x, y, width, height } for a leaf, a split or a workspace.

    var SIBLING = "sibling",
        CENTER = "center",
        PARENT = "parent";

    // con_fullscreen_permits_focusing (con.c:2327-2364): judged from the global focus's
    // fullscreen ancestor, which the change must not leave in a bad shape; a focus on another
    // window of a workspace with a fullscreen one (after an activation) moves on, as in i3.
    function focusPermits(model, con) {
        var fs = model.focused;
        while (fs && fs.type !== "ws" && !fs.fullscreen) fs = fs.parent;
        if (!fs || fs.type === "ws" || con === fs) return true;
        if (wsOf(con) !== wsOf(fs)) return true; // per-output fullscreen
        return hasParent(con, fs);
    }

    // con_on_side_of_parent: con's edge facing `dir` is its parent's edge too.
    function onSideOfParent(con, dir) {
        var reverse = { left: RIGHT, right: LEFT, up: DOWN, down: UP }[dir];
        return (
            orient(con.parent) !== orientationOf(dir) ||
            isTabbing(con.parent.layout) ||
            descendDirection(con.parent, reverse) === con
        );
    }

    function adjustRect(r, dir, t) {
        // adjust_rect
        if (dir === LEFT) return { x: r.x, y: r.y, width: t, height: r.height };
        if (dir === UP) return { x: r.x, y: r.y, width: r.width, height: t };
        if (dir === RIGHT)
            return { x: r.x + r.width - t, y: r.y, width: t, height: r.height };
        return { x: r.x, y: r.y + r.height - t, width: r.width, height: t };
    }

    // drag_callback: where `con`, dragged to x,y over `target` (the leaf there, the fullscreen
    // window covering it, or a visible workspace), would drop. parentMax is the parent
    // zone's depth (i3's render_deco_height() + 5 px; kwin.js's is deeper, §9 G9). Returns { target, type, dir, rect } (rect: the indicator) or
    // null for no drop (onto itself, not as a parent drop).
    M.dropPlan = function (con, target, x, y, rectOf, parentMax) {
        if (!target) return null;
        var rect = rectOf(target);
        if (target.type === "ws")
            return { target: target, type: CENTER, dir: null, rect: rect };
        var siblingSize = Math.max(
            2,
            Math.floor(0.3 * Math.min(rect.width, rect.height))
        );
        var parentSize = Math.min(parentMax, siblingSize - 1);
        var dl = x - rect.x,
            dt = y - rect.y,
            dr = rect.x + rect.width - x,
            db = rect.y + rect.height - y;
        var dmin = Math.min(dl, dr, dt, db);
        var dir =
            dl === dmin ? LEFT : dt === dmin ? UP : dr === dmin ? RIGHT : DOWN;
        var type =
            dmin < parentSize && onSideOfParent(target, dir)
                ? PARENT
                : dmin < siblingSize
                  ? SIBLING
                  : CENTER;
        // Not i3: the centre is at most 1.25 times as tall as it is wide and as wide as it is
        // tall, in the middle of the window, so on a narrow or a flat window it isn't a column or
        // a strip; what it gives up on either side is the beside drop that way, its indicator
        // reaching the centre (§9 G9).
        var cwFull = rect.width - 2 * siblingSize,
            chFull = rect.height - 2 * siblingSize;
        var ch = Math.min(chFull, cwFull * 1.25),
            cy = rect.y + (rect.height - ch) / 2;
        var cw = Math.min(cwFull, chFull * 1.25),
            cx = rect.x + (rect.width - cw) / 2;
        var overflow = 0;
        if (type === CENTER && (y < cy || y >= cy + ch)) {
            type = SIBLING;
            dir = y < cy ? UP : DOWN;
            overflow = cy - rect.y;
        } else if (type === CENTER && (x < cx || x >= cx + cw)) {
            type = SIBLING;
            dir = x < cx ? LEFT : RIGHT;
            overflow = cx - rect.x;
        }
        if (type !== PARENT && target === con) return null;
        if (type === PARENT) {
            while (
                target.parent.type !== "ws" &&
                onSideOfParent(target.parent, dir)
            )
                target = target.parent;
            rect = adjustRect(rectOf(target.parent), dir, parentSize);
        } else if (type === CENTER) {
            rect = { x: cx, y: cy, width: cw, height: ch };
            // Not i3: onto a window outside a tab group, the centre is three bands: the top makes
            // the two a tabbed group, the middle a stacked one, the bottom swaps them (G11). Onto
            // a window in a group, the centre joins it, as i3's con_move_to_target.
            if (isTabbing(target.parent.layout)) {
                return {
                    target: target,
                    type: type,
                    dir: null,
                    rect: rect,
                    band: "join",
                };
            }
            var third = rect.height / 3,
                bands = [],
                names = ["tabbed", "stacked", "swap"],
                band = null;
            for (var i = 0; i < 3; i++) {
                var b = {
                    band: names[i],
                    rect: {
                        x: rect.x,
                        y: rect.y + i * third,
                        width: rect.width,
                        height: third,
                    },
                };
                bands.push(b);
                if (!band && (y < b.rect.y + third || i === 2)) band = b.band;
            }
            return {
                target: target,
                type: type,
                dir: null,
                rect: rect,
                band: band,
                bands: bands,
            };
        } else {
            rect = adjustRect(rect, dir, overflow || siblingSize);
        }
        return { target: target, type: type, dir: dir, rect: rect };
    };

    // con_move_to_target -> _con_move_to_con(behind_focused false, fix_percentage), for a tiled
    // con: after the target leaf in its parent, or onto an empty workspace. i3's focus steps,
    // for what kwin-i3 keeps of them: the global focus stays where it was, con heads its new
    // parents' focus stacks (the drop's caller refocuses con if it had the focus).
    M.moveToTarget = function (con, target) {
        if (insideFloating(target)) {
            this.moveToWorkspace(con, wsOf(target));
            return true;
        }
        if (target.type === "ws" && isLeaf(target)) {
            this.moveToWorkspace(con, target);
            return true;
        }
        if (isSplit(target) && !isLeaf(target)) target = target.focus[0];
        if (con === target || hasParent(target, con)) return false;
        if (!focusPermits(this, wsOf(target))) return false;
        var orig = target,
            targetWs = wsOf(target);
        if (target.type !== "ws") target = target.parent;
        var fs = fullscreenOn(targetWs);
        if (holdsFullscreen(con) && fs) {
            fs.fullscreen = false;
            fs = null;
        }
        var parent = con.parent,
            old = this.focused,
            oldWs = old ? wsOf(old) : null;
        var oldHead = targetWs.parent ? targetWs.parent.focus[0] || null : null;
        detach(con);
        con.parent = target;
        if (orig !== target) insertAfter(target.nodes, orig, con);
        else target.nodes.push(con);
        target.focus.push(con);
        fixPercent(parent);
        con.percent = 0;
        fixPercent(target);
        restoreAfterMove(con, targetWs, !fs, old, oldWs, oldHead);
        this.onRemoveChild(parent);
        return true;
    };

    // Not i3 (the centre drop's top and middle bands): target and con become a tabbed or stacked
    // group in target's place, con after target and shown. When the two are the only children
    // of a container, that container takes the layout (as a sibling drop changes its parent's
    // orientation) rather than wrapping them in another. False if con can't go there.
    M.group = function (con, target, layout) {
        if (!isTabbing(layout) || target.type !== "con" || target.win === null)
            return false;
        if (
            con === target ||
            hasParent(target, con) ||
            !focusPermits(this, wsOf(target))
        )
            return false;
        var p = target.parent;
        if (
            p.type !== "ws" &&
            (p.nodes.length === 1 || (p.nodes.length === 2 && con.parent === p))
        ) {
            if (p.layout === "h" || p.layout === "v") p.lastSplit = p.layout;
            p.layout = layout;
        } else {
            var c = newCon(layout);
            p.nodes[p.nodes.indexOf(target)] = c;
            p.focus[p.focus.indexOf(target)] = c;
            c.parent = p;
            c.percent = target.percent;
            target.percent = 0;
            attach(target, c, false);
        }
        return this.moveToTarget(con, target);
    };

    // con_swap, for two tiled leaves: each takes the other's place, share and fullscreen.
    M.swap = function (first, second) {
        if (first.type !== "con" || second.type !== "con" || first === second)
            return false;
        if (hasParent(first, second) || hasParent(second, first)) return false;
        var ws1 = wsOf(first),
            ws2 = wsOf(second),
            f = this.focused,
            restore = null;
        if (ws1 === ws2 && f && ws1 === wsOf(f)) restore = f;
        else if (f && (first === f || hasParent(f, first))) restore = second;
        else if (f && (second === f || hasParent(f, second))) restore = first;
        var p1 = first.parent,
            p2 = second.parent;
        var n1 = p1.nodes.indexOf(first),
            n2 = p2.nodes.indexOf(second);
        var f1 = p1.focus.indexOf(first),
            f2 = p2.focus.indexOf(second);
        p1.nodes[n1] = second;
        p2.nodes[n2] = first;
        p1.focus[f1] = second;
        p2.focus[f2] = first;
        first.parent = p2;
        second.parent = p1;
        var pc = first.percent;
        first.percent = second.percent;
        second.percent = pc;
        if (restore) this.activate(restore);
        var fs1 = first.fullscreen;
        first.fullscreen = second.fullscreen;
        second.fullscreen = fs1;
        fixPercent(p1);
        fixPercent(p2);
        return true;
    };

    // tiling_drag, after the release: apply a dropPlan. `swap`: the swap modifier was held at the
    // press. Returns true if the tree changed.
    M.drop = function (con, plan, swap) {
        if (
            !plan ||
            !plan.target ||
            (plan.target === con && plan.type !== PARENT)
        )
            return false;
        var target = plan.target,
            dir = plan.dir,
            o = dir ? orientationOf(dir) : null;
        var position = dir && isBefore(dir) ? "before" : "after";
        var setFocus = con === this.focused,
            setFs = con.fullscreen;
        con.fullscreen = false; // con_disable_fullscreen
        if (plan.type === CENTER) {
            // As i3: a failed swap ends the drop with con's fullscreen already off; a move's
            // result isn't checked. `swap` is the bottom band's swap; the other bands group, and
            // a centre onto a group's window joins it.
            if (plan.band === "tabbed" || plan.band === "stacked") {
                if (!this.group(con, target, plan.band)) return setFs;
            } else if (swap && plan.band !== "join") {
                if (!this.swap(con, target)) return setFs;
            } else this.moveToTarget(con, target);
        } else if (plan.type === SIBLING) {
            if (orient(target.parent) !== o) {
                if (
                    con.parent === target.parent &&
                    target.parent.nodes.length === 2
                )
                    target.parent.layout = o;
                else this.split(target, o);
            }
            this.insertConInto(con, target, position);
        } else {
            // In a tabbed or stacked parent the target can be in the middle: the move starts from
            // its first or last child instead, so con leaves the group (tiling_drag.c:370-385).
            if (isTabbing(target.parent.layout)) {
                var sib = target.parent.nodes;
                target = position === "before" ? sib[0] : sib[sib.length - 1];
            }
            if (con !== target) this.insertConInto(con, target, position);
            var old = this.focused;
            this.move(con, dir);
            var exists =
                old && (old.type === "ws" || this.byWin[old.win] === old); // con_exists
            if (this.focused !== old && exists) this.activate(old);
        }
        if (setFocus || setFs) {
            var fs = fullscreenOn(wsOf(con));
            if (fs && setFocus && setFs) fs.fullscreen = false;
            else if (fs) setFs = setFocus = false;
            else if (!setFocus)
                setFocus =
                    setFs && this.focused && wsOf(this.focused) === wsOf(con);
        }
        if (setFs) con.fullscreen = true;
        if (setFocus) this.activate(con);
        return true;
    };

    // ---- floating (floating.c) -------------------------------------------------------------

    // floating_enable (floating.c:233): con, a window or a split, leaves the tree it is in (a
    // tiling one, or a floating container's) for a new floating container, which takes its
    // branch's place in the workspace focus stack. Returns con.
    M.floatingEnable = function (con) {
        if (!con || con.type !== "con" || isFloating(con)) return null;
        var ws = wsOf(con),
            parent = con.parent,
            wasFocused = this.focused === con;
        var placeholder = null,
            before = true;
        if (!wasFocused) {
            var ancestor = con;
            while (ancestor.parent.type !== "ws") {
                before = before && ancestor.parent.focus[0] === ancestor;
                ancestor = ancestor.parent;
            }
            var i = ws.focus.indexOf(ancestor);
            placeholder = (before ? ws.focus[i - 1] : ws.focus[i + 1]) || null;
        }
        // 1: detach; 2: the floating container, at the head of floating_head, in the branch's
        // place in the focus stack (fullscreen_mode is left as it is, both ways).
        detach(con);
        fixPercent(parent);
        var nc = newFloatingCon();
        nc.parent = ws;
        ws.floating.unshift(nc);
        if (before) {
            if (placeholder) insertAfter(ws.focus, placeholder, nc);
            else ws.focus.unshift(nc);
        } else {
            if (placeholder) insertBefore(ws.focus, placeholder, nc);
            else ws.focus.push(nc);
        }
        // The old parent, empty now, closes (floating.c:316), then 3: con goes into nc.
        con.parent = null;
        this.onRemoveChild(parent);
        holdIn(nc, con);
        if (wasFocused) this.activate(con);
        return con;
    };

    // floating_disable (floating.c:420): back into the tiling tree, after the workspace's tiling
    // focus; its floating container closes. The window keeps the focus if it had it (i3 leaves
    // its focus stacks for the next con_focus to fix). Returns con.
    M.floatingDisable = function (con) {
        if (!con || !isFloating(con)) return null;
        var nc = con.parent,
            ws = wsOf(con),
            wasFocused = this.focused === con;
        var tilingFocused = this.descendTilingFocused(ws);
        if (tilingFocused.type === "ws") {
            detach(con);
            con.parent = null;
            this.closeCon(nc, true);
            attach(con, ws, false);
            con.percent = 0;
            fixPercent(ws);
        } else {
            this.insertConInto(con, tilingFocused, "after");
        }
        con.floating = false;
        if (wasFocused) this.activate(con);
        return con;
    };

    // A floating container's child tiled by a drag (behaviour.md G13, beyond i3: Shift is the
    // float modifier): floating_disable and the tiling drop as one step. Nothing changes when the
    // drop can't land (a centre drop that the workspace's fullscreen focus refuses,
    // focusPermits, the one refusal the drop's paths make), so the con stays floating where it
    // was. The centre's bottom band puts it after the target, never a swap. Returns true if the
    // tree changed.
    M.dropFloatingRefused = function (con, plan) {
        if (!con || !isFloating(con) || !plan || !plan.target) return true;
        return (
            plan.type === CENTER &&
            plan.target.type !== "ws" &&
            !focusPermits(this, wsOf(plan.target))
        );
    };
    M.dropFloating = function (con, plan) {
        if (this.dropFloatingRefused(con, plan)) return false;
        this.floatingDisable(con);
        this.drop(con, plan, false);
        return true;
    };

    // Where a tiled con sits, to put it back there (behaviour.md G5: a float by a drag that was
    // cancelled): the sibling after it, else the one before, and every sibling's share; null
    // when it is alone.
    M.placeOf = function (con) {
        var p = con.parent,
            sib = p ? p.nodes : [],
            i = sib.indexOf(con);
        if (i < 0 || sib.length < 2) return null;
        var at =
            i + 1 < sib.length
                ? { target: sib[i + 1], position: "before" }
                : { target: sib[i - 1], position: "after" };
        at.shares = sib.map(function (k) {
            return { con: k, percent: k.percent };
        });
        return at;
    };
    // floating_disable, then back at `place` if its sibling is still tiled where it was (a parent
    // left with one child stays, onRemoveChild), every share as it was; otherwise where
    // floating_disable puts it, as the Floating Toggle does.
    M.floatBack = function (con, place) {
        if (!con || !isFloating(con)) return null;
        var t = place && place.target;
        var standing =
            !!t &&
            !!t.parent &&
            t.parent.nodes.indexOf(t) >= 0 &&
            !!wsOf(t) &&
            !insideFloating(t) &&
            wsOf(t) === wsOf(con);
        this.floatingDisable(con);
        if (!standing) return con;
        this.insertConInto(con, t, place.position);
        var p = con.parent,
            same =
                place.shares.length === p.nodes.length &&
                place.shares.every(function (s) {
                    return s.con.parent === p;
                });
        if (same)
            place.shares.forEach(function (s) {
                s.con.percent = s.percent;
            });
        return con;
    };

    M.toggleFloating = function (con) {
        if (!con) return null;
        return isFloating(con)
            ? this.floatingDisable(con)
            : this.floatingEnable(con);
    };

    // cmd_focus_window_mode("mode_toggle")
    M.focusModeToggle = function () {
        if (!this.focused) return null;
        // From the workspace itself (focus parent up to it), i3 goes to the floating windows:
        // con_inside_floating(workspace) is false (commands.c:1404).
        var ws = wsOf(this.focused),
            toFloating =
                this.focused.type === "ws" || !insideFloating(this.focused);
        for (var i = 0; i < ws.focus.length; i++) {
            var c = ws.focus[i];
            if (toFloating !== isFloatingCon(c) || !reachable(c)) continue;
            var f = this.descendFocused(c);
            this.activateUnblock(f);
            return f;
        }
        return null;
    };

    // Minimized: i3's scratchpad window (§5 C9): the leaf stays in the tree with its share to its
    // siblings (the projection skips it), and the focus kwin-i3 chooses never lands on it.
    M.setMinimized = function (win, on) {
        var con = this.byWin[win];
        if (con) con.minimized = !!on;
        return con || null;
    };

    // ---- the scratchpad (scratchpad.c) ------------------------------------------------------

    function scratchState(con) {
        var fl = con && insideFloating(con);
        return fl ? fl.scratchpadState : "none";
    }
    // A window or container in the scratchpad, hidden or shown (scratchpad_state not NONE).
    M.isScratchpad = function (con) {
        return scratchState(con) !== "none";
    };
    // Hidden: on __i3_scratch.
    M.inScratch = function (con) {
        return !!con && wsOf(con) === this.scratch;
    };

    // scratchpad_move (scratchpad.c:19-71): con floated (a split whole, T16) and moved to
    // __i3_scratch keeping its coordinates; the focus goes on as for any move away
    // (moveToWorkspace). A workspace: each child in its focus order. Fullscreen ends
    // (con_disable_fullscreen): here on the windows, where the flag is (K11). Returns the windows
    // hidden.
    M.scratchpadMove = function (con) {
        var self = this;
        if (!con) return [];
        if (con.type === "ws") {
            var all = [];
            con.focus.slice().forEach(function (c) {
                all = all.concat(self.scratchpadMove(c));
            });
            return all;
        }
        if (wsOf(con) === this.scratch) return [];
        windowsIn(con).forEach(function (c) {
            c.fullscreen = false;
        });
        var fl = insideFloating(con),
            state = "changed";
        if (!fl) {
            if (!this.floatingEnable(con)) return [];
            fl = con.parent;
            state = "fresh";
        }
        this.moveToWorkspace(fl, this.scratch);
        if (fl.scratchpadState === "none") fl.scratchpadState = state;
        return windowsIn(fl);
    };

    // scratchpad_show (scratchpad.c:85-209). con null: i3's bare `scratchpad show` (a key);
    // con given: with criteria, or a pager's activation of a hidden one (handlers.c:786-788).
    // Returns { act, windows, fullscreenEnded, fresh, from, to }: act "hide" (as scratchpadMove,
    // the windows hidden), "focus" (a scratchpad window here focused), "move" (a shown one
    // brought from another workspace), "show" (from __i3_scratch), or "none".
    M.scratchpadShow = function (con) {
        var focused = this.focused,
            fl;
        var out = { act: "none", windows: [], fullscreenEnded: null };
        if (!focused) return out;
        // 1: the focus is a scratchpad window: hidden again.
        if (!con && this.isScratchpad(focused)) {
            out.act = "hide";
            out.windows = this.scratchpadMove(focused);
            return out;
        }
        // 2: the focus's fullscreen ends; here only a window is ever fullscreen (K11).
        if (focused.fullscreen) {
            focused.fullscreen = false;
            out.fullscreenEnded = focused;
        }
        var active = wsOf(focused),
            self = this;
        if (!con) {
            // 3: an unfocused scratchpad window on the focused workspace: focused.
            var here = insideFloating(focused);
            for (var i = 0; i < active.floating.length; i++) {
                fl = active.floating[i];
                // A shown one the user minimized is V7's: the focus never lands on it (C9).
                if (
                    fl.scratchpadState !== "none" &&
                    fl !== here &&
                    reachable(fl)
                ) {
                    this.activate(this.descendTilingFocused(fl));
                    out.act = "focus";
                    return out;
                }
            }
            // 4: a shown one on another workspace, the first in all_cons (creation) order: moved
            // here, the focus descended from that first con (scratchpad.c:141-142), not from the
            // floating container; a minimized window is skipped (C9: the focus never lands on one).
            var best = null,
                first = null,
                bestSeq = Infinity;
            Object.keys(this.workspaces).forEach(function (n) {
                var ws = self.workspaces[n];
                if (ws === active) return;
                ws.floating.forEach(function (f) {
                    if (f.scratchpadState === "none" || !reachable(f)) return;
                    (function walk(c) {
                        if (reachable(c) && c.seq < bestSeq) {
                            bestSeq = c.seq;
                            best = f;
                            first = c;
                        }
                        c.nodes.forEach(walk);
                    })(f);
                });
            });
            if (best) {
                out.from = wsOf(best);
                this.moveToWorkspace(best, active);
                if (wsOf(best) !== active) return out; // refused (focusPermits)
                this.activate(this.descendFocused(first));
                out.act = "move";
                out.windows = windowsIn(best);
                out.to = active;
                return out;
            }
        } else if (!this.isScratchpad(con)) return out;
        var current = con ? wsOf(con) : this.scratch;
        // With criteria, shown on the focused workspace: hidden.
        if (con && current !== this.scratch && current === active) {
            out.act = "hide";
            out.windows = this.scratchpadMove(con);
            return out;
        }
        // 5: else the one sent longest ago (a send appends to the floating list).
        fl = con ? insideFloating(con) : this.scratch.floating[0];
        if (!fl) return out;
        // 6: to the focused workspace, sized by the caller if fresh; focused.
        this.moveToWorkspace(fl, active);
        if (wsOf(fl) !== active) return out; // refused (focusPermits)
        this.activate(this.descendFocused(fl));
        out.act = current === this.scratch ? "show" : "move";
        out.windows = windowsIn(fl);
        out.fresh = fl.scratchpadState === "fresh";
        out.from = current;
        out.to = active;
        return out;
    };

    // A hidden dialog brought out with its window (kwin.js showSet): onto ws, no focus moved.
    M.scratchpadBring = function (con, ws) {
        var fl = con && insideFloating(con);
        if (!fl || wsOf(fl) !== this.scratch) return;
        this.moveToWorkspace(fl, ws, true);
    };

    // A user's move or resize of a floating container ends its fresh state (floating.c:619,
    // :742, :767, :805; commands.c:480).
    M.scratchpadChanged = function (con) {
        var fl = con && insideFloating(con);
        if (fl && fl.scratchpadState === "fresh")
            fl.scratchpadState = "changed";
    };

    // A window found hidden at a load or a rebuild (kwin.js adoptWindow): into __i3_scratch,
    // no focus moved, as i3's restore keeps it there (load_layout.c:462-470).
    M.toScratch = function (con) {
        var fl = con && insideFloating(con);
        if (!fl) return null;
        this.moveToWorkspace(fl, this.scratch, true);
        if (fl.scratchpadState === "none") fl.scratchpadState = "changed";
        return con;
    };

    // ---- resize (commands.c cmd_resize_tiling_width_height) --------------------------------

    // resize grow|shrink width|height <ppt>: the nearest ancestor (or con itself) that has a
    // sibling along that orientation grows by ppt, the siblings give it up equally. False if it
    // can't (nothing to resize against, or someone would vanish). i3's floor is one pixel of the
    // split (percent_for_1px, resize.c:131-136): sizeOf(split) gives its px along the orientation
    // (kwin.js has the tiles); without it, a thousandth (a few px on a common output).
    var MIN_SHARE = 0.001;
    M.resize = function (con, what, ppt, sizeOf) {
        // Inside a floating container i3 resizes the container (cmd_resize_floating): not here.
        if (!con || con.type !== "con" || insideFloating(con)) return false;
        var o = what === "width" ? "h" : "v";
        var current = con;
        // resize_find_tiling_participants(..., both_sides = true)
        while (current.type !== "ws") {
            // stacked and tabbed containers are skipped (resize_find_tiling_participants)
            if (
                orient(current.parent) === o &&
                !isTabbing(current.parent.layout) &&
                liveChildren(current.parent, current) > 1
            )
                break;
            current = current.parent;
        }
        if (current.type === "ws") return false;
        var parent = current.parent;
        parent.nodes.forEach(function (c) {
            if (c.percent === 0) c.percent = 1 / parent.nodes.length;
        });
        // The shares among what is shown: a minimized window's is out of the layout (§10 V7).
        var live = parent.nodes.filter(function (c) {
            return c === current || reachable(c);
        });
        var next = current.percent + ppt;
        var subtract = ppt / (live.length - 1);
        var px = sizeOf ? sizeOf(parent) : 0,
            floor = px > 0 ? 1 / px : MIN_SHARE;
        if (ppt < 0 && next < floor) return false;
        if (subtract >= 0) {
            for (var i = 0; i < live.length; i++) {
                var c = live[i];
                if (c !== current && c.percent - subtract < floor) return false;
            }
        }
        current.percent = next;
        live.forEach(function (c) {
            if (c !== current) c.percent -= subtract;
        });
        return true;
    };

    // resize_find_tiling_participants(..., both_sides = false), then click.c's swap that puts the
    // container in front first: up from con to the first ancestor whose parent splits along dir's
    // orientation and has a sibling on dir's side. -> { first, second } | null (none up to the
    // workspace), stacked and tabbed containers skipped.
    M.resizeParticipants = function (con, dir) {
        if (!con || con.type === "ws" || con.type === "floating") return null;
        var o = orientationOf(dir),
            backwards = isBefore(dir),
            first = con,
            second = null;
        while (first.type !== "ws" && first.type !== "floating" && !second) {
            if (orient(first.parent) !== o || isTabbing(first.parent.layout)) {
                first = first.parent;
                continue;
            }
            var i = first.parent.nodes.indexOf(first);
            second = first.parent.nodes[backwards ? i - 1 : i + 1] || null;
            if (!second) first = first.parent;
        }
        if (!second) return null;
        return backwards
            ? { first: second, second: first }
            : { first: first, second: second };
    };

    // resize_neighboring_cons(first, second, px, 0): px of the parent's `size` (con_rect_size_in_
    // orientation) go from second to first (negative: the other way). False, and nothing changed,
    // if either would drop below i3's floor of one pixel of the parent (percent_for_1px).
    // Shares not yet set get the average first, as M.resize does.
    M.resizeNeighbouring = function (first, second, px, size) {
        var parent = first.parent;
        if (!(size > 0) || !parent || second.parent !== parent) return false;
        parent.nodes.forEach(function (c) {
            if (c.percent === 0) c.percent = 1 / parent.nodes.length;
        });
        var pct = px / size,
            a = first.percent + pct,
            b = second.percent - pct,
            floor = 1 / size;
        if (a < floor || b < floor) return false;
        first.percent = a;
        second.percent = b;
        fixPercent(parent);
        return true;
    };

    // ---- focus (tree.c get_tree_next / tree_next) ------------------------------------------

    // Directional focus, with i3's focus_wrapping (get_tree_next, 4.24): "yes" (the default)
    // goes out of the workspace to the visible workspace of the neighbouring output, else wraps
    // inside the innermost container of that orientation; "no" never wraps inside a container
    // but still crosses to the next output; "force" always wraps inside the container and never
    // leaves it; "workspace" wraps as "yes" but never leaves the workspace. An empty workspace
    // focused goes to the next output in every mode, as in i3 (handle_workspace). Returns what
    // is focused now, or null if nothing changed.
    M.focusDir = function (dir, wrapping) {
        wrapping = wrapping || "yes";
        var con = this.focused;
        if (!con) return null;
        var previous = isBefore(dir),
            o = orientationOf(dir),
            firstWrap = null,
            next = null;
        var fromWs = con.type === "ws";
        while (con.type !== "ws") {
            if (con.fullscreen) {
                con = wsOf(con);
                break;
            }
            var parent = con.parent;
            // At a floating container: left and right go round the floating containers, up and
            // down do nothing (get_tree_next, tree.c:531).
            if (isFloatingCon(con)) {
                if (o !== "h") return null;
                var self = con,
                    fl = parent.floating.filter(function (c) {
                        return c === self || reachable(c);
                    }),
                    k = fl.indexOf(con);
                var nfc =
                    (previous ? fl[k - 1] : fl[k + 1]) ||
                    (previous ? fl[fl.length - 1] : fl[0]);
                if (nfc === con) return null;
                // _tree_next: raised keeping the relative stack order, the list rotated until it
                // is last (tree.c:615-625), so the cycle goes on round the same order.
                var all = parent.floating;
                while (all[all.length - 1] !== nfc) all.unshift(all.pop());
                var into = this.descendFocused(nfc);
                this.activate(into);
                return into;
            }
            // Minimized windows are not there to be focused: the siblings that are.
            var siblings = parent.nodes.filter(function (c) {
                return c === con || reachable(c);
            });
            if (siblings.length > 1 && orient(parent) === o) {
                var idx = siblings.indexOf(con);
                var cand = previous ? siblings[idx - 1] : siblings[idx + 1];
                if (cand && focusPermits(this, cand)) {
                    next = cand;
                    break;
                }
                var wrap = previous
                    ? siblings[siblings.length - 1]
                    : siblings[0];
                if (wrapping === "force") {
                    // never leaves the parent; a next one blocked by fullscreen blocks the wrap too
                    if (cand || !focusPermits(this, wrap)) return null;
                    next = wrap;
                    break;
                }
                if (wrapping !== "no" && !firstWrap && focusPermits(this, wrap))
                    firstWrap = wrap;
            }
            con = parent;
        }
        if (!next) {
            if (wrapping === "workspace" && !fromWs) next = firstWrap;
            else {
                var ws = this.neighbourWs(wsOf(this.focused), dir);
                next = ws || firstWrap;
            }
        }
        if (!next) return null;
        var focus = this.descendFocused(next);
        if (next.type === "ws" && !focus.fullscreen) {
            var tiling = this.descendTilingFocused(next);
            if (tiling !== next) focus = tiling;
        }
        this.activate(focus);
        return focus;
    };

    // con_activate_unblock (con.c:302-311): activating a window ends the fullscreen of another
    // window covering its workspace, where the focus commands can't pass one
    // (con_fullscreen_permits_focusing): an activation (handlers.c:782-804) and the focus mode
    // toggle (commands.c:1421) do. Fullscreen sits on windows only (K11), so no window is inside
    // the fullscreen one. Returns the window whose fullscreen ended, or null.
    M.activateUnblock = function (con) {
        if (!con) return null;
        var fs = fullscreenOn(wsOf(con));
        if (fs && fs !== con) fs.fullscreen = false;
        else fs = null;
        this.activate(con);
        return fs;
    };

    // KWin activated a window by itself (a click, focus follows mouse, a new window).
    M.focusWin = function (win) {
        var con = this.byWin[win];
        if (con) this.activate(con);
        return con || null;
    };

    // con_toggle_fullscreen: one fullscreen window per workspace. KWin allows several (F11 in a
    // browser, then a video); two flags would block all directional focus. Tiled
    // or floating alike (con_enable_fullscreen): a floating fullscreen window blocks focus too.
    M.fullscreenOn = function (ws) {
        return fullscreenOn(ws);
    }; // the workspace's fullscreen window, or null
    M.setFullscreen = function (win, on) {
        var con = this.byWin[win];
        if (!con || con.type !== "con") return;
        con.fullscreen = false;
        var other;
        while (on && (other = fullscreenOn(wsOf(con))))
            other.fullscreen = false;
        con.fullscreen = !!on;
    };

    // ---- adopting and reading ---------------------------------------------------------------

    // A snapshot's focus order (indices of tiled children, most recent first) where it has one;
    // a workspace's floating containers stay after its tiled ones.
    function adoptOrder(c, s) {
        if (!s.focus) return;
        var tiled = s.focus
            .map(function (i) {
                return c.nodes[i];
            })
            .filter(function (k) {
                return k;
            });
        c.nodes.forEach(function (k) {
            if (tiled.indexOf(k) < 0) tiled.push(k);
        });
        c.focus = tiled.concat(c.focus.filter(isFloatingCon));
    }
    function adoptBuild(model, s, parent) {
        var c = s.kids ? newCon(s.layout) : newCon("h", s.win);
        attach(c, parent, true);
        c.percent = s.percent || 0;
        if (s.lastSplit) c.lastSplit = s.lastSplit;
        if (s.kids)
            s.kids.forEach(function (k) {
                adoptBuild(model, k, c);
            });
        else model.byWin[s.win] = c;
        fixPercent(c);
        adoptOrder(c, s);
        return c;
    }
    // Rebuild a workspace's tiling tree from a spec read off KWin's live tiles at start-up:
    // { layout, percent, kids: [spec...] } for a split, { win, percent } for a window. Replaces
    // whatever the workspace held; floating windows are untouched. Focus stacks follow child order
    // until focusWin() calls refine them.
    M.adopt = function (ws, spec) {
        var self = this,
            wsLayout = ws.wsLayout;
        // A group at a workspace's top (a tile-read of a workspace that is one group; a tree saved
        // in that shape before) goes into a container under it, as con_set_layout makes one for a
        // workspace with windows (con.c:2024-2032): the workspace itself is never tabbed or
        // stacked with windows directly in it, so focus parent can reach the group and a window
        // can open beside it. Unless its workspace_layout is that layout, where i3's
        // workspace_attach_to keeps it so.
        if (
            spec.kids &&
            isTabbing(spec.layout) &&
            spec.wsLayout !== spec.layout
        ) {
            var inner = {};
            for (var k in spec) if (k !== "wsLayout") inner[k] = spec[k];
            inner.percent = 1;
            var split = isTabbing(ws.layout) ? ws.lastSplit || "h" : ws.layout;
            spec = {
                layout: split,
                lastSplit: split,
                kids: [inner],
                focus: [0],
                wsLayout: spec.wsLayout,
            };
        }
        // What KWin set on the windows already (fullscreen, minimized) outlives the rebuild.
        var kept = {};
        this.leaves(ws).forEach(function (l) {
            kept[l.win] = { fullscreen: l.fullscreen, minimized: l.minimized };
        });
        ws.nodes.slice().forEach(function (c) {
            self.closeCon(c, true);
        });
        ws.wsLayout = "default"; // the spec is the shape; workspace_layout wraps no window here
        function build(s, parent) {
            return adoptBuild(self, s, parent);
        }
        function order(c, s) {
            adoptOrder(c, s);
        }
        if (spec.kids) {
            ws.layout = spec.layout;
            if (spec.lastSplit) ws.lastSplit = spec.lastSplit;
            spec.kids.forEach(function (k) {
                build(k, ws);
            });
            order(ws, spec);
        } else if (spec.win !== undefined) {
            build(spec, ws);
        }
        fixPercent(ws);
        ws.wsLayout = spec.wsLayout || wsLayout;
        this.leaves(ws).forEach(function (l) {
            if (!kept[l.win]) return;
            l.fullscreen = kept[l.win].fullscreen;
            l.minimized = kept[l.win].minimized;
        });
    };

    // A split or a group floated whole, from its snapshot (a reload, as i3's restart keeps it): a
    // new floating container on ws holding it, at the top of the floating list. Its windows must
    // not be in the model yet. Returns the floating container.
    M.adoptFloated = function (ws, spec) {
        if (!spec.kids || !spec.kids.length) return null;
        var self = this;
        if (
            specWindows(spec).some(function (k) {
                return self.byWin[k];
            })
        )
            return null;
        var nc = newFloatingCon();
        attach(nc, ws, false);
        var c = newCon(spec.layout);
        if (spec.lastSplit) c.lastSplit = spec.lastSplit;
        holdIn(nc, c);
        spec.kids.forEach(function (k) {
            adoptBuild(self, k, c);
        });
        fixPercent(c);
        adoptOrder(c, spec);
        return nc;
    };

    // A workspace's tiling tree as adopt reads it, whole: layouts, shares, last split layouts,
    // focus orders and workspace_layout. kwin-i3 keeps it outside the script (with the effect)
    // so a reload restores i3's tree, as i3's restart does, where KWin's tiles hold less.
    M.snapshot = function (ws) {
        function snap(c) {
            if (c.type !== "ws" && c.win !== null)
                return { win: c.win, percent: c.percent };
            var s = {
                layout: c.layout,
                percent: c.percent,
                lastSplit: c.lastSplit,
                kids: c.nodes.map(snap),
                focus: c.focus
                    .filter(function (k) {
                        return !isFloatingCon(k);
                    })
                    .map(function (k) {
                        return c.nodes.indexOf(k);
                    }),
            };
            if (c.type === "ws") s.wsLayout = c.wsLayout;
            return s;
        }
        return snap(ws);
    };
    // Every window id a snapshot (or a spec read off the tiles) places.
    function specWindows(s) {
        if (s.win !== undefined) return [s.win];
        return [].concat.apply([], (s.kids || []).map(specWindows));
    }
    M.specWindows = specWindows;

    // Every window leaf (tiling) of a workspace, in tree order.
    M.leaves = function (ws) {
        var out = [];
        (function walk(c) {
            c.nodes.forEach(function (k) {
                if (k.win !== null) out.push(k);
                else walk(k);
            });
        })(ws);
        return out;
    };

    // ---- reading the tree ------------------------------------------------------------------

    var LETTER = { h: "H", v: "V", tabbed: "T", stacked: "S" };

    // "H[a V[b c*]] ~f": layout letter (T tabbed, S stacked) and children in order, * on the global focus, ! on a
    // fullscreen leaf, then the floating windows. For tests and the debug log.
    M.describe = function (num) {
        var self = this,
            ws = this.workspaces[num];
        if (!ws) return "";
        function d(c) {
            var mark =
                (c === self.focused ? "*" : "") +
                (c.fullscreen ? "!" : "") +
                (c.minimized ? "_" : "");
            if (c.type !== "ws" && c.win !== null) return String(c.win) + mark;
            return (
                LETTER[c.layout] + "[" + c.nodes.map(d).join(" ") + "]" + mark
            );
        }
        var s = d(ws);
        ws.floating.forEach(function (f) {
            s += " ~" + f.nodes.map(d).join(" ");
        });
        return s;
    };

    // A container's focus stack as window ids / "H[]" / "V[]", most recent first; a floating
    // container as "~" and what it holds.
    M.focusOrder = function (con) {
        function one(c) {
            if (isFloatingCon(c)) return "~" + c.nodes.map(one).join(" ");
            return c.win !== null ? String(c.win) : LETTER[c.layout] + "[]";
        }
        return con.focus.map(one);
    };

    // The windows in a workspace's floating containers, bottom to top.
    M.floatingWindows = function (ws) {
        return [].concat.apply([], ws.floating.map(windowsIn));
    };

    // workspace_next / workspace_prev for numbered workspaces: among those that exist, the next
    // higher (dir 1) or lower (dir -1) number than cur; past the end, the lowest (highest). null
    // if that is cur itself (one workspace).
    function nextWorkspace(nums, cur, dir) {
        var best = null,
            wrap = null;
        nums.forEach(function (n) {
            if (dir * (n - cur) > 0 && (best === null || dir * (n - best) < 0))
                best = n;
            if (wrap === null || dir * (n - wrap) < 0) wrap = n;
        });
        var t = best !== null ? best : wrap;
        return t === cur ? null : t;
    }

    return {
        Model: Model,
        wsOf: wsOf,
        isHidden: isHidden,
        numVisibleChildren: numVisibleChildren,
        isFloating: isFloating,
        insideFloating: insideFloating,
        hasParent: hasParent,
        isSticky: isSticky,
        orient: orient,
        nextWorkspace: nextWorkspace,
        LEFT: LEFT,
        RIGHT: RIGHT,
        UP: UP,
        DOWN: DOWN,
        SIBLING: SIBLING,
        CENTER: CENTER,
        PARENT: PARENT,
        create: function (env) {
            return new Model(env);
        },
    };
})();

if (typeof module !== "undefined") module.exports = Tree;
// ---- src/rules.js
// Which kind each window is (docs/behaviour.md §3): i3's kinds,
// decided as i3's manage.c decides them, then the user's rules in i3's own syntax (`forWindow`:
// `for_window [criteria] floating enable|disable`; `assign [criteria] → N | output X`), read from
// kwinrc's [Script-kwin-i3] group (src/settings.js).
//
// Kinds: "tiling" and "floating" are in the tree; "dock" (a panel), "root" (the desktop window)
// and "override-redirect" (KRunner, popups, menus, notifications, OSDs, Plasma's system windows)
// are kept out of it. Sticky is no kind: i3's flag on a floating window's con (data.h, sticky),
// which kwin.js sets from the window being on all desktops.

var Rules = (function () {
    var S = function (key) {
        return Settings.get(key);
    };

    function has(arr, v) {
        return arr.indexOf(String(v)) >= 0;
    }

    // ---- the kinds kept out of the tree ---------------------------------------------------------

    // i3's kind of a window kept out of the tree: "dock", "root", "override-redirect", or null
    // for one that may be in the tree. Plasma's system windows are Normal windows on Wayland,
    // where i3 would never see them: a built-in list, not a setting (R5). Spectacle's region
    // overlays (one Normal fullscreen window per output, probed) are override-redirect too:
    // in the tree they would gather on the focused workspace. An override-redirect window holds the keyboard against kwin-i3's keys (§5 A3), as dmenu's grab
    // in i3, except one KWin activates only as its fallback (fallbackOnly).
    var OVERRIDE_CLASSES = [
        "krunner",
        "kded5",
        "kded6",
        "xwaylandvideobridge",
        "ksplashqml",
        "kwin_wayland",
        "ksmserver-logout-greeter",
    ];
    // KWin's fallback only: the video bridge's idle window never asks for the keyboard, yet KWin
    // activates it when nothing else is left (an empty desktop). It holds nothing: i3's bindings
    // yield only to a client's keyboard grab (bindings.c:177, passive grabs on the root), and
    // i3 never focuses an override-redirect window (manage.c:141-143).
    var FALLBACK_ONLY = ["xwaylandvideobridge"];
    function fallbackOnly(w) {
        return (
            !!w &&
            (has(FALLBACK_ONLY, w.resourceClass) ||
                has(FALLBACK_ONLY, w.resourceName))
        );
    }
    var SPECTACLE = ["spectacle", "org.kde.spectacle"];
    var PLASMASHELL = /^(org\.kde\.)?plasmashell$/;
    function i3Kind(w) {
        if (w.dock) return "dock";
        if (w.desktopWindow) return "root";
        // kwini3helper's strips over the gaps are kwin-i3's own, as i3's frames: no client.
        if (String(w.caption) === "kwin-i3 gap") return "override-redirect";
        if (
            w.popupWindow ||
            w.menu ||
            w.dropdownMenu ||
            w.popupMenu ||
            w.tooltip ||
            w.onScreenDisplay ||
            w.comboBox ||
            w.dndIcon ||
            w.appletPopup
        )
            return "override-redirect";
        // Plasma's notifications are Plasma's (philosophy.md), by class as the default rule names
        // plasmashell; another app's notification-type window (an X11 toast) floats, as i3's
        // manage.c:466. KWin shows a script no X11-only property to tell them apart by.
        if (
            (w.notification || w.criticalNotification) &&
            PLASMASHELL.test(String(w.resourceClass))
        )
            return "override-redirect";
        if (
            has(OVERRIDE_CLASSES, w.resourceClass) ||
            has(OVERRIDE_CLASSES, w.resourceName)
        )
            return "override-redirect";
        if (
            w.fullScreen &&
            (has(SPECTACLE, w.resourceClass) || has(SPECTACLE, w.resourceName))
        )
            return "override-redirect";
        return null;
    }

    function isX11(w) {
        return String(w).indexOf("X11Window") >= 0;
    }
    // KWin's own last test of a window's size limits (min < max on either axis; no max is INT_MAX).
    function limitsResize(w) {
        return (
            w.minSize.width < w.maxSize.width ||
            w.minSize.height < w.maxSize.height
        );
    }
    // A Wayland window whose fullscreen request the client hasn't acknowledged yet: KWin calls it
    // not resizeable from the request (XdgToplevelWindow::isResizable, isRequestedFullScreen)
    // while w.fullScreen, the applied state, is still false. KWin re-requests a fullscreen at every
    // output change (PlacementTracker::restore). Not X11: X11 applies fullscreen at once, and
    // X11Window::isResizable is false with resizable limits for other reasons (a Motif no-resize
    // window, a forced position) that are no request.
    function pendingFullscreen(w) {
        return !isX11(w) && !w.resizeable && !w.fullScreen && limitsResize(w);
    }

    // KWin calls every fullscreen window not resizeable, and a window with a fullscreen request
    // pending too, so either is judged by its own size limits, as i3 judges a window by its hints
    // (manage.c: min == max). Read as "fixed size", a caption change while fullscreen would float
    // a tiled browser, and a monitor's return a fullscreen one.
    function fixedSize(w) {
        if (!w.fullScreen && !pendingFullscreen(w)) return !w.resizeable;
        return !limitsResize(w);
    }

    // i3's `window_type` criterion values (match.c), from KWin's type flags.
    function windowType(w) {
        if (w.dialog) return "dialog";
        if (w.utility) return "utility";
        if (w.toolbar) return "toolbar";
        if (w.splash) return "splash";
        if (w.notification || w.criticalNotification) return "notification";
        return "normal";
    }

    // i3's float at manage (manage.c:466-500): a dialog, utility, toolbar or splash window (X11
    // types too: R2), a transient, a modal, a fixed size; and tools/capture's note (R8).
    function floatsByDefault(w) {
        if (w.transient || w.modal || fixedSize(w)) return true;
        if (
            w.dialog ||
            w.utility ||
            w.toolbar ||
            w.splash ||
            w.notification ||
            w.criticalNotification
        )
            return true;
        return String(w.caption) === "kwin-i3 capture note";
    }

    // ---- the rules ------------------------------------------------------------------------------

    var CRITERIA = [
        "class",
        "instance",
        "title",
        "window_role",
        "window_type",
        "workspace",
        "floating",
        "tiling",
        "all",
    ];

    // i3's window_type values (match.c); kwin-i3's windows only ever have the first six, the
    // rest are kept out of the tree, as Plasma's notifications are (philosophy.md).
    var WINDOW_TYPES = [
        "normal",
        "dialog",
        "utility",
        "toolbar",
        "splash",
        "notification",
        "menu",
        "dropdown_menu",
        "popup_menu",
        "tooltip",
    ];

    // i3 compiles a criterion with PCRE2 (regex.c). JavaScript's own syntax, strict (the u flag),
    // reads most of it; what it refuses and i3 configs commonly hold, a leading (?i) and escaped
    // punctuation (\-, \ , \_), is read as PCRE would: the case-insensitive flag, loose escapes.
    // Possessive quantifiers and atomic groups stay unreadable: WARN, the rule skipped.
    function regex(src, where) {
        try {
            return new RegExp(src, "u");
        } catch (e) {
            /* PCRE-only syntax: try loosely below */
        }
        var flags = "",
            body = src;
        if (/^\(\?i\)/.test(body)) {
            flags = "i";
            body = body.slice(4);
        }
        try {
            return new RegExp(body, flags);
        } catch (e) {
            log(
                "WARN setting " +
                    where +
                    ': "' +
                    src +
                    "\" isn't a regular expression kwin-i3 can read (" +
                    e.message +
                    ")"
            );
            return null;
        }
    }

    // `[class="^x$" title="y"]` -> { class: RegExp, title: RegExp } (`floating`, `tiling`, `all`
    // take no value); null with a logged WARN for anything else. Values are quoted, `\"` inside,
    // or bare as i3's `word` (commands.spec): up to a space, a quote or the `]`.
    function parseCriteria(text, where) {
        var crit = {},
            rest = text.trim(),
            n = 0;
        while (rest.length) {
            var m =
                /^(\w+)(?:\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s"\]]+)))?\s*/.exec(
                    rest
                );
            if (!m || !has(CRITERIA, m[1])) {
                log(
                    "WARN setting " +
                        where +
                        ": can't read the criteria \"" +
                        text +
                        '"'
                );
                return null;
            }
            rest = rest.slice(m[0].length);
            var key = m[1],
                value = m[2] !== undefined ? m[2].replace(/\\"/g, '"') : m[3];
            if (key === "floating" || key === "tiling" || key === "all") {
                if (value !== undefined) {
                    log(
                        "WARN setting " +
                            where +
                            ": " +
                            key +
                            ' takes no value ("' +
                            text +
                            '")'
                    );
                    return null;
                }
                crit[key] = true;
            } else if (value === undefined) {
                log(
                    "WARN setting " +
                        where +
                        ": " +
                        key +
                        ' needs a value ("' +
                        text +
                        '")'
                );
                return null;
            } else if (key === "window_type") {
                // A keyword in i3, matched case-insensitively against the window's one type
                // (match.c, strcasecmp), not a regular expression.
                var type = value.toLowerCase();
                if (!has(WINDOW_TYPES, type)) {
                    log(
                        "WARN setting " +
                            where +
                            ': window_type "' +
                            value +
                            "\" isn't one of i3's (" +
                            WINDOW_TYPES.join(", ") +
                            ")"
                    );
                    return null;
                }
                crit[key] = {
                    test: function (v) {
                        return v === type;
                    },
                };
            } else {
                crit[key] = regex(value, where);
                if (!crit[key]) return null;
            }
            n++;
        }
        if (!n) {
            log("WARN setting " + where + ": empty criteria");
            return null;
        }
        return crit;
    }

    // Rules are separated by line breaks or `;` outside quotes (kwinrc keeps line breaks; the
    // default in main.xml is one line). -> the pieces, trimmed, empty ones dropped.
    function split(text) {
        var out = [],
            cur = "",
            quoted = false;
        for (var i = 0; i < text.length; i++) {
            var c = text.charAt(i);
            if (c === "\\" && quoted && i + 1 < text.length) {
                cur += c + text.charAt(++i);
                continue;
            }
            if (c === '"') quoted = !quoted;
            // A line break ends a rule whatever the quotes: one stray " (a typo) can't join
            // the lines below into it and lose their ;-separated rules too.
            if (c === "\n" || c === "\r") {
                out.push(cur);
                cur = "";
                quoted = false;
                continue;
            }
            if (c === ";" && !quoted) {
                out.push(cur);
                cur = "";
                continue;
            }
            cur += c;
        }
        out.push(cur);
        return out;
    }
    // One rule per line: `[criteria] command`. -> [{ crit, rest, src }], bad lines skipped.
    function lines(text, where) {
        var out = [];
        split(String(text || "")).forEach(function (line) {
            var src = line.trim();
            if (!src) return;
            var m = /^\[((?:[^\]"]|"(?:[^"\\]|\\.)*")*)\]\s*(.*)$/.exec(src);
            if (!m) {
                log(
                    "WARN setting " +
                        where +
                        ': a rule starts with [criteria]: "' +
                        src +
                        '"'
                );
                return;
            }
            var crit = parseCriteria(m[1], where);
            if (crit) out.push({ crit: crit, rest: m[2].trim(), src: src });
        });
        return out;
    }

    // `forWindow`: [{ crit, floating: true|false, src }]. Only `floating enable|disable` (R9).
    function parseForWindow(text) {
        var out = [];
        lines(text, "forWindow").forEach(function (r) {
            var m = /^floating\s+(enable|disable)$/.exec(r.rest);
            if (!m) {
                log(
                    'WARN setting forWindow: only "floating enable" and "floating disable" are rules here: "' +
                        r.src +
                        '"'
                );
                return;
            }
            out.push({ crit: r.crit, floating: m[1] === "enable", src: r.src });
        });
        return out;
    }

    // `assign`: [{ crit, workspace: N } | { crit, output: name }]; `→` or `->`, `workspace`,
    // `number` optional before N (1-10), as i3 takes them.
    function parseAssign(text) {
        var out = [];
        lines(text, "assign").forEach(function (r) {
            var m =
                /^(?:(?:→|->)\s*)?(?:workspace\s+)?(?:number\s+)?([0-9]+)$/.exec(
                    r.rest
                );
            if (m) {
                if (+m[1] < 1 || +m[1] > 10) {
                    log(
                        "WARN setting assign: workspace " +
                            m[1] +
                            " isn't one of 1-10: \"" +
                            r.src +
                            '"'
                    );
                    return;
                }
                out.push({ crit: r.crit, workspace: +m[1], src: r.src });
                return;
            }
            m = /^(?:(?:→|->)\s*)?output\s+(\S+)$/.exec(r.rest);
            if (m) {
                out.push({ crit: r.crit, output: m[1], src: r.src });
                return;
            }
            log(
                'WARN setting assign: want "→ N", "workspace N" or "output X": "' +
                    r.src +
                    '"'
            );
        });
        return out;
    }

    // Parsed once per text (the settings are re-read on every KWin reconfigure).
    var cache = { key: null, forWindow: null, assign: null };
    function current() {
        var key = JSON.stringify([S("forWindow"), S("assign")]);
        if (cache.key !== key) {
            cache.key = key;
            cache.forWindow = parseForWindow(S("forWindow"));
            cache.assign = parseAssign(S("assign"));
        }
        return cache;
    }

    // All of a rule's criteria must match (match.c). ctx: { ws: the workspace number the window
    // is on or opens on (null: unknown), kind: its kind before the rule, focused: the focused
    // window, focusedWs: the focused workspace's number }. i3's `__focused__` value matches the
    // focused window's class, instance, title or role, or the focused workspace (match.c:101-103,
    // :180-181); as a pattern it would match only that text.
    var FOCUSED_FIELD = {
        class: "resourceClass",
        instance: "resourceName",
        title: "caption",
        window_role: "windowRole",
    };
    function matches(crit, w, ctx) {
        for (var key in crit) {
            var re = crit[key],
                v;
            if (key === "all") continue;
            if (key === "floating") {
                if (ctx.kind !== "floating") return false;
                continue;
            }
            if (key === "tiling") {
                if (ctx.kind !== "tiling") return false;
                continue;
            }
            if (key === "class") v = w.resourceClass;
            else if (key === "instance") v = w.resourceName;
            else if (key === "title") v = w.caption;
            else if (key === "window_role") v = w.windowRole;
            else if (key === "window_type") v = windowType(w);
            else if (key === "workspace") {
                if (ctx.ws === null || ctx.ws === undefined) return false;
                v = ctx.ws;
            }
            var text = String(v === undefined || v === null ? "" : v);
            if (re.source === "__focused__") {
                if (
                    key === "workspace" &&
                    ctx.focusedWs !== null &&
                    ctx.focusedWs !== undefined &&
                    text === String(ctx.focusedWs)
                )
                    continue;
                var f = FOCUSED_FIELD[key];
                if (
                    f &&
                    ctx.focused &&
                    ctx.focused[f] !== undefined &&
                    ctx.focused[f] !== null &&
                    text === String(ctx.focused[f])
                )
                    continue;
            }
            if (!re.test(text)) return false;
        }
        return true;
    }

    // ---- the verdicts ---------------------------------------------------------------------------

    // The kind of a window kept out of the tree, or null for one that is in it (A1-A5).
    function keptOut(w) {
        if (w.deleted) return "override-redirect";
        var kept = i3Kind(w);
        if (kept) return kept;
        if (
            !w.normalWindow &&
            !(
                w.dialog ||
                w.utility ||
                w.toolbar ||
                w.splash ||
                w.notification ||
                w.criticalNotification
            )
        )
            return "override-redirect";
        return null;
    }
    // On all virtual desktops (i3's _NET_WM_DESKTOP all, manage.c:486-490: "float it and make it
    // sticky"): floating; the sticky flag is the caller's, as i3's nc->sticky. The rules run
    // after, as i3's for_window does (run_assignments, manage.c:591): `floating disable` tiles it,
    // which here takes it off all desktops (KWin's tiles belong to one desktop, §3 X4; kwin.js
    // adopts it so).
    // The window's kind (A). ctx: { ws: the workspace it is on or opens on, current: its kind in
    // the tree ("tiling"/"floating") for a window already adopted, else null, ran: {} the rules
    // already run on it (by index; i3 runs each rule at most once per window, only to apply it,
    // X2), filled in here }. A window with `current` keeps it unless a rule not yet run matches.
    function classify(w, ctx) {
        ctx = ctx || {};
        var kept = keptOut(w);
        if (kept) return kept;
        // Not while kwin-i3 itself has it on all desktops to carry it across outputs (ctx.crossing,
        // kwin.js relocate): else a caption change would float a tiled window for good.
        var kind =
            ctx.current ||
            ((w.onAllDesktops && !ctx.crossing) || floatsByDefault(w)
                ? "floating"
                : "tiling");
        var ran = ctx.ran || {},
            rules = current().forWindow;
        for (var i = 0; i < rules.length; i++) {
            if (ran[i]) continue;
            if (
                !matches(rules[i].crit, w, {
                    ws: ctx.ws,
                    kind: kind,
                    focused: ctx.focused,
                    focusedWs: ctx.focusedWs,
                })
            )
                continue;
            ran[i] = true;
            kind = rules[i].floating ? "floating" : "tiling";
        }
        return kind;
    }

    // `assign` for a window that just appeared (N12): { workspace: N } or { output: name }, the
    // first rule that matches, else null. No kind yet: i3 reads assignments before the con exists (manage.c), so a `floating` or
    // `tiling` criterion never matches in an assign (match.c, window_mode).
    // Both kinds, as i3 applies both: the first matching workspace assignment, then the first
    // matching output one on top of it (manage.c:289, :354). -> null, or
    // { workspace, output } with one or both set.
    function assignFor(w, ctx) {
        var rules = current().assign,
            out = null;
        ctx = ctx || {};
        for (var i = 0; i < rules.length; i++) {
            if (
                !matches(rules[i].crit, w, {
                    ws: null,
                    kind: null,
                    focused: ctx.focused,
                    focusedWs: ctx.focusedWs,
                })
            )
                continue;
            out = out || {};
            if (rules[i].workspace && !out.workspace)
                out.workspace = rules[i].workspace;
            if (rules[i].output && !out.output) out.output = rules[i].output;
        }
        return out;
    }

    // i3's floating_minimum_size / floating_maximum_size (N15): "WxH"; 0 means i3's default (75x50
    // for the minimum, all outputs together for the maximum), -1 no limit. -> { w, h } or null.
    function parseSize(text) {
        var m = /^\s*(-?[0-9]+)\s*x\s*(-?[0-9]+)\s*$/.exec(String(text));
        return m && +m[1] >= -1 && +m[2] >= -1 ? { w: +m[1], h: +m[2] } : null;
    }

    return {
        classify: classify,
        keptOut: keptOut,
        i3Kind: i3Kind,
        fallbackOnly: fallbackOnly,
        assignFor: assignFor,
        parseForWindow: parseForWindow,
        parseAssign: parseAssign,
        parseSize: parseSize,
        windowType: windowType,
        isX11: isX11,
        pendingFullscreen: pendingFullscreen,
    };
})();

if (typeof module !== "undefined") module.exports = Rules;
// ---- src/workspaces.js
// Workspaces as KWin's desktops, and the workspaceOutputs setting.
// Workspace N is virtual desktop N. Which output it lives on is the model's (src/tree.js, i3's
// output level; src/kwin.js places them); Plasma 6.7's per-output desktops let each monitor
// show a different one.

var Workspaces = (function () {
    var MAX = 10; // kwin-i3's keys: Meta+1..0

    // i3 creates a workspace when it is first used: KWin's desktops up to num, appended so none
    // moves, never removed (KWin saves the count). A stock
    // Plasma has one.
    function ensure(num) {
        var from = workspace.desktops.length + 1;
        if (num > MAX || from > num) return;
        while (workspace.desktops.length < num)
            workspace.createDesktop(workspace.desktops.length, "");
        log("DESKTOPS created " + from + ".." + workspace.desktops.length);
    }

    function deskOf(num) {
        return workspace.desktops[num - 1];
    }
    function deskNum(desktop) {
        return workspace.desktops.indexOf(desktop) + 1;
    }
    function screenNamed(name) {
        for (var i = 0; i < workspace.screens.length; i++)
            if (workspace.screens[i].name === name) return workspace.screens[i];
        return null;
    }
    function showing(num) {
        // the screen showing workspace num, or null
        var d = deskOf(num);
        for (var i = 0; i < workspace.screens.length; i++)
            if (workspace.currentDesktopForScreen(workspace.screens[i]) === d)
                return workspace.screens[i];
        return null;
    }

    // i3's "workspace N output A B …" (workspaceOutputs; §4 W5): the first connected output of
    // the workspace's list, by name, or null (none listed, or none connected). Applied where a
    // home is first claimed and when an output appears, so a changed setting moves no workspace
    // that exists (i3 assigns at creation).
    function assignedList(num) {
        return Settings.get("workspaceOutputs")[num] || [];
    }
    function assigned(num) {
        var list = assignedList(num);
        for (var i = 0; i < list.length; i++)
            if (screenNamed(list[i])) return list[i];
        return null;
    }
    function assignedScreen(num) {
        var a = assigned(num);
        return a ? screenNamed(a) : null;
    }

    // KWin's outputs, the primary first (System Settings > Display's order): `screenOrder`, the
    // order KWin's own "Switch to Screen N" counts in (useractions.cpp). `screens` is the backend's
    // order (DRM connectors), which only matches by luck. i3's outputs list starts at the primary
    // too (get_first_output, randr.c:80-98).
    function ordered() {
        var o = workspace.screenOrder;
        return o && o.length ? o : workspace.screens;
    }

    // i3's numbering at login (init_ws_for_output, randr.c:456-520): each output, primary first,
    // shows its first assigned workspace (the lowest number set to it: the setting is keyed by
    // number, where i3 takes its config's first), else the lowest-numbered workspace that is free
    // and not set to another output (create_workspace_on_output); with none set, 1 on the
    // primary, 2 on the next, ... Workspaces set to an output are placed there first (`place`,
    // src/kwin.js's, as for every placement). Only when kwin-i3 starts with no windows (a
    // login): on a reload mid-session it would reshuffle the monitors.
    // Workspaces a screen needs are created (ensure), so each monitor has its own.
    function numberScreens(place) {
        var s = ordered(),
            n = workspace.desktops.length,
            taken = {};
        var a = Settings.get("workspaceOutputs");
        Object.keys(a).forEach(function (k) {
            if (+k <= n && assigned(+k)) place(+k, screenNamed(assigned(+k)));
        });
        for (var i = 0; i < s.length; i++) {
            var pick = 0,
                num;
            for (num = 1; num <= MAX && !pick; num++)
                if (!taken[num] && assigned(num) === s[i].name) pick = num;
            for (num = 1; num <= MAX && !pick; num++)
                if (
                    !taken[num] &&
                    !(assigned(num) && assigned(num) !== s[i].name)
                )
                    pick = num;
            if (!pick) continue;
            ensure(pick);
            taken[pick] = true;
            workspace.setCurrentDesktopForScreen(deskOf(pick), s[i]);
            place(pick, s[i]);
        }
    }

    return {
        deskOf: deskOf,
        deskNum: deskNum,
        ensure: ensure,
        showing: showing,
        screenNamed: screenNamed,
        numberScreens: numberScreens,
        ordered: ordered,
        assigned: assigned,
        assignedList: assignedList,
        assignedScreen: assignedScreen,
    };
})();
// ---- src/outputs.js
// Where workspaces live when outputs come and go (i3's
// randr.c move_content and init_ws_for_output). Pure functions of a snapshot, so they are
// unit-tested (tests/unit/outputs.test.js); src/kwin.js screensChanged takes the snapshot and acts.
//
// The snapshot st: { outputs: [connected output names, KWin's order, primary first],
//   homes: { num: output name }, assigned: { num: [output names, the setting's order] },
//   occupied: { num: true } (workspaces with windows), focused: num or null }.

var Outputs = (function () {
    // KWin's stand-in while it has no output at all (placeholderoutput.cpp; a script sees only the
    // name). Renamed by a later KWin, it is an output like any other: M3, then M4.
    var PLACEHOLDER = "Placeholder-1";
    function asleep(outputs) {
        return outputs.length === 1 && outputs[0] === PLACEHOLDER;
    }
    function connected(st, name) {
        return st.outputs.indexOf(name) >= 0;
    }
    // i3's get_assigned_output: the first connected output of the workspace's list, or null.
    function firstAssigned(num, st) {
        var list = st.assigned[num] || [];
        for (var i = 0; i < list.length; i++)
            if (connected(st, list[i])) return list[i];
        return null;
    }
    function nums(obj) {
        return Object.keys(obj)
            .map(Number)
            .sort(function (a, b) {
                return a - b;
            });
    }

    // B. An output lost (move_content): where each workspace that lived on it goes, for good.
    // With windows, or the focused one: the first output (i3's move_content, randr.c: every
    // workspace of a lost output to get_first_output(), the primary, assignments not read; they
    // bring it back when its output returns, movingTo); an empty unfocused one has no lasting
    // output (i3 closes it): null.
    // -> { num: new home or null } for every workspace whose home was the lost output.
    function homesAfterLoss(lost, st) {
        var out = {};
        nums(st.homes).forEach(function (n) {
            if (st.homes[n] !== lost) return;
            if (!st.occupied[n] && st.focused !== n) {
                out[n] = null;
                return;
            }
            out[n] = st.outputs[0] || null;
        });
        return out;
    }

    // C1. An output X appearing (init_ws_for_output): the workspaces that move to it: every one
    // that exists (has a home) whose first connected assigned output is X and whose home isn't X
    // already, lowest first. i3 loops over its existing workspaces only (randr.c:462-486); an
    // assigned one not made yet is made when it is shown (C3) or first used.
    function movingTo(X, st) {
        return nums(st.homes).filter(function (n) {
            return firstAssigned(n, st) === X && st.homes[n] !== X;
        });
    }

    // C2. What a source output shows once the workspace it showed has moved away (i3's focus
    // order, as S10): the one most recently focused there that has windows and still lives there
    // (`recent`: the output's focus stack as numbers, most recent first), else its lowest with
    // windows, else null (the caller finds an unused one).
    function sourceShows(source, recent, st) {
        function fits(n) {
            return st.homes[n] === source && !!st.occupied[n];
        }
        for (var i = 0; i < recent.length; i++)
            if (fits(recent[i])) return recent[i];
        var lowest = nums(st.homes).filter(fits);
        return lowest.length ? lowest[0] : null;
    }

    // C3. What an output X shows once its workspaces have moved to it: its lowest-numbered
    // workspace, else its first assigned one (the lowest number whose first connected output is
    // X), else null (the caller finds the lowest free one, M1's rule).
    function newShows(X, st) {
        var own = nums(st.homes).filter(function (n) {
            return st.homes[n] === X;
        });
        if (own.length) return own[0];
        var assigned = nums(st.assigned).filter(function (n) {
            return firstAssigned(n, st) === X;
        });
        return assigned.length ? assigned[0] : null;
    }

    // C0. An output X that came in the same change as the loss that gave it workspaces (KWin's
    // placeholder, or the first output back after it): i3 gives a workspace only to an output
    // that still has none (randr.c:1035-1046), so X takes no assigned one and goes on showing the
    // focused one, which move_content put there. -> null when X has none, else { show }: the
    // focused one if it lives on X, else S10's choice (a hole in i3: nothing in randr.c picks),
    // null when none has windows.
    function received(X, recent, st) {
        var own = nums(st.homes).filter(function (n) {
            return st.homes[n] === X;
        });
        if (!own.length) return null;
        return {
            show:
                st.focused !== null && st.homes[st.focused] === X
                    ? st.focused
                    : sourceShows(X, recent, st),
        };
    }

    // D. The outputs are back from the placeholder (M10): what each had before, `noted`
    // ({ output name: { shows: num or null, order: its workspaces, most recently focused first } }),
    // is given back. -> { homes: [[num, output name]], shows: { output name: num } }, for the
    // noted outputs that are back. A workspace goes home with windows, with the focus, or as the
    // one its output shows; one emptied meanwhile has no output (W4).
    function wakes(noted, st) {
        var out = { homes: [], shows: {} };
        Object.keys(noted).forEach(function (name) {
            var was = noted[name];
            if (!connected(st, name)) return;
            was.order.forEach(function (n) {
                if (st.occupied[n] || st.focused === n || was.shows === n)
                    out.homes.push([n, name]);
            });
            if (was.order.indexOf(was.shows) >= 0) out.shows[name] = was.shows;
        });
        return out;
    }

    return {
        PLACEHOLDER: PLACEHOLDER,
        asleep: asleep,
        wakes: wakes,
        received: received,
        firstAssigned: firstAssigned,
        homesAfterLoss: homesAfterLoss,
        movingTo: movingTo,
        sourceShows: sourceShows,
        newShows: newShows,
    };
})();

if (typeof module !== "undefined") module.exports = Outputs;
// ---- src/placement.js
// Where a new window goes, and which outside desktop switch it caused. Pure functions of recorded
// state, so they are unit-tested (tests/unit/placement.test.js);
// src/kwin.js gathers the facts and acts on the answers. Workspaces are numbers, outputs names.

var Placement = (function () {
    // A's target workspace T for a window that just appeared, the first rule that applies:
    //   1. a modal dialog whose parent is in the tree: the parent's workspace (C3);
    //   2. a window that asked for a virtual desktop (a session restore, a KWin rule, X11's
    //      _NET_WM_DESKTOP): that one (i3's _NET_WM_DESKTOP; C4). Seen as: its desktop was shown
    //      on no output before the window's own switch, so KWin's default (the active output's
    //      current desktop) can't have given it. One that asked for exactly a shown desktop reads
    //      as 3, the known limit written into §5 C1;
    //   3. the focused workspace (C1); with no focus (a login's first window) KWin's choice stands.
    // w: { desk: its desktop's number, modal: bool, parentWs: the parent's workspace number or
    // null }; shown: { outputName: the desktop number shown there before the window's own switch };
    // focusedWs: the focused workspace's number, or null.
    // -> { ws, why: "parent" | "asked" | "focused" | "kwin" }
    function target(w, shown, focusedWs) {
        if (w.modal && w.parentWs) return { ws: w.parentWs, why: "parent" };
        var seen = false;
        for (var name in shown) if (shown[name] === w.desk) seen = true;
        if (!seen && w.desk >= 1) return { ws: w.desk, why: "asked" };
        if (focusedWs) return { ws: focusedWs, why: "focused" };
        return { ws: w.desk, why: "kwin" };
    }

    // B: the recorded outside switches a new window claims: the one on its output whose new
    // desktop is the window's (KWin switched that output to activate it). Removed from `pending`
    // and returned, or null. pending: [{ output: name, previous: number, current: number }].
    function claim(pending, outputName, desk) {
        for (var i = 0; i < pending.length; i++) {
            var e = pending[i];
            if (e.output === outputName && e.current === desk) {
                pending.splice(i, 1);
                return e;
            }
        }
        return null;
    }

    // What each output showed before a new window's own switch: the recorded switch's previous
    // desktop where there is one on that output, else what it shows now.
    function shownBefore(outputs, pending) {
        var out = {};
        for (var i = 0; i < outputs.length; i++)
            out[outputs[i].name] = outputs[i].shows;
        // The earliest pending switch per output: two in one turn, the first's previous is what
        // it showed before them (not the last one's).
        var taken = {};
        for (var j = 0; j < pending.length; j++) {
            var o = pending[j].output;
            if (o in out && !taken[o]) {
                out[o] = pending[j].previous;
                taken[o] = true;
            }
        }
        return out;
    }

    // C: i3's manage.c:437: a new window takes the focus only if its workspace is visible and on
    // the focused output. No focus yet (a login's first window): it takes it.
    function takesFocus(visible, onFocusedOutput, hasFocus) {
        if (!hasFocus) return true;
        return visible && onFocusedOutput;
    }

    return {
        target: target,
        claim: claim,
        shownBefore: shownBefore,
        takesFocus: takesFocus,
    };
})();

if (typeof module !== "undefined") module.exports = Placement;
// ---- src/kwin.js
// The adapter: KWin signals in, model operations, and reconcile() out. Nothing else in kwin-i3
// writes to KWin's tiles (docs/plan.md decision 4).
//
// Ownership: the model (src/tree.js) owns structure, focus and i3's shares. KWin's tiles are the
// display. A border dragged in KWin is read back into the model when the drag ends.

var KI3 = (function () {
    var model = null;
    var wins = {}; // window id -> KWin window, for every window we manage
    var expected = {}; // window id -> tile we last put it in (or null): our own tileChanged
    var floatedTold = {}; // window id -> true: told to the effect and the helper as floated (SetFloated)
    var floatedLaid = {}; // window id -> the frame layFloated last gave it (its target, not yet its frame)
    var spanTold = {}; // bar key -> true: told to the effect as spanning its window (SetBarSpan)
    var floatedBars = {}; // workspace number -> its floated groups' bars as last placed ({ con, rect })
    var helperLoaded = null; // the helper among KWin's loaded plugins (checkHelperKeys); null: not asked yet
    var keptAbove = {}; // window id -> true where we set keepAbove (undone on release)
    var pendingFs = {}; // window id -> out of the tiles for a pending fullscreen request (checkPending)
    var droppedFloating = {}; // window id -> true: left the tree floating, still open (dropWindow)
    var sizeFloat = {}; // window id -> { place, nc, ws, seq }: floated for its minimum size (floatWhatCannotFit)
    // The frame: with kwini3hold loaded, tiled windows have no
    // decoration and the effect draws i3's frame in the tiles' padding. frameOn is what the
    // effect last said (asked at load and on every reconfigure; the effect asks for a
    // reconfigure when it loads or goes). tookBorder: the windows whose border kwin-i3 took;
    // borderDue: those it would take but whose title bar isn't there yet (takeBorder).
    var frameOn = false,
        tookBorder = {},
        borderDue = {};
    var borderGone = {}; // window id -> its GTK 4 bounds (refitOnFrameChange)
    var HAIR = 1e-6; // the root's inset at no gaps (rootRect)
    var GRID = 1048576; // tile edges are multiples of 1/GRID (grid)
    var gapCache = {},
        passWs = null; // each workspace's gaps for the pass, and the workspace the pass is on (gaps)
    // The floating mark: with the effect, it keeps the set of
    // floating windows (told[key]: what it was last told), which outlives a reload of this
    // script; at load the answer says which windows were floating (atLoadFloating).
    var told = {},
        atLoadFloating = {};
    var dragTold = {}; // the drag helper's floating list (tellDragFloating)
    var focusParentTold = null; // the helper's focus-parent window (tellFocusParent); null: not told yet
    var selectionTold = null; // the helper's selection (tellSelection); null: not told yet
    var effectSeen = false; // the effect answered Stats (SetFocused goes to it)
    var deskIds = [],
        rebuilding = false; // the desktops' ids, and a rebuild under way (desktopListChanged)
    var rebuildAgain = false,
        rebuiltFor = "";
    // Homes given to workspace numbers kwin-i3 has made no model workspace for yet (login
    // numbering's assigned ones, an unused one picked for an output), or naming an output the
    // model doesn't have yet: num -> output name. wsModel and screensChanged place them.
    var pendingHome = {};
    var NAMES = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]; // the workspace keys, Meta+1..0
    // >0 while kwin-i3 itself changes what a monitor shows (showOn, an activation that may switch
    // a desktop): currentDesktopChanged tells those from switches made outside it (the Overview,
    // Plasma), which kwin-i3's focus follows (shownOutside).
    var switching = 0;
    function showOn(desk, s) {
        switching++;
        try {
            workspace.setCurrentDesktopForScreen(desk, s);
        } finally {
            switching--;
        }
    }
    // Desktop switches made outside kwin-i3, recorded as they come and handled a turn later
    // KWin emits windowAdded in the same call as the
    // activation that switched an output to the new window's desktop (workspace.cpp
    // addWaylandWindow), so adoptWindow runs first and claims that switch (Placement.claim); what
    // is left is i3's `workspace N` on that output (shownOutside).
    var pendingShown = [],
        pendingTimer = false; // [{ output: name, previous: num or 0, current: num }]
    // What each output showed and held when every one went (a suspend, on some drivers: KWin takes
    // the outputs away and puts its placeholder in; i3 on X is told of no loss then), kept only
    // until the first real output is back (M10); null otherwise.
    var noted = null;
    // The helper's tiling drag (startDrag below).
    var DRAG = ["org.kde.KWin", "/kwini3drag", "net.local.kwini3drag"];
    var drag = null; // { con, timer, busy, plan, rect }: a drag being followed
    // i3's resize mode: the helper owns the state and tells kwin-i3
    // through the hidden action Mode Changed, then Mode(); asked once at load, so a reload of this
    // script can't lose step. While it is on, every key of kwin-i3's does nothing but the four
    // resize actions the mode itself runs (i3: only the mode's bindings are active).
    var MODE = ["org.kde.KWin", "/kwini3mode", "net.local.kwini3mode"];
    var mode = "";
    var MODE_ACTIONS = {
        "Shrink Width": true,
        "Grow Width": true,
        "Shrink Height": true,
        "Grow Height": true,
        "Resize Mode": true,
    };

    // Newcomers the effect hides until kwin-i3 has moved them (holdNew): window id -> "waiting"
    // until the pass that moves it is scheduled, then true (showHeld shows only those).
    var holdNamed = {};
    var connected = {}; // window id -> true once its signals are connected (once only)
    var closeWatched = {}; // window id -> true once its `closed` is watched (watchClose)
    // A window outside the tree that is closing (its `closed` signal, before windowRemoved): KWin's
    // activation in between is its own next choice, not the user's (windowActivated).
    var closingOutside = null;
    // A window in the tree that is closing, the same span: KWin's activation then is its own
    // choice, which the close's pass corrects, and i3 doesn't warp at a close (tree.c).
    var closingTree = null;
    // A window adopted since the last pass is still opening: KWin finishes its own activation of
    // a new window after the script's windowAdded returns (the same call), so a second
    // activation then is the opening's, popup_during_fullscreen's (§5 C5), not a request that
    // ends a fullscreen (V6b). The fullscreen window C5 handed the focus back to, or true.
    var opening = {};
    var ruleRan = {}; // window id -> { rule index: true }: the forWindow rules already run on it (Rules.classify, X2)
    var dirty = {}; // ws num -> true, waiting for the coalesced reconcile
    var timer = null;
    var released = false;
    var placing = {}; // window id -> true while we move it between desktops/outputs
    var scratchBusy = {}; // window id -> true during kwin-i3's own scratchpad minimize or restore
    // The scratchpad's send under way, and the windows KWin took along that it didn't list (§ the
    // scratchpad, below).
    var sending = 0,
        sendCaught = [];
    // Windows a show just restored: KWin's focus follows mouse activates one that appears under a
    // still pointer, where i3 ignores the crossing its own map causes (behaviour.md B5), so such an
    // activation is set aside for a moment and the show's focus stands.
    var justShown = {};
    // window id -> true: a tiling window adopted and not yet through its workspace's first pass.
    // An X11 client's own move then is not ignored by KWin (no tile requested yet), and one onto
    // another output swaps its desktop for that output's (`finishInteractiveOutputChange`).
    // Cleared at the end of the pass (reconcileNow): after it, a desktop change is someone
    // else's, so a mark kept longer would refuse an Overview move.
    var untiledYet = {};
    var crossing = {}; // window id -> the desktop it gets on arrival (relocate, arrive)
    var snapW = 1,
        snapH = 1; // screen size in px, for snapping tile edges (setSizes)
    var moved = []; // the tiles setSizes changed in its latest pass, for setSizesStable's warning
    var touchedRoots = {}; // "screen/desktop id" -> true once reconciled (put back on release)
    // Apply model focus after the next reconcile; from: the monitor a key action moved focus
    // from, so the pointer follows to the new one (i3 warps only from commands: x_set_warp_to in
    // _tree_next and workspace_show). Any other pass (a window closed, settings, monitors) moves
    // no pointer: a panel popup closing on the other monitor sent it to the focused window
    // although focus never moved.
    var focusPending = null; // { byKey: a key asked (wantFocus), checked: KWin said Show Desktop is off (applyFocus) }

    function id(w) {
        return String(w.internalId);
    }

    function guard(name, fn) {
        return function () {
            if (released) return;
            try {
                return fn.apply(null, arguments);
            } catch (e) {
                log(
                    "ERROR in " +
                        name +
                        ": " +
                        e +
                        (e.stack ? " " + e.stack : "")
                );
                retrySoon();
            }
        };
    }

    // After an error: reconcile everything again 250 ms later, at most 3 times in a row; then wait
    // for the next real event. Retrying at once would re-arm a 0 ms timer for ever, spinning
    // KWin's main thread on a repeating error.
    var failures = 0,
        retryTimer = null;
    function retrySoon() {
        failures++;
        if (failures > 3) {
            if (failures === 4)
                log(
                    "WARN giving up after 3 errors in a row; next try on the next event"
                );
            return;
        }
        if (!retryTimer) {
            retryTimer = new QTimer();
            retryTimer.singleShot = true;
            retryTimer.interval = 250;
            retryTimer.timeout.connect(function () {
                if (!released) scheduleAll();
            });
        }
        retryTimer.start();
    }

    // ---- workspaces ------------------------------------------------------------------------

    function deskNum(desktop) {
        return Workspaces.deskNum(desktop);
    }
    function deskOf(num) {
        return Workspaces.deskOf(num);
    }
    function screenNamed(name) {
        return Workspaces.screenNamed(name);
    }

    // Where a workspace lives is the model's (i3's output level, src/tree.js): a workspace is
    // placed on an output node, or has none. `pendingHome` holds the rest (above).
    function homeName(num) {
        var m = model.workspaces[num];
        return m && m.parent ? m.parent.parent.name : pendingHome[num] || null;
    }
    function hasHome(num) {
        return !!homeName(num);
    }
    // { num: output name } for every workspace with a home.
    function homes() {
        var out = {},
            seen = {};
        Object.keys(model.workspaces)
            .concat(Object.keys(pendingHome))
            .forEach(function (n) {
                if (seen[n]) return;
                seen[n] = true;
                var h = homeName(+n);
                if (h) out[n] = h;
            });
        return out;
    }
    // Workspace num lives on `screen` from now on.
    function setHome(num, screen) {
        if (!screen) return;
        var m = model.workspaces[num],
            o = model.output(screen.name);
        if (m && o) {
            model.placeWorkspace(m, o);
            delete pendingHome[num];
            return;
        }
        if (m) model.unplaceWorkspace(m);
        pendingHome[num] = screen.name;
    }
    function setHomeName(num, name) {
        if (name) {
            setHome(num, screenNamed(name));
            return;
        }
        var m = model.workspaces[num];
        if (m) model.unplaceWorkspace(m);
        delete pendingHome[num];
    }
    // A workspace's first home: its assigned output if connected, else the screen it is used on.
    function claimHome(num, screen) {
        setHome(num, Workspaces.assignedScreen(num) || screen);
    }
    // Where workspace num is now: its home if that monitor is here; else the screen showing it
    // (its home from now, if it had none); else the first screen.
    function outputOfNum(num) {
        var h = homeName(num),
            s = h ? screenNamed(h) : null;
        if (s) return s;
        s = Workspaces.showing(num);
        if (!h && s) setHome(num, s);
        return s || Workspaces.ordered()[0];
    }
    function outputOf(ws) {
        return outputOfNum(ws.num);
    }
    // Pending homes whose output the model has now, for workspaces it has made.
    function settlePending() {
        Object.keys(pendingHome).forEach(function (n) {
            var m = model.workspaces[n],
                o = model.output(pendingHome[n]);
            if (m && o) {
                model.placeWorkspace(m, o);
                delete pendingHome[n];
            }
        });
    }
    // KWin's outputs into the model: new ones added, rects, order (screensChanged and load only:
    // screensChanged tells the new ones from the model's).
    function syncOutputs() {
        model.setOutputs(
            Workspaces.ordered().map(function (s) {
                return { name: s.name, rect: s.geometry };
            })
        );
        settlePending();
    }
    // The output in a direction from s (i3's get_output_next; with wrap, get_output_next_wrap,
    // which gives s itself when there is none), as a screen, or null.
    function screenToward(s, dir, wrap) {
        var o = s ? model.output(s.name) : null;
        if (!o) return null;
        var t = wrap
            ? model.outputNextWrap(o, dir)
            : model.outputNext(o, dir, false);
        return t ? screenNamed(t.name) : null;
    }
    // An output's workspaces, most recently focused first (i3's content focus stack), as numbers.
    function focusOrderOn(name) {
        var o = model.output(name);
        return o
            ? model.content(o).focus.map(function (w) {
                  return w.num;
              })
            : [];
    }

    function holdsWindows(ws) {
        return !!(ws.nodes.length || ws.floating.length);
    }

    // The model's workspace num, created with i3's default_orientation: "auto" is horizontal
    // unless the monitor it lives on is taller than wide. Only at creation, as i3: a changed
    // setting leaves existing workspaces as they are. One left empty (`left`, syncShown) is as
    // new: i3 closed it (workspace.c:530-535, con.c:2225-2227).
    // i3's workspace_layout likewise: a new workspace's windows open in a stacked or tabbed
    // container (workspace_attach_to).
    // A workspace made with a pending home is placed there; every output showing its desktop
    // gets it as what it shows.
    function wsModel(num) {
        var o = Settings.get("defaultOrientation"),
            g = outputOfNum(num).geometry;
        var layout =
            o === "horizontal"
                ? "h"
                : o === "vertical"
                  ? "v"
                  : g.height > g.width
                    ? "v"
                    : "h";
        var old = model.workspaces[num],
            again = !!old && !!old.left && !holdsWindows(old),
            fresh = !old || again;
        if (old) old.left = false;
        var ws = model.ws(num, layout);
        if (again) {
            ws.layout = layout;
            ws.lastSplit = "h";
        }
        if (fresh) {
            var l = Settings.get("workspaceLayout");
            ws.wsLayout =
                l === "stacking"
                    ? "stacked"
                    : l === "tabbed"
                      ? "tabbed"
                      : "default";
            var p = pendingHome[num] ? model.output(pendingHome[num]) : null;
            if (p) {
                model.placeWorkspace(ws, p);
                delete pendingHome[num];
            }
            if (num <= NAMES.length)
                workspace.screens.forEach(function (s) {
                    var so = model.output(s.name);
                    if (
                        so &&
                        workspace.currentDesktopForScreen(s) === deskOf(num)
                    )
                        model.setShows(so, ws);
                });
        }
        return ws;
    }

    function wsForWindow(w) {
        // On all desktops (sticky, §3 R3): the workspace its output shows.
        if (w.onAllDesktops && w.output) return shownWs(w.output);
        if (w.desktops.length !== 1) return null;
        var num = deskNum(w.desktops[0]);
        // A virtual desktop past 10 (Plasma's Overview can add one) is not kwin-i3's (plan.md
        // decision 9): a window there is in no workspace.
        if (num < 1 || num > NAMES.length) return null;
        if (!hasHome(num)) claimHome(num, w.output);
        return wsModel(num);
    }

    // The number of the workspace an output shows, its home claimed if it had none.
    function shownOn(s) {
        var num = deskNum(workspace.currentDesktopForScreen(s));
        if (!hasHome(num)) claimHome(num, s);
        return num;
    }
    // The same workspace's model, or null for a desktop outside kwin-i3's workspaces.
    function shownWs(s) {
        var num = deskNum(workspace.currentDesktopForScreen(s));
        if (num < 1 || num > NAMES.length) return null;
        return wsModel(shownOn(s));
    }
    // Where the focus goes on a workspace shown anew: its fullscreen window, or its focus.
    function focusOf(ws) {
        return model.fullscreenOn(ws) || model.descendFocused(ws);
    }

    function invoke(action) {
        callDBus(
            "org.kde.kglobalaccel",
            "/component/kwin",
            "org.kde.kglobalaccel.Component",
            "invokeShortcut",
            action
        );
    }

    // ---- scheduling ------------------------------------------------------------------------

    // A one-off timer, kept in `timers` until it fires: a QTimer held only by a local could be
    // collected first.
    var timers = {},
        timerSeq = 0;
    function later(ms, fn) {
        var n = ++timerSeq,
            tm = new QTimer();
        timers[n] = tm;
        tm.singleShot = true;
        tm.interval = ms;
        tm.timeout.connect(
            guard("later", function () {
                delete timers[n];
                fn();
            })
        );
        tm.start();
    }
    function kick() {
        if (!timer) {
            timer = new QTimer();
            timer.singleShot = true;
            timer.interval = 0;
            timer.timeout.connect(guard("flush", flush));
        }
        if (!timer.active) timer.start();
    }
    function schedule(ws) {
        if (!ws || ws.internal) return; // __i3_scratch: never shown, nothing to place
        dirty[ws.num] = true;
        kick();
    }
    function scheduleAll() {
        for (var n in model.workspaces) schedule(model.workspaces[n]);
    }

    function flush() {
        if (rebuilding) return; // the model is being rebuilt (desktopListChanged)
        opening = {};
        var nums = Object.keys(dirty),
            ok = true;
        dirty = {};
        // Each workspace on its own: one that fails can't stop the others.
        nums.forEach(function (n) {
            try {
                reconcile(model.workspaces[n]);
            } catch (e) {
                ok = false;
                log(
                    "ERROR in reconcile " +
                        n +
                        ": " +
                        e +
                        (e.stack ? " " + e.stack : "")
                );
            }
        });
        if (ok) failures = 0;
        else retrySoon();
        // Focus last, once windows are where they belong: a pointer warped earlier would land
        // on the old place.
        if (focusPending) {
            var fp = focusPending;
            focusPending = null;
            applyFocus(fp.byKey, fp.checked);
        }
        passWs = null;
        try {
            tellRings();
        } catch (e) {
            log("ERROR in tellRings: " + e + (e.stack ? " " + e.stack : ""));
        }
        try {
            tellBars();
        } catch (e) {
            log("ERROR in tellBars: " + e + (e.stack ? " " + e.stack : ""));
        }
        try {
            tellDragState();
        } catch (e) {
            log(
                "ERROR in tellDragState: " + e + (e.stack ? " " + e.stack : "")
            );
        }
        showHeld();
        syncShown();
    }
    // byKey: a key or an outside desktop switch asked for this pass (i3's callers of x_set_warp_to):
    // it takes the focus from an open window kwin-i3 doesn't manage and may warp the pointer; a
    // passive pass (a close, a reload, a monitor change, the pointer's crossing) does neither.
    function wantFocus(byKey) {
        if (!focusPending) focusPending = { byKey: !!byKey };
        else if (byKey) focusPending.byKey = true;
        kick();
    }

    // ---- projection: model -> the shape KWin's tiles can hold --------------------------------
    // KWin collapses one-child layouts and cannot nest a layout in one of the same direction
    // (split() then adds a sibling). So: drop one-child splits, merge same-direction nesting into
    // the parent with shares multiplied through, skip minimized windows. Geometry is unchanged.

    // In the layout: not minimized, and not a fullscreen window that is out of the tiles. KWin
    // refuses to tile a fullscreen window (Tile::manage: not resizable). One dragged to the
    // other monitor arrives without a tile (fuzzer I9); one that had a tile loses it when the
    // tiles are rebuilt for a newcomer, and the refusal then floated it, monitor-sized, over
    // everything opened after (a capture).
    // Both stay in the tree and join the layout when fullscreen ends. w.tile is KWin's
    // *requested* tile (window.h: READ requestedTile), cleared by the unmanage itself, not on
    // the client's acknowledgement, so it is safe to decide from (probed with a stopped client).
    // A fullscreen window still in its tile stays there: KWin puts it back when fullscreen ends.
    // So does one whose fullscreen request is pending (pendingFs, below): KWin refuses its tile.
    function visibleLeaf(c) {
        var w = wins[c.win];
        return (
            w &&
            !w.minimized &&
            !((w.fullScreen || pendingOut(c.win, w)) && !w.tile)
        );
    }

    // A tabbed or stacked group (i3's render_con_tabbed, render_con_stacked): every child gets the
    // group's whole rect less the bar, the focused one on top. Here: a vertical pair, the bar's
    // empty tile over the shown child's tiles. The other children's windows go into the tile of
    // the shown child's focused window (`extra`), behind it, so they keep a tile at the group's
    // place. The bar (rows of BAR_ROW px: one for tabbed, one per child for stacked) is shown, as
    // i3 in its pixel look, only for more than one child; a group of one is its child alone.
    // { bar, rows, members } is the bar's kid: its px come out of the `members` kids after it,
    // which keeps them right when the pair merges into a vertical parent (setSizes).
    // The effect's (Stats `barRow`): Plasma's Window title font's height + 4, + 1 when odd, i3's
    // render_deco_height (render.c:27-33). 24 until it answers, and without it. A change waits out
    // a drag, whose drop geometry reads it live (rowWaiting), then every workspace is laid again.
    var BAR_ROW = 24,
        rowWaiting = null;
    function takeBarRow(row) {
        if (!(row > 0)) return;
        if (row === BAR_ROW) {
            rowWaiting = null; // a change undone within a drag
            return;
        }
        if (drag) {
            rowWaiting = row;
            return;
        }
        log("BAR row " + BAR_ROW + " -> " + row + " (the window title font)");
        BAR_ROW = row;
        rowWaiting = null;
        scheduleAll();
    }
    // A con right under a group's bar: climbing, every split's first shown child in a vertical
    // one, any in a horizontal one, up to a group showing more than one child (a group of one
    // has no bar: its child alone).
    function underBar(c) {
        for (
            var k = c, p = c.parent;
            p && p.type !== "ws" && p.type !== "floating";
            k = p, p = p.parent
        ) {
            var shown = p.nodes.filter(function (n) {
                return project(n);
            });
            if (p.layout === "tabbed" || p.layout === "stacked") {
                if (shown.length > 1) return true;
                continue;
            }
            if (Tree.orient(p) === "v" && shown[0] !== k) return false;
        }
        return false;
    }
    // Whether a window's ring is the top of `c` at its left (or right) edge, no further bar
    // between: down a vertical split's first shown child, a horizontal one's first (last), a
    // group of one's child; a group showing more than one has its own bar there.
    function ringOnTop(c, right) {
        while (c.win === null) {
            var shown = c.nodes.filter(function (n) {
                return project(n);
            });
            if (!shown.length) return false;
            if (
                (c.layout === "tabbed" || c.layout === "stacked") &&
                shown.length > 1
            )
                return false;
            if (c.layout === "tabbed" || c.layout === "stacked") {
                var f = null;
                for (var i = 0; i < c.focus.length && !f; i++)
                    if (shown.indexOf(c.focus[i]) >= 0) f = c.focus[i];
                c = f || shown[0];
            } else
                c =
                    Tree.orient(c) === "h" && right
                        ? shown[shown.length - 1]
                        : shown[0];
        }
        return true;
    }
    function projectGroup(con, holes) {
        var projected = [],
            byNode = [];
        con.nodes.forEach(function (child) {
            var p = project(child, holes);
            if (p) {
                projected.push(child);
                byNode.push(p);
            }
        });
        if (!projected.length) return null;
        var shown = null;
        for (var i = 0; i < con.focus.length && !shown; i++)
            if (projected.indexOf(con.focus[i]) >= 0) shown = con.focus[i];
        var sp = byNode[projected.indexOf(shown)];
        if (projected.length === 1) return sp;
        var hidden = [],
            anchor = leafOf(sp, shownWindow(shown).win) || leafOf(sp, null),
            order = [];
        if (!anchor) return holes ? projectGroup(con, false) : null; // the shown tab is a hole: no window to hold the others
        projected.forEach(function (child, k) {
            if (child === shown) {
                order.push(anchor.win);
                return;
            }
            var ws = windowsOf(byNode[k]);
            hidden = hidden.concat(ws);
            order = order.concat(ws);
        });
        anchor.extra = (anchor.extra || []).concat(hidden);
        // The tile lists them in the tabs' order, so a reload reads the order back (specOf).
        anchor.order = anchor.order ? anchor.order.concat(hidden) : order;
        var members = sp.dir === "v" ? sp.kids : [{ p: sp, share: 1 }];
        var bar = {
            bar: con,
            rows: con.layout === "stacked" ? projected.length : 1,
            members: members.length,
        };
        return { dir: "v", kids: [{ p: bar, share: 0 }].concat(members) };
    }
    // The window a container shows: down its focus stacks to a window, past the tree's focus (the
    // tree's descendFocused stops there, and with a container focused by focus parent a group's
    // bar lost its window), skipping what isn't placed (minimized, out of the tiles).
    function shownWindow(c) {
        while (c.nodes.length) {
            var next = null;
            for (var i = 0; i < c.focus.length && !next; i++)
                if (project(c.focus[i])) next = c.focus[i];
            if (!next) break;
            c = next;
        }
        return c;
    }
    // Every window a projection places, extras included.
    function windowsOf(p) {
        if (p.bar || p.hole !== undefined) return [];
        if (p.win !== undefined) return [p.win].concat(p.extra || []);
        return [].concat.apply(
            [],
            p.kids.map(function (k) {
                return windowsOf(k.p);
            })
        );
    }
    // The window leaf of a projection holding `win` (null: the first one).
    function leafOf(p, win) {
        if (p.bar || p.hole !== undefined) return null;
        if (p.win !== undefined)
            return win === null || p.win === win ? p : null;
        for (var i = 0; i < p.kids.length; i++) {
            var l = leafOf(p.kids[i].p, win);
            if (l) return l;
        }
        return null;
    }

    // -> null | { win, extra } | { hole } | { dir: "h"|"v", kids: [{ p, share }] } (a kid's p may
    // be a bar or a hole).
    // holes (the tiles' projection only): a fullscreen window out of KWin's tiles keeps its place
    // as an empty tile, { hole: win }, as i3 renders a fullscreen con alone and leaves its
    // siblings' rects (render.c:127-144): the neighbours keep their sizes behind it, and it comes
    // back to them when fullscreen ends. A projection of holes alone is a hole; the workspace's is
    // then none (projectTiles).
    function project(con, holes) {
        if (con.win !== null && con.type !== "ws") {
            if (visibleLeaf(con)) return { win: con.win };
            var w = wins[con.win];
            return holes && w && !w.minimized ? { hole: con.win } : null;
        }
        if (con.layout === "tabbed" || con.layout === "stacked")
            return projectGroup(con, holes);
        var kids = [];
        var total = 0;
        con.nodes.forEach(function (child) {
            var p = project(child, holes);
            if (!p) return;
            kids.push({ p: p, share: child.percent });
            total += child.percent;
        });
        if (!kids.length) return null;
        if (kids.length === 1) return kids[0].p;
        if (
            kids.every(function (k) {
                return k.p.hole !== undefined;
            })
        )
            return kids[0].p;
        var out = { dir: con.layout, kids: [] };
        kids.forEach(function (k) {
            var share = total > 0 ? k.share / total : 1 / kids.length;
            if (k.p.dir === con.layout) {
                // a bar's kids too: its px still come from its members
                k.p.kids.forEach(function (g) {
                    out.kids.push({ p: g.p, share: share * g.share });
                });
            } else {
                out.kids.push({ p: k.p, share: share });
            }
        });
        return out;
    }

    function projectTiles(ws) {
        var p = project(ws, true);
        return p && p.hole !== undefined ? null : p;
    }

    // "H[a V[b c]]" over window ids, without sizes: equal shapes need only a resize.
    function shapeOfProjection(p) {
        if (!p) return "";
        if (p.bar || p.hole !== undefined) return "b"; // an empty leaf tile, as shapeOfTile reads it
        if (p.win !== undefined)
            return (
                "w:" +
                [p.win]
                    .concat(p.extra || [])
                    .map(String)
                    .sort()
                    .join("+")
            );
        return (
            p.dir +
            "[" +
            p.kids
                .map(function (k) {
                    return shapeOfProjection(k.p);
                })
                .join(" ") +
            "]"
        );
    }
    function shapeOfTile(t) {
        if (!t.tiles.length)
            return t.windows.length
                ? "w:" + t.windows.map(id).map(String).sort().join("+")
                : t.parent
                  ? "b"
                  : "";
        return (
            (t.layoutDirection === 2 ? "v" : "h") +
            "[" +
            t.tiles.map(shapeOfTile).join(" ") +
            "]"
        );
    }

    // ---- reconcile: make one workspace's tiles match the model -------------------------------

    var refused = false; // set when KWin refused a manage() during this reconcile
    // This reconcile's group tiles (placeWindows): bars (empty on purpose), leaves holding the
    // tabs behind the shown one, and each shown tab with the windows it must be above.
    var barTiles = [],
        multiTiles = [],
        shownTabs = [],
        groupBars = [];
    var barsOf = {}; // workspace number -> its groups' bars as last placed ({ con, tile })
    var barTold = {}; // bar key (the window's id, "id#1" for its next) -> the bar the effect was told to draw with it (SetBar)
    var barGroups = {}; // the same ids -> the group the bar is of, for the helper's tab events
    var barsHelperTold = null; // the helper's SetBars spec last sent (null: never)
    var floatPlace = {}; // window id -> where it was tiled, while a move that floated it lasts (§9 G5)
    var tabDrag = null; // { key, con } of a tab just clicked (a window or a container): a drag from that press takes it whole

    // Returns KWin's answer: manage() refuses a window that isn't resizeable or isn't on the
    // tile's desktop. A refused window floats instead of leaving a hole.
    function manageInto(tile, w) {
        expected[id(w)] = tile;
        log("TILE " + shortCaption(w) + " -> " + rectLog(windowRect(tile)));
        tiledBorder(w); // before the tile asks for its size
        if (tile.manage(w)) return true;
        giveBorder(w);
        expected[id(w)] = null;
        refused = true;
        // A fullscreen window stays in the tree, as in i3: out of the tiles (the next pass
        // leaves it out, see visibleLeaf), back in when fullscreen ends. Whatever the refusal
        // (not resizable, or not on the tile's desktop while fullscreen), the same.
        if (w.fullScreen) {
            log("FULLSCREEN " + w.caption + ": out of the tiles until it ends");
            return false;
        }
        // A fullscreen request pending (Rules.pendingFullscreen; KWin makes one at every output
        // change): as i3's con, it stays tiling in the tree, out of the tiles until the request
        // lands or ends. KWin refuses before letting go of any tile the window was in, so off it.
        if (Rules.pendingFullscreen(w)) {
            var key = id(w);
            if (pendingFs[key] === undefined) {
                pendingFs[key] = 0;
                log(
                    "FULLSCREEN " +
                        w.caption +
                        ": requested, out of the tiles until it lands"
                );
            }
            if (w.tile) unmanageFrom(w.tile, w);
            checkPending();
            return false;
        }
        floatWindow(w, "KWin refused to tile it");
        return false;
    }

    // Windows out of the tiles for a pending fullscreen request: window id -> when it was first
    // seen pending on a shown workspace (0: not yet; a hidden window never acknowledges, V14). A
    // request can end with no signal (cancelled before the client's ack: updateFullScreenMode
    // sees no change) and `resizeable` has none, so the marks are looked at again every 150 ms
    // while one is on a shown workspace, and at every pass. Still pending after 3 s on a shown
    // workspace (a client that never answers; a KWin rule forcing the size reads the same):
    // floated, as a refused window is. A gap of over a minute between looks (a suspend) starts
    // the 3 s again.
    var pendingLook = 0,
        pendingFsTimer = false;
    function pendingOut(key, w) {
        return pendingFs[key] !== undefined && Rules.pendingFullscreen(w);
    }
    function checkPending() {
        var now = Date.now(),
            again = false,
            slept = pendingLook && now - pendingLook > 60000;
        pendingLook = now;
        Object.keys(pendingFs).forEach(function (key) {
            var w = wins[key],
                con = model.byWin[key],
                ws = con && Tree.wsOf(con);
            if (!w || !con || floats(con) || !Rules.pendingFullscreen(w)) {
                delete pendingFs[key];
                if (w && con)
                    log(
                        "FULLSCREEN " +
                            shortCaption(w) +
                            ": the request ended, back in the tiles"
                    );
                schedule(ws);
                return;
            }
            if (
                outputOf(ws) &&
                workspace.currentDesktopForScreen(outputOf(ws)) !==
                    deskOf(ws.num)
            ) {
                pendingFs[key] = 0;
                return;
            }
            if (!pendingFs[key] || slept) pendingFs[key] = now;
            if (now - pendingFs[key] >= 3000) {
                delete pendingFs[key];
                floatWindow(w, "its fullscreen request never landed");
                schedule(ws);
                return;
            }
            again = true;
        });
        if (again && !pendingFsTimer) {
            pendingFsTimer = true;
            later(150, function () {
                pendingFsTimer = false;
                checkPending();
            });
        }
    }
    // KWin's unmanage gives a window back its size from before it was tiled, fullscreen or not:
    // a fullscreen window dragged to the other monitor went back, small, to the old one when its
    // old workspace let go of it (fuzzer I9). A fullscreen window keeps its geometry. So does a
    // hidden one (its desktop not shown on its monitor): a hidden window never acknowledges a new
    // size, and KWin applies no geometry to it until it does, so it froze at that old size, out
    // of sight, through every later move (fuzzer I2, a monitor unplugged and back).
    // So does one on its way to another workspace (the model has it there, KWin not yet): it
    // waited there at its size from before it was tiled, and showed as that small box for a
    // moment when its workspace was next shown (A capture). Putting the frame
    // back works within the call: KWin sends the configure from a timer, with the size pending then.
    function unmanageFrom(tile, w) {
        expected[id(w)] = null;
        var hidden =
            w.output &&
            w.desktops.indexOf(workspace.currentDesktopForScreen(w.output)) < 0;
        // A copy: w.frameGeometry is a live reference, and an X11 window's unmanage moves it at
        // once, so a held reference read the restored rect and wrote that back.
        var f = w.frameGeometry;
        var g =
            w.fullScreen ||
            pendingFs[id(w)] !== undefined ||
            hidden ||
            leaving(w)
                ? { x: f.x, y: f.y, width: f.width, height: f.height }
                : null;
        tile.unmanage(w);
        if (g) w.frameGeometry = g;
    }
    function leaving(w) {
        var con = model.byWin[id(w)],
            ws = con && Tree.wsOf(con);
        return !!ws && w.desktops.indexOf(deskOf(ws.num)) < 0;
    }

    // Off whatever tile has it. On a hidden desktop KWin lists a window in a tile without placing
    // it, so w.tile is null there; by w.tile alone the window stayed listed and the next manage()
    // was a no-op (fuzzer I1: a window with a modal dialog, moved to a hidden workspace, is
    // dropped and adopted again). So also the tile we put it in, if that still lists it.
    function untile(w) {
        var t = w.tile;
        if (!t) {
            t = expected[id(w)];
            try {
                if (t && t.windows.indexOf(w) < 0) t = null;
            } catch (e) {
                t = null;
            } // a removed tile
        }
        if (t) unmanageFrom(t, w);
        else expected[id(w)] = null;
    }

    function tiledWindowsOf(t, out) {
        t.windows.forEach(function (w) {
            out.push(w);
        });
        t.tiles.forEach(function (c) {
            tiledWindowsOf(c, out);
        });
        return out;
    }

    // ---- gaps ------------------------------------------------------
    // i3's gaps (render.c): inner between windows, inner + outer at the screen's edge. KWin gives
    // a tile's window P/2 towards a neighbour and P at the screen's edge, judged by the tile's
    // relative edge being exactly 0 or 1 (tile.cpp windowGeometry): with padding = inner on
    // every tile and the root inset by outer + inner/2, no edge is 0 or 1, so between = inner and
    // edge = outer + inner. All relative to the maximize area, absoluteGeometry's basis.
    // The inner gap is even (the pickers step by 2; an odd one from kwinrc counts as the even one
    // below): KWin rounds tile edges to whole pixels (absoluteGeometry) and takes half the padding
    // a side, so an odd padding put every window half a pixel off, its text shifting when
    // anything redrew it.
    // Per workspace (§11 N2, §7 L6): i3's gaps.c calculate_effective_gaps.
    // The outer gap per side (gapsTop … gapsLeft, else gapsOuter); a workspace's own lines
    // (workspaceGaps) replace the global values, as i3's gaps_for_workspace (gaps.c:124-160).
    // A negative outer gap takes from the edge, as i3's, but only down to half the inner gap: KWin
    // gives a tile at least half its padding against the screen (tile.cpp windowGeometry) and its
    // root can't leave the output, where i3 goes to 0 and past. Below that it is held there, and
    // logged once. Then smart_gaps: `on` drops every gap on a
    // workspace with one visible tiling window, `inverse_outer` keeps the outer ones only there.
    // hide_edge_borders `smart` (and `smart_no_gaps` with no outer gap) takes a lone window's ring
    // and its room away. "One visible tiling window" is i3's con_num_visible_children <= 1: the
    // projection is a single leaf (or nothing). Computed once per pass (reconcileNow caches it:
    // a pass asks many times, and names the workspace it is on, passWs, for them); without a
    // workspace, the global values.
    function gaps(ws) {
        ws = ws || passWs;
        if (ws && gapCache[ws.num]) return gapCache[ws.num];
        return computeGaps(ws, ws ? project(ws) : undefined);
    }
    var gapFloorLogged = {}; // each held case once (a pass computes every workspace in turn)
    function computeGaps(ws, p) {
        var i = Settings.get("gapsInner"),
            o = Settings.get("gapsOuter"),
            fw = Settings.get("frameWidth");
        var side = {
            top: Settings.get("gapsTop"),
            right: Settings.get("gapsRight"),
            bottom: Settings.get("gapsBottom"),
            left: Settings.get("gapsLeft"),
        };
        var own = (ws && Settings.get("workspaceGaps")[ws.num]) || {};
        if (own.inner !== undefined) i = own.inner;
        i = Math.max(0, i);
        i -= i % 2;
        var inset = {},
            held = [];
        Object.keys(side).forEach(function (s) {
            var v = own[s] !== undefined ? own[s] : side[s] < 0 ? o : side[s];
            if (v < -i / 2) held.push(s + " " + v);
            inset[s] = Math.max(-i / 2, v);
        });
        var floorKey = held.length
            ? (ws ? ws.num : "") + ": " + held.join(", ")
            : "";
        if (floorKey && !gapFloorLogged[floorKey]) {
            gapFloorLogged[floorKey] = true;
            log(
                "WARN gaps: an edge goes no thinner than half the inner gap (KWin's tile padding), held at -" +
                    i / 2 +
                    ": " +
                    (ws ? "workspace " + floorKey : floorKey.slice(2))
            );
        }
        // i3's one visible child: smart_gaps also counts a workspace whose one child is a tabbed
        // or stacked container (gaps.c:22-26); hide_edge_borders smart only the visible windows
        // (con.c:1827-1828), so a lone group of one shown window counts as one for both.
        var visible = ws && p ? Tree.numVisibleChildren(ws) : 2;
        var one =
            visible <= 1 ||
            !!(
                ws &&
                p &&
                ws.nodes.length === 1 &&
                (ws.nodes[0].layout === "tabbed" ||
                    ws.nodes[0].layout === "stacked")
            );
        var smart = Settings.get("smartGaps"),
            hide = Settings.get("hideEdgeBorders");
        if (
            ws &&
            ((smart === "on" && one) || (smart === "inverse_outer" && !one))
        )
            inset = { top: 0, right: 0, bottom: 0, left: 0 };
        if (ws && smart === "on" && one) i = 0;
        var outerGap =
            inset.top > 0 ||
            inset.right > 0 ||
            inset.bottom > 0 ||
            inset.left > 0;
        var ring =
            tiledRing() &&
            !(
                ws &&
                visible <= 1 &&
                (hide === "smart" || (hide === "smart_no_gaps" && !outerGap))
            );
        Object.keys(inset).forEach(function (s) {
            inset[s] += i / 2;
        });
        // The frame's room: twice its width, so KWin's half padding leaves it on each side. With
        // title bars, the decoration's outline instead: Breeze (Plasma's default) draws 1 px
        // outside the frame geometry, which ate a pixel of every gap on each side. As i3, whose borders are inside the window's rect, the wallpaper
        // between two windows is then the gap itself in either look. KWin tells a script no
        // theme's outline, so 1 px; and only with a gap to keep (with none, i3's borders touch).
        var room = ring ? fw : !tiledBorderless() && i > 0 ? 1 : 0;
        return {
            inner: i + 2 * room,
            gap: i,
            inset: inset,
            ring: ring,
            one: one,
        };
    }
    function areaOf(screen, ws) {
        return workspace.clientArea(KWin.MaximizeArea, screen, deskOf(ws.num));
    }
    function rootRect(area, ws) {
        var g = gaps(ws),
            e = g.inset;
        // KWin gives a tile side exactly at the screen's edge the full padding, two frames
        // (Tile::windowGeometry): a hair's inset (0.003 px on 2560) on a side with no gap makes
        // every side half. Only where there is padding to halve. Its edges on the grid (grid()),
        // a hair at least one step of it.
        var hair = g.inner ? HAIR * Math.max(area.width, area.height) : 0;
        var l = e.left || hair,
            t = e.top || hair,
            r = e.right || hair,
            b = e.bottom || hair;
        function lo(v, n) {
            return v ? Math.max(1 / GRID, grid(v / n)) : 0;
        }
        var x = lo(l, area.width),
            y = lo(t, area.height);
        var x1 = 1 - lo(r, area.width),
            y1 = 1 - lo(b, area.height);
        return { x: x, y: y, width: x1 - x, height: y1 - y };
    }
    // Every tile edge kwin-i3 writes is a multiple of 2^-20. KWin keeps a tile's four edges
    // (RectF), but a script reads and writes x and width: right = x + width is computed again, and
    // for edges off the grid it came out an ulp away from the edge it was meant to keep (for about
    // one split position in seven). KWin compares that edge exactly, and an outer edge that
    // "changed" is pinned to the screen's border (CustomTile::setRelativeGeometry): the window
    // got the full padding there, 1 px short, on some passes and not others, and every window of
    // the workspace shifted by a pixel at a split or a layout change. On the grid every sum and
    // difference of edges is exact, so an edge read back is the edge written. A step is 0.002 px
    // on a 2560 px screen, far inside KWin's rounding to whole pixels (absoluteGeometry).
    function grid(v) {
        return Math.round(v * GRID) / GRID;
    }
    function exactRect(g, r) {
        return (
            g.x === r.x &&
            g.y === r.y &&
            g.x + g.width === r.x + r.width &&
            g.y + g.height === r.y + r.height
        );
    }
    // For root tiles only (the hair's tolerance would be wrong for any other tile).
    function sameRect(g, r) {
        // The hair is far below the tolerance for float noise: told apart on its own, per edge (a
        // side may be the only one with no gap, so each edge is judged alone).
        function hairish(v) {
            return (v > 0 && v < 1e-4) || (v > 1 - 1e-4 && v < 1);
        }
        function near(a, b) {
            return Math.abs(a - b) <= (hairish(a) || hairish(b) ? 1e-9 : 1e-4);
        }
        return (
            near(g.x, r.x) &&
            near(g.y, r.y) &&
            near(g.x + g.width, r.x + r.width) &&
            near(g.y + g.height, r.y + r.height)
        );
    }
    // Every layout's children on its outer edges and spanning its cross axis. With gaps no edge
    // is at the screen's border, so KWin lets a window's outer side be dragged
    // (Tile::supportsResizeGravity), and pins that edge to the border (CustomTile::
    // setRelativeGeometry), where no later write can move it off: only a rebuild mends it.
    // Exactly: on the grid (grid()) an intact edge reads back as written, and a rebuild no longer
    // pins it again, so a pinned side is not intact.
    function edgesIntact(t) {
        if (!t.tiles.length) return true;
        var g = t.relativeGeometry,
            h = t.layoutDirection !== 2,
            n = t.tiles.length;
        var f = t.tiles[0].relativeGeometry,
            l = t.tiles[n - 1].relativeGeometry;
        var eq = function (a, b) {
            return a === b;
        };
        if (
            h
                ? !eq(f.x, g.x) || !eq(l.x + l.width, g.x + g.width)
                : !eq(f.y, g.y) || !eq(l.y + l.height, g.y + g.height)
        )
            return false;
        return t.tiles.every(function (c) {
            var r = c.relativeGeometry;
            return (
                (h
                    ? eq(r.y, g.y) && eq(r.y + r.height, g.y + g.height)
                    : eq(r.x, g.x) && eq(r.x + r.width, g.x + g.width)) &&
                edgesIntact(c)
            );
        });
    }

    // Where a tile's window goes: as KWin's Tile::windowGeometry (which scripts can't read), the
    // tile less P/2 on a side inside the screen, P on a side at its edge; but a side is at the
    // edge only where the root is too. KWin pins a tile's side to the border when a rebuild's
    // float noise "changes" it (CustomTile::setRelativeGeometry compares exactly), so under a
    // root inset by the hair a pinned side got P, a 1 px line with no frame (fuzzer I11).
    function rootOf(t) {
        while (t.parent) t = t.parent;
        return t;
    }
    // A side pinned to the border under an inset root is measured from the root's edge, so the
    // window stands where it would unpinned, its gap kept (edgesIntact).
    function windowRect(t) {
        var a = t.absoluteGeometry,
            r = t.relativeGeometry,
            p = t.padding;
        if (!p) return a;
        var root = rootOf(t),
            g = root.relativeGeometry,
            ra = root.absoluteGeometry;
        var x0 = r.x <= 0 && g.x > 0 ? ra.x : a.x,
            y0 = r.y <= 0 && g.y > 0 ? ra.y : a.y;
        var x1 =
            r.x + r.width >= 1 && g.x + g.width < 1
                ? ra.x + ra.width
                : a.x + a.width;
        var y1 =
            r.y + r.height >= 1 && g.y + g.height < 1
                ? ra.y + ra.height
                : a.y + a.height;
        var l = r.x > 0 || g.x > 0 ? p / 2 : p,
            tp = r.y > 0 || g.y > 0 ? p / 2 : p;
        var rt = r.x + r.width < 1 || g.x + g.width < 1 ? p / 2 : p;
        var b = r.y + r.height < 1 || g.y + g.height < 1 ? p / 2 : p;
        return {
            x: x0 + l,
            y: y0 + tp,
            width: x1 - x0 - l - rt,
            height: y1 - y0 - tp - b,
        };
    }
    // A side KWin pinned to the border under an inset root: KWin puts the window P/2 short there
    // at every change of the tile, so it is put back even inside fits()'s 1 px: in the pass, and
    // when the frame changes (refitOnFrameChange), as KWin's request lands after the pass and
    // asking in the pass for the size the client has sends nothing (moveResizeInternal).
    function pinned(t) {
        var r = t.relativeGeometry,
            g = rootOf(t).relativeGeometry;
        return (
            (r.x <= 0 && g.x > 0) ||
            (r.y <= 0 && g.y > 0) ||
            (r.x + r.width >= 1 && g.x + g.width < 1) ||
            (r.y + r.height >= 1 && g.y + g.height < 1)
        );
    }

    // Padding = the inner gap, and minimum sizes that are the windows' own (plus the gap). KWin
    // gives every tile a minimum of 15% of the screen (tile.h m_minimumSize = 0.15 x 0.15,
    // inherited by children), which would stop i3 sizes below 384 px on a 2560 px monitor.
    // Splits get no minimum; a window's tile gets the window's minimum size, relative to the area.
    // noMin: minimums cleared, for while setSizes moves edges one by one: a tile minimum blocks
    // KWin's in-between steps and the sizes never settle (seen live: 280|680|500 asked
    // 280|500|500, the last window off the screen).
    function prepareTiles(t, area, noMin) {
        var inner = gaps().inner;
        if (t.padding !== inner) t.padding = inner;
        var min = { width: 0, height: 0 };
        if (!noMin && !t.tiles.length && t.windows.length === 1) {
            var fm = frameMin(t.windows[0]);
            min = {
                width: (fm.w + inner) / area.width,
                height: (fm.h + inner) / area.height,
            };
        }
        var cur = t.minimumSize;
        if (
            Math.abs(cur.width - min.width) > 1e-6 ||
            Math.abs(cur.height - min.height) > 1e-6
        )
            t.minimumSize = min;
        t.tiles.forEach(function (c) {
            prepareTiles(c, area, noMin);
        });
    }

    // Setting one tile's relativeGeometry moves its neighbours' shared edges, so a single pass
    // in order can leave a stale edge behind (seen live: four columns, the third left at
    // 0.567 wide over the fourth). Passes repeat until every tile is where it should be.
    function setSizesStable(root, p, area) {
        snapW = area.width;
        snapH = area.height;
        // From KWin's own root rect (the gaps' inset), so the border edges written below are
        // exactly KWin's: CustomTile::setRelativeGeometry forces a changed edge with no tile
        // beyond it to the screen's border (0 or 1), and it compares exactly.
        var g = root.relativeGeometry,
            r = { x: g.x, y: g.y, width: g.width, height: g.height };
        for (var pass = 0; pass < 4; pass++) {
            moved = [];
            if (!setSizes(root, p, r)) return;
        }
        // Which tiles were still moving on the last pass, and what KWin kept of what was asked:
        // the cause, the next time it happens (A capture; not reproduced in the test KWin).
        log("WARN sizes did not settle after 4 passes: " + moved.join("; "));
    }

    function tileNames(t) {
        if (!t.tiles.length)
            return t.windows.map(shortCaption).join("+") || "empty";
        return (
            (t.layoutDirection === 2 ? "V[" : "H[") +
            t.tiles.map(tileNames).join(" ") +
            "]"
        );
    }
    function relLog(r) {
        return [r.x, r.y, r.width, r.height]
            .map(function (v) {
                return v.toFixed(5);
            })
            .join(",");
    }

    // A window's minimum as a frame: apps report it for their content, and the frame adds the
    // decoration, when it has one (Breeze's title bar and borders). KeePassXC, minimum 800, needs an 802 px tile
    // or KWin leaves it where it was. The headless tests run Breeze (a 28 px title
    // bar, 150 px enforced minimum) unless a scenario selects the frame (tools/testkwin.sh).
    function frameMin(w) {
        // Its border taken: no decoration, even while the client hasn't answered yet.
        if (tookBorder[id(w)])
            return { w: w.minSize.width, h: w.minSize.height };
        var m = w.minSize,
            f = w.frameGeometry,
            c = w.clientGeometry;
        var bw = c ? Math.max(0, f.width - c.width) : 0,
            bh = c ? Math.max(0, f.height - c.height) : 0;
        return { w: m.width + bw, h: m.height + bh };
    }

    // The smallest a projected subtree can be, in pixels: windows' minimum sizes (each with the
    // inner gap, half on each side) added up along a split and the largest across it.
    function minOf(p) {
        if (p.bar) return { w: 0, h: p.rows * BAR_ROW };
        if (p.hole !== undefined) return { w: 0, h: 0 };
        if (p.win !== undefined) {
            var i = gaps().inner,
                m = { w: 0, h: 0 };
            [p.win].concat(p.extra || []).forEach(function (k) {
                // the tabs behind fit too
                var fm = frameMin(wins[k]);
                m.w = Math.max(m.w, fm.w + i);
                m.h = Math.max(m.h, fm.h + i);
            });
            return m;
        }
        var r = { w: 0, h: 0 };
        p.kids.forEach(function (k) {
            var m = minOf(k.p);
            if (p.dir === "h") {
                r.w += m.w;
                r.h = Math.max(r.h, m.h);
            } else {
                r.h += m.h;
                r.w = Math.max(r.w, m.w);
            }
        });
        return r;
    }

    // i3's shares, but no child below its minimum: the shortfall comes from children with room
    // to spare, in proportion to that room. Display only: the model keeps i3's shares. (Seen
    // live: KeePassXC, minimum 800 px, got a 640 px quarter and hung 162 px onto
    // the other monitor. Minimums that can't fit at all are floatWhatCannotFit's job.)
    function fitMinimums(want, mins, total) {
        var sumMin = mins.reduce(function (a, b) {
            return a + b;
        }, 0);
        // Half a pixel's slack: minimums that fill the space exactly (a split made just wide enough
        // for them) came to 834 against a total of 833.99999 and gave up (the fuzzer).
        if (sumMin > total + 0.5) return want;
        var out = want.slice(),
            locked = out.map(function () {
                return false;
            });
        for (var round = 0; round < out.length; round++) {
            var deficit = 0;
            out.forEach(function (v, i) {
                if (!locked[i] && v < mins[i]) {
                    deficit += mins[i] - v;
                    out[i] = mins[i];
                    locked[i] = true;
                }
            });
            if (deficit <= 0) break;
            var slack = 0;
            out.forEach(function (v, i) {
                if (!locked[i]) slack += v - mins[i];
            });
            if (slack <= 0) break;
            out.forEach(function (v, i) {
                if (!locked[i]) out[i] = v - (deficit * (v - mins[i])) / slack;
            });
        }
        return out;
    }

    // Every tile edge on a whole pixel of the screen, so neighbours share an exact edge: KWin
    // rounds a window's position and width separately, and thirds of 2560 px (853.33) left a
    // 1 px hole the wallpaper showed through (seen live).
    function snap(v, n) {
        return Math.round(v * n) / n;
    }

    // Returns true if anything had to change.
    function setSizes(tile, p, rect) {
        if (p.win !== undefined || p.bar || p.hole !== undefined) return false;
        var changed = false,
            h = p.dir === "h",
            n = h ? snapW : snapH;
        var start = h ? rect.x : rect.y,
            size = h ? rect.width : rect.height,
            pos = start;
        var want = p.kids.map(function (k) {
            return k.share * size * n;
        });
        // A bar takes its rows' px out of its group's members, whatever the shares merged into.
        p.kids.forEach(function (k, i) {
            if (!k.p.bar) return;
            var bar = k.p.rows * BAR_ROW,
                total = 0,
                j;
            for (j = i + 1; j <= i + k.p.members; j++) total += want[j];
            var scale = total > bar ? (total - bar) / total : 0;
            for (j = i + 1; j <= i + k.p.members; j++) want[j] *= scale;
            want[i] = Math.min(bar, total);
        });
        var px = fitMinimums(
            want,
            p.kids.map(function (k) {
                var m = minOf(k.p);
                return h ? m.w : m.h;
            }),
            size * n
        );
        for (var i = 0; i < p.kids.length; i++) {
            var k = p.kids[i],
                child = tile.tiles[i];
            // The outer edges exactly as the parent has them (see setSizesStable), the inner
            // ones on whole pixels.
            var a = i === 0 ? start : grid(snap(pos, n));
            pos += px[i] / n;
            var b = i === p.kids.length - 1 ? start + size : grid(snap(pos, n));
            var r = h
                ? { x: a, y: rect.y, width: b - a, height: rect.height }
                : { x: rect.x, y: a, width: rect.width, height: b - a };
            // By edges, exactly: on the grid a tile in place reads back as written, and one off it
            // (a drag's edge, a split's halves) is put on it.
            var off = !exactRect(child.relativeGeometry, r);
            if (off) {
                child.relativeGeometry = r;
                changed = true;
                moved.push(
                    tileNames(child) +
                        " asked " +
                        relLog(r) +
                        " kept " +
                        relLog(child.relativeGeometry)
                );
            }
            // The children from the edges KWin keeps, not the ones asked: one within the tolerance
            // isn't written, and KWin's own split can leave it an ulp off the parent's (0.5 +
            // 0.49921875 on an inset root). A child asked the parent's edge then changes it by
            // that ulp, and KWin pins it to the border: the tiles never match, rebuilt every pass.
            var kept = child.relativeGeometry;
            if (
                setSizes(child, k.p, {
                    x: kept.x,
                    y: kept.y,
                    width: kept.width,
                    height: kept.height,
                })
            )
                changed = true;
        }
        return changed;
    }

    // Build p's shape under `tile`, which has no children. Returns nothing; windows come after.
    function build(tile, p) {
        if (p.win !== undefined || p.bar || p.hole !== undefined) return;
        var dir = p.dir === "v" ? 2 : 1;
        if (tile.parent)
            tile.split(dir); // a leaf becomes a layout with two children
        else {
            tile.layoutDirection = dir;
            tile.split(dir);
        }
        for (var n = 0; tile.tiles.length < p.kids.length; n++) {
            if (n > 64) throw new Error("build: KWin would not split a tile"); // never spin
            tile.tiles[tile.tiles.length - 1].split(dir);
        }
        for (var i = 0; i < p.kids.length; i++)
            build(tile.tiles[i], p.kids[i].p);
    }

    // shown: the workspace's desktop is current on its monitor.
    function placeWindows(tile, p, shown) {
        if (p.bar) {
            // a group's bar: an empty tile
            tile.windows.slice().forEach(function (o) {
                unmanageFrom(tile, o);
            });
            barTiles.push(tile);
            groupBars.push({ con: p.bar, tile: tile });
            return;
        }
        if (p.hole !== undefined) {
            // a fullscreen window's place: an empty tile
            tile.windows.slice().forEach(function (o) {
                unmanageFrom(tile, o);
            });
            barTiles.push(tile);
            return;
        }
        if (p.win !== undefined) {
            var w = wins[p.win],
                behind = (p.extra || []).map(function (k) {
                    return wins[k];
                });
            tile.windows.slice().forEach(function (o) {
                if (o !== w && behind.indexOf(o) < 0) unmanageFrom(tile, o);
            });
            if (behind.length) {
                multiTiles.push(tile);
                // Listed out of the tabs' order (a tab moved, one joined): listed again in order.
                var want = (p.order || [p.win].concat(p.extra)).map(
                    function (k) {
                        return wins[k];
                    }
                );
                var listed = tile.windows.filter(function (o) {
                    return want.indexOf(o) >= 0;
                });
                if (
                    listed.length === want.length &&
                    listed.some(function (o, i) {
                        return o !== want[i];
                    })
                )
                    listed.forEach(function (o) {
                        unmanageFrom(tile, o);
                    });
                // Listed in the tabs' order, the shown one too; which one shows is the stacking's
                // (raiseShownTabs), not the list's.
                want.forEach(function (b) {
                    if (
                        shown &&
                        b.tile !== tile &&
                        tile.windows.indexOf(b) >= 0
                    )
                        unmanageFrom(tile, b);
                    if (tile.windows.indexOf(b) < 0) manageInto(tile, b);
                    else {
                        expected[id(b)] = tile;
                        tiledBorder(b);
                    }
                });
                shownTabs.push({ w: w, behind: behind });
            }
            // Listed is not placed: a tile managed while its desktop was hidden lists the window
            // but never requested it (Tile::manage), and manage() again returns early for a window
            // it already lists. Once shown: off the list, then on (fuzzer I4, a monitor unplug).
            // Listed by KWin itself: a monitor returning takes a window and its modal dialog back
            // into its own tile on that monitor (fuzzer I1). `expected` followed the
            // window to the first monitor's tile meanwhile and was left there: the invariant check
            // read "not in its tile" and tileChanged took the move for someone else's.
            if (shown && w.tile !== tile && tile.windows.indexOf(w) >= 0)
                unmanageFrom(tile, w);
            if (tile.windows.indexOf(w) < 0) manageInto(tile, w);
            else {
                expected[id(w)] = tile;
                tiledBorder(w);
            } // KWin put it there itself (see above): that is the tile it is in
            return;
        }
        for (var i = 0; i < p.kids.length; i++)
            placeWindows(tile.tiles[i], p.kids[i].p, shown);
    }

    // A tiled window fills its tile. KWin only moves a window when its tile changes, so a resize
    // drag that changes no share (a lone window, an outer edge) left the window smaller than its
    // tile for good (fuzzer I10). Not while a drag is still going. By tile, not by w.tile: KWin
    // can list a window in a tile whose w.tile is null (a monitor going away; the fuzzer again).
    function refit(t) {
        t.windows.forEach(function (w) {
            fitToTile(w, t, true);
        });
        t.tiles.forEach(refit);
    }
    function fits(w, t) {
        var g = w.frameGeometry,
            a = windowRect(t);
        return (
            Math.abs(g.x - a.x) <= 1 &&
            Math.abs(g.y - a.y) <= 1 &&
            Math.abs(g.width - a.width) <= 1 &&
            Math.abs(g.height - a.height) <= 1
        );
    }
    var refitAsked = {}; // window id -> "frame tile" it was last asked into its tile with
    // once: not again for a frame and tile it was already asked with, as i3 pushes a rect only
    // when it differs from the last one pushed (x.c x_push_node, state->rect). Every pass refits,
    // and KWin announces each write as a coming geometry change (moveResizeInternal), even one
    // equal to the configure still outstanding: a client that has stopped answering held the
    // hold for its whole timeout on every key, on every monitor.
    function fitToTile(w, t, once) {
        if (w.tile !== t || w.move || w.resize || !wins[id(w)]) return;
        if (w.fullScreen) {
            fitFullscreen(w);
            return;
        }
        var key = id(w),
            a = windowRect(t);
        if (fits(w, t) && !(pinned(t) && !exactly(w.frameGeometry, a))) {
            delete refitAsked[key];
            return;
        }
        var seen = rectKey(w.frameGeometry) + " " + rectKey(a);
        if (once && refitAsked[key] === seen) return;
        refitAsked[key] = seen;
        w.frameGeometry = a;
    }
    function exactly(g, a) {
        return (
            Math.abs(g.x - a.x) < 0.5 &&
            Math.abs(g.y - a.y) < 0.5 &&
            Math.abs(g.width - a.width) < 0.5 &&
            Math.abs(g.height - a.height) < 0.5
        );
    }
    // A fullscreen window KWin keeps in its tile (none rebuilt since) is resized to the tile by
    // KWin whenever the tile's padding or geometry is written (Tile::setPadding and
    // setRelativeGeometry moveResize every window in it, fullscreen or not): a reload's first
    // pass, a gap or frame-width change. Put back on its monitor (a capture).
    function fitFullscreen(w) {
        if (!w.output) return;
        var g = w.frameGeometry,
            a = workspace.clientArea(KWin.FullScreenArea, w);
        if (
            g.x !== a.x ||
            g.y !== a.y ||
            g.width !== a.width ||
            g.height !== a.height
        ) {
            log(
                "REFIT " + shortCaption(w) + ": fullscreen, back on its monitor"
            );
            w.frameGeometry = a;
        }
    }
    // The pass's look reads the frame from before the resize: KWin changes it only when the client
    // answers (XdgSurfaceWindow::moveResizeInternal schedules a configure), so Firefox, resized by
    // a reload's two paddings, reached its tile's size after the pass and kept it (a
    // capture). So the frame's change is looked at too, as i3 renders a fullscreen con at
    // its output's rect on every pass (render.c:132). A moment later: KWin applies a commit's frame
    // before its fullscreen state (handleNextWindowGeometry, then handleStatesAcknowledged), so a
    // window leaving fullscreen still reads fullScreen when its frame shrinks. Once per frame, as
    // lastFit: a client that answers the monitor with another size is not asked without end.
    var fsFit = {};
    function refitFullscreenLater(w) {
        var key = id(w),
            t = expected[key],
            f = w.frameGeometry;
        if (!t || w.tile !== t || !w.output || fsFit[key] === rectKey(f))
            return;
        later(0, function () {
            if (
                !wins[key] ||
                !w.fullScreen ||
                w.tile !== expected[key] ||
                w.move ||
                w.resize
            )
                return;
            fsFit[key] = rectKey(w.frameGeometry);
            fitFullscreen(w);
        });
    }

    // When a monitor returns, KWin's PlacementTracker asks every window for the geometry it had in
    // that layout (workspace.cpp updateOutputs). A window whose tile changed meanwhile looks
    // fitting to refit, and writing its tile again does nothing: XdgSurfaceWindow::moveResizeInternal
    // sends no configure when the size asked for is the size it has, so the old request still in
    // flight lands afterwards (fuzzer I10). So after a screens change every tiled
    // window is watched ("armed") until its frame next shows its tile, and refitted whenever the
    // frame changes to something else. Only then: a general watch fought slow clients that answer
    // a resize in steps (53-hold). Not inside a reconcile (the tiles are mid-change; it ends with a
    // refit), not a frame that fills the monitor (a window going fullscreen: the frame changes a
    // moment before the fullScreen flag), and not twice for the same frame and tile (a client that
    // refuses the size, its own minimum, would be asked again for every answer).
    // A resize drag arms its one window the same way (51-input), but only for the tile it ends in:
    // armed[key] is "pending" until the drag's reconcile, then that tile's rect, and dropped by a
    // later reconcile that changes it. A new tile is a new size, which KWin does send; refitting a
    // slow client's answer to the old one only doubled the request (53-hold, a closing window).
    var reconciling = false,
        armed = {},
        lastFit = {},
        pinFit = {};
    // Plain GTK 4: KWin tells a client its largest size only in a
    // configure with no size (sendRoleConfigure), in practice its first, with the title bar,
    // and GTK 4 keeps within it. borderGone holds those bounds, worked out when the border goes
    // (takeBorder). A tiled window short of its tile at the first frame change after the border
    // went, or later with its frame at the bounds, is asked for 0x0 (KWin resends the bounds, now
    // without the title bar; the client keeps its size), then for its tile in a configure of its
    // own. The later look because a first tile inside the bounds fits, and a later, bigger one (a
    // vertical split's half, then the whole monitor) stayed 26 px short (fuzzer I10); only
    // at the bounds, so a slow client answering in steps is not asked again. The first look
    // stays: a slow client whose tile changed before it answered gets fresh bounds before it
    // draws the new tile, rather than drawing it twice, asked and clamped (53-hold).
    // Never for an X11 window (no bounds there; a 0x0 request would be a real resize).
    function isX11(w) {
        return Rules.isX11(w);
    }
    function armRefit() {
        for (var key in wins) armed[key] = true;
    }
    function rectKey(r) {
        return [r.x, r.y, r.width, r.height].join(",");
    }
    // In a tile of KWin's custom tiling (kwin-i3's), not a quick tile: its root is the root tile.
    function inCustomTile(w) {
        var t = w.tile;
        if (!t) return false;
        while (t.parent) t = t.parent;
        var d = w.desktops && w.desktops[0];
        return !!d && t === workspace.rootTile(w.output, d);
    }
    function rectLog(r) {
        return (
            Math.round(r.x) +
            "," +
            Math.round(r.y) +
            " " +
            Math.round(r.width) +
            "x" +
            Math.round(r.height)
        );
    }
    function settleDragArms(ws) {
        model.leaves(ws).forEach(function (leaf) {
            var a = armed[leaf.win],
                t = expected[leaf.win];
            if (typeof a !== "string") return;
            var r = t ? rectKey(windowRect(t)) : "";
            if (a === "pending") armed[leaf.win] = r;
            else if (a !== r) delete armed[leaf.win];
        });
    }
    function atBounds(have, want, bound) {
        return have < want - 1 && Math.abs(have - bound) <= 1;
    }
    function refitOnFrameChange(w, old, dragging) {
        var key = id(w),
            t = expected[key];
        if (w.fullScreen && !dragging) refitFullscreenLater(w);
        var b = borderGone[key];
        if (b && !reconciling && t && w.tile === t) {
            var first = b.first,
                g = w.frameGeometry,
                r = windowRect(t);
            b.first = false;
            if (
                !fits(w, t) &&
                (first ||
                    atBounds(g.width, r.width, b.width) ||
                    atBounds(g.height, r.height, b.height))
            ) {
                delete borderGone[key];
                log(
                    "BOUNDS " +
                        w.caption +
                        ": short of its tile after the border went; bounds asked again"
                );
                w.frameGeometry = { x: g.x, y: g.y, width: 0, height: 0 };
                later(5, function () {
                    if (wins[key] && w.tile === t)
                        w.frameGeometry = windowRect(t);
                });
                return;
            }
        }
        // A pinned tile's window put P/2 short by KWin's request landing after the pass (pinned()).
        // Once per frame and rect, as lastFit: a client that keeps the short size isn't asked forever.
        if (
            t &&
            w.tile === t &&
            !reconciling &&
            !dragging &&
            !w.fullScreen &&
            !w.move &&
            !w.resize &&
            pinned(t)
        ) {
            var pf = w.frameGeometry,
                pr = windowRect(t),
                seenPin = rectKey(pf) + "|" + rectKey(pr);
            if (!exactly(pf, pr) && pinFit[key] !== seenPin) {
                pinFit[key] = seenPin;
                log(
                    "REFIT " +
                        shortCaption(w) +
                        ": a side KWin pinned to the border"
                );
                w.frameGeometry = pr;
                return;
            }
        }
        if (!armed[key]) {
            if (!dragging) refitSelfResize(w, old);
            return;
        }
        if (reconciling || !t || w.tile !== t) return;
        if (armed[key] === "pending") return;
        if (
            typeof armed[key] === "string" &&
            armed[key] !== rectKey(windowRect(t))
        ) {
            delete armed[key];
            return;
        }
        if (fits(w, t)) {
            delete armed[key];
            delete lastFit[key];
            return;
        }
        var f = w.frameGeometry,
            o = w.output.geometry;
        if (
            Math.abs(f.width - o.width) <= 1 &&
            Math.abs(f.height - o.height) <= 1
        )
            return;
        var a = windowRect(t);
        var seen = [
            f.x,
            f.y,
            f.width,
            f.height,
            a.x,
            a.y,
            a.width,
            a.height,
        ].join(",");
        if (lastFit[key] === seen) return;
        lastFit[key] = seen;
        fitToTile(w, t);
    }
    // A tiled window that resizes itself (Firefox's session restore: a capture)
    // is asked back into its tile, as i3 refuses a tiled window's own resize (handlers.c
    // handle_configure_request). It had reached its tile and left it:
    // the frame before the change fitted. A slow client answering kwin-i3's own resize in steps
    // never starts from a fitting frame, so it isn't asked twice (53-hold). At most once a
    // second per window, so a client that flips back each time isn't asked without end; a second
    // resize inside that second is asked back when it ends, not dropped (session restore
    // comes in bursts).
    var selfFitAt = {},
        selfFitLater = {};
    function refitSelfResize(w, old) {
        // not during a drag (the caller knows)
        var key = id(w),
            t = expected[key];
        if (
            !old ||
            reconciling ||
            placing[key] ||
            !t ||
            w.tile !== t ||
            !w.output
        )
            return;
        if (w.fullScreen || w.maximizeMode !== 0 || fits(w, t)) return;
        var a = windowRect(t),
            f = w.frameGeometry,
            o = w.output.geometry;
        if (
            Math.abs(old.x - a.x) > 1 ||
            Math.abs(old.y - a.y) > 1 ||
            Math.abs(old.width - a.width) > 1 ||
            Math.abs(old.height - a.height) > 1
        )
            return;
        var wait = selfFitAt[key] ? 1000 - (Date.now() - selfFitAt[key]) : 0;
        // A frame that fills the monitor is looked at again a moment later: a window going
        // fullscreen gets that frame before its flag (refitted at once, the fullscreen scenarios
        // fail), and a window's own oversize is clamped to the monitor's size,
        // so skipping it left those off their tiles (fuzzer, I2). The later look skips fullscreen.
        if (
            Math.abs(f.width - o.width) <= 1 &&
            Math.abs(f.height - o.height) <= 1
        )
            wait = Math.max(wait, 150);
        if (wait <= 0) {
            selfRefit(w, t);
            return;
        }
        if (selfFitLater[key]) return;
        selfFitLater[key] = true;
        later(wait, function () {
            delete selfFitLater[key];
            // Still the same window in the same tile, still out of it, nothing else in hand.
            if (
                !wins[key] ||
                expected[key] !== t ||
                w.tile !== t ||
                reconciling ||
                placing[key]
            )
                return;
            if (
                w.fullScreen ||
                w.maximizeMode !== 0 ||
                w.move ||
                w.resize ||
                fits(w, t)
            )
                return;
            selfRefit(w, t);
        });
    }
    function selfRefit(w, t) {
        selfFitAt[id(w)] = Date.now();
        log(
            "REFIT " +
                shortCaption(w) +
                ": resized itself, asked back into its tile"
        );
        fitToTile(w, t);
    }

    // i3 raises a group's focused child over the others (render.c:196). Activating a tab raises
    // it, but the shown tab of a group without the focus can come up by the tree alone (the one
    // shown before closed): raised, so the tree's shown tab is the one on top.
    function raiseShownTabs() {
        if (!shownTabs.length) return;
        var order = workspace.stackingOrder;
        shownTabs.forEach(function (t) {
            var at = order.indexOf(t.w);
            if (at < 0) return;
            if (
                t.behind.some(function (b) {
                    return order.indexOf(b) > at;
                })
            )
                workspace.raiseWindow(t.w);
        });
    }

    var selftestBroken = false; // debug only: every reconcile throws (tests the backoff)
    function reconcile(ws) {
        if (!ws || released) return;
        reconciling = true;
        try {
            reconcileNow(ws);
        } finally {
            reconciling = false;
        }
    }
    function reconcileNow(ws) {
        if (selftestBroken) throw new Error("selftest reconcile");
        var screen = outputOf(ws);
        var root = workspace.rootTile(screen, deskOf(ws.num));
        if (!root) return;
        touchedRoots[screen.name + "/" + deskOf(ws.num).id] = true; // by desktop: numbers can change
        var area = areaOf(screen, ws);
        relocate(ws, screen);
        if (workspace.currentDesktopForScreen(screen) === deskOf(ws.num))
            applyFloatDue(ws);
        if (Object.keys(pendingFs).length) checkPending();
        endFullscreen(ws);
        model.floatingWindows(ws).forEach(function (f) {
            var w = wins[f.win];
            if (w) (floatedOf(f) ? lookFloated : lookFloating)(w);
        });
        // A window that left a floated container for the tiles (tree_move out of it, a move to a
        // workspace) is a tiling window again.
        model.leaves(ws).forEach(function (l) {
            var w = wins[l.win];
            if (w && (keptAbove[l.win] || floatedTold[l.win]))
                setFloatingLook(w, false);
        });
        placeFloated(ws);
        passWs = ws;
        delete gapCache[ws.num]; // the settings or the tree may have changed
        floatWhatCannotFit(ws, area);
        var p = projectTiles(ws);
        gapCache[ws.num] = computeGaps(ws, p); // a float above may have left one window
        refused = false;
        barTiles = [];
        multiTiles = [];
        shownTabs = [];
        groupBars = [];
        // Gaps: the root's inset changes only on a rebuild. KWin moves a root's children with
        // it but forces an edge that changes with no tile beyond it back to the screen's border
        // (CustomTile::setRelativeGeometry), while children split from an inset root inherit
        // its edges (probed). Then padding, then minimums.
        var inset = rootRect(area, ws),
            reinset =
                !exactRect(root.relativeGeometry, inset) || !edgesIntact(root);
        prepareTiles(root, area);
        var want = shapeOfProjection(p),
            have = shapeOfTile(root);
        if (want !== have || reinset) {
            // Different shape or different windows: rebuild this root. Unmanage first, so removing
            // tiles can't push windows around (KWin moves a removed tile's windows elsewhere).
            // From the tile that lists each window, not w.tile: on a hidden desktop a listed window
            // has no w.tile, and left listed it rode into a child tile when the root split, never
            // managed again (fuzzer I1).
            (function off(t) {
                t.windows.slice().forEach(function (w) {
                    unmanageFrom(t, w);
                });
                t.tiles.forEach(off);
            })(root);
            clearRoot(root);
            if (reinset) root.relativeGeometry = inset;
            if (p) {
                build(root, p);
                prepareTiles(root, area);
            }
        }
        if (p) {
            placeWindows(
                root,
                p,
                workspace.currentDesktopForScreen(screen) === deskOf(ws.num)
            );
            prepareTiles(root, area, true); // sizes first, with no tile minimums in the way
            setSizesStable(root, p, area);
            prepareTiles(root, area); // then each leaf gets its window's minimum
            refit(root);
            raiseShownTabs();
            settleDragArms(ws);
        }
        // The workspace's newcomers are through their first pass (untiledYet): a crossing one or
        // one in a drag keeps its mark until the pass after it settles.
        model
            .leaves(ws)
            .concat(model.floatingWindows(ws))
            .forEach(function (c) {
                if (
                    c.win !== null &&
                    untiledYet[c.win] &&
                    !crossing[c.win] &&
                    !(wins[c.win] && inDrag(wins[c.win]))
                )
                    delete untiledYet[c.win];
            });
        barsOf[ws.num] = groupBars;
        tellMemo(ws);
        log("TREE " + ws.num + " " + named(model.describe(ws.num)));
        if (refused)
            schedule(ws); // the projection changed under us: one more pass
        else checkInvariants(ws, root, p, area);
        passWs = null;
    }

    function clearRoot(root) {
        for (var n = 0; root.tiles.length; n++) {
            if (n > 256) throw new Error("clearRoot: tiles would not go away");
            root.tiles[root.tiles.length - 1].remove();
        }
    }

    // A floated window takes the geometry it opened with, as i3's con->geometry (manage.c,
    // floating_enable): recorded once, when kwin-i3 first sees the
    // window untiled, with the output it was on. With no record (tiled already at a load),
    // fullscreen or hidden: KWin's restore.
    var untiled = {};
    // Windows floated or clamped while hidden: "record" (floatAtRecord, then the clamp) or "clamp".
    var floatDue = {};
    // Windows whose output KWin changed this turn (outputChanged), for desktopsChanged.
    var movedByKWin = {};
    function hiddenWindow(w) {
        return (
            !w.onAllDesktops &&
            w.desktops.indexOf(workspace.currentDesktopForScreen(w.output)) < 0
        );
    }
    // In a shown workspace's pass: each due window still floating alone gets what it was due. One
    // minimized, crossing or in a drag keeps its mark for a later pass (minimizedChanged and the
    // arrival schedule one); one tiled again, sticky or fullscreen loses it.
    function applyFloatDue(ws) {
        model.floatingWindows(ws).forEach(function (f) {
            var key = f.win,
                kind = floatDue[key],
                w = wins[key];
            if (!kind) return;
            if (!w || !floatsAlone(f) || f.sticky || w.fullScreen) {
                delete floatDue[key];
                return;
            }
            if (
                w.minimized ||
                crossing[key] ||
                inDrag(w) ||
                !w.output ||
                hiddenWindow(w)
            )
                return;
            delete floatDue[key];
            if (kind === "record") floatAtRecord(w);
            clampFloating(w);
        });
    }
    function hasFloatDue(ws) {
        return model.floatingWindows(ws).some(function (f) {
            return !!floatDue[f.win];
        });
    }
    function recordUntiled(w) {
        if (w.tile || w.fullScreen || !w.output) return;
        var f = w.frameGeometry,
            o = w.output.geometry;
        untiled[id(w)] = {
            x: f.x,
            y: f.y,
            width: f.width,
            height: f.height,
            out: { x: o.x, y: o.y, width: o.width, height: o.height },
        };
    }
    // After untile, in the same call (KWin sends the configure from a timer, unmanageFrom).
    // A hidden window takes no new size (kwin-notes: its configure stays pending until the client
    // commits, and some never do): it is marked due and given its record when its workspace is
    // next shown (applyFloatDue), as i3's floating_enable gives it at once.
    function floatAtRecord(w) {
        var key = id(w),
            r = untiled[key],
            con = model.byWin[key],
            ws = con && Tree.wsOf(con);
        delete floatDue[key];
        if (!ws || w.fullScreen || !w.output) return;
        if (hiddenWindow(w)) {
            floatDue[key] = "record";
            return;
        }
        if (!r) return;
        var o = w.output.geometry,
            a = areaOf(w.output, ws),
            fit = floatSize(w.output, w);
        var g = {
            x: r.x,
            y: r.y,
            width: Math.min(r.width, a.width),
            height: Math.min(r.height, a.height),
        };
        // No bigger than the scratchpad's fresh size (plan.md reason (h): a floated window is one a
        // person can grab and resize; apps save their tiled size, as KWin can't tell a tiled
        // window it is maximized the way i3 does). A window cut down is centred.
        if (fit.width < g.width || fit.height < g.height) {
            g.width = Math.min(g.width, fit.width);
            g.height = Math.min(g.height, fit.height);
            g.x = Math.round(a.x + (a.width - g.width) / 2);
            g.y = Math.round(a.y + (a.height - g.height) / 2);
        } else if (
            r.out.x !== o.x ||
            r.out.y !== o.y ||
            r.out.width !== o.width ||
            r.out.height !== o.height
        ) {
            // Another output: the centre's fraction of the old one, on this one (i3's
            // floating_fix_coordinates).
            g.x =
                o.x +
                ((r.x - r.out.x + r.width / 2) * o.width) / r.out.width -
                g.width / 2;
            g.y =
                o.y +
                ((r.y - r.out.y + r.height / 2) * o.height) / r.out.height -
                g.height / 2;
        }
        if (
            g.x < a.x ||
            g.y < a.y ||
            g.x + g.width > a.x + a.width ||
            g.y + g.height > a.y + a.height
        ) {
            g.x = a.x + (a.width - g.width) / 2;
            g.y = a.y + (a.height - g.height) / 2;
        }
        w.frameGeometry = g;
    }

    // A window in a floating container (i3's con_inside_floating): KWin's floating window, in no tile.
    function floats(con) {
        return !!Tree.insideFloating(con);
    }

    // ---- a split or a group floated whole (plan.md "The mouse"; behaviour.md L10a) ---------
    // i3's floating container holding a split or a group: its windows are KWin floating windows,
    // in no tile and kept above the tiled ones (L12), that kwin-i3 lays out as a tiled tree inside
    // the container's rect (fc.rect, i3's nc->rect, with fc.rect.out the output's geometry it was
    // set on), in the tiling look (L10a), with no gaps inside (gaps.c:57).
    // Only while it holds more than one window: down to one, that window is KWin's, as any
    // floating window alone (plan.md "The mouse"), though i3's split stays around it.
    function floatedOf(con) {
        var fc = con && Tree.insideFloating(con);
        return fc &&
            fc.nodes.length &&
            fc.nodes[0].win === null &&
            model.leaves(fc).length > 1
            ? fc
            : null;
    }
    // One floating window, alone in its floating container: KWin's (plan.md "The mouse").
    function floatsAlone(con) {
        return floats(con) && !floatedOf(con);
    }
    function outGeometry(s) {
        var o = s.geometry;
        return { x: o.x, y: o.y, width: o.width, height: o.height };
    }
    // floating_enable's rect for a split (floating.c:331-342): "a sensible one by combining the
    // geometry of all children", widths summed and the tallest height. A window's is its own
    // size (i3's con->geometry: the frame it arrived with; one tiled already at a load has none
    // recorded, and takes KWin's restore, the size KWin gives it back out of its tile, as one
    // floating window does). A split child's is its own children's, the same way: i3's is 0
    // there, which defeats the comment's intent and floats a group of splits at the size floor,
    // a result of its arithmetic, not followed (behaviour.md T16, as G8). Within
    // floating_check_size's limits; centred on the workspace, as a rect at 0,0 is (:381). After
    // untile, so KWin's restore is there to read.
    function ownSize(k) {
        if (k.win !== null) {
            var w = wins[k.win],
                g = untiled[k.win] || (w && !w.tile && w.frameGeometry);
            return g
                ? { width: g.width, height: g.height }
                : { width: 0, height: 0 };
        }
        var r = { width: 0, height: 0 };
        k.nodes.forEach(function (c) {
            var o = ownSize(c);
            r.width += o.width;
            r.height = Math.max(r.height, o.height);
        });
        return r;
    }
    function floatedRect(split, ws) {
        var own = ownSize(split),
            width = own.width,
            height = own.height;
        var focused = model.descendFocused(split),
            size = checkSize(width, height, focused ? wins[focused.win] : null),
            s = outputOf(ws),
            a = areaOf(s, ws);
        return {
            x: Math.round(a.x + (a.width - size.width) / 2),
            y: Math.round(a.y + (a.height - size.height) / 2),
            width: size.width,
            height: size.height,
            out: outGeometry(s),
        };
    }
    // Back into the tiles (i3's floating_disable), as the Floating Toggle and the Meta+Shift drag
    // both do (§9 G13): a sticky window off all desktops first, onto its workspace's (§3 X4:
    // KWin's tiles belong to one desktop; ≠ i3, which keeps the flag), then `tile()` does the
    // tree's part, and the floating look goes from every window it tiled.
    function tileFloating(c, tile) {
        var leaves = c.win !== null ? [c] : model.leaves(c);
        leaves.forEach(function (l) {
            var w = wins[l.win];
            if (l.sticky && w) unstick(w, l);
        });
        var n = tile();
        if (n)
            leaves.forEach(function (l) {
                if (wins[l.win]) setFloatingLook(wins[l.win], false);
            });
        return n;
    }
    // Floating Toggle on a split or a group (focus parent): floating_enable or floating_disable,
    // the windows untiled or given back to the tiles.
    function toggleFloated(c) {
        var ws = Tree.wsOf(c),
            leaves = model.leaves(c);
        if (Tree.isFloating(c)) {
            tileFloating(c, function () {
                return model.toggleFloating(c);
            });
            log(
                "FLOAT " +
                    named(model.describe(ws.num)) +
                    ": a container tiled again"
            );
        } else {
            leaves.forEach(function (l) {
                if (wins[l.win]) untile(wins[l.win]);
            });
            var r = floatedRect(c, ws);
            model.toggleFloating(c);
            c.parent.rect = r;
            log(
                "FLOAT a container whole, " +
                    r.width +
                    "x" +
                    r.height +
                    " at " +
                    r.x +
                    "," +
                    r.y
            );
        }
        schedule(ws);
        wantFocus();
    }
    // floating_fix_coordinates, for a container now on another output's workspace: its centre at
    // the same fraction of the new output; and back inside the area, centred, if off it.
    function fixFloated(fc, ws) {
        var s = outputOf(ws),
            o = s.geometry,
            r = fc.rect,
            a = areaOf(s, ws);
        if (
            r.out.x !== o.x ||
            r.out.y !== o.y ||
            r.out.width !== o.width ||
            r.out.height !== o.height
        ) {
            r.x = Math.round(
                o.x +
                    ((r.x - r.out.x + r.width / 2) * o.width) / r.out.width -
                    r.width / 2
            );
            r.y = Math.round(
                o.y +
                    ((r.y - r.out.y + r.height / 2) * o.height) / r.out.height -
                    r.height / 2
            );
            r.out = outGeometry(s);
        }
        if (
            r.x + r.width <= a.x ||
            r.y + r.height <= a.y ||
            r.x >= a.x + a.width ||
            r.y >= a.y + a.height
        ) {
            r.x = Math.round(a.x + (a.width - r.width) / 2);
            r.y = Math.round(a.y + (a.height - r.height) / 2);
        }
    }
    // A container with a window placed: one not minimized. A fullscreen window keeps its share: i3 renders the fullscreen con alone and returns
    // (render.c:127-144), its siblings keeping their rects.
    function shows(k) {
        if (k.win === null) return k.nodes.some(shows);
        var w = wins[k.win];
        return !!w && !w.minimized;
    }
    // render_con for a floating container's child: a split shares the rect by its children's
    // percent; a tabbed or stacked group gives each child the rect below its bar (BAR_ROW per
    // row; the bar only for more than one child, as a tiled group), the ones behind under the
    // shown one (raiseFloated). Every bar goes in `bars` for the effect and the helper.
    function layFloated(c, r, bars, laid) {
        if (c.win !== null) {
            var w = wins[c.win];
            if (!w || w.fullScreen || w.minimized) return; // a fullscreen one: KWin's frame, its share kept
            // The ring inside the window's share, as i3's border is inside its con's rect.
            var f = tiledRing() ? Settings.get("frameWidth") : 0;
            var wr = {
                x: r.x + f,
                y: r.y + f,
                width: Math.max(1, r.width - 2 * f),
                height: Math.max(1, r.height - 2 * f),
            };
            if (!exactRect(w.frameGeometry, wr)) w.frameGeometry = wr;
            floatedLaid[c.win] = wr;
            laid.push(wr);
            return;
        }
        var kids = c.nodes.filter(shows);
        if (!kids.length) return;
        if (c.layout === "tabbed" || c.layout === "stacked") {
            var bar =
                kids.length > 1
                    ? BAR_ROW * (c.layout === "stacked" ? kids.length : 1)
                    : 0;
            if (bar)
                bars.push({
                    con: c,
                    rect: { x: r.x, y: r.y, width: r.width, height: bar },
                });
            var inner = {
                x: r.x,
                y: r.y + bar,
                width: r.width,
                height: Math.max(1, r.height - bar),
            };
            kids.forEach(function (k) {
                layFloated(k, inner, bars, laid);
            });
            return;
        }
        var horiz = Tree.orient(c) === "h",
            total = 0;
        function share(k) {
            return k.percent > 0 ? k.percent : 1 / kids.length;
        }
        kids.forEach(function (k) {
            total += share(k);
        });
        var start = horiz ? r.x : r.y,
            size = horiz ? r.width : r.height,
            at = start,
            acc = 0;
        kids.forEach(function (k, i) {
            acc += share(k) / total;
            var end =
                i === kids.length - 1
                    ? start + size
                    : Math.round(start + size * acc);
            layFloated(
                k,
                horiz
                    ? { x: at, y: r.y, width: end - at, height: r.height }
                    : { x: r.x, y: at, width: r.width, height: end - at },
                bars,
                laid
            );
            at = end;
        });
    }
    function placeFloated(ws) {
        var bars = [];
        ws.floating.forEach(function (fc) {
            // Down to one window, KWin's: the rect follows it, for a window opened into it later.
            var only =
                fc.rect && fc.nodes[0] && fc.nodes[0].win === null
                    ? model.leaves(fc)
                    : [];
            if (only.length === 1 && wins[only[0].win]) {
                var g = wins[only[0].win].frameGeometry;
                fc.rect = {
                    x: g.x,
                    y: g.y,
                    width: g.width,
                    height: g.height,
                    out: outGeometry(outputOf(ws)),
                };
            }
            if (!fc.rect || !floatedOf(fc)) return;
            fixFloated(fc, ws);
            var laid = [];
            layFloated(fc.nodes[0], fc.rect, bars, laid);
            fc.laid = union(laid);
        });
        floatedBars[ws.num] = bars;
    }
    function union(rects) {
        if (!rects.length) return null;
        var x1 = Infinity,
            y1 = Infinity,
            x2 = -Infinity,
            y2 = -Infinity;
        rects.forEach(function (r) {
            x1 = Math.min(x1, r.x);
            y1 = Math.min(y1, r.y);
            x2 = Math.max(x2, r.x + r.width);
            y2 = Math.max(y2, r.y + r.height);
        });
        return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    }
    // The helper moved or resized a floated container whole (its hidden "Floated Moved" action,
    // plugin/tilingdrag.cpp): each container's rect follows its windows, from where they were laid
    // to where they are, and onto the workspace shown where its centre now is
    // (floating_maybe_reassign_ws).
    // A floated group's bar is drawn against the shown tab's top-left window, laid at the group's
    // top: the helper's resize keeps that window's top on the container's (another window of a
    // split tab would carry the bar with its own top).
    function topLeftLeaf(c) {
        var best = null,
            at = null;
        model
            .leaves({ nodes: [c], win: null, type: "con" })
            .forEach(function (l) {
                var r = floatedLaid[l.win],
                    w = wins[l.win];
                if (!r || !w || w.minimized || w.fullScreen) return;
                if (!at || r.y < at.y || (r.y === at.y && r.x < at.x)) {
                    best = l;
                    at = r;
                }
            });
        return best || shownWindow(c);
    }
    // A floated container's mouse move under way (the helper's "Floated Moving", from its first
    // motion, to "Floated Moved"): pointerMoved moves no focus, as i3's drag_pointer grabs the
    // pointer (drag.c:176-197). Cleared once the container is placed (and at a release); a drag
    // that begins while the last drop's placing is still asked keeps its own (the count).
    var floatDragging = false,
        floatDrags = 0;
    function floatedMoving() {
        floatDragging = true;
        floatDrags++;
    }
    function endFloatDrag(n) {
        if (n === floatDrags) floatDragging = false;
    }
    // With the effect drawing, the drag was an outline and the helper placed the windows once at
    // the release (§9 F1b): their places are asked from it, since a client may not have committed
    // a resize yet; the outline is cleared once the pass has laid them out.
    function floatedMoved() {
        var n = floatDrags;
        if (!frameOn) {
            try {
                floatedMovedTo(null);
            } finally {
                endFloatDrag(n);
            }
            return;
        }
        callDBus(
            DRAG[0],
            DRAG[1],
            DRAG[2],
            "GroupPlaced",
            guard("floated moved", function (s) {
                var f = String(s || "").split(" ");
                try {
                    floatedMovedTo(
                        f.length >= 5
                            ? {
                                  x: Number(f[0]),
                                  y: Number(f[1]),
                                  width: Number(f[2]),
                                  height: Number(f[3]),
                                  key: f[4],
                              }
                            : null
                    );
                } finally {
                    endFloatDrag(n);
                }
                later(150, function () {
                    callDBus(
                        "org.kde.KWin",
                        "/kwini3hold",
                        "net.local.kwini3hold",
                        "SetOutline",
                        0,
                        0,
                        0,
                        0
                    );
                });
            })
        );
    }
    function floatedMovedTo(placed) {
        // Each container once, gathered before any moves: one dropped onto a workspace visited
        // later would otherwise be read again there and moved by the same delta twice.
        var seen = [];
        shownWorkspaces().forEach(function (v) {
            v.ws.floating.forEach(function (fc) {
                seen.push({ v: v, fc: fc });
            });
        });
        seen.forEach(function (e) {
            var v = e.v;
            [e.fc].forEach(function (fc) {
                if (!fc.rect || !fc.laid || !floatedOf(fc)) return;
                var mine =
                    placed && "c" + model.leaves(fc)[0].win === placed.key;
                var now = mine
                    ? placed
                    : union(
                          model
                              .leaves(fc)
                              .map(function (l) {
                                  return wins[l.win];
                              })
                              .filter(function (w) {
                                  return w && !w.fullScreen && !w.minimized;
                              })
                              .map(function (w) {
                                  return w.frameGeometry;
                              })
                      );
                var was = fc.laid,
                    r = fc.rect;
                if (!now || exactRect(now, was)) return;
                model.scratchpadChanged(fc.nodes[0]);
                // The bar's strip and the rings are fixed pixels between the rect and its windows:
                // kept, only the windows' part following them.
                r.x = Math.round(now.x - (was.x - r.x));
                r.y = Math.round(now.y - (was.y - r.y));
                r.width = Math.max(
                    1,
                    Math.round(now.width + (r.width - was.width))
                );
                r.height = Math.max(
                    1,
                    Math.round(now.height + (r.height - was.height))
                );
                var s =
                    screenAt(r.x + r.width / 2, r.y + r.height / 2) ||
                    screenOverlapping(r);
                if (s) r.out = outGeometry(s);
                log(
                    "FLOAT a container moved by the mouse: " +
                        r.width +
                        "x" +
                        r.height +
                        " at " +
                        r.x +
                        "," +
                        r.y
                );
                var to = s && s !== outputOf(v.ws) ? shownWs(s) : null;
                if (to) {
                    // The drop's own container: its press focused it (G1) and, in i3, the drag's
                    // pointer grab kept the focus there. pointerMoved holds off from "Floated
                    // Moving" on; this keeps the container's focus for a motion that came first.
                    var needs = mine
                        ? model.descendFocused(fc.nodes[0])
                        : refocusAfterMove(fc.nodes[0]);
                    model.moveToWorkspace(fc.nodes[0], to);
                    if (needs) model.activate(needs);
                    schedule(to);
                    wantFocus();
                }
                schedule(v.ws);
            });
        });
    }
    // con_raise for a floating container (x_raise_con): its windows above everything else, a
    // group's hidden ones under its shown one, `top` (the focus) last.
    function raiseFloated(fc, top) {
        var leaves = model.leaves(fc),
            hidden = [],
            shown = [];
        leaves.forEach(function (l) {
            var w = wins[l.win];
            if (!w || w === top || w.minimized) return;
            (Tree.isHidden(l) ? hidden : shown).push(w);
        });
        hidden.concat(shown, top ? [top] : []).forEach(function (w) {
            workspace.raiseWindow(w);
        });
    }
    // The look of a window in a floated container: kept above as a floating window (L12), the
    // tiling look (L10a), marked for the effect's ring and the helper's presses (SetFloated).
    function lookFloated(w) {
        keepAboveOn(w);
        tiledBorder(w);
        tellFloating(w, false);
        tellDragFloating(id(w), false);
        var con = model.byWin[id(w)],
            fc = floatedOf(con);
        // The helper's group is the container, by its first window, then each side with a
        // neighbour inside it: a press on that side's ring, or "top" on the title bar, resizes
        // against it before it would resize or move the container (route_click, steps 6 and 7).
        var sides = ["top", "left", "right", "bottom"].filter(function (side) {
            return !!model.resizeParticipants(
                con,
                {
                    top: Tree.UP,
                    left: Tree.LEFT,
                    right: Tree.RIGHT,
                    bottom: Tree.DOWN,
                }[side]
            );
        });
        tellFloated(
            id(w),
            ["c" + model.leaves(fc)[0].win].concat(sides).join(" ")
        );
    }
    // group: the helper's "group [top]", or "" (or false) for none.
    function tellFloated(key, group) {
        group = group || "";
        if ((floatedTold[key] || "") === group) return;
        var was = !!floatedTold[key];
        if (group) floatedTold[key] = group;
        else delete floatedTold[key];
        if (was !== !!group)
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetFloated",
                key,
                !!group
            );
        callDBus(DRAG[0], DRAG[1], DRAG[2], "SetFloated", key, group);
    }

    function floatWindow(w, why) {
        var con = model.byWin[id(w)];
        if (!con || floats(con)) return;
        untile(w);
        floatAtRecord(w);
        clampFloating(w);
        model.floatingEnable(con);
        setFloatingLook(w, true);
        log("FLOAT " + w.caption + ": " + why);
    }

    // i3's floating_minimum_size / floating_maximum_size (§11 N15; floating.c
    // floating_check_size): a window becoming floating is kept within them. 0 means i3's default
    // (75x50 for the minimum; all outputs together for the maximum), -1 no limit. KWin's own
    // floor (a decorated window is about 150 px wide at least) applies after.
    function clampFloating(w) {
        if (w.fullScreen || w.deleted || !w.output) return;
        if (hiddenWindow(w)) {
            if (!floatDue[id(w)]) floatDue[id(w)] = "clamp";
            return;
        }
        var g = w.frameGeometry,
            size = checkSize(g.width, g.height, w);
        if (size.width === g.width && size.height === g.height) return;
        w.frameGeometry = {
            x: g.x,
            y: g.y,
            width: size.width,
            height: size.height,
        };
        log(
            "FLOAT " +
                shortCaption(w) +
                ": sized to " +
                size.width +
                "x" +
                size.height +
                " (floating size limits)"
        );
    }
    // floating_check_size's limits on a width and a height (floating.c:76-230): first the focused
    // window's own minimum and maximum (`w`, null for none), net of its decoration, then the
    // settings. Its aspect ratio and increments aren't held: Wayland's xdg_toplevel has neither,
    // and KWin keeps neither from an X11 window for a script. The same rule as the helper's
    // TilingDrag::sizeLimit.
    function checkSize(width, height, w) {
        var ex = 0,
            ey = 0;
        if (w && !tookBorder[id(w)] && w.clientGeometry) {
            ex = Math.max(0, w.frameGeometry.width - w.clientGeometry.width);
            ey = Math.max(0, w.frameGeometry.height - w.clientGeometry.height);
        }
        var inner = { width: width - ex, height: height - ey };
        if (w) {
            var mn = w.minSize,
                mx = w.maxSize;
            if (mn.width > 0) inner.width = Math.max(inner.width, mn.width);
            if (mn.height > 0) inner.height = Math.max(inner.height, mn.height);
            if (mx.width > 0 && mx.width < 1e9)
                inner.width = Math.min(inner.width, mx.width);
            if (mx.height > 0 && mx.height < 1e9)
                inner.height = Math.min(inner.height, mx.height);
        }
        var held = settingsSize(inner.width, inner.height);
        return { width: held.width + ex, height: held.height + ey };
    }
    function settingsSize(width, height) {
        var min = Rules.parseSize(Settings.get("floatingMinimumSize")) || {
            w: 75,
            h: 50,
        };
        var max = Rules.parseSize(Settings.get("floatingMaximumSize")) || {
            w: 0,
            h: 0,
        };
        // i3's total_outputs_dimensions (floating.c:22-35): the outputs' sizes summed.
        var all = { width: 0, height: 0 };
        workspace.screens.forEach(function (s) {
            all.width += s.geometry.width;
            all.height += s.geometry.height;
        });
        function lo(v, def) {
            return v === -1 ? 1 : v === 0 ? def : v;
        }
        function hi(v, def) {
            return v === -1 ? Infinity : v === 0 ? def : v;
        }
        return {
            width: Math.min(
                Math.max(width, lo(min.w, 75)),
                hi(max.w, all.width)
            ),
            height: Math.min(
                Math.max(height, lo(min.h, 50)),
                hi(max.h, all.height)
            ),
        };
    }

    // The plan's rule "a window that can't fit floats" (a window with a 900 px
    // minimum hung 580 px off a 1280 px screen; a row of 12 windows broke KWin's sizing). While
    // the tiled windows' minimum sizes can't fit the screen, float the one with the largest
    // minimum along the axis that overflows. Only while they can't: one floated so goes back to
    // its place when it fits again (fitAgain, §3 X7), as reason (a) covers the float, no more.
    var sizeSeq = 0;
    function floatWhatCannotFit(ws, area) {
        fitAgain(ws, area);
        var e = gaps(ws).inset,
            W = area.width - e.left - e.right,
            H = area.height - e.top - e.bottom; // the root's room
        for (var n = 0; n < 32; n++) {
            var p = project(ws);
            if (!p) return;
            var need = minOf(p);
            var axis = need.w > W ? "w" : need.h > H ? "h" : null;
            if (!axis) return;
            var worst = null,
                worstMin = -1;
            model.leaves(ws).forEach(function (leaf) {
                var w = wins[leaf.win];
                if (!w || !visibleLeaf(leaf)) return; // not one out of the tiles
                var fm = frameMin(w),
                    m = axis === "w" ? fm.w : fm.h;
                if (m >= worstMin) {
                    worstMin = m;
                    worst = w;
                } // ties: the later one in the tree
            });
            if (!worst) return;
            var key = id(worst),
                place = model.placeOf(model.byWin[key]);
            floatWindow(worst, "its minimum size can't fit beside the others");
            var fc = model.byWin[key];
            if (fc && Tree.isFloating(fc))
                sizeFloat[key] = {
                    place: place,
                    nc: fc.parent,
                    ws: ws,
                    seq: ++sizeSeq,
                };
        }
    }
    // The windows floated for size, newest first (the smallest minimum), each back in its place
    // (G5's floatBack) once it fits. The test is a bound that can't put back a window that then
    // overflows: the workspace's minimum now plus the window's own, on both axes, in the room the
    // gaps leave with two windows or more (smart gaps' lone window has none, and would read room
    // that the window's return takes away). A mark ends when the window's kind, container or
    // workspace is no longer the float's, or the user moved or resized it (noteMoved).
    function fitAgain(ws, area) {
        var mine = [];
        Object.keys(sizeFloat).forEach(function (key) {
            var s = sizeFloat[key],
                con = model.byWin[key],
                w = wins[key];
            if (
                !con ||
                !w ||
                !Tree.isFloating(con) ||
                con.parent !== s.nc ||
                con.sticky ||
                Tree.wsOf(con) !== s.ws
            ) {
                delete sizeFloat[key];
                return;
            }
            if (s.ws === ws && !w.fullScreen && !w.minimized) mine.push(key);
        });
        if (!mine.length) return;
        mine.sort(function (a, b) {
            return sizeFloat[b].seq - sizeFloat[a].seq;
        });
        var many = computeGaps(ws, null),
            saved = gapCache[ws.num];
        var W = area.width - many.inset.left - many.inset.right,
            H = area.height - many.inset.top - many.inset.bottom;
        gapCache[ws.num] = many; // minOf's inner gap: the same two-window gaps
        try {
            mine.forEach(function (key) {
                var w = wins[key],
                    con = model.byWin[key],
                    p = project(ws);
                var need = p ? minOf(p) : { w: 0, h: 0 },
                    fm = frameMin(w);
                if (
                    need.w + fm.w + many.inner > W + 0.5 ||
                    need.h + fm.h + many.inner > H + 0.5
                )
                    return;
                model.floatBack(con, sizeFloat[key].place);
                delete sizeFloat[key];
                setFloatingLook(w, false);
                log(
                    "FLOAT " +
                        shortCaption(w) +
                        ": fits again, back in its place"
                );
            });
        } finally {
            if (saved) gapCache[ws.num] = saved;
            else delete gapCache[ws.num];
        }
    }
    // The user moved or resized a floating window (a drag, a key): it is theirs now.
    function noteMoved(key) {
        delete sizeFloat[key];
    }

    // Put every window of the workspace on its desktop and monitor: after Meta+Shift+N, a move
    // across monitors, or a monitor coming back. Our own moves are flagged so the handlers
    // below don't mistake them for someone else's.
    // >0 while relocate moves a window. KWin moves a modal dialog and its parent together and gives
    // them the new screen's current desktop as well: two desktops for a moment, which
    // desktopsChanged took for "made sticky" and dropped, adopted, and sent again (fuzzer I1).
    var relocating = 0;
    // A window being dragged, or one KWin moves along with it (the parent of a modal dialog being
    // dragged), is left where the pointer has it: the drag's end settles its workspace. Relocating
    // it mid-drag (any reconcile of its workspace) snapped the dialog back, or left the parent
    // tiled on the drop workspace but standing on the other monitor (fuzzer I2).
    function inDrag(w) {
        if (w.move || w.resize) return true;
        return workspace.windowList().some(function (d) {
            return d.modal && d.transientFor === w && (d.move || d.resize);
        });
    }
    // A window crossing to another monitor stays on all desktops until KWin says it arrived
    // (outputChanged, or 2 s): given its workspace's desktop at once, it is hidden on the monitor
    // it is still on, and a hidden client may never answer the move (Electron: VS Code left on
    // the other monitor with its desktop, KWin waiting on it, sendToOutput a no-op from then on; a
    // capture). window id -> the desktop it gets on arrival: `crossing`, declared at the top
    // (the end of a pass reads it).
    function relocate(ws, screen) {
        var desk = deskOf(ws.num);
        model
            .leaves(ws)
            .concat(model.floatingWindows(ws))
            .forEach(function (c) {
                var w = wins[c.win];
                if (!w) return;
                if (inDrag(w)) return;
                var key = id(w);
                // A sticky window stays on all desktops: KWin draws it on whatever its
                // output shows, which is where the model has it (pushSticky); only its output is set.
                if (c.sticky) {
                    if (w.output === screen || !w.onAllDesktops) return;
                    placing[key] = true;
                    relocating++;
                    try {
                        workspace.sendClientToScreen(w, screen);
                    } finally {
                        delete placing[key];
                        relocating--;
                    }
                    return;
                }
                if (
                    w.output === screen &&
                    w.desktops.length === 1 &&
                    w.desktops[0] === desk
                )
                    return;
                if (crossing[key]) {
                    crossing[key] = desk;
                    return;
                } // still crossing: arrives below
                untile(w);
                placing[key] = true;
                relocating++;
                try {
                    if (w.output !== screen) {
                        crossing[key] = desk;
                        w.onAllDesktops = true;
                        workspace.sendClientToScreen(w, screen);
                        if (w.output === screen) arrive(w);
                        else
                            later(2000, function () {
                                if (crossing[key]) {
                                    log(
                                        "CROSSING " +
                                            shortCaption(w) +
                                            ": no arrival in 2 s"
                                    );
                                    arrive(w);
                                }
                            });
                    } else {
                        w.desktops = [desk]; // after the screen: KWin gives a moved window that screen's desktop
                    }
                } finally {
                    delete placing[key];
                    relocating--;
                }
            });
    }
    // Its workspace's desktop now that it is on that monitor, then a pass to fit it.
    function arrive(w) {
        var key = id(w),
            desk = crossing[key];
        if (!desk) return;
        delete crossing[key];
        if (w.deleted) return;
        placing[key] = true;
        relocating++;
        try {
            w.desktops = [desk];
        } finally {
            delete placing[key];
            relocating--;
        }
        var con = model.byWin[key];
        if (con) schedule(Tree.wsOf(con));
    }

    // Logged, never thrown: the live tests fail on any "INVARIANT" line.
    function checkInvariants(ws, root, p, area) {
        var problems = [],
            inner = gaps(ws).inner;
        if (!sameRect(root.relativeGeometry, rootRect(area, ws)))
            problems.push("root not inset for the gaps");
        (function walk(t) {
            if (t.padding !== inner)
                problems.push("padding " + t.padding + ", gaps " + inner);
            if (
                !t.tiles.length &&
                t.windows.length > 1 &&
                multiTiles.indexOf(t) < 0
            )
                problems.push("tile holds " + t.windows.length + " windows");
            if (
                !t.tiles.length &&
                t.windows.length === 0 &&
                p &&
                barTiles.indexOf(t) < 0
            )
                problems.push("empty leaf tile");
            if (t.tiles.length) {
                var h = t.layoutDirection !== 2,
                    pos = h ? t.relativeGeometry.x : t.relativeGeometry.y;
                t.tiles.forEach(function (c) {
                    var g = c.relativeGeometry,
                        start = h ? g.x : g.y;
                    // A first side KWin pinned to the border under an inset root is intact (edgesIntact).
                    var pinnedStart = c === t.tiles[0] && start <= 0 && pos > 0;
                    if (Math.abs(start - pos) > 1e-3 && !pinnedStart)
                        problems.push(
                            "tiles overlap or leave a gap at " +
                                start.toFixed(3)
                        );
                    pos = start + (h ? g.width : g.height);
                });
            }
            t.tiles.forEach(walk);
        })(root);
        model.leaves(ws).forEach(function (leaf) {
            var w = wins[leaf.win];
            if (!visibleLeaf(leaf)) return;
            var t = expected[leaf.win];
            if (!t || t.windows.indexOf(w) < 0)
                problems.push("window " + w.caption + " not in its tile");
        });
        if (problems.length)
            log("INVARIANT ws " + ws.num + ": " + problems.join("; "));
    }

    // The model's description with window ids replaced by captions, for the log and the tests.
    function named(text) {
        return text.replace(/\{[0-9a-f-]+\}/g, function (key) {
            return wins[key]
                ? String(wins[key].caption).replace(/\s+/g, "_")
                : key;
        });
    }

    // The workspace's whole tree, kept by the effect for the next load (SetMemo): KWin's tiles hold
    // no focus order, last split layout or workspace_layout, and nothing of a split tab, all of
    // which i3's restart keeps. Told only when it changed; keyed by the desktop's id, which a
    // reload doesn't change.
    var memoTold = {};
    function tellMemo(ws) {
        if (!effectSeen) return;
        var floated = ws.floating
            .filter(function (fc) {
                return fc.rect && floatedOf(fc);
            })
            .map(function (fc) {
                return { spec: model.snapshot(fc.nodes[0]), rect: fc.rect };
            });
        var snap =
            ws.nodes.length || floated.length ? model.snapshot(ws) : null;
        if (snap && floated.length) snap.floated = floated;
        var key = deskOf(ws.num).id,
            json = snap ? JSON.stringify(snap) : "";
        if (memoTold[key] === json) return;
        memoTold[key] = json;
        callDBus(
            "org.kde.KWin",
            "/kwini3hold",
            "net.local.kwini3hold",
            "SetMemo",
            key,
            json
        );
    }
    // At load, with the effect's answer: each workspace whose tiled windows are exactly its
    // memo's is rebuilt from the memo, i3's tree whole. Returns the workspaces done, by number.
    function adoptMemos(m) {
        var done = {},
            present = {};
        if (!m || !m.memo) return done;
        workspace.windowList().forEach(function (w) {
            if (!w.deleted && w.desktops.length === 1)
                present[id(w)] = w.desktops[0];
        });
        Object.keys(model.workspaces).forEach(function (n) {
            var ws = model.workspaces[n],
                json = m.memo[deskOf(ws.num).id];
            if (!json) return;
            var memo;
            try {
                memo = JSON.parse(json);
            } catch (e) {
                return;
            }
            // Its floated containers whose windows are all still there, ahead of the floating
            // windows' own adoption (adoptRest), which then finds them in place.
            (memo.floated || []).forEach(function (f) {
                // Each still there, and still on this workspace's desktop (as specOf reads tiles).
                var all = model.specWindows(f.spec).every(function (k) {
                    return present[k] === deskOf(ws.num);
                });
                if (!all || !f.rect || !f.rect.out) return;
                var fc = model.adoptFloated(ws, f.spec);
                if (fc) fc.rect = f.rect;
            });
            var want = model.specWindows(memo).slice().sort(),
                have = model
                    .leaves(ws)
                    .map(function (c) {
                        return String(c.win);
                    })
                    .sort();
            if (
                want.length !== have.length ||
                want.some(function (k, i) {
                    return k !== have[i];
                })
            )
                return;
            model.adopt(ws, memo);
            done[n] = true;
            memoTold[deskOf(ws.num).id] = json;
            schedule(ws);
            log("MEMO " + n + " " + named(model.describe(ws.num)));
        });
        return done;
    }

    // ---- reading sizes back after a border drag ---------------------------------------------

    function readBack(ws) {
        // Each model node's extent is the union of its visible windows' frames; shares follow.
        // Clipped to the root's rect: with gaps a dragged outer side can pin a tile to the
        // screen's border (edgesIntact), and an outer edge is never a share.
        var area = areaOf(outputOf(ws), ws),
            e = gaps(ws).inset;
        var lo = { x: area.x + e.left, y: area.y + e.top },
            hi = {
                x: area.x + area.width - e.right,
                y: area.y + area.height - e.bottom,
            };
        function extent(c) {
            if (c.win !== null && c.type !== "ws") {
                var w = wins[c.win];
                if (!w || !visibleLeaf(c)) return null; // a fullscreen window out of the tiles has no extent
                var g = w.tile ? w.tile.absoluteGeometry : w.frameGeometry; // tiles: no size-step slack
                return {
                    x: Math.max(g.x, lo.x),
                    y: Math.max(g.y, lo.y),
                    x2: Math.min(g.x + g.width, hi.x),
                    y2: Math.min(g.y + g.height, hi.y),
                };
            }
            var e = null;
            if (c.layout === "tabbed" || c.layout === "stacked") {
                // A group's extent is its shown child's plus the bar above it; the children
                // behind share the shown one's tile, so their own shares are left alone.
                var shown = null,
                    n = 0;
                c.nodes.forEach(function (k) {
                    k._extent = null;
                    if (project(k)) n++;
                });
                for (var i = 0; i < c.focus.length && !shown; i++)
                    if (project(c.focus[i])) shown = c.focus[i];
                if (!shown) return null;
                e = extent(shown);
                shown._extent = e;
                if (e && n > 1)
                    e = {
                        x: e.x,
                        y: Math.max(
                            lo.y,
                            e.y - (c.layout === "stacked" ? n : 1) * BAR_ROW
                        ),
                        x2: e.x2,
                        y2: e.y2,
                    };
                return e;
            }
            c.nodes.forEach(function (k) {
                var r = extent(k);
                k._extent = r;
                if (!r) return;
                e = e
                    ? {
                          x: Math.min(e.x, r.x),
                          y: Math.min(e.y, r.y),
                          x2: Math.max(e.x2, r.x2),
                          y2: Math.max(e.y2, r.y2),
                      }
                    : r;
            });
            var vis = c.nodes.filter(function (k) {
                return k._extent;
            });
            if (vis.length > 1) {
                var size = function (r) {
                    return c.layout === "h" ? r.x2 - r.x : r.y2 - r.y;
                };
                var sum = vis.reduce(function (a, k) {
                    return a + size(k._extent);
                }, 0);
                var hidden = c.nodes
                    .filter(function (k) {
                        return !k._extent;
                    })
                    .reduce(function (a, k) {
                        return a + k.percent;
                    }, 0);
                if (sum > 0)
                    vis.forEach(function (k) {
                        k.percent = ((1 - hidden) * size(k._extent)) / sum;
                    });
            }
            return e;
        }
        extent(ws);
    }

    // ---- windows ---------------------------------------------------------------------------

    // A window kwin-i3 floats owns its keep-above flag, set here or not: after a reload the flag
    // the old instance set is still on the window, and must be cleared when it is un-floated, or
    // the window stays kept above (and in the floating colours) for good.
    function setFloatingLook(w, on) {
        var key = id(w);
        if (on) {
            lookFloating(w);
            return;
        }
        if (keptAbove[key]) {
            w.keepAbove = false;
            delete keptAbove[key];
        }
        tellFloating(w, false);
        tellDragFloating(key, false);
        tellFloated(key, false);
    }
    // A floating window's look: above the tiling ones on every workspace, as i3 (§7 L12); its
    // own decoration, or the frame in the floating colours with frameOnFloating. Again on every
    // pass, which also takes back a Keep Above the user cleared.
    function keepAboveOn(w) {
        if (!w.keepAbove) w.keepAbove = true;
        keptAbove[id(w)] = true;
    }
    function lookFloating(w) {
        var key = id(w);
        keepAboveOn(w);
        tellFloated(key, false);
        if (frameOn && Settings.get("frameOnFloating") && !w.fullScreen)
            takeBorder(w);
        else giveBorder(w);
        delete borderGone[key]; // the GTK 4 bounds are a tiled window's matter
        tellFloating(w, true);
        tellDragFloating(key, true);
    }
    function tellFloating(w, on) {
        var key = id(w);
        if (!frameOn || !effectSeen || told[key] === on) return;
        told[key] = on;
        callDBus(
            "org.kde.KWin",
            "/kwini3hold",
            "net.local.kwini3hold",
            "SetFloating",
            key,
            on
        );
    }

    // ---- the ring's colour class, indicator and hidden sides (§7 L3, L4, L6) ------
    // i3's x.c x_draw_decoration: `focused` for the focused window, `unfocused` otherwise. i3's
    // `focused_inactive` (a parent's last focus: the other output's focused window) is left out,
    // as unfocused: a third colour confused more than it told. The indicator: the
    // side where the next window opens, on a tiling window alone in its parent (x.c:585-599), the
    // workspace counting as a parent. Hidden sides: i3's hide_edge_borders (con.c
    // con_border_style_rect_without_title): smart, and smart_no_gaps with no outer gap, take a lone
    // window's whole ring (computeGaps leaves no room for it either); vertical, horizontal, both
    // hide a side where the window's tile is at the root's edge and the inner gap is 0 (i3's
    // con_adjacent_borders on the rendered rects: an outer gap moves the workspace's rect, an inner
    // gap moves the window off it; the ring's strip stays). Worked out for the
    // windows on the shown workspaces at the end of every pass, sent only when changed (the look
    // costs nothing per frame). Until told, and after a release, the effect colours by
    // KWin's active window (an empty class forgets a window).
    var ringTold = {};
    // A split key's window (the indicator only after Split H, Split V, Toggle
    // Split, until the focus leaves it or the split happens; ≠ i3, always on): shown once its side
    // is told, at the pass's end.
    var indicatorFor = null;
    // The tree's focused window, told to the effect whatever the frame (the banner is drawn on
    // it; plan.md, "Focus"). focusTold is cleared when an effect answers without it (reloaded).
    var focusTold = null;
    function tellFocused() {
        if (!effectSeen) return;
        var c = model.focused;
        if (c && c.type === "con" && c.win === null)
            c = model.descendFocused(c); // focus parent
        var key =
            c && c.win !== undefined && c.win !== null && wins[c.win]
                ? String(c.win)
                : "";
        if (focusTold === key) return;
        focusTold = key;
        callDBus(
            "org.kde.KWin",
            "/kwini3hold",
            "net.local.kwini3hold",
            "SetFocused",
            key
        );
    }
    // While the focus is a container or a workspace (focus parent), the helper is told the window
    // KWin keeps active in it: a press on that window, or focus follows mouse entering it, comes
    // back as "Window Pressed" (windowPressed), as KWin activates it no further. The same for a
    // modal dialog KWin keeps active in the focused window's place (standsIn).
    // The focused container's windows, when the focus is a tiled container (i3's focus parent):
    // Meta+Shift+left on one floats the container whole (§9 G16). "" for a window or a workspace.
    function tellSelection() {
        var ids = selection()
            ? model
                  .leaves(model.focused)
                  .map(function (l) {
                      return l.win;
                  })
                  .join(" ")
            : "";
        if (selectionTold === ids) return;
        selectionTold = ids;
        callDBus(DRAG[0], DRAG[1], DRAG[2], "SetSelection", ids);
    }
    // A container of one window is that window's (G5), as a floating one alone is KWin's.
    function selection() {
        var f = model.focused;
        return f &&
            f.type === "con" &&
            f.win === null &&
            !floats(f) &&
            Tree.wsOf(f) &&
            model.leaves(f).length > 1
            ? f
            : null;
    }
    // The selection as it is drawn: its windows' frames and the bars of the groups inside it,
    // each a tile of its own above its windows (projectGroup).
    // A tiled group's bar as drawn: its rows' height whatever the gaps, from its tile's top edge
    // as a neighbour's ring has it (the window's place less the ring's room) to the shown child's
    // ring, which is the bar tile's height below. i3's bar is the group's, inside the gaps'
    // inset, flush on the child (gaps.c:62-71, render.c:474-477): the padding KWin puts round
    // the bar tile is no gap of i3's.
    function tiledBarRect(b, ws) {
        var g = windowRect(b.tile),
            d = gaps(ws),
            f = (d.inner - d.gap) / 2;
        var kids = b.con.nodes.filter(function (k) {
            return project(k);
        }).length;
        return {
            x: g.x - f,
            y: g.y - f,
            width: g.width + 2 * f,
            height: BAR_ROW * (b.con.layout === "stacked" ? kids : 1),
        };
    }
    function selectionRect(sel) {
        var r = conRect(sel),
            ws = Tree.wsOf(sel);
        (barsOf[ws.num] || []).forEach(function (b) {
            if (
                b.rect ||
                !b.tile ||
                (b.con !== sel && !Tree.hasParent(b.con, sel))
            )
                return;
            var g = tiledBarRect(b, ws);
            if (!g || g.width <= 0 || g.height <= 0) return;
            var x1 = Math.max(r.x + r.width, g.x + g.width),
                y1 = Math.max(r.y + r.height, g.y + g.height);
            r = {
                x: Math.min(r.x, g.x),
                y: Math.min(r.y, g.y),
                width: 0,
                height: 0,
            };
            r.width = x1 - r.x;
            r.height = y1 - r.y;
        });
        return r;
    }
    function tellFocusParent() {
        var f = model.focused,
            a = workspace.activeWindow,
            key = "";
        if (standsIn(a)) key = id(a);
        else if (
            f &&
            (f.type === "ws" || (f.type === "con" && f.win === null)) &&
            a &&
            !a.deleted &&
            model.byWin[id(a)]
        )
            for (var p = model.byWin[id(a)].parent; p; p = p.parent)
                if (p === f) {
                    key = id(a);
                    break;
                }
        if (focusParentTold === key) return;
        focusParentTold = key;
        callDBus(DRAG[0], DRAG[1], DRAG[2], "SetFocusParent", key);
    }
    // i3 focuses the window pressed (click.c route_click step 3, con_activate) or, with focus
    // follows mouse, entered (handlers.c handle_enter_notify), the container chosen with focus
    // parent included (§5 B1, B3).
    function windowPressed() {
        var a = workspace.activeWindow,
            c = a && !a.deleted ? model.byWin[id(a)] : null,
            f = model.focused;
        if (!c || !f || c === f) return;
        log(
            "PRESSED " + shortCaption(a) + ": the focus leaves " + conCaption(f)
        );
        model.focusWin(id(a));
        schedule(Tree.wsOf(c));
    }
    function tellRings() {
        var flash = indicatorFor;
        indicatorFor = null;
        tellFocused();
        tellFocusParent();
        tellSelection();
        if (!frameOn || !effectSeen) return;
        var hide = Settings.get("hideEdgeBorders");
        // i3 draws every window in the focused container as focused (x.c: con_inside_focused).
        function cls(c) {
            for (var p = c; p; p = p.parent)
                if (p === model.focused) return "focused";
            return "unfocused";
        }
        function send(key, c, ind, hidden) {
            var v = c + "|" + ind + "|" + hidden;
            if (ringTold[key] === v) return;
            ringTold[key] = v;
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetRing",
                key,
                c,
                ind,
                hidden
            );
        }
        workspace.screens.forEach(function (s) {
            var ws =
                model.workspaces[deskNum(workspace.currentDesktopForScreen(s))];
            if (!ws || outputOf(ws).name !== s.name) return;
            var g = gaps(ws),
                root = workspace.rootTile(s, deskOf(ws.num));
            model.leaves(ws).forEach(function (c) {
                var w = wins[c.win];
                if (!w) return;
                var pl = c.parent.layout,
                    ind =
                        c.parent.nodes.length === 1 &&
                        (pl === "h" || pl === "v")
                            ? pl === "h"
                                ? "right"
                                : "bottom"
                            : "",
                    sides = [];
                if (!g.ring) sides = ["top", "right", "bottom", "left"];
                else if (
                    (hide === "vertical" ||
                        hide === "horizontal" ||
                        hide === "both") &&
                    w.tile &&
                    root &&
                    g.gap === 0
                ) {
                    var r = w.tile.relativeGeometry,
                        rr = root.relativeGeometry;
                    var eq = function (a, b) {
                        return Math.abs(a - b) < 1e-7;
                    };
                    if (hide !== "horizontal") {
                        if (eq(r.x, rr.x)) sides.push("left");
                        if (eq(r.x + r.width, rr.x + rr.width))
                            sides.push("right");
                    }
                    if (hide !== "vertical") {
                        if (eq(r.y, rr.y)) sides.push("top");
                        if (eq(r.y + r.height, rr.y + rr.height))
                            sides.push("bottom");
                    }
                }
                send(c.win, cls(c), ind, sides.join(" "));
            });
            model.floatingWindows(ws).forEach(function (c) {
                if (!wins[c.win]) return;
                // i3's x.c:589-591: alone in a split, the floating container itself not counting
                // (L4, L10a); a window floating alone (L10, L11) has none, nor one left alone in a
                // floated split, which is KWin's.
                var pl = c.parent.layout,
                    ind =
                        floatedOf(c) &&
                        c.parent.type !== "floating" &&
                        c.parent.nodes.length === 1 &&
                        (pl === "h" || pl === "v")
                            ? pl === "h"
                                ? "right"
                                : "bottom"
                            : "";
                send(c.win, cls(c), ind, "");
            });
        });
        if (flash && flash.win !== null && wins[flash.win])
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "ShowIndicator",
                flash.win
            );
    }
    // The bars of the shown workspaces' groups, for the effect to draw (SetBar): painted with the
    // window the group shows (its focused one), at the bar tile's place. A tab's title is its
    // window's caption; a container's, i3's tree representation (con_get_tree_representation:
    // "H[alacritty firefox]", each window by its class instance), without i3's "i3: " prefix,
    // the bracket being mark enough. A Wayland window may have no instance: its class then,
    // where i3 writes "noinstance". The group's shown tab in the focused colour when the focus
    // is in the group, as i3's `focused` against `focused_inactive`. Told only when something
    // changed.
    var LETTERS = { h: "H", v: "V", tabbed: "T", stacked: "S" };
    function barTitle(c) {
        if (c.win !== null)
            return wins[c.win] ? String(wins[c.win].caption) : "";
        return treeTitle(c);
    }
    function treeTitle(c) {
        if (c.win !== null) {
            var w = wins[c.win];
            return w
                ? String(w.resourceName || w.resourceClass || "noinstance")
                : "nowin";
        }
        return LETTERS[c.layout] + "[" + c.nodes.map(treeTitle).join(" ") + "]";
    }
    function tellBars() {
        if (!effectSeen) return;
        var want = {},
            helper = [],
            perWindow = {},
            span = {};
        barGroups = {};
        shownWorkspaces().forEach(function (v) {
            (barsOf[v.ws.num] || [])
                .concat(floatedBars[v.ws.num] || [])
                .forEach(function (b) {
                    var con = b.con;
                    if (Tree.wsOf(con) !== v.ws) return; // gone since its pass
                    var kids = con.nodes.filter(function (k) {
                            return project(k);
                        }),
                        shown = null;
                    for (var i = 0; i < con.focus.length && !shown; i++)
                        if (kids.indexOf(con.focus[i]) >= 0)
                            shown = con.focus[i];
                    if (kids.length < 2 || !shown) return;
                    var leaf = b.rect ? topLeftLeaf(shown) : shownWindow(shown),
                        w = leaf && leaf.win !== null ? wins[leaf.win] : null;
                    // A tiled group's bar is its bar tile, drawn with the shown window's tile; a
                    // floated group's is the strip layFloated left above it, drawn with the window.
                    var t = w && !b.rect && expected[leaf.win];
                    if (!w || (!b.rect && (!t || t.windows.indexOf(w) < 0)))
                        return;
                    // A floated window's target, as a tiled one's tile: its frame may not have landed.
                    var a = b.rect
                            ? floatedLaid[leaf.win] || w.frameGeometry
                            : windowRect(t),
                        r = b.rect || tiledBarRect(b, v.ws),
                        inside = false;
                    for (var p = model.focused; p; p = p.parent)
                        if (p === con) inside = true;
                    // With rounded corners (the ring drawn: not the title-bar look), the topmost bar's
                    // top corners rounded, and the notches between a rounded ring right under it and
                    // its bottom corners filled in the bar's colour (hold.h SetBar).
                    var rounded =
                            Settings.get("roundedCorners") &&
                            (b.rect || tiledRing()),
                        extra = "";
                    if (rounded && !underBar(con)) extra += " round";
                    if (rounded && ringOnTop(shown, false))
                        extra += " fill-left";
                    if (rounded && ringOnTop(shown, true))
                        extra += " fill-right";
                    // Groups nested in one another show the same window, each with its own bar (i3
                    // draws every tabbed container's decorations): the first by the window's id, the
                    // next "id#1", "id#2" (plugin/hold.h SetBar).
                    var key = id(w),
                        n = perWindow[key] || 0;
                    perWindow[key] = n + 1;
                    if (n > 0) key += "#" + n;
                    barGroups[key] = con;
                    // A floated group's bar follows its window's width on every frame, as i3 draws the
                    // decorations again at each step of a floating resize (the helper's, with no pass).
                    // As a ratio of the window's width (in 1/100000), which the helper's scaling keeps.
                    span[key] = b.rect
                        ? Math.round((r.width / a.width) * 100000)
                        : null;
                    // A floated group's bar: 2 with a neighbour above inside its container, which a
                    // plain press resizes against (route_click step 6, from the tab pressed, past its
                    // group: resize_find_tiling_participants), else 1 (plugin/tilingdrag.h SetBars).
                    var floated = b.rect
                        ? model.resizeParticipants(shown, Tree.UP)
                            ? 2
                            : 1
                        : 0;
                    helper.push(
                        [
                            key,
                            Math.round(r.x),
                            Math.round(r.y),
                            Math.round(r.width),
                            Math.round(r.height),
                            con.layout === "stacked" ? 1 : 0,
                            kids.length,
                            floated,
                        ].join(" ")
                    );
                    want[key] = [
                        Math.round(r.x - a.x),
                        Math.round(r.y - a.y),
                        Math.round(r.width),
                        Math.round(r.height),
                        con.layout === "stacked",
                        kids.indexOf(shown),
                        (inside ? "focused" : "unfocused") + extra,
                        kids.map(barTitle).join("\u001f"),
                    ];
                });
        });
        Object.keys(barTold).forEach(function (key) {
            if (want[key]) return;
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetBar",
                key,
                0,
                0,
                0,
                0,
                false,
                0,
                "",
                ""
            );
            delete barTold[key];
        });
        Object.keys(want)
            .concat(Object.keys(spanTold))
            .forEach(function (key) {
                var on = span[key] !== undefined && span[key] !== null;
                if (
                    on === !!spanTold[key] &&
                    (!on || spanTold[key] === span[key])
                )
                    return;
                if (on) spanTold[key] = span[key];
                else delete spanTold[key];
                callDBus(
                    "org.kde.KWin",
                    "/kwini3hold",
                    "net.local.kwini3hold",
                    "SetBarSpan",
                    key,
                    on,
                    on ? span[key] : 0
                );
            });
        Object.keys(want).forEach(function (key) {
            var b = want[key],
                spec = JSON.stringify(b);
            if (barTold[key] === spec) return;
            barTold[key] = spec;
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetBar",
                key,
                b[0],
                b[1],
                b[2],
                b[3],
                b[4],
                b[5],
                b[6],
                b[7]
            );
        });
        tellBarsToHelper(helper.join("\n"));
    }
    // The helper takes presses and scrolls on the bars (plugin/tilingdrag.h SetBars); without the
    // effect the bars aren't drawn, and aren't told.
    function tellBarsToHelper(spec) {
        if (barsHelperTold === spec) return;
        barsHelperTold = spec;
        callDBus(DRAG[0], DRAG[1], DRAG[2], "SetBars", spec);
    }

    // A press or a scroll on a group's bar (the helper's hidden "Tab Click" action, then TabEvent).
    // i3's route_click (click.c): a scroll goes to the next or previous tab, its focused window; a
    // press on a tab focuses that tab's focused window, but when the focus is in that tab already
    // (and isn't the tab itself) the tab itself, and a press on the tab focused that way the
    // window again: so a group of windows can be selected by a second click.
    function tabEvent() {
        callDBus(
            DRAG[0],
            DRAG[1],
            DRAG[2],
            "TabEvent",
            guard("tab event", function (s) {
                var f = String(s).split(" "),
                    con = barGroups[f[1]];
                if (!con || f.length !== 3 || Tree.wsOf(con) === null) return;
                var kids = con.nodes.filter(function (k) {
                    return project(k);
                });
                var current = null;
                for (var i = 0; i < con.focus.length && !current; i++)
                    if (kids.indexOf(con.focus[i]) >= 0) current = con.focus[i];
                var to;
                if (f[0] === "scroll") {
                    var at = kids.indexOf(current) + Number(f[2]);
                    to = model.descendFocused(kids[at] || current);
                } else {
                    var tab = kids[Number(f[2])];
                    if (!tab) return;
                    var focused = model.focused,
                        inside = false;
                    for (
                        var p = focused ? focused.parent : null;
                        p;
                        p = p.parent
                    )
                        if (p === tab) inside = true;
                    // i3 descends through focus_head to the end, past the focus itself (click.c:268).
                    var leaf = shownWindow(tab);
                    to = focused === tab || !inside ? leaf : tab;
                    // A drag from this press drags the tab, not the window shown before it: a tab
                    // that is a container whole, as i3 drags the con whose decoration was pressed.
                    tabDrag = { key: f[1].split("#")[0], con: tab }; // the window's id (State's)
                }
                if (!to) return;
                model.activate(to);
                schedule(Tree.wsOf(to));
                wantFocus(true);
                log("TAB " + f[0] + " " + f[2] + ": " + conCaption(to));
            })
        );
    }

    function forgetRings() {
        Object.keys(ringTold).forEach(function (key) {
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetRing",
                key,
                "",
                "",
                ""
            );
        });
        ringTold = {};
        if (effectSeen)
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "ClearBars"
            );
        barTold = {};
        if (effectSeen)
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetFocused",
                ""
            );
        focusTold = null;
    }

    // How tiled windows look, with the effect there: without their
    // border in "frame" and "bare", and the ring and its room in the tiles in "frame" only.
    // Without the effect, title bars whatever tiledLook says.
    function tiledBorderless() {
        return frameOn && Settings.get("tiledLook") !== "titlebars";
    }
    function tiledRing() {
        return frameOn && Settings.get("tiledLook") === "frame";
    }
    function tiledBorder(w) {
        if (tiledBorderless() || (frameOn && inBarGroup(w))) takeBorder(w);
        else giveBorder(w);
    }
    // In a tabbed or stacked group that shows its bar (more than one child placed): i3's tab is
    // then the window's only decoration (x.c draws the child's title in the tab), so in the
    // titlebars look too the window's own title bar goes while it is in the group.
    function inBarGroup(w) {
        var c = model.byWin[id(w)];
        if (!c || c.type !== "con" || floatsAlone(c)) return false;
        for (
            var p = c.parent;
            p && p.type !== "ws" && p.type !== "floating";
            p = p.parent
        ) {
            if (
                (p.layout === "tabbed" || p.layout === "stacked") &&
                p.nodes.filter(function (k) {
                    return project(k);
                }).length > 1
            )
                return true;
        }
        var ws = Tree.wsOf(c);
        return (
            !floats(c) &&
            !!ws &&
            (ws.layout === "tabbed" || ws.layout === "stacked") &&
            ws.nodes.filter(function (k) {
                return project(k);
            }).length > 1
        );
    }
    // The effect draws the ring as the script says, so the ring and the tiles' room for it change
    // in the same pass.
    function tellRing() {
        if (frameOn)
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetTiledRing",
                tiledRing()
            );
    }

    // A tiled window's border, while the effect draws the frame. Read
    // back: a window rule that forces a border wins, and that window then keeps
    // its title bar. Re-asserted on every pass (the window menu, borderlessMaximizedWindows).
    // A window already without one (a reload's predecessor took it, a session restore) is
    // recorded too: kwin-i3 gives it back when the window stops being tiled.
    function takeBorder(w) {
        if (!frameOn || w.fullScreen) return;
        var key = id(w);
        if (!w.noBorder) {
            // Only a border that exists: a window drawing its own title bar has frame = client,
            // and KWin would store "no border" for it all the same (setDecorationPolicy), which
            // the effect reads as a border taken.
            // A title bar just given back (floated, then tiled again before the app answered) isn't
            // there yet either: noted, and the pass that takes it comes when it lands (probed:
            // a 0.5 s client kept its title bar for good).
            if (!serverDecorated(w)) {
                borderDue[key] = true;
                return;
            }
            // The bounds KWin sent with the border (refitOnFrameChange): the placement area less
            // the border, as sendRoleConfigure has it.
            var f = w.frameGeometry,
                c = w.clientGeometry,
                area = workspace.clientArea(KWin.PlacementArea, w);
            var bounds = {
                width: area.width - (f.width - c.width),
                height: area.height - (f.height - c.height),
                first: true,
            };
            w.noBorder = true;
            delete borderDue[key];
            if (!w.noBorder) return; // a rule forces the border
            if (!isX11(w)) borderGone[key] = bounds;
        }
        tookBorder[key] = true;
    }
    function serverDecorated(w) {
        var f = w.frameGeometry,
            c = w.clientGeometry;
        return (
            !!c &&
            (Math.abs(f.width - c.width) > 0.5 ||
                Math.abs(f.height - c.height) > 0.5)
        );
    }
    function giveBorder(w) {
        var key = id(w);
        delete borderGone[key];
        delete borderDue[key];
        if (!tookBorder[key]) return;
        delete tookBorder[key];
        if (!w.deleted && w.noBorder) w.noBorder = false;
    }

    // What a rule's `__focused__` compares with (Rules.matches): the model's focused window and
    // workspace, before a newcomer takes the focus, as i3's `focused` at manage.
    function focusCtx(ctx) {
        ctx = ctx || {};
        var f = model.focused,
            fw = focusedWs();
        ctx.focused =
            f && f.win !== null && f.win !== undefined
                ? wins[f.win] || null
                : null;
        ctx.focusedWs = fw ? fw.num : null;
        return ctx;
    }
    // The focused workspace, or null (no focus yet).
    function focusedWs() {
        var f = model.focused;
        return f ? (f.type === "ws" ? f : Tree.wsOf(f)) : null;
    }
    // The workspace a window that just appeared gets (the rules in
    // Placement.target): a modal dialog goes with its parent (C3), one that asked for
    // a hidden desktop keeps it (C4), any other opens on the focused workspace (C1), wherever
    // KWin's active output put it. The switch KWin made to activate it is undone (C2), unless it
    // asked. A modal dialog is given its parent's desktop directly, never relocate's move via all
    // desktops, which would take the parent along (probed: KWin ties the two in setDesktops).
    // -> { ws, why } or null (not on one desktop, as wsForWindow).
    function placeNew(w) {
        if (!w.output || (w.desktops.length !== 1 && !w.onAllDesktops))
            return null;
        // On all desktops (sticky): as a window on the desktop its output shows;
        // the push then keeps it on whatever that output shows.
        var desk = w.onAllDesktops
            ? deskNum(workspace.currentDesktopForScreen(w.output))
            : deskNum(w.desktops[0]);
        if (desk < 1) return null;
        var parent =
            w.modal && w.transientFor && !w.transientFor.deleted
                ? model.byWin[id(w.transientFor)]
                : null;
        var fws = focusedWs();
        var outputs = workspace.screens.map(function (s) {
            return {
                name: s.name,
                shows: deskNum(workspace.currentDesktopForScreen(s)),
            };
        });
        // i3's `assign` first (§11 N12; manage.c:289-317): to workspace N, shown or not, or to an
        // output's visible workspace; an output that isn't connected leaves the rule aside.
        var t = null,
            assigned = Rules.assignFor(w, focusCtx());
        if (assigned && assigned.workspace) {
            Workspaces.ensure(assigned.workspace);
            if (deskOf(assigned.workspace)) {
                // An empty hidden one has no lasting home (§4 W4), as for the keys.
                var am = model.workspaces[assigned.workspace];
                if (
                    !hasHome(assigned.workspace) ||
                    !(
                        (am && holdsWindows(am)) ||
                        Workspaces.showing(assigned.workspace)
                    )
                )
                    claimHome(
                        assigned.workspace,
                        fws ? outputOf(fws) : w.output
                    );
                t = { ws: assigned.workspace, why: "assign" };
            }
        }
        // An output assignment on top, as i3's con_move_to_output_name after the workspace one:
        // that output's visible workspace, if the output is here. A direction counts from the
        // window's own output, the workspace rule's if one matched (get_output_for_con).
        var from = t
            ? outputOfNum(t.ws)
            : fws
              ? outputOf(fws)
              : workspace.activeScreen;
        var assignedOut =
            assigned && assigned.output
                ? outputNamed(assigned.output, from)
                : null;
        if (assignedOut) {
            var shown = deskNum(workspace.currentDesktopForScreen(assignedOut));
            if (shown >= 1) t = { ws: shown, why: "assign" };
        }
        if (!t)
            t = Placement.target(
                {
                    desk: desk,
                    modal: !!w.modal,
                    parentWs: parent ? Tree.wsOf(parent).num : null,
                },
                Placement.shownBefore(outputs, pendingShown),
                fws ? fws.num : null
            );
        // On, or asking for, a virtual desktop past 10: not kwin-i3's (decision 9), so the focused
        // workspace, as any new window (C1).
        if (t.ws > NAMES.length) {
            if (!fws) return null;
            t = { ws: fws.num, why: "focused" };
        }
        var e = Placement.claim(pendingShown, w.output.name, desk);
        if (e && t.why !== "asked" && e.previous >= 1 && deskOf(e.previous)) {
            showOn(deskOf(e.previous), w.output);
            log(
                "SHOWN " +
                    w.output.name +
                    " " +
                    e.previous +
                    " again: a new window's switch, undone"
            );
        }
        if (!hasHome(t.ws)) claimHome(t.ws, w.output);
        var ws = wsModel(t.ws);
        if (t.why === "parent" && w.desktops[0] !== deskOf(t.ws)) {
            var key = id(w);
            placing[key] = true;
            relocating++;
            try {
                w.desktops = [deskOf(t.ws)];
            } finally {
                delete placing[key];
                relocating--;
            }
        }
        return { ws: ws, why: t.why };
    }

    // i3's rule for a new window under a fullscreen one (manage.c, "fs != NULL, not focusing"):
    // it opens behind and gets no focus, unless it is the fullscreen window's own transient
    // (popup_during_fullscreen smart, con_find_transient_for_window: the transientFor chain
    // reaches it). KWin activated it before windowAdded (workspace.cpp addWaylandWindow), and a
    // fullscreen window is on top only while active (Window::isActiveFullScreen), so the focus is
    // handed straight back from the handler: one event-loop turn, nothing painted in between.
    // Only for a window that just appeared (`fresh`): adoptWindow also runs from reclassify,
    // desktopsChanged and a reload, where it must not pull focus from a window in use. Not on a
    // hidden workspace: activating a window there switches its monitor's desktop (activation.cpp,
    // SwitchToOtherDesktop). Another app's dialog opens behind too (§5 C5).
    function transientOf(w, main) {
        for (
            var t = w.transientFor, n = 0;
            t && n < 16;
            t = t.transientFor, n++
        )
            if (t === main) return true;
        return false;
    }
    // KWin activates a new window's modal dialog in its place (activation.cpp, findModal): the
    // newcomer counts as activated when its modal child is (87-new-window-placement, part 4).
    function activatedNow(w) {
        if (w.active) return true;
        var a = workspace.activeWindow;
        return !!(a && a.modal && transientOf(a, w));
    }
    // KWin activates a window's modal dialog in its place (findModal): true when `a`, its active
    // window, is such a dialog of the window the tree's focus comes down to (a focused container's
    // by its focus stack). The tree's focus then stays where it is, as i3's would (§5 A8). Only
    // with the helper: KWin says nothing of a press on the window it has active, and without the
    // helper's word (tellFocusParent, windowPressed) the focus would stay off a dialog in use,
    // and Close would take the window behind it.
    function standsIn(a) {
        var f = model.focused;
        if (
            helperLoaded !== true ||
            !a ||
            a.deleted ||
            !a.modal ||
            !f ||
            f.type !== "con"
        )
            return false;
        var w = wins[model.focusedLeaf().win];
        return !!w && w !== a && transientOf(a, w);
    }
    // i3's popup_during_fullscreen (manage.c:424-528; §10 V6): `smart`, the
    // fullscreen window's own transient (its transientFor chain reaches it) takes the focus;
    // `ignore`, nothing does; `leave_fullscreen`, a transient of any window ends the fullscreen
    // instead (con_disable_fullscreen) and opens without the focus; `all`, a floating newcomer
    // (`kind`: i3's want_floating) takes it.
    function keepsFullscreenFocus(w, ws, fresh, kind) {
        // A newcomer that opens fullscreen itself (mpv --fs, a game) takes the workspace's
        // fullscreen over, as in i3 (manage.c: con_toggle_fullscreen, fs = NULL): no hand-back.
        if (!fresh || !activatedNow(w) || w.fullScreen) return null;
        var fs = model.fullscreenOn(ws);
        if (!fs || fs.win === id(w) || !wins[fs.win]) return null;
        var how = Settings.get("popupDuringFullscreen");
        if (how === "smart" && transientOf(w, wins[fs.win])) return null;
        if (how === "all" && kind !== "tiling") return null;
        if (how === "leave_fullscreen" && w.transient) {
            log(
                "FULLSCREEN " +
                    wins[fs.win].caption +
                    ": ends for " +
                    w.caption +
                    " (leave_fullscreen)"
            );
            wins[fs.win].fullScreen = false; // fullScreenChanged then clears the tree's flag
        }
        if (workspace.currentDesktopForScreen(outputOf(ws)) !== deskOf(ws.num))
            return null;
        return wins[fs.win];
    }

    // An activation KWin made on its own, of an existing window on a workspace with another
    // window fullscreen (Alt+Tab, the task manager, an app's request, a click): i3's
    // con_activate_unblock (handlers.c:782-804, con.c:302-309) ends that fullscreen and focuses
    // the window, tiling or floating (§10 V6b). Not KWin's pick at a close (the close's pass
    // decides, §5 C7), and not the fullscreen window's own modal dialog: KWin activates it in its
    // parent's place (activation.cpp findModal, §5 C5), so it is how the fullscreen window itself
    // is reached (reason (a)). The pass then ends KWin's fullscreen (endFullscreen).
    function unblocksFullscreen(w) {
        var con = model.byWin[id(w)];
        if (!con || closingTree) return null;
        var fs = model.fullscreenOn(Tree.wsOf(con));
        if (!fs || fs === con || !wins[fs.win]) return null;
        if (w.modal && transientOf(w, wins[fs.win])) return null;
        return con;
    }

    // The tree owns fullscreen (decision 3): a window KWin holds fullscreen that the model no
    // longer does (a second one went fullscreen, con_enable_fullscreen, con.c:1269-1276; an
    // activation unblocked it; a move brought another in, T10, T24) leaves KWin's fullscreen too.
    function endFullscreen(ws) {
        model
            .leaves(ws)
            .concat(model.floatingWindows(ws))
            .forEach(function (c) {
                var w = wins[c.win];
                if (!w || !w.fullScreen || c.fullscreen) return;
                log(
                    "FULLSCREEN " +
                        shortCaption(w) +
                        ": ends, the tree's fullscreen is another's"
                );
                w.fullScreen = false;
            });
    }

    function adoptWindow(w, fresh) {
        var key = id(w);
        if (wins[key]) return;
        // Kept out of the tree by its kind (dock, root, override-redirect; §3): a Normal
        // one is watched, since a later change of class, transience or desktops can bring it in
        // (reclassify).
        if (Rules.keptOut(w)) {
            if (w.normalWindow && !w.deleted) connectWindow(w);
            return;
        }
        // The workspace first (placeNew, `assign` included), then the kind: a `workspace`
        // criterion sees the workspace the window opens on, as i3's run_assignments runs after
        // the window is placed.
        var fws = focusedWs(),
            placed = fresh ? placeNew(w) : null;
        var ws = placed ? placed.ws : fresh ? null : wsForWindow(w);
        if (!ws) {
            connectWindow(w);
            return;
        }
        if (!ruleRan[key]) ruleRan[key] = {};
        var kind = Rules.classify(
            w,
            focusCtx({
                ws: ws.num,
                current: null,
                ran: ruleRan[key],
                crossing: !!crossing[key],
            })
        );
        // Minimized and on all desktops, found at a load or a rebuild: a scratchpad window kwin-i3
        // hid (its one mark KWin keeps), so back in __i3_scratch, as i3's restore keeps it
        // (§12). Not while relocate carries a window across outputs on all desktops.
        var hidden = !fresh && w.minimized && w.onAllDesktops && !crossing[key];
        if (hidden) kind = "floating";
        // A window on all desktops that a rule tiles (`floating disable`, as i3's for_window over
        // its sticky float): off all desktops onto its workspace first, KWin's tiles being one
        // desktop's (§3 R3, X4).
        if (
            kind === "tiling" &&
            w.onAllDesktops &&
            !crossing[key] &&
            deskOf(ws.num)
        ) {
            placing[key] = true;
            relocating++;
            try {
                w.desktops = [deskOf(ws.num)];
            } finally {
                delete placing[key];
                relocating--;
            }
            log(
                "STICKY " +
                    shortCaption(w) +
                    " tiled by a rule: on workspace " +
                    ws.num
            );
        }
        // Not just appeared (a load, a window taken back after a desktop change), in no tile and
        // kept above: a window kwin-i3 had floating, the flag being the one durable mark of it,
        // so it stays floating whatever the rules say. So does one that left the tree floating
        // (droppedFloating): i3's con keeps its kind while its window is managed.
        if (
            kind === "tiling" &&
            !fresh &&
            !w.tile &&
            (w.keepAbove || atLoadFloating[key] || droppedFloating[key])
        )
            kind = "floating";
        // No border and not to be framed: a session restore of one kwin-i3 took, or a reload
        // after the effect went. Given back; a rule forcing it wins anyway.
        if (w.noBorder && !(tiledBorderless() && kind === "tiling"))
            w.noBorder = false;
        wins[key] = w;
        delete droppedFloating[key];
        if (!w.fullScreen && w.maximizeMode !== 0) w.setMaximize(false, false);
        recordUntiled(w);
        var fs = keepsFullscreenFocus(w, ws, fresh, kind);
        if (fresh) opening[key] = fs || true;
        // i3's manage.c:437: a newcomer takes the focus only on the focused output's visible
        // workspace (§5 C1, C3); one that asked for its desktop takes it there (C4). Otherwise
        // the focus goes back to what had it (KWin activated the window already). A newcomer
        // whose modal dialog KWin activated in its place (activatedNow) takes its place in the
        // focus order right behind the dialog, as i3 focuses a window at its opening before its
        // dialog: without it, a close beside them went to an older window (step A).
        var visibleHere =
            workspace.currentDesktopForScreen(outputOf(ws)) === deskOf(ws.num);
        var takes =
            !placed ||
            placed.why === "asked" ||
            Placement.takesFocus(
                visibleHere,
                !fws || outputOf(ws) === outputOf(fws),
                !!fws
            );
        // i3's nc->sticky, from the window (manage.c:486-490); not while relocate carries it.
        var sticky = w.onAllDesktops && !crossing[key];
        if (kind === "floating" && hidden) {
            model.toScratch(model.openFloating(key, ws));
            setFloatingLook(w, true);
        } else if (kind === "floating") {
            model.setSticky(model.openFloating(key, ws), sticky);
            setFloatingLook(w, true);
            if (fresh) clampFloating(w);
        } else {
            // By the focused window's shape (autoSplit) only for one that takes the focus: others
            // would halve the same window again and again.
            var byShape =
                fresh &&
                takes &&
                activatedNow(w) &&
                Settings.get("autoSplit") &&
                !model.fullscreenOn(ws);
            model.open(key, ws, byShape ? areaOf(outputOf(ws), ws) : null); // under a fullscreen window: second in the focus stack
            untiledYet[key] = true;
        }
        if (w.fullScreen && !hidden) model.setFullscreen(key, true);
        var restored = w.minimized && !hidden && undoMinimize(w);
        if (w.minimized && !hidden) model.setMinimized(key, true);
        connectWindow(w);
        // popup_during_fullscreen all: a floating newcomer under its workspace's fullscreen window
        // takes the focus wherever that workspace is visible, any output (manage.c:520); i3's
        // invisible-workspace rule still holds (manage.c:609).
        var fsHere = model.fullscreenOn(ws);
        if (
            !takes &&
            visibleHere &&
            kind !== "tiling" &&
            fsHere &&
            fsHere.win !== key &&
            Settings.get("popupDuringFullscreen") === "all"
        )
            takes = true;
        var active = workspace.activeWindow,
            viaModal = !w.active && activatedNow(w) && active ? active : null;
        if ((activatedNow(w) || (fresh && restored)) && !fs) {
            if (takes) {
                model.focusWin(key);
                if (viaModal && model.byWin[id(viaModal)])
                    model.focusWin(id(viaModal));
            } else wantFocus();
        }
        log(
            "ADD " +
                w.caption +
                " " +
                kind +
                (hidden
                    ? " scratchpad"
                    : kind === "floating" && sticky
                      ? " sticky"
                      : "") +
                " ws " +
                ws.num +
                (placed
                    ? " (" + placed.why + (takes ? "" : ", no focus") + ")"
                    : "")
        );
        if (fs) {
            workspace.activeWindow = fs; // windowActivated then tells the model, as for any activation
            log(
                "FULLSCREEN " +
                    fs.caption +
                    ": keeps the focus over " +
                    w.caption
            );
        }
        // A newcomer on its way to another output or desktop stays hidden until it is placed:
        // the pass that moves it waits for the effect to have it.
        var moving =
            placed &&
            (w.output !== outputOf(ws) || w.desktops[0] !== deskOf(ws.num));
        if (moving && frameOn)
            holdNew(w, 200, function () {
                schedule(ws);
            });
        else schedule(ws);
    }

    // The effect hides a new window for 20 ms by itself, until its tile places it (hold.cpp
    // onAdded). A newcomer kwin-i3 moves to another output or desktop would show at KWin's spot
    // first: the effect is told to keep it hidden up to `ms` (HoldNew), and `then` (the pass
    // that moves it) runs once the effect has that, or after 50 ms with no answer (a slow
    // reply). After the pass, HoldNew(id, 0) shows one no tile placed (a floating
    // window); a tiled one joined the hold and shows at its release (flush).
    function holdNew(w, ms, then) {
        var key = id(w),
            done = false;
        var go = function () {
            if (!done) {
                done = true;
                holdNamed[key] = true;
                then();
            }
        };
        holdNamed[key] = "waiting";
        callDBus(
            "org.kde.KWin",
            "/kwini3hold",
            "net.local.kwini3hold",
            "HoldNew",
            key,
            ms,
            guard("held", go)
        );
        later(50, go);
    }
    function showHeld() {
        Object.keys(holdNamed).forEach(function (key) {
            // Not moved yet: a pass for something else (a focus, another workspace) ran first.
            if (holdNamed[key] === "waiting") return;
            if (crossing[key]) return; // not there yet: the pass after its arrival
            delete holdNamed[key];
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "HoldNew",
                key,
                0
            );
        });
    }

    // No longer ours: closed, made sticky, or now on the ignore list.
    function dropWindow(w) {
        var key = id(w);
        if (!wins[key]) return;
        var con = model.byWin[key];
        var ws = con ? Tree.wsOf(con) : null;
        // Still open and floating (on two desktops, past 10, kept out by a type change): it
        // comes back floating (adoptWindow), the look given back below being its only mark.
        if (con && !w.deleted && floats(con)) droppedFloating[key] = true;
        try {
            if (!w.deleted) untile(w);
        } catch (e) {
            /* gone */
        }
        if (!w.deleted) {
            setFloatingLook(w, false);
            giveBorder(w);
        }
        var wasFocused = model.focused === con;
        model.close(key);
        // The tree's focus after a close, for a capture to set beside the ACTIVE lines: "chose",
        // the tree picked it; "kept", KWin had activated another window first (forgetWindow then
        // puts i3's choice back).
        if (con)
            log(
                "CLOSE " +
                    shortCaption(w) +
                    (wasFocused ? " chose " : " kept ") +
                    conCaption(model.focused)
            );
        // A window that leaves the tree still open (two desktops, a desktop past 10, a rule) loses
        // its ring with it, as forgetRings tells the effect.
        if (ringTold[key] !== undefined && !w.deleted)
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetRing",
                key,
                "",
                "",
                ""
            );
        delete told[key];
        delete ringTold[key];
        delete dragTold[key];
        delete wins[key];
        delete expected[key];
        delete armed[key];
        delete selfFitAt[key];
        delete selfFitLater[key];
        delete lastFit[key];
        delete refitAsked[key];
        delete pinFit[key];
        delete fsFit[key];
        delete keptAbove[key];
        delete tookBorder[key];
        delete borderDue[key];
        delete borderGone[key];
        delete placing[key];
        delete untiled[key];
        delete untiledYet[key];
        delete pendingFs[key];
        delete sizeFloat[key];
        delete floatDue[key];
        delete movedByKWin[key];
        schedule(ws);
    }
    function shortCaption(w) {
        return String(w.caption).slice(0, 60);
    }
    function conCaption(c) {
        if (!c) return "none";
        if (c.win === null)
            return c.type === "ws" ? "workspace " + c.num : "a split";
        return wins[c.win] ? shortCaption(wins[c.win]) : "?";
    }

    // i3's next focus for a focused window that is closing, recorded at its `closed` signal: KWin
    // then activates its own choice (activateNextWindow, before windowRemoved: workspace.cpp:957),
    // the most recent window in its one-list focus chain (focuschain.cpp:252); where that differs
    // from this record, forgetWindow puts i3's over it (C7). i3 looks in the closed window's own container first
    // (con_next_focused, con.c:1663): with focus following the mouse the two differ as soon as
    // the pointer has crossed another window (tests/live/79-close-focus.sh).
    // Recorded for every focused window with a parent (i3's con_next_focused for all of them).
    var closingNext = {}; // window id -> con

    // Closed: drop it, and focus goes where the model says (a window made sticky or ignored is
    // still on screen and probably in use, so dropWindow alone doesn't move focus): i3's choice
    // if one was recorded and is still there, over KWin's.
    function forgetWindow(w) {
        var key = id(w),
            next = closingNext[key];
        delete floatedTold[key];
        delete closingNext[key];
        delete ruleRan[key];
        delete connected[key];
        delete closeWatched[key];
        dropWindow(w);
        delete droppedFloating[key]; // after the drop, which may have set it
        if (
            next &&
            (next.win === null
                ? next.type === "ws"
                : model.byWin[next.win] === next) &&
            model.focused !== next
        ) {
            log(
                "CLOSE " +
                    shortCaption(w) +
                    " i3's choice over KWin's: " +
                    conCaption(next)
            );
            model.activate(next);
        }
        wantFocus();
    }

    // reclassify (§3 X2; i3's run_assignments on a change of title, class, role or type): the
    // rules not yet run on the window run now, each at most once, only to apply it (ruleRan): a
    // window whose title stops matching stays as it is, and so does one floated or tiled by hand
    // (else a window floated with Meta+Shift+Space would tile again at its next caption change, which
    // for a browser is seconds).
    function reclassify(w) {
        var key = id(w),
            con = model.byWin[key];
        if (!con) {
            adoptWindow(w);
            return;
        }
        if (Rules.keptOut(w)) {
            dropWindow(w);
            return;
        }
        if (model.inScratch(con)) return; // hidden: floating until shown
        // In a floated container the window carries no floating flag of its own, and a rule's
        // `floating disable` finds nothing to undo (floating_disable on a con not floating).
        if (floatedOf(con)) return;
        var floating = floats(con);
        if (!ruleRan[key]) ruleRan[key] = {};
        var kind = Rules.classify(
            w,
            focusCtx({
                ws: Tree.wsOf(con).num,
                current: floating ? "floating" : "tiling",
                ran: ruleRan[key],
                crossing: !!crossing[key],
            })
        );
        var wantFloating = kind === "floating";
        if (wantFloating === floating) return;
        if (!wantFloating && con.sticky) unstick(w, con); // a rule tiles it: off all desktops first (X4)
        model.toggleFloating(con);
        setFloatingLook(w, wantFloating);
        if (wantFloating) {
            untile(w);
            floatAtRecord(w);
            clampFloating(w);
        }
        schedule(Tree.wsOf(model.byWin[key]));
    }

    function connectWindow(w) {
        var key = id(w);
        if (connected[key]) return;
        connected[key] = true;
        var dragging = false;
        // Before KWin activates its choice (closingNext, above): i3's next focus for every close
        // of the focused window, a top-level or floating one too (§5 C7).
        w.closed.connect(
            guard("closed", function () {
                var con = model.byWin[key];
                closingTree = w;
                if (con && model.focused === con && con.parent)
                    closingNext[key] = model.nextFocused(con);
                // i3 4.24's drain_drag_events: a window unmapping on the focused workspace ends a drag at
                // once (DRAG_ABORT, drag.c:77-87), and it is no revert: the drop or the resize happens
                // where the pointer last was, unless the dragged window or its target is the one
                // going (tiling_drag.c:325 con_exists, resize.c:274) (§9 G7, Z7).
                if (drag && con && focusedWs() === Tree.wsOf(con)) {
                    callDBus(DRAG[0], DRAG[1], DRAG[2], "Cancel");
                    endDragAtClose(con, shortCaption(w));
                }
            })
        );
        w.readyForPaintingChanged.connect(
            guard("ready", function () {
                reclassify(w);
            })
        );
        w.captionChanged.connect(
            guard("caption", function () {
                reclassify(w);
                if (Object.keys(barTold).length) kick();
            })
        );
        w.transientChanged.connect(
            guard("transient", function () {
                reclassify(w);
            })
        );
        w.hiddenByShowDesktopChanged.connect(
            guard("show desktop", readShowing)
        );
        w.windowClassChanged.connect(
            guard("class", function () {
                reclassify(w);
            })
        );
        // The window menu's No Border and Keep Above (useractions.cpp, setNoBorder, setKeepAbove):
        // both flags are kwin-i3's on its windows, as i3 owns the border and ignores a request
        // to keep a window above (handlers.c:683-707 acts on fullscreen, attention, sticky
        // only), so a pass puts them back at once. noBorder notifies as decorationPolicyChanged.
        // A pass's own writes are skipped.
        function reassert() {
            var con = model.byWin[key];
            if (con && !reconciling) schedule(Tree.wsOf(con));
        }
        w.decorationPolicyChanged.connect(guard("noborder", reassert));
        w.keepAboveChanged.connect(guard("above", reassert));
        w.minimizedChanged.connect(
            guard("minimized", function () {
                if (scratchBusy[key]) return; // kwin-i3's own hide or show
                if (sending && w.minimized) {
                    sendCaught.push(w); // KWin took it along (an X11 group transient)
                    return;
                }
                var hid = model.byWin[key];
                if (hid && model.inScratch(hid)) {
                    // Restored outside kwin-i3 (the task manager, Alt+Tab: un-minimized before the
                    // activation, probed): i3's pager path, scratchpad_show on it (handlers.c:786-788).
                    if (!w.minimized) {
                        log(
                            "SCRATCHPAD " +
                                shortCaption(w) +
                                " restored outside kwin-i3: shown here"
                        );
                        scratchShow(hid);
                        wantFocus();
                    }
                    return;
                }
                // A shown scratchpad window minimized from outside: i3's move scratchpad on it
                // (§10 V7, T29), else no key could reach it again. KWin minimizes a window's
                // non-modal transients inside its doMinimize, before the window's own
                // minimizedChanged and with its flag already set (window.cpp:840-856): a dialog
                // whose parent chain is a minimized shown scratchpad window is left to that
                // parent's send, which takes it along after the parent, T29's order.
                if (hid && w.minimized && model.isScratchpad(hid)) {
                    for (
                        var t = w.transientFor, n = 0;
                        t && n < 20;
                        t = t.transientFor, n++
                    ) {
                        var tc = model.byWin[id(t)];
                        if (
                            t.minimized &&
                            tc &&
                            model.isScratchpad(tc) &&
                            !model.inScratch(tc)
                        ) {
                            // Marked meanwhile, so a refused parent send leaves it V7's.
                            model.setMinimized(key, true);
                            return;
                        }
                    }
                    sendOne(hid);
                    if (model.inScratch(hid)) return;
                    // Refused (a modal dialog in the send): V7's minimize, below.
                }
                if (w.minimized && undoMinimize(w)) return;
                var focusedBefore = model.focused;
                var con = model.setMinimized(key, w.minimized); // i3's scratchpad rule (§5 C9)
                // The focused window minimized and KWin's own pick not a window of the tree (none, the
                // desktop, a gap strip under the pointer): the focus goes to i3's next here, else the
                // pass would activate the minimized window and KWin un-minimize it.
                // With a tree window picked, windowActivated has done this already.
                if (con && w.minimized && focusedBefore === con) {
                    var next = model.nextFocused(con);
                    log(
                        "MINIMIZED " +
                            conCaption(con) +
                            ": i3's next " +
                            conCaption(next)
                    );
                    model.activate(next);
                    wantFocus();
                }
                if (con) schedule(Tree.wsOf(con));
            })
        );
        w.fullScreenChanged.connect(
            guard("fullscreen", function () {
                delete pendingFs[key]; // the request landed (or ended)
                if (model.inScratch(model.byWin[key])) return;
                model.setFullscreen(key, w.fullScreen);
                var con = model.byWin[key];
                // con_enable_fullscreen (con.c:1286-1289): the window takes the focus, unless its
                // workspace isn't the focused one (§10 V1). KWin activates it only when it asks.
                if (
                    con &&
                    w.fullScreen &&
                    !con.minimized &&
                    model.focused !== con &&
                    Tree.wsOf(con) === focusedWs()
                ) {
                    log("FULLSCREEN " + shortCaption(w) + ": takes the focus");
                    model.activate(con);
                    wantFocus();
                }
                if (con) schedule(Tree.wsOf(con));
            })
        );
        // Maximize (i3 has none) needs no handler of its own: it drops the window out of its
        // tile, the foreign-untile path below re-tiles it, and KWin's Tile::manage clears the
        // maximize. No separate handler does the same: with two paths, removing either changes
        // nothing, so neither is tested.
        w.desktopsChanged.connect(
            guard("desktops", function () {
                // Two desktops while relocate moves it or its dialog: KWin's moment, not "made sticky".
                // A parent KWin moves along with its modal dialog is still followed (below).
                if (relocating && w.desktops.length !== 1) return;
                var con = model.byWin[key];
                if (model.inScratch(con)) return; // hidden: on all desktops is its mark
                // A send's member (marked, or minimized by KWin with it: caught): the send settles it.
                // A modal X11 group transient KWin only carries onto all desktops reads as sticky.
                if (
                    sending &&
                    w.onAllDesktops &&
                    (scratchBusy[key] || w.minimized)
                )
                    return;
                if (!con && placing[key]) return; // placeNew giving a dialog its parent's desktop
                if (!con) {
                    if (w.desktops.length === 1 || w.onAllDesktops)
                        adoptWindow(w);
                    return;
                }
                if (w.onAllDesktops) {
                    // Put on all desktops (the window menu, a client, a rule; §3 X4, §10 V10):
                    // i3's sticky floating: floated if tiling, marked, pushed to what its
                    // output shows.
                    if (!con.sticky) makeSticky(w, con);
                    return;
                }
                // A tiling window KWin moved to another output, by the client's own request (a
                // borderless X11 window, or one in a hidden workspace's tile: KWin refuses the request
                // only from a decorated window in a requested tile, x11window.cpp:3111) or by Move to
                // Screen, and gave that output's desktop: i3 ignores a tiling window's placement from
                // outside (handlers.c, plan.md "Plasma's window actions"), so it stays; the pass puts
                // its output and desktop back (relocate). Before R13: a hidden one ends on two
                // desktops, its own and the other output's current one. A floating window is KWin's.
                if (
                    movedByKWin[key] &&
                    !floats(con) &&
                    !con.sticky &&
                    !placing[key] &&
                    !dragging &&
                    !inDrag(w) &&
                    !crossing[key]
                ) {
                    delete movedByKWin[key];
                    var home = Tree.wsOf(con);
                    log(
                        "DESKTOP " +
                            shortCaption(w) +
                            " moved to " +
                            (w.output ? w.output.name : "?") +
                            " by KWin or itself: stays on workspace " +
                            home.num
                    );
                    schedule(home);
                    return;
                }
                if (w.desktops.length !== 1) {
                    // On two desktops, not all (§3 R13): not ours until it is on one again.
                    dropWindow(w);
                    return;
                }
                if (con.sticky) {
                    // Taken off all desktops onto one (X4): no longer sticky; it stays floating on
                    // that desktop's workspace (i3's _NET_WM_DESKTOP index: moved there, below).
                    model.setSticky(con, false);
                    log(
                        "STICKY " +
                            shortCaption(w) +
                            " off: on workspace " +
                            deskNum(w.desktops[0])
                    );
                }
                if (placing[key] || dragging) return; // ours, or settled when the drag ends
                // Moved to a virtual desktop past 10 (the Overview): not a workspace (decision 9), so it
                // leaves the tree, as one on two desktops does (R13).
                if (deskNum(w.desktops[0]) > NAMES.length) {
                    dropWindow(w);
                    return;
                }
                var from = Tree.wsOf(con),
                    to = wsForWindow(w);
                if (!to || to === from) return;
                // A new tiling window whose desktop changed before its first pass: only the client can
                // have moved it then (an X11 window centring itself on the other monitor; KWin gave it
                // that output's current desktop). i3 ignores a tiling window's own move
                // (handlers.c:448, §10 V11), so it stays; the pass puts its output and desktop back
                // (relocate). No output test: a window placed on a workspace homed on another output
                // (assign) can move itself onto that very output and still get the wrong desktop.
                if (untiledYet[key] && !Tree.isFloating(con)) {
                    log(
                        "DESKTOP " +
                            shortCaption(w) +
                            " moved itself before its tile: stays on workspace " +
                            from.num
                    );
                    schedule(from);
                    return;
                }
                // A non-modal dialog KWin carried along with its window (Window::setDesktops tells
                // every transient first, window.cpp:717-720): i3 moves the one container, so it
                // stays, and the pass gives it its desktop back, which moves its own transients only
                // (§10 V13). Told from one moved by itself: its window is on `to` in KWin, and is
                // being placed by kwin-i3 or isn't there yet in the model (its own signal comes after).
                var main = w.transientFor;
                if (
                    !w.modal &&
                    main &&
                    !main.deleted &&
                    model.byWin[id(main)] &&
                    main.desktops.length === 1 &&
                    wsForWindow(main) === to &&
                    (placing[id(main)] ||
                        Tree.wsOf(model.byWin[id(main)]) !== to)
                ) {
                    log(
                        "DESKTOP " +
                            shortCaption(w) +
                            " carried with " +
                            shortCaption(main) +
                            ": stays on workspace " +
                            from.num
                    );
                    schedule(from);
                    return;
                }
                // Someone else (the Overview, KWin) moved it: follow, as a move to that workspace.
                log(
                    "DESKTOP " +
                        shortCaption(w) +
                        " moved to workspace " +
                        to.num +
                        " outside kwin-i3: follows"
                );
                var t = expected[key];
                if (t && t.windows.indexOf(w) >= 0) unmanageFrom(t, w);
                model.moveToWorkspace(con, to);
                schedule(from);
                schedule(to);
            })
        );
        w.interactiveMoveResizeStarted.connect(
            guard("dragStart", function () {
                dragging = w.move ? "move" : "resize";
                log("DRAG start " + dragging + " " + w.caption);
            })
        );
        w.interactiveMoveResizeFinished.connect(
            guard("dragEnd", function () {
                noteMoved(key);
                var kind = dragging;
                dragging = false;
                log("DRAG end " + kind + " " + w.caption);
                var con = model.byWin[key],
                    place = floatPlace[key];
                delete floatPlace[key];
                if (!con || model.inScratch(con)) return;
                model.scratchpadChanged(con);
                var ws = Tree.wsOf(con);
                // A move that floated it, cancelled (Escape): KWin put it back in a custom tile, one
                // of kwin-i3's, at the centre it started from (6.7.5 window.cpp:1085-1089), so the
                // tree puts it back in its place too, as every drag's cancel reverts (§9 G5, G6). A
                // release at a screen edge is KWin's quick tile instead, no custom tile: it stays
                // floating (V12).
                if (
                    kind === "move" &&
                    place !== undefined &&
                    inCustomTile(w) &&
                    Tree.isFloating(con)
                ) {
                    model.floatBack(con, place);
                    setFloatingLook(w, false);
                    log(
                        "FLOAT " +
                            shortCaption(w) +
                            ": the move was cancelled, back in its place"
                    );
                    schedule(ws);
                    return;
                }
                if (kind === "resize" && !floats(con)) {
                    readBack(ws);
                    // The window was put back in its tile at each step, so it can fit now while the
                    // client's answer to the last step is still in flight, and lands after this
                    // reconcile's refit: watched until a frame shows its tile (51-input, section 1).
                    if (armed[key] !== true) armed[key] = "pending";
                    delete lastFit[key];
                    delete refitAsked[key];
                }
                // Dropped on another monitor: as a dragged window does in i3.
                if (kind === "move" && w.output !== outputOf(ws))
                    joinShownWorkspace(con, w, w.output);
                schedule(ws);
            })
        );
        // outputChanged ends relocate's crossing (arrive). Otherwise: a window KWin moved to another
        // output than its workspace's, on its own (its restore of a returning monitor's windows,
        // PlacementTracker, lands after kwin-i3 has reconciled the replug), is put back by the next
        // pass: the model, not KWin's move, says where it belongs (plan.md decision 10;
        // 40-monitors). Not during a drag (its end settles the workspace), nor kwin-i3's own
        // moves (placing). A move that also changes the desktop is desktopsChanged's above.
        w.outputChanged.connect(
            guard("output", function () {
                if (crossing[key]) {
                    arrive(w);
                    return;
                }
                var con = model.byWin[key];
                if (!con || placing[key] || dragging || inDrag(w)) return;
                if (model.inScratch(con)) return;
                var ws = Tree.wsOf(con);
                if (w.output && w.output !== outputOf(ws)) {
                    log(
                        "OUTPUT " +
                            shortCaption(w) +
                            " moved by KWin to " +
                            w.output.name +
                            ": back to its workspace's"
                    );
                    // For desktopsChanged, which KWin emits next when it swaps the desktop with the
                    // output (finishInteractiveOutputChange): this turn only.
                    movedByKWin[key] = true;
                    later(0, function () {
                        delete movedByKWin[key];
                    });
                    schedule(ws);
                }
            })
        );
        w.frameGeometryChanged.connect(
            guard("frame", function (old) {
                // What KWin did, beside what kwin-i3 asked (TILE): not each step of a drag.
                if (!dragging && old)
                    log(
                        "GEOM " +
                            shortCaption(w) +
                            " " +
                            rectLog(old) +
                            " -> " +
                            rectLog(w.frameGeometry)
                    );
                refitOnFrameChange(w, old, dragging);
            })
        );
        // A border kwin-i3 took, given back by the window menu, or one due (borderDue): on Wayland
        // the title bar comes with the client's answer to the configure (configureDecoration),
        // after the pass that wanted it read frame = client and skipped it (takeBorder). The
        // frame keeps its tile's size and the client shrinks by the title bar (probed).
        w.clientGeometryChanged.connect(
            guard("client", function () {
                if (
                    (tookBorder[key] || borderDue[key]) &&
                    !w.noBorder &&
                    !reconciling &&
                    model.byWin[key] &&
                    serverDecorated(w)
                )
                    schedule(Tree.wsOf(model.byWin[key]));
            })
        );
        w.tileChanged.connect(
            guard("tileChanged", function (tile) {
                if (key in expected) {
                    // Ours, possibly arriving late: nothing to do.
                    if (
                        expected[key] === tile ||
                        (!tile && expected[key] === null)
                    )
                        return;
                }
                var con = model.byWin[key];
                if (!con || floats(con) || w.fullScreen || w.minimized) return;
                if (!tile && dragging === "move") {
                    // Dragged out of its tile: it floats where it is dropped (plan, policies). Its place
                    // is kept for the move's length: a cancelled move goes back there (§9 G5).
                    floatPlace[key] = model.placeOf(con);
                    model.floatingEnable(con);
                    setFloatingLook(w, true);
                    expected[key] = null;
                }
                schedule(Tree.wsOf(model.byWin[key]));
            })
        );
    }

    // ---- the scratchpad (scratchpad.c; behaviour.md §2 T29, T30) --------------------------

    // A hidden scratchpad window is minimized and on all desktops: i3 publishes one as on all
    // desktops (ewmh.c:155-161), so a task manager lists it everywhere and its restore switches
    // no desktop.
    // KWin minimizes and restores a window's non-modal transients with it and carries every
    // transient's desktops with it (workspace.cpp:2274-2300, window.cpp:716-719), so a send
    // takes the window's dialogs along, each its own scratchpad window (behaviour.md T29: the
    // model follows what KWin forces, plan.md reason (a)).
    // `sending`: a send is under way; a window KWin minimizes or puts on all desktops meanwhile
    // that the send didn't list (an X11 group transient: no transientFor) is caught as a member.
    // Every transient of the windows in `ws`, recursively, by transientFor (the scripting API has
    // no list of a window's transients).
    function dialogsOf(ws) {
        var out = [],
            seen = {};
        ws.forEach(function (w) {
            seen[id(w)] = true;
        });
        var grew = true,
            all = workspace.windowList();
        while (grew) {
            grew = false;
            all.forEach(function (x) {
                if (x.deleted || seen[id(x)] || !x.transientFor) return;
                if (!seen[id(x.transientFor)]) return;
                seen[id(x)] = true;
                out.push(x);
                grew = true;
            });
        }
        return out;
    }
    function busy(list, on) {
        list.forEach(function (w) {
            if (on) scratchBusy[id(w)] = true;
            else delete scratchBusy[id(w)];
        });
    }
    // i3's scratchpad_move (T29). A workspace: each child its own send, as i3's loop; with the
    // focus going, the active window is let go once first. Returns nothing; refusals are logged.
    function sendToScratch(c) {
        if (!c) return;
        if (c.type === "ws") {
            var a = workspace.activeWindow,
                ac = a && !a.deleted ? model.byWin[id(a)] : null;
            if (ac && Tree.wsOf(ac) === c) {
                switching++;
                try {
                    workspace.activeWindow = null;
                } finally {
                    switching--;
                }
            }
            c.focus.slice().forEach(function (k) {
                sendOne(k);
            });
            schedule(c);
            wantFocus();
            return;
        }
        sendOne(c);
    }
    function sendOne(c) {
        if (!c || model.inScratch(c)) return;
        var fl = Tree.insideFloating(c),
            unit = fl || c,
            leaves = model.leaves({ nodes: [unit], win: null, type: "con" });
        // A split or a group not floating yet floats whole first (T16): the helper moves it
        // whole, so without it, refused, as Floating Toggle on a container: the model would hold
        // a container KWin can't move as one (plan.md reason (a)).
        if (
            !fl &&
            c.win === null &&
            leaves.length > 1 &&
            helperLoaded === false
        ) {
            log("SCRATCHPAD a container: refused, not without the helper");
            return;
        }
        var base = leaves
            .map(function (l) {
                return wins[l.win];
            })
            .filter(Boolean);
        if (!base.length) return;
        var dialogs = dialogsOf(base).filter(function (x) {
            return !model.inScratch(model.byWin[id(x)]);
        });
        var set = base.concat(dialogs);
        // Checked before anything changes: KWin leaves a modal transient shown (but carries it
        // onto all desktops), and a modal window's minimize takes its parent too
        // (workspace.cpp:2277-2292); a window KWin won't minimize (a rule) would stay shown.
        var bad = null,
            why = "";
        set.forEach(function (x) {
            if (bad) return;
            if (x.modal) {
                bad = x;
                why = "a modal dialog";
            } else if (!x.minimizable) {
                bad = x;
                why = "KWin won't minimize it";
            }
        });
        if (bad) {
            log(
                "SCRATCHPAD " +
                    shortCaption(base[0]) +
                    ": refused, " +
                    shortCaption(bad) +
                    " is " +
                    (why === "a modal dialog" ? why : "one " + why)
            );
            return;
        }
        // KWin picks a window of its own inside a minimize only while that window is active
        // (activation.cpp:435, probed): let the active one go first; the pass then activates the
        // model's focus.
        if (set.indexOf(workspace.activeWindow) >= 0) {
            switching++;
            try {
                workspace.activeWindow = null;
            } finally {
                switching--;
            }
        }
        var froms = [];
        set.forEach(function (x) {
            var k = model.byWin[id(x)],
                ws = k ? Tree.wsOf(k) : null;
            if (ws && froms.indexOf(ws) < 0) froms.push(ws);
        });
        var tiled = base.filter(function (x) {
            var k = model.byWin[id(x)];
            return k && !floats(k);
        });
        // KWin first. A member's minimize always takes: `minimizable` is the same rule check
        // setMinimized makes (window.cpp:840-849).
        sending++;
        sendCaught = [];
        busy(set, true);
        try {
            set.forEach(function (x) {
                x.minimized = true;
            });
            set.forEach(function (x) {
                if (!x.onAllDesktops) x.onAllDesktops = true;
            });
        } finally {
            busy(set, false);
            sending--;
        }
        var caught = sendCaught.filter(function (x) {
            return set.indexOf(x) < 0;
        });
        sendCaught = [];
        // Then the model: the window (or container), then its dialogs, each its own entry.
        set.concat(caught).forEach(function (x) {
            var k = model.byWin[id(x)];
            if (!k) return;
            if (k.sticky) model.setSticky(k, false);
            model.setMinimized(id(x), false);
            if (x.fullScreen) x.fullScreen = false;
        });
        model.scratchpadMove(c);
        dialogs.concat(caught).forEach(function (x) {
            var k = model.byWin[id(x)];
            if (k && !model.inScratch(k)) model.scratchpadMove(k);
        });
        tiled.forEach(function (x) {
            untile(x);
            if (base.length === 1) setFloatingLook(x, true);
        });
        log(
            "SCRATCHPAD " +
                base.map(shortCaption).join(", ") +
                (dialogs.length + caught.length
                    ? " with " +
                      dialogs.concat(caught).map(shortCaption).join(", ")
                    : "") +
                " hidden from workspace " +
                froms
                    .map(function (ws) {
                        return ws.num;
                    })
                    .join(", ")
        );
        froms.forEach(schedule);
        wantFocus();
    }
    // scratchpad_show, null for the key's bare form, a window for a pager's restore.
    function scratchShow(con) {
        var f = model.focused;
        // Step 1, the focused scratchpad window or container hidden, through KWin's checks.
        if (!con && f && f.type !== "ws" && model.isScratchpad(f)) {
            sendOne(f);
            return;
        }
        var r = model.scratchpadShow(con);
        if (r.fullscreenEnded) {
            var fw = wins[r.fullscreenEnded.win];
            if (fw && fw.fullScreen) fw.fullScreen = false;
        }
        if (r.act === "none") {
            log("SCRATCHPAD nothing to show");
            // A restore from outside with nowhere to go: hidden again.
            var cw = con && wins[con.win];
            if (cw && model.inScratch(con) && !cw.minimized) {
                scratchBusy[con.win] = true;
                try {
                    cw.minimized = true;
                } finally {
                    delete scratchBusy[con.win];
                }
            }
            return;
        }
        if (r.act === "show") showSet(r);
        log(
            "SCRATCHPAD " +
                r.act +
                " " +
                r.windows.map(conCaption).join(", ") +
                (r.to ? " on workspace " + r.to.num : "")
        );
        if (r.from) schedule(r.from);
        if (r.to) schedule(r.to);
        wantFocus();
    }
    // From __i3_scratch onto r.to: the window or container, and its dialogs still hidden, which
    // KWin restores with it; the model moves them without the focus, so the focus stays on the
    // window shown, as i3 focuses the container it shows. All under scratchBusy, so KWin's
    // restores of the dialogs aren't taken for pager restores (C10).
    function showSet(r) {
        var base = r.windows
            .map(function (c) {
                return wins[c.win];
            })
            .filter(Boolean);
        if (!base.length) return;
        var dialogs = dialogsOf(base).filter(function (x) {
            return model.inScratch(model.byWin[id(x)]);
        });
        dialogs.forEach(function (x) {
            model.scratchpadBring(model.byWin[id(x)], r.to);
        });
        var fl = Tree.insideFloating(r.windows[0]),
            whole = !!floatedOf(r.windows[0]);
        var set = base.concat(dialogs);
        set.forEach(function (w) {
            justShown[id(w)] = true;
        });
        later(150, function () {
            set.forEach(function (w) {
                delete justShown[id(w)];
            });
        });
        busy(set, true);
        try {
            if (whole) {
                // A container: its rect, which the pass lays its windows out in (placeFloated);
                // fresh, or one never given a rect: half the output's width, three quarters of its
                // height, within the floating sizes, centred (scratchpad.c:193-200).
                var s = outputOf(r.to);
                if (r.fresh || !fl.rect) fl.rect = freshRect(s, r.to, base[0]);
                base.forEach(function (w) {
                    toShown(w, r.to, false);
                });
            } else
                base.forEach(function (w) {
                    toShown(w, r.to, r.fresh);
                });
            dialogs.forEach(function (w) {
                toShown(w, r.to, false);
            });
        } finally {
            busy(set, false);
        }
    }
    // i3's fresh scratchpad size (scratchpad.c:196-198): half the output's width, three quarters
    // of its height, within the floating size limits; also the most a window floated from a tile
    // takes (floatAtRecord).
    function floatSize(s, w) {
        var o = s.geometry;
        return checkSize(
            Math.round(o.width * 0.5),
            Math.round(o.height * 0.75),
            w
        );
    }
    function freshRect(s, ws, w) {
        var a = areaOf(s, ws),
            size = floatSize(s, w);
        return {
            x: Math.round(a.x + (a.width - size.width) / 2),
            y: Math.round(a.y + (a.height - size.height) / 2),
            width: size.width,
            height: size.height,
            out: outGeometry(s),
        };
    }
    // Off all desktops onto `ws` on its output, then restored; `fresh`, a lone window sized as
    // freshRect, before it shows. The output first, while it is still on all desktops: a move to
    // another output on one desktop swaps that desktop for the output's (relocate). KWin's move
    // keeps its place relative to the output, i3's floating_fix_coordinates (con.c:1395-1401).
    function toShown(w, ws, fresh) {
        var key = id(w),
            s = outputOf(ws);
        placing[key] = true;
        relocating++;
        try {
            if (w.output !== s) workspace.sendClientToScreen(w, s);
            w.desktops = [deskOf(ws.num)];
            if (fresh) {
                var g = freshRect(s, ws, w);
                w.frameGeometry = {
                    x: g.x,
                    y: g.y,
                    width: g.width,
                    height: g.height,
                };
            }
            if (!floatedOf(model.byWin[key])) setFloatingLook(w, true);
            w.minimized = false;
        } finally {
            delete placing[key];
            relocating--;
        }
    }

    // allowMinimize off: i3's refusal (handlers.c:849-858), whoever asked. KWin has minimized the
    // window already: undone in the same turn, so the tree is untouched and the focus the tree's
    // again. False when it stays minimized (a KWin rule).
    var lastActive = null, // the window KWin last activated
        minimizedActive = null; // the same, outside the tree, while its minimize is refused
    function refusesMinimize(w) {
        if (w.deleted || !w.minimized || !connected[id(w)]) return false;
        var con = model.byWin[id(w)];
        return (
            !Settings.get("allowMinimize") && !(con && model.isScratchpad(con))
        );
    }
    function undoMinimize(w) {
        if (Settings.get("allowMinimize")) return false;
        var key = id(w);
        justShown[key] = true; // under a still pointer KWin activates it (B5)
        later(150, function () {
            delete justShown[key];
        });
        // KWin restores every dialog of a window with it: those hidden in the scratchpad go back
        // at once. At a load they may not be in the model yet: known by adoptWindow's mark.
        var hidden = dialogsOf([w]).filter(function (x) {
            var c = model.byWin[id(x)];
            return (
                x.minimized &&
                !x.modal && // never one a send took; its minimize takes its parent
                (c ? model.inScratch(c) : x.onAllDesktops)
            );
        });
        busy(hidden, true);
        try {
            w.minimized = false;
            hidden.forEach(function (x) {
                x.minimized = true;
            });
        } finally {
            busy(hidden, false);
        }
        if (w.minimized) return false;
        log("MINIMIZED " + shortCaption(w) + ": refused");
        if (minimizedActive === w) workspace.activeWindow = w;
        else wantFocus();
        minimizedActive = null;
        return true;
    }

    // ---- focus -----------------------------------------------------------------------------

    // Make KWin show what the model has focused: its workspace on its monitor, the window
    // active; and the pointer follows when the focus changed output and the pointer isn't there
    // already (i3's x_push_changes with mouse_warping output):
    // only for a pass a key or an outside switch asked for (byKey), as i3 warps from workspace_show
    // and the focus commands, never from a close (the start menu closing sent the pointer across;
    // seen live). checked: this pass has KWin's answer that Show Desktop
    // is off (below).
    var focusedOutput = null; // the output the focus was last applied or taken on, by name (not focusOutput, the action below)
    function pointerOn() {
        var p = workspace.cursorPos;
        return screenAt(p.x, p.y);
    }
    // The pointer inside a window's frame: an activation there is the pointer's (KWin's focus
    // follows mouse on a window reaching onto another output), which i3 never warps (it warps
    // only for a command: tree.c:617, workspace.c:559).
    function pointerInside(w) {
        var p = workspace.cursorPos,
            g = w.frameGeometry;
        return (
            p.x >= g.x &&
            p.x < g.x + g.width &&
            p.y >= g.y &&
            p.y < g.y + g.height
        );
    }
    function warps() {
        return Settings.get("mouseWarping") !== "none";
    }
    function applyFocus(byKey, checked) {
        var f = model.focused;
        if (!f) return;
        // A passive pass (no key action: a window closed, a reload, a monitor change) leaves an
        // open window kwin-i3 doesn't manage with the focus: a panel popup, a dialog, KRunner.
        // Taking it closed the tray's popups when their tooltip went. When
        // that window closes, its own pass brings kwin-i3's focus back. The desktop, the panel
        // and the video bridge (Rules.fallbackOnly) hold the focus only when nothing else does,
        // so they don't count.
        var a = workspace.activeWindow;
        if (
            !byKey &&
            a &&
            !a.deleted &&
            !wins[id(a)] &&
            !a.desktopWindow &&
            !a.dock &&
            !Rules.fallbackOnly(a)
        )
            return;
        // Except with Show Desktop on: then the desktop holds the focus on purpose (Plasma's edit
        // mode turns it on as the panel's menu closes, and the menu closing is this pass), and
        // activating a tile it hid turns it off (kwin activation.cpp activateWindow), which ended
        // the edit mode before its window showed. Scripts can't read
        // the state, so a pass that finds the desktop (or the panel) active asks KWin, and a pass
        // with the answer goes on only if it is off. KWin's last resort when no
        // window is left to focus on a monitor is also the desktop: that pass still brings the
        // focus back (73-override-redirect). The answer rides on focusPending, so it is the pass it
        // brought that has it, however long a rebuild holds that pass.
        if (
            !byKey &&
            a &&
            !a.deleted &&
            (a.desktopWindow || a.dock) &&
            !checked
        ) {
            callDBus(
                "org.kde.KWin",
                "/KWin",
                "org.freedesktop.DBus.Properties",
                "Get",
                "org.kde.KWin",
                "showingDesktop",
                guard("showing desktop", function (showing) {
                    if (showing) return;
                    wantFocus();
                    focusPending.checked = true;
                })
            );
            return;
        }
        var ws = f.type === "ws" ? f : Tree.wsOf(f),
            s = outputOf(ws),
            desk = deskOf(ws.num);
        var crossed = focusedOutput !== null && focusedOutput !== s.name;
        focusedOutput = s.name;
        var warp = byKey && crossed && warps() && pointerOn() !== s;
        if (workspace.currentDesktopForScreen(s) !== desk) {
            showOn(desk, s);
            // KWin places a tile's windows only while its desktop is current (Tile::manage calls
            // requestTile only if isActive), and nothing in KWin catches up when it becomes so.
            // This switch comes after the reconcile, so one more pass places them (fuzzer I4:
            // a monitor unplugged, its workspace reconciled on the other while still hidden).
            schedule(ws);
        }
        // A container focused (focus parent): KWin's focus goes to the window it would descend
        // to, as i3's X focus follows con_descend_focused.
        if (f.type === "con" && f.win === null) {
            var d = model.descendFocused(f);
            if (d !== f && d.win !== null) f = d;
        }
        if (f.type === "ws" || f.win === null) {
            // KWin's Switch to Screen focuses a window there, or the desktop (activation.cpp
            // switchToOutput); an open popup is spared by the passive pass's first check above, so this
            // needs no guard of its own (a fault here alone changed nothing, 73-override-redirect).
            if (workspace.activeScreen !== s)
                invoke("Switch to Screen " + Workspaces.ordered().indexOf(s));
            if (warp) invoke("MoveMouseToCenter");
            // An empty workspace has the focus, as in i3: no window keeps the keyboard. KWin left
            // it with the window just moved away, hidden on another workspace (fuzzer, I8); the
            // desktop window doesn't keep it either (i3's root click, §5 B4: the Show Desktop
            // check above has already let this pass through).
            var ac = a && !a.deleted ? model.byWin[id(a)] : null;
            if (
                f.type === "ws" &&
                ((ac && Tree.wsOf(ac) !== ws) ||
                    (a &&
                        !a.deleted &&
                        (a.desktopWindow || Rules.fallbackOnly(a))))
            )
                workspace.activeWindow = null;
            return;
        }
        var w = wins[f.win];
        if (!w) return;
        // Its modal dialog has KWin's focus already, all it will give: not asked again every pass.
        if (workspace.activeWindow !== w && !standsIn(workspace.activeWindow)) {
            // Activating a window whose desktop is hidden switches the desktop of the window's
            // OUTPUT, and that is not always s: a fullscreen window that cannot resize stays on
            // the monitor it was on while its workspace was away, so after a replug the first
            // monitor was switched to the returned monitor's workspace and both showed it
            // (fuzzer I2). The window is on its way to s; nothing else changes what a
            // monitor shows.
            var o = w.output,
                before = o !== s ? workspace.currentDesktopForScreen(o) : null;
            switching++;
            try {
                workspace.activeWindow = w;
            } finally {
                switching--;
            }
            if (before && workspace.currentDesktopForScreen(o) !== before)
                showOn(before, o);
        }
        var fc = floatedOf(model.byWin[f.win]);
        if (fc) raiseFloated(fc, w);
        if (warp) invoke("MoveMouseToFocus");
    }

    function focusedCon() {
        var w = workspace.activeWindow,
            f = model.focused;
        if (standsIn(w)) return f;
        if (w && model.byWin[id(w)]) {
            // A container chosen with focus parent stays focused while KWin's active window is in
            // it, the workspace too (i3's focus parent reaches it, and a key then acts on it).
            for (
                var p = model.byWin[id(w)].parent;
                f &&
                (f.type === "ws" || (f.type === "con" && f.win === null)) &&
                p;
                p = p.parent
            )
                if (p === f) return f;
            model.focusWin(id(w));
            return model.byWin[id(w)];
        }
        return model.focused;
    }

    // ---- actions (keys) --------------------------------------------------------------------

    var DIRS = {
        left: Tree.LEFT,
        right: Tree.RIGHT,
        up: Tree.UP,
        down: Tree.DOWN,
    };
    function step() {
        return Settings.get("resizeStep") / 100;
    }

    // A floating window moves and resizes by floatingStep px, as i3's 10 px (cmd_move_direction,
    // cmd_resize_floating). The window, or null: a tiled con, whose
    // keys are the tree's, or a floating window KWin holds fullscreen or maximized, whose keys
    // do nothing (nudgeFloating and growFloating take them).
    function floatingWin(c) {
        var w = c && floatsAlone(c) ? wins[c.win] : null;
        return w && !w.fullScreen && w.maximizeMode === 0 ? w : null;
    }
    function screenAt(x, y) {
        return (
            workspace.screens.filter(function (s) {
                return inRect(s.geometry, x, y);
            })[0] || null
        );
    }
    function screenOverlapping(r) {
        // output_containing_rect's largest overlap
        var best = null,
            most = 0;
        workspace.screens.forEach(function (s) {
            var g = s.geometry;
            var w = Math.min(r.x + r.width, g.x + g.width) - Math.max(r.x, g.x);
            var h =
                Math.min(r.y + r.height, g.y + g.height) - Math.max(r.y, g.y);
            if (w > 0 && h > 0 && w * h > most) {
                most = w * h;
                best = s;
            }
        });
        return best;
    }
    // i3's floating_maybe_reassign_ws for a container floated whole (floating.c:513-520): the
    // window to focus again after the move, the container's focused one, only where the focus is
    // on it or inside it (con_inside_focused); null otherwise.
    function refocusAfterMove(con) {
        var needs = model.descendFocused(con);
        return needs &&
            (needs === model.focused || Tree.hasParent(needs, model.focused))
            ? needs
            : null;
    }
    // Dropped (a drag) or moved by key onto another monitor: it joins the workspace shown there
    // and keeps the focus (i3's floating_maybe_reassign_ws).
    function joinShownWorkspace(con, w, output) {
        var to = shownWs(output);
        if (!to) return;
        model.moveToWorkspace(con, to);
        model.focusWin(id(w));
        wantFocus();
        schedule(to);
    }
    // True when the key was a floating window's (done, or refused), false for the tree's.
    // On a floated split or group itself (focus parent), the whole container (cmd_move_direction:
    // con_is_floating); on a window inside it, the tree's move (tree_move, which leaves it at its
    // edge).
    function nudgeFloating(c, d) {
        model.scratchpadChanged(c);
        var w = floatingWin(c),
            fc = c && c.win === null && Tree.isFloating(c) ? c.parent : null;
        if (fc && fc.rect) w = null;
        else if (!w) return !!c && floatsAlone(c);
        var px = Settings.get("floatingStep"),
            g = w ? w.frameGeometry : fc.rect;
        var r = {
            x: g.x + (d === "left" ? -px : d === "right" ? px : 0),
            y: g.y + (d === "up" ? -px : d === "down" ? px : 0),
            width: g.width,
            height: g.height,
        };
        // Refused only when no part would be on a monitor (i3's floating_reposition).
        var on = workspace.screens.some(function (s) {
            var o = s.geometry;
            return (
                r.x < o.x + o.width &&
                r.x + r.width > o.x &&
                r.y < o.y + o.height &&
                r.y + r.height > o.y
            );
        });
        if (!on) return true;
        var s =
                screenAt(r.x + r.width / 2, r.y + r.height / 2) ||
                screenOverlapping(r),
            ws = Tree.wsOf(c);
        if (fc) {
            fc.rect.x = r.x;
            fc.rect.y = r.y;
            var to = s && s !== outputOf(ws) ? shownWs(s) : null; // floating_maybe_reassign_ws
            if (to) {
                fc.rect.out = outGeometry(s);
                var needs = refocusAfterMove(c);
                model.moveToWorkspace(c, to);
                if (needs) model.activate(needs);
                wantFocus();
                schedule(to);
            }
            schedule(Tree.wsOf(c));
            return true;
        }
        w.frameGeometry = r;
        noteMoved(id(w));
        // i3's get_output_from_rect: the output holding its centre, else the one it overlaps most.
        if (s && s !== outputOf(ws)) joinShownWorkspace(c, w, s);
        return true;
    }
    // Inside a floated split or group, the whole container (cmd_resize: con_inside_floating).
    function growFloating(c, what, sign) {
        model.scratchpadChanged(c);
        var w = floatingWin(c),
            fc = floatedOf(c);
        if (!w && fc && fc.rect) {
            var d = sign * Settings.get("floatingStep"),
                focused = model.descendFocused(fc);
            var size = checkSize(
                Math.max(1, fc.rect.width + (what === "width" ? d : 0)),
                Math.max(1, fc.rect.height + (what === "height" ? d : 0)),
                focused ? wins[focused.win] : null
            );
            fc.rect.width = size.width;
            fc.rect.height = size.height;
            schedule(Tree.wsOf(c));
            return true;
        }
        if (!w) return !!c && floatsAlone(c);
        if (!w.resizeable) return true;
        noteMoved(id(w));
        var px = sign * Settings.get("floatingStep"),
            g = w.frameGeometry;
        // i3's cmd_resize_floating: floating_check_size, on the size asked for, before it is set
        // (a Wayland frame read back is the old one until the client answers).
        var held = checkSize(
            Math.max(1, g.width + (what === "width" ? px : 0)),
            Math.max(1, g.height + (what === "height" ? px : 0)),
            w
        );
        w.frameGeometry = {
            x: g.x,
            y: g.y,
            width: held.width,
            height: held.height,
        };
        return true;
    }

    // ---- i3's tiling drag (tiling_drag.c) ---------------------
    // The helper takes the press (plugin/tilingdrag.cpp) and runs the hidden "Tiling Drag" action;
    // from there kwin-i3 polls its State() until the drop or the cancel, shows the drop on
    // kwini3hold's indicator, and drops in the tree (Tree drop). The window stays put meanwhile.

    // The helper's list of floating windows, for Meta+Shift+left's tiling drag (§9 G13): told
    // whether or not the frame is on, and all again after each SetOn(true) (the helper reloaded
    // asks a reconfigure).
    function tellDragFloating(key, on) {
        if (dragTold[key] === on) return;
        dragTold[key] = on;
        callDBus(DRAG[0], DRAG[1], DRAG[2], "SetFloating", key, on);
    }
    var dropTargetsTold = null,
        floatDropTargetsTold = null,
        ringToHelperTold = null; // tellDragState
    var outlineShownTold = null; // the helper's SetOutlineShown (tellDragState)
    function tellDrag(on) {
        callDBus(DRAG[0], DRAG[1], DRAG[2], "SetOn", on);
        dragTold = {};
        dropTargetsTold = null;
        floatDropTargetsTold = null;
        ringToHelperTold = null;
        outlineShownTold = null; // again with the next pass (tellDragState)
        focusParentTold = on ? null : ""; // again with the next pass (tellFocusParent)
        selectionTold = on ? null : ""; // again with the next pass (tellSelection)
        barsHelperTold = on ? null : ""; // the bars again with the next pass (tellBars)
        if (!on) callDBus(DRAG[0], DRAG[1], DRAG[2], "SetBars", "");
        if (on)
            for (var k in model.byWin)
                if (floatsAlone(model.byWin[k]) && wins[k])
                    tellDragFloating(k, true);
        if (on) {
            var was = floatedTold;
            floatedTold = {};
            for (var f in was) if (wins[f]) tellFloated(f, was[f]);
        }
        // How far out of a tiled window's frame a Meta+right still resizes (half the gap between two
        // windows, the frame's room included).
        callDBus(
            DRAG[0],
            DRAG[1],
            DRAG[2],
            "SetResizeGap",
            on ? Math.ceil(gaps().inner / 2) + 1 : 0
        );
    }
    // i3's move cursor, from kwini3hold (SetDragCursor): renewed by every poll, so it ends by itself
    // if kwin-i3 goes away mid-drag. shape: 0 the move cursor, 1 left-right, 2 up-down (a resize).
    function dragCursor(on, shape) {
        if (frameOn)
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetDragCursor",
                on,
                shape || 0
            );
    }

    // The visible workspaces, with their monitors: a model workspace for each, an empty one too.
    function shownWorkspaces() {
        return workspace.screens
            .map(function (s) {
                var ws = shownWs(s);
                return ws ? { ws: ws, screen: s } : null;
            })
            .filter(function (v) {
                return v;
            });
    }
    // is_tiling_drop_target: a tiled window shown, not under another's fullscreen.
    function dropTargetsOf(ws) {
        var fs = model.fullscreenOn(ws);
        return model.leaves(ws).filter(function (c) {
            return visibleLeaf(c) && !Tree.isHidden(c) && (!fs || fs === c);
        });
    }
    // The tab a Meta press on a bar names ("key:index", State's last field), else null.
    function tabAt(spec) {
        if (!spec || spec === "-") return null;
        var i = spec.lastIndexOf(":"),
            con = barGroups[spec.slice(0, i)];
        if (!con || !Tree.wsOf(con)) return null;
        return (
            con.nodes.filter(function (k) {
                return project(k);
            })[Number(spec.slice(i + 1))] || null
        );
    }
    // What the helper decides a press by, told after each pass when it changes: whether there is
    // anywhere to drop a tiling window, and a floating one (a Meta+Shift press goes to the app
    // without, §9 G4, G13), and whether tiling windows have the ring (frame focus, §1).
    function tellDragState() {
        var d = hasDropTargets(),
            fd = hasDropTargets(true),
            r = tiledRing();
        if (d !== dropTargetsTold) {
            dropTargetsTold = d;
            callDBus(DRAG[0], DRAG[1], DRAG[2], "SetDropTargets", d);
        }
        if (frameOn !== outlineShownTold) {
            outlineShownTold = frameOn;
            callDBus(DRAG[0], DRAG[1], DRAG[2], "SetOutlineShown", frameOn);
        }
        if (fd !== floatDropTargetsTold) {
            floatDropTargetsTold = fd;
            callDBus(DRAG[0], DRAG[1], DRAG[2], "SetFloatDropTargets", fd);
        }
        if (r !== ringToHelperTold) {
            ringToHelperTold = r;
            callDBus(DRAG[0], DRAG[1], DRAG[2], "SetTiledRing", r);
        }
    }
    // has_drop_targets; a floating window or container (§9 G13) is none of them, so one is enough.
    function hasDropTargets(floating) {
        var n = 0;
        shownWorkspaces().forEach(function (v) {
            var k = dropTargetsOf(v.ws).length;
            n += k ? k : v.ws.nodes.length ? 0 : 1;
        });
        return n > (floating ? 0 : 1);
    }
    function inRect(r, x, y) {
        return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
    }
    // con_rect_size_in_orientation: a split's px along its own orientation, for the resize floor.
    function splitSize(split) {
        var r = conRect(split);
        return split.layout === "h" ? r.width : r.height;
    }
    // con->rect: a window's frame, a split's leaves together, a workspace's area.
    function conRect(con) {
        if (con.type === "ws") return areaOf(outputOf(con), con);
        if (con.win !== null) return wins[con.win].frameGeometry;
        var r = null;
        model.leaves(con).forEach(function (c) {
            if (!visibleLeaf(c)) return;
            var g = wins[c.win].frameGeometry;
            if (!r) {
                r = { x: g.x, y: g.y, width: g.width, height: g.height };
                return;
            }
            var x1 = Math.max(r.x + r.width, g.x + g.width),
                y1 = Math.max(r.y + r.height, g.y + g.height);
            r.x = Math.min(r.x, g.x);
            r.y = Math.min(r.y, g.y);
            r.width = x1 - r.x;
            r.height = y1 - r.y;
        });
        return r || { x: 0, y: 0, width: 0, height: 0 };
    }
    function findDropTarget(x, y) {
        // find_drop_target
        var shown = shownWorkspaces();
        for (var i = 0; i < shown.length; i++) {
            var hit = dropTargetsOf(shown[i].ws).filter(function (c) {
                return inRect(conRect(c), x, y);
            })[0];
            if (hit) return hit;
        }
        // Over no window (a gap): the shown workspace's focused tiled window, or the workspace.
        var s = screenAt(x, y);
        var on = shown.filter(function (v) {
            return v.screen === s;
        })[0];
        return on ? model.descendTilingFocused(on.ws) : null;
    }
    // The parent zone's depth. Not i3's render_deco_height() + 5 px (about 25): a strip that thin
    // goes unnoticed and is hard to hit with a mouse, and it is the only way out of a tabbed
    // group by drag, whose sides join the group (§9 G9).
    var PARENT_ZONE = 50;
    // The centre's band under the pointer (tabbed, stacked, swap), for the indicator.
    function bandRect(plan) {
        if (!plan.bands) return null;
        for (var i = 0; i < plan.bands.length; i++)
            if (plan.bands[i].band === plan.band) return plan.bands[i].rect;
        return null;
    }
    // The indicator, and over a window's centre its three bands' icons (plan.bands: tabbed,
    // stacked, swap), the one under the pointer highlighted.
    function indicate(rect, plan) {
        var r = rect
            ? [
                  Math.round(rect.x),
                  Math.round(rect.y),
                  Math.round(rect.width),
                  Math.round(rect.height),
              ]
            : [0, 0, 0, 0];
        var b = [0, 0, 0, 0, -1];
        if (plan && plan.bands) {
            var c = plan.rect;
            b = [
                Math.round(c.x),
                Math.round(c.y),
                Math.round(c.width),
                Math.round(c.height),
                plan.bands
                    .map(function (x) {
                        return x.band;
                    })
                    .indexOf(plan.band),
            ];
        }
        var key = r.join(",") + "|" + b.join(",");
        if (!drag || key === drag.rect) return;
        drag.rect = key;
        if (!frameOn) return;
        callDBus(
            "org.kde.KWin",
            "/kwini3hold",
            "net.local.kwini3hold",
            "SetDropIndicator",
            r[0],
            r[1],
            r[2],
            r[3]
        );
        callDBus(
            "org.kde.KWin",
            "/kwini3hold",
            "net.local.kwini3hold",
            "SetDropBands",
            b[0],
            b[1],
            b[2],
            b[3],
            b[4]
        );
    }
    // Still in the tree: a window by its id, a container by its place in its parent.
    function inTree(c) {
        if (c.win !== null) return model.byWin[c.win] === c;
        return !!c.parent && c.parent.nodes.indexOf(c) >= 0 && !!Tree.wsOf(c);
    }
    function dragState(s) {
        if (!drag) return;
        drag.busy = false;
        if (drag.resize) {
            resizeState(s);
            return;
        }
        var f = String(s).split(" "),
            phase = f[0],
            x = Number(f[2]),
            y = Number(f[3]);
        if (phase === "drag" || phase === "drop") {
            var con = drag.con;
            // A tab's drag is reported by the window the helper took the press with (drag.via).
            if (
                (model.byWin[f[1]] !== con && f[1] !== drag.via) ||
                !inTree(con) ||
                con.type !== drag.type
            ) {
                endDrag("its window is gone");
                return;
            }
            var zw = wins[shownWindow(con).win];
            if (!zw) {
                endDrag("its window is gone");
                return;
            }
            if (drag.outline) {
                drag.at = outlineAt(drag.outline, x, y);
                if (phase === "drag") {
                    outline(drag.at);
                    return;
                }
                floatAtOutline(" at " + x + "," + y);
                return;
            }
            drag.plan = model.dropPlan(
                con,
                findDropTarget(x, y),
                x,
                y,
                conRect,
                PARENT_ZONE
            );
            if (phase === "drag") {
                indicate(
                    drag.plan && (bandRect(drag.plan) || drag.plan.rect),
                    drag.plan
                );
                return;
            }
            dropOn(drag.plan, " at " + x + "," + y);
            return;
        }
        endDrag(phase === "cancel" ? "cancelled" : "ended");
    }
    // G16's outline on the effect, sent on every poll so it is renewed while the drag lasts (the
    // effect clears it 500 ms after the last).
    function outline(r) {
        if (frameOn)
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetOutline",
                r ? r.x : 0,
                r ? r.y : 0,
                r ? r.width : 0,
                r ? r.height : 0
            );
    }
    // G16's outline: the container's rect moved with the pointer, unbounded, as a floated
    // container's move (F1a) and i3's floating_drag_window: kept inside the output, a container
    // nearly as large as it couldn't move at all.
    function outlineAt(o, x, y) {
        var r = o.rect;
        return {
            x: Math.round(r.x + x - o.sx),
            y: Math.round(r.y + y - o.sy),
            width: r.width,
            height: r.height,
        };
    }
    // G16's release: the selected container floats whole at the outline (as the Floating Toggle,
    // T16, but where it was dropped, at the size it had), the focus staying on it. Moved less than
    // Qt's start-drag distance (10 px) is a click: nothing.
    function floatAtOutline(where) {
        var c = drag.con,
            o = drag.outline,
            at = drag.at;
        if (!at || Math.abs(at.x - o.rect.x) + Math.abs(at.y - o.rect.y) < 10) {
            endDrag("no float" + where);
            return;
        }
        if (!inTree(c) || !model.leaves(c).length) {
            endDrag("ended, its container is gone" + where);
            return;
        }
        var ws = Tree.wsOf(c);
        model.leaves(c).forEach(function (l) {
            if (wins[l.win]) untile(wins[l.win]);
        });
        model.toggleFloating(c);
        // Dropped over another output: there, on its shown workspace, as a floated container moved
        // there by the mouse (floatedMovedTo).
        var on =
            screenAt(at.x + at.width / 2, at.y + at.height / 2) ||
            screenOverlapping(at) ||
            o.screen;
        c.parent.rect = {
            x: at.x,
            y: at.y,
            width: at.width,
            height: at.height,
            out: outGeometry(on),
        };
        endDrag(
            "floated whole, " +
                at.width +
                "x" +
                at.height +
                " at " +
                at.x +
                "," +
                at.y +
                where
        );
        var to = on !== outputOf(ws) ? shownWs(on) : null;
        if (to) {
            model.moveToWorkspace(c, to);
            schedule(to);
        }
        schedule(ws);
        wantFocus();
    }
    // The drop, by plan (the drag's last, or the release's).
    function dropOn(plan, where) {
        var con = drag.con,
            from = Tree.wsOf(con),
            to = plan && Tree.wsOf(plan.target);
        // A centre drop onto a window: its top band makes the two a tabbed group, its middle a
        // stacked one, its bottom swaps them (§9 G11); onto a window in a group it joins the group
        // (i3's con_move_to_target). Onto an empty workspace it is a move. A floating window or
        // container (§9 G13) is tiled and dropped in one step, its bottom band putting it after
        // the target: a swap would send the target to wherever the tiles' focus is.
        var swap =
            !drag.floating &&
            !!plan &&
            plan.type === Tree.CENTER &&
            plan.target.type !== "ws";
        var dropped = drag.floating
            ? !!plan &&
              !model.dropFloatingRefused(con, plan) &&
              !!tileFloating(con, function () {
                  return model.dropFloating(con, plan) ? con : null;
              })
            : model.drop(con, plan, swap);
        endDrag(
            dropped
                ? "dropped " +
                      plan.type +
                      (plan.type !== Tree.CENTER ? " " + plan.dir : "") +
                      (plan.band ? " " + plan.band : "") +
                      (swap ? " (swap)" : "") +
                      (drag.floating ? " (tiled)" : "") +
                      where
                : "no drop" + where
        );
        if (dropped) {
            schedule(from);
            if (to && to !== from) schedule(to);
            schedule(Tree.wsOf(con));
            wantFocus();
        }
    }
    // A window closing on the focused workspace mid-drag (closed, above): the drag ends now and
    // does what it would at the release, from where the pointer last was.
    function endDragAtClose(closing, caption) {
        var why = " (" + caption + " closed on the focused workspace)";
        if (drag.resize) {
            var rz = drag.resize,
                part = rz.part;
            var now = model.resizeParticipants(drag.con, rz.dir);
            if (
                drag.lastPos === undefined ||
                closing === part.first ||
                closing === part.second ||
                closing === drag.con ||
                !now ||
                now.first !== part.first ||
                now.second !== part.second
            ) {
                endDrag("ended, no resize" + why);
                return;
            }
            var px = Math.round(drag.lastPos - rz.start),
                ws = Tree.wsOf(part.first);
            var done =
                px !== 0 &&
                model.resizeNeighbouring(part.first, part.second, px, rz.size);
            endDrag(
                (done
                    ? "resized " +
                      (rz.o === "h" ? "width" : "height") +
                      " " +
                      px +
                      " px"
                    : "no resize") + why
            );
            if (done) schedule(ws);
            return;
        }
        if (drag.outline) {
            // A window of the container closing: the release's float now, of what is left.
            var left = model.leaves(drag.con).filter(function (l) {
                return l !== closing;
            });
            if (!left.length || !drag.at) {
                endDrag("ended, no float" + why);
                return;
            }
            floatAtOutline(why);
            return;
        }
        var plan = drag.plan;
        // i3 drops unless the dragged container itself is gone (tiling_drag.c:325): a container
        // goes with its last window.
        var inside =
            closing === drag.con ||
            (Tree.hasParent(closing, drag.con) &&
                model.leaves(drag.con).every(function (l) {
                    return l === closing;
                }));
        if (
            inside ||
            !plan ||
            plan.target === closing ||
            drag.con.type !== drag.type
        ) {
            endDrag("ended, no drop" + why);
            return;
        }
        dropOn(plan, why);
    }
    function endDrag(why) {
        var tag = drag.resize ? "RESIZE " : "DRAG ";
        if (drag.outline) outline(null);
        indicate(null);
        dragCursor(false);
        drag.timer.stop();
        drag = null;
        if (rowWaiting) takeBarRow(rowWaiting);
        log(tag + why);
    }
    function pollDrag() {
        if (!drag) return;
        // An answer that never comes (the helper unloaded mid-drag: KWin's callDBus calls back only
        // on a reply) would leave the drag on for good, every later drag and the pointer's
        // crossings refused: after a second without one, it ends.
        if (drag.busy) {
            if (Date.now() - drag.busySince > 1000)
                endDrag("the helper stopped answering");
            return;
        }
        drag.busy = true;
        drag.busySince = Date.now();
        dragCursor(true, drag.shape);
        callDBus(
            DRAG[0],
            DRAG[1],
            DRAG[2],
            "State",
            guard("drag state", dragState)
        );
    }
    // The helper's presses: "Meta" in these comments is the window-action modifier the helper
    // reads (behaviour.md §9, N16), Meta by default.
    // The hidden action: a drag began. A tiled window of kwin-i3's (a tiling drag never starts
    // from anything floating in i3, click.c:251), or a floating window or a container floated
    // whole, Meta+Shift-dragged to be tiled (§9 G13, beyond i3: the helper takes Meta+Shift on
    // nothing else floating); the floating container's child is what is dragged. Only with
    // somewhere else to drop it (has_drop_targets); otherwise the press was a click.
    function startDrag() {
        callDBus(
            DRAG[0],
            DRAG[1],
            DRAG[2],
            "State",
            guard("drag start", function (s) {
                var f = String(s).split(" "),
                    con = model.byWin[f[1]];
                if (f[0] !== "drag" || drag) return;
                if (f[6] === "float") {
                    // Meta+Shift+left on a window of the selection (§9 G16): the selected container,
                    // floated whole at the release. The selection must still hold the pressed window
                    // (the helper's list is told after each pass): otherwise nothing.
                    var sel = selection();
                    if (!con || !sel || !Tree.hasParent(con, sel)) {
                        log("DRAG not started: the selection changed");
                        return;
                    }
                    var r = selectionRect(sel),
                        sx = Number(f[7]),
                        sy = Number(f[8]);
                    beginDrag(sel, f[1], false, s, {
                        rect: {
                            x: r.x,
                            y: r.y,
                            width: r.width,
                            height: r.height,
                        },
                        sx: sx,
                        sy: sy,
                        screen: screenAt(sx, sy),
                        ws: Tree.wsOf(sel),
                    });
                    return;
                }
                if (con && floats(con)) {
                    // Only Meta+Shift's press tiles a floating window (the helper says so: "tile"); any
                    // other drag report for one (a Meta press as KWin's untile lands) starts nothing.
                    if (f[6] !== "tile") {
                        log(
                            "DRAG not started: floating, and not the modifier with Shift"
                        );
                        return;
                    }
                    tabDrag = null; // a floated group's tab click before: not this drag
                    var child = Tree.insideFloating(con).nodes[0];
                    if (
                        !child ||
                        !wins[shownWindow(child).win] ||
                        !hasDropTargets(true)
                    ) {
                        log(
                            "DRAG not started: " +
                                (child
                                    ? "nowhere to drop"
                                    : "not a window of kwin-i3's")
                        );
                        return;
                    }
                    beginDrag(child, child === con ? null : f[1], true, s);
                    return;
                }
                // A drag from a tab: the press was taken with the window shown then; the tab's own,
                // from the helper's "key:index" for a Meta press (nothing focused, so the bars are as
                // they were), else from the tab click that came first.
                var via = null,
                    tab = tabAt(f[5]);
                if (tab) {
                    con = tab;
                    via = f[1];
                } else if (
                    tabDrag &&
                    tabDrag.key === f[1] &&
                    inTree(tabDrag.con)
                ) {
                    con = tabDrag.con;
                    via = f[1];
                }
                tabDrag = null;
                var ours = !!con && con.type === "con" && !floats(con);
                if (!ours || !wins[shownWindow(con).win] || !hasDropTargets()) {
                    log(
                        "DRAG not started: " +
                            (ours
                                ? "nowhere to drop"
                                : "not a window of kwin-i3's")
                    );
                    return;
                }
                beginDrag(con, via, false, s);
            })
        );
    }
    // `via`: the window the helper reports, when it isn't con's own (a tab, a floated container).
    // `outline`: G16's float of the selection, { rect (the container's at the press), sx sy (the
    // press), screen, ws }; the drag shows where it will float, and drops on nothing.
    function beginDrag(con, via, floating, s, outline) {
        var timer = new QTimer();
        timer.interval = 16; // a frame, about: the helper keeps only the last position
        timer.timeout.connect(guard("drag poll", pollDrag));
        drag = {
            con: con,
            type: con.type,
            timer: timer,
            busy: false,
            plan: null,
            rect: "",
            shape: 0,
            resize: null,
            via: via,
            floating: floating,
            outline: outline || null,
            at: null,
        };
        log(
            "DRAG " +
                conCaption(con) +
                (floating
                    ? " (floating: to tile)"
                    : outline
                      ? " (selected: to float)"
                      : "")
        );
        // The centre's third band: Swap, or Beside for a floating drag, whose bottom band puts it
        // after the target. Told at every drag, so a reloaded effect has it too.
        if (frameOn)
            callDBus(
                "org.kde.KWin",
                "/kwini3hold",
                "net.local.kwini3hold",
                "SetDropSwap",
                !floating
            );
        dragCursor(true);
        dragState(s);
        if (drag) timer.start();
    }

    // ---- i3's mouse resize of tiled windows (click.c, resize.c) ------
    // Meta+right on a tiled window, or in the gap beside one: the helper takes the press and runs
    // the hidden "Tiling Resize" action. As in i3, nothing changes while the pointer moves: a 2 px
    // bar follows it along the boundary, and the shares change once at the release.

    // The tiles' smallest extent along o: windows' minimums (frameMin, with the inner gap) added
    // up along a split and the largest across it, as minOf does for a projection.
    function minExtent(c, o) {
        if (c.win !== null) {
            var fm = frameMin(wins[c.win]);
            return (o === "h" ? fm.w : fm.h) + gaps(Tree.wsOf(c)).inner;
        }
        var vals = c.nodes
            .filter(function (k) {
                return conRect(k).width > 0;
            })
            .map(function (k) {
                return minExtent(k, o);
            });
        return vals.reduce(function (a, b) {
            return c.layout === o ? a + b : Math.max(a, b);
        }, 0);
    }
    // floating_mod_on_tiled_client: the nearest of the four edges to the press, no thirds, no
    // limit, and nothing if that edge has nothing to resize against (§9 Z1); a tie does nothing.
    // The distance is absolute: a press in the gap is outside the frame.
    function resizeEdge(con, x, y) {
        var r = conRect(con),
            d = {};
        d[Tree.RIGHT] = r.x + r.width - x;
        d[Tree.LEFT] = x - r.x;
        d[Tree.DOWN] = r.y + r.height - y;
        d[Tree.UP] = y - r.y;
        var best = null,
            tie = false;
        [Tree.RIGHT, Tree.LEFT, Tree.DOWN, Tree.UP].forEach(function (dir) {
            var dist = Math.abs(d[dir]);
            if (!best || dist < best.dist) {
                best = { dir: dir, dist: dist };
                tie = false;
            } else if (dist === best.dist) tie = true;
        });
        if (!best || tie) return null;
        // i3's: the nearest edge, and nothing if it has nothing to resize against (§9 Z1).
        var part = model.resizeParticipants(con, best.dir);
        return part ? { dir: best.dir, part: part, dist: best.dist } : null;
    }
    // A ring press (§9 Z3, i3's tiling_resize on a border): the side pressed, from the helper.
    function resizeSide(con, side) {
        var dir = {
            top: Tree.UP,
            bottom: Tree.DOWN,
            left: Tree.LEFT,
            right: Tree.RIGHT,
        }[side];
        if (!dir) return null;
        var part = model.resizeParticipants(con, dir);
        return part ? { dir: dir, part: part, dist: 0 } : null;
    }
    // resize_graphical_handler's set-up: the boundary is the middle of the gap between the
    // participants' descended-focused leaves (a split's own rect has no gaps within it).
    function resizePlan(con, x, y, side) {
        var ws = Tree.wsOf(con);
        // i3 refuses a resize between containers of different fullscreen modes; here, while a window
        // is fullscreen on the workspace, none.
        if (model.fullscreenOn(ws)) return null;
        var e = side ? resizeSide(con, side) : resizeEdge(con, x, y);
        if (!e) return null;
        var o = e.dir === Tree.LEFT || e.dir === Tree.RIGHT ? "h" : "v",
            part = e.part;
        var ff = model.descendFocused(part.first),
            fs = model.descendFocused(part.second);
        if (
            ff.win === null ||
            fs.win === null ||
            !wins[ff.win] ||
            !wins[fs.win]
        )
            return null;
        var a = conRect(ff),
            b = conRect(fs),
            f = conRect(part.first),
            sr = conRect(part.second),
            inner = gaps(ws).inner;
        var start =
            o === "h"
                ? b.x - Math.floor((b.x - (a.x + a.width)) / 2)
                : b.y - Math.floor((b.y - (a.y + a.height)) / 2);
        // Kept inside the two participants' tiles less each one's minimum, so a release can't ask
        // for what KWin's tiles refuse (i3 keeps the bar 25 px inside the output).
        var lo = (o === "h" ? f.x : f.y) - inner / 2 + minExtent(part.first, o);
        var hi =
            (o === "h" ? sr.x + sr.width : sr.y + sr.height) +
            inner / 2 -
            minExtent(part.second, o);
        if (lo > hi) lo = hi = start;
        // parent size = the two tiles' extent / their shares (con_rect_size_in_orientation(parent))
        var n = part.first.parent.nodes.length;
        var shares =
            (part.first.percent || 1 / n) + (part.second.percent || 1 / n);
        var ext = o === "h" ? f.width + sr.width : f.height + sr.height;
        return {
            o: o,
            dir: e.dir,
            part: part,
            start: Math.round(start),
            lo: lo,
            hi: hi,
            second: sr,
            size: (ext + 2 * inner) / shares,
        };
    }
    function resizePos(rz, x, y) {
        return Math.min(Math.max(rz.o === "h" ? x : y, rz.lo), rz.hi);
    }
    // i3's helprect: along the second participant, 2 px wide.
    function resizeBar(rz, pos) {
        var r = rz.second;
        return rz.o === "h"
            ? { x: pos - 1, y: r.y, width: 2, height: r.height }
            : { x: r.x, y: pos - 1, width: r.width, height: 2 };
    }
    function resizeState(s) {
        var f = String(s).split(" "),
            phase = f[0],
            x = Number(f[2]),
            y = Number(f[3]),
            rz = drag.resize;
        if (phase === "resize" || phase === "drop") {
            if (model.byWin[f[1]] !== drag.con && f[1] !== drag.via) {
                endDrag("its window is gone");
                return;
            }
            var pos = resizePos(rz, x, y);
            drag.lastPos = pos;
            if (phase === "resize") {
                indicate(resizeBar(rz, pos));
                return;
            }
            var px = Math.round(pos - rz.start),
                part = rz.part,
                ws = Tree.wsOf(part.first);
            // The tree changed under the drag (a participant closed, a window opened between):
            // the two found at the press are no longer the boundary's.
            var now = model.resizeParticipants(drag.con, rz.dir);
            if (
                !now ||
                now.first !== part.first ||
                now.second !== part.second
            ) {
                endDrag("the layout changed, no resize");
                return;
            }
            var done =
                px !== 0 &&
                model.resizeNeighbouring(part.first, part.second, px, rz.size);
            endDrag(
                px === 0
                    ? "no change"
                    : done
                      ? "resized " +
                        (rz.o === "h" ? "width" : "height") +
                        " " +
                        px +
                        " px of " +
                        Math.round(rz.size)
                      : "refused " + px + " px"
            );
            if (done) schedule(ws);
            return;
        }
        endDrag(phase === "cancel" ? "cancelled" : "ended");
    }
    // The hidden action: a Meta+right press. Nothing to resize against (or fullscreen): the press
    // was nothing, and the helper's resize is cancelled.
    function startResize() {
        callDBus(
            DRAG[0],
            DRAG[1],
            DRAG[2],
            "State",
            guard("resize start", function (s) {
                var f = String(s).split(" "),
                    con = model.byWin[f[1]];
                if (f[0] !== "resize" || drag) return;
                // f[4]: the ring's side pressed (Z3), a tab's "top" (G14), or "-" for Meta+right's
                // nearest edge (Z1). A tab's press was taken with the window shown then: the tab's own
                // container resizes, as i3's tiling_resize of the con whose decoration was pressed.
                var x = Number(f[2]),
                    y = Number(f[3]),
                    side = f[4] && f[4] !== "-" ? f[4] : null;
                var tab =
                    side === "top" &&
                    tabDrag &&
                    tabDrag.key === f[1] &&
                    inTree(tabDrag.con)
                        ? tabDrag.con
                        : null;
                tabDrag = null;
                if (tab) con = tab;
                var rz =
                    con &&
                    con.type === "con" &&
                    !floatsAlone(con) &&
                    (tab || wins[con.win])
                        ? resizePlan(con, x, y, side)
                        : null;
                if (!rz) {
                    log(
                        "RESIZE not started: nothing to resize against" +
                            (side ? " on the " + side : "")
                    );
                    callDBus(DRAG[0], DRAG[1], DRAG[2], "Cancel");
                    return;
                }
                var timer = new QTimer();
                timer.interval = 16;
                timer.timeout.connect(guard("resize poll", pollDrag));
                drag = {
                    con: con,
                    timer: timer,
                    busy: false,
                    plan: null,
                    rect: "",
                    shape: rz.o === "h" ? 1 : 2,
                    resize: rz,
                    via: tab ? f[1] : null,
                };
                log(
                    "RESIZE " +
                        conCaption(con) +
                        " " +
                        (rz.o === "h" ? "width" : "height") +
                        " at " +
                        rz.start
                );
                // i3 warps the pointer onto the bar: along the boundary's axis only.
                callDBus(
                    DRAG[0],
                    DRAG[1],
                    DRAG[2],
                    "Warp",
                    Math.round(rz.o === "h" ? rz.start : x),
                    Math.round(rz.o === "h" ? y : rz.start)
                );
                dragCursor(true, drag.shape);
                indicate(resizeBar(rz, rz.start));
                timer.start();
            })
        );
    }

    // ---- the pointer --------------------------------------

    // i3's check_crossing_screen_boundary (handlers.c): with focus follows mouse, the pointer
    // moving onto another output over the root window or a dock focuses that output's visible
    // workspace: its fullscreen window, else its last focus, or the empty workspace, with no
    // warp (the pointer is there). Over a tiling or floating window, KWin's own focus follows
    // mouse activates it (§5 B1), a turn later (probed); a window reaching over from another
    // output is a window here, not the root (windowUnder). Over an override-redirect window (a
    // popup spanning the boundary) the model's focus moves and the popup keeps the keyboard (D7).
    // Per motion this costs one rectangle test per output and one comparison; the hit test runs
    // only while the focus is on another output than the pointer's.
    // Nothing while a tiling drag or resize runs (the helper holds the pointer), and until
    // screensChanged has reseeded the output seen after a change. kwin-i3's own warp needs no
    // mask: it goes to the output that has the focus, so its crossing finds nothing to change.
    var pointerOutput = null; // the output the pointer was last seen on, by name
    function focusFollowsMouse() {
        return Settings.get("focusFollowsMouse");
    }

    // What i3 decides, won through KWin's live options, kwinrc left as it is (philosophy.md, "The
    // line between i3 and Plasma"; kwin-notes, "A script can write KWin's live options"): focus
    // follows mouse with no delay and the next focus under the pointer (i3's
    // focus_follows_mouse, handlers.c:95), a new window's focus (stealing prevention Low: i3
    // focuses a new window on a shown workspace), no screen-edge tiling or maximizing (the tree
    // places), and a modifier left drag that activates and raises as it moves (click.c, step 3).
    // The modifier stays the user's (i3's floating_modifier is a config option). A reconfigure
    // puts kwinrc's back and emits configChanged, where these are written again; release's
    // reconfigure gives Plasma's back for good. The policy first: KWin forces the delay to 0
    // under click to focus (options.cpp:221-224).
    function winOptions() {
        if (released) return;
        var ffm = focusFollowsMouse();
        options.focusPolicy = ffm ? 1 : 0;
        options.nextFocusPrefersMouse = ffm;
        options.delayFocusInterval = 0;
        options.focusStealingPreventionLevel = 1;
        options.electricBorderTiling = false;
        options.electricBorderMaximize = false;
        options.commandAll1 = 12; // MouseActivateRaiseAndUnrestrictedMove (options.h): no snapping, nothing kept on screen, as i3's drag (floating.c:572-588)
    }
    function seedPointer() {
        var s = pointerOn();
        pointerOutput = s ? s.name : null;
    }
    function pointerMoved() {
        var p = workspace.cursorPos,
            s = screenAt(p.x, p.y);
        if (!s) return;
        var was = pointerOutput;
        pointerOutput = s.name;
        if (was === null || drag || !focusFollowsMouse()) return;
        // KWin's live policy at click to focus while the setting is on: another script holds the
        // focus where it is for now (a launcher's popup), as a grabbed pointer does in i3.
        if (options.focusPolicy === 0) return;
        // i3 checks on every motion over the root or a dock, not only at a crossing, and on the
        // focused output too (handlers.c:91-121 check_crossing_screen_boundary, no test that the
        // output differs): the output's workspace descended to its focused window
        // (con_descend_focused). On the focused output that changes the focus only while it is a
        // container or the workspace itself (focus parent): only then the hit test, else one
        // comparison per motion.
        var fws = focusedWs(),
            fout = fws ? outputOf(fws) : null;
        if (fout && fout.name === s.name) {
            var f = model.focused;
            if (
                !f ||
                (f.type === "con" && f.win !== null) ||
                focusOf(fws) === f
            )
                return;
        }
        var under = windowUnder(p.x, p.y);
        if (under && wins[id(under)]) return; // KWin's focus follows mouse takes it (B1)
        var ws = shownWs(s);
        if (!ws) return;
        var target = focusOf(ws);
        if (model.focused === target) return;
        // A floating window or container being moved or resized by the mouse (or from the
        // keyboard, Alt+F3): no focus from the pointer until it ends, as i3's drag_pointer grabs
        // the pointer (drag.c:176-197). Asked here, right before the focus change.
        if (
            floatDragging ||
            workspace.windowList().some(function (x) {
                return x.move || x.resize;
            })
        )
            return;
        model.activate(target);
        log(
            "POINTER onto " +
                s.name +
                (under ? " over " + shortCaption(under) : "") +
                ": the focus follows to workspace " +
                ws.num
        );
        wantFocus();
    }
    // Show Desktop, kept for windowUnder: it hides every window kwin-i3 manages and none it keeps
    // out (breaksShowingDesktop, workspace.cpp:1743), yet `hidden` stays false (isHidden leaves it
    // out). A script reads neither the window's flag nor the mode, but hears each window's
    // hiddenByShowDesktopChanged (probed): each one asks KWin for the mode, and
    // only the answer to the last question counts.
    var desktopShowing = false,
        showingAsked = 0;
    function readShowing() {
        var n = ++showingAsked;
        callDBus(
            "org.kde.KWin",
            "/KWin",
            "org.freedesktop.DBus.Properties",
            "Get",
            "org.kde.KWin",
            "showingDesktop",
            guard("showing desktop", function (showing) {
                if (n === showingAsked) desktopShowing = !!showing;
            })
        );
    }
    // The topmost window shown under a point; null for the bare root. Shown wherever its frame
    // reaches while it is on its own output's visible desktop, as KWin draws it
    // (Window::isOnCurrentDesktop) and as KWin's own hit test finds it (findToplevel, no output
    // test): a floating window reaching onto another output is a window there, not the root
    // (i3: handlers.c:206-210). A tile Show Desktop hides is no window there: the pointer is
    // over the desktop (§5 B1).
    function windowUnder(x, y) {
        var order = workspace.stackingOrder;
        for (var i = order.length - 1; i >= 0; i--) {
            var w = order[i];
            if (w.deleted || w.minimized || w.hidden || !w.output) continue;
            if (desktopShowing && wins[id(w)]) continue;
            if (
                !w.onAllDesktops &&
                w.desktops.indexOf(
                    workspace.currentDesktopForScreen(w.output)
                ) < 0
            )
                continue;
            var g = w.frameGeometry;
            if (x >= g.x && x < g.x + g.width && y >= g.y && y < g.y + g.height)
                return w;
        }
        return null;
    }
    // i3's root click (click.c): the desktop window activated by a click (Show Desktop off)
    // focuses its output's visible workspace; applyFocus then takes the keyboard from the
    // desktop (§5 B4; its Show Desktop check leaves Plasma's edit mode alone). A panel is never
    // activated by KWin, so a click on it changes nothing, as in i3.
    function desktopActivated(w) {
        var s = w.output;
        var ws = s ? shownWs(s) : null;
        if (!ws) return;
        model.activate(focusOf(ws));
        log(
            "ACTIVE " +
                shortCaption(w) +
                " (the desktop): the focus goes to workspace " +
                ws.num
        );
        wantFocus();
    }
    // i3's start (main.c): the focus on the output under the pointer, at its workspace's focus
    // (§12 P2, §5 E1).
    function focusUnderPointer() {
        var s = pointerOn() || workspace.activeScreen,
            ws = shownWs(s);
        if (!ws) return;
        model.activate(focusOf(ws));
        focusedOutput = s.name; // else a first key crossing outputs found it null: no warp
    }
    // While an override-redirect window has the keyboard (KRunner, a menu, a panel popup), no
    // key of kwin-i3's fires, as i3's bindings don't while dmenu holds it; Escape first (§5
    // A3-A5; panel popups included). Not the video bridge KWin falls back to on an empty desktop
    // (Rules.fallbackOnly): it holds nothing. The safety valve and the dump are not keys.
    function fallbackActive() {
        var a = workspace.activeWindow;
        return !!a && !a.deleted && Rules.fallbackOnly(a);
    }
    function keyboardHeld(name) {
        var a = workspace.activeWindow;
        if (
            !a ||
            a.deleted ||
            wins[id(a)] ||
            Rules.i3Kind(a) !== "override-redirect" ||
            Rules.fallbackOnly(a)
        )
            return false;
        log(
            "KEY " + name + " ignored: " + shortCaption(a) + " has the keyboard"
        );
        return true;
    }

    function inMode(name) {
        if (!mode || MODE_ACTIONS[name]) return false;
        log("KEY " + name + " ignored: the " + mode + " mode is on");
        return true;
    }

    function act(name, fn) {
        return guard(name, function () {
            if (keyboardHeld(name) || inMode(name)) return;
            var con = focusedCon();
            var before = con ? Tree.wsOf(con) : null,
                focusBefore = model.focused;
            fn(con);
            var f = model.focused;
            schedule(before);
            if (f) schedule(f.type === "ws" ? f : Tree.wsOf(f));
            // Every workspace a move can touch is rescheduled; reconcile is idempotent.
            scheduleAll();
            // A key that left kwin-i3's focus where it was (a split, a resize, a layout toggle)
            // takes no focus from an open window kwin-i3 doesn't manage (Yakuake, KRunner, a
            // dialog): only keys that move the focus do, as in i3.
            var a = workspace.activeWindow;
            var keep =
                model.focused === focusBefore &&
                a &&
                !a.deleted &&
                !wins[id(a)] &&
                !a.desktopWindow &&
                !a.dock;
            if (!keep) wantFocus(true);
            log("ACTION " + name);
        });
    }

    var actions = {
        "Split H": function (c) {
            model.split(c, "h");
            indicatorFor = c;
        },
        "Split V": function (c) {
            model.split(c, "v");
            indicatorFor = c;
        },
        "Toggle Split": function (c) {
            model.toggleSplit(c);
            indicatorFor = c;
        },
        // i3's layout stacking / layout tabbed: the focused window's container (con_set_layout).
        "Layout Stacking": function (c) {
            if (c) model.setLayout(c, "stacked");
        },
        "Layout Tabbed": function (c) {
            if (c) model.setLayout(c, "tabbed");
        },
        "Focus Parent": function () {
            model.focusParent();
        },
        "Floating Toggle": function (c) {
            if (!c || c.type === "ws") return;
            // A split or a group (focus parent): floated whole, or tiled again. Floating one needs
            // the helper, which moves it whole (plan.md "The mouse"); without it, nothing, as the
            // resize mode's key (§8 K4).
            if (c.win === null) {
                if (!Tree.isFloating(c) && helperLoaded === false) {
                    log("FLOAT a container: not without the helper");
                    return;
                }
                toggleFloated(c);
                return;
            }
            var w = wins[c.win];
            // A sticky window made tiling (§3 X4): off all desktops first,
            // onto its workspace's; KWin's tiles belong to one desktop (≠ i3, which keeps the flag).
            if (c.sticky && w) unstick(w, c);
            var n = model.toggleFloating(c);
            if (n && w) {
                setFloatingLook(w, floats(n));
                if (floats(n)) {
                    untile(w);
                    floatAtRecord(w);
                    clampFloating(w);
                }
            }
        },
        "Focus Mode Toggle": function () {
            model.focusModeToggle();
        },
        // i3's move scratchpad and scratchpad show (§2 T29, T30).
        "Move to Scratchpad": function (c) {
            sendToScratch(c);
        },
        "Scratchpad Show": function () {
            scratchShow(null);
        },
        // i3's fullscreen toggle: KWin's own action, on its active window, managed or not; a stock
        // Plasma binds neither this key nor Close's.
        // Not on the window KWin falls back to (Rules.fallbackOnly): i3's fullscreen on an empty
        // workspace does nothing. The tree's window where its modal dialog is the active one.
        Fullscreen: function () {
            if (standsIn(workspace.activeWindow)) {
                var w = wins[model.focusedLeaf().win];
                if (w.fullScreen || w.fullScreenable)
                    w.fullScreen = !w.fullScreen;
            } else if (!fallbackActive()) invoke("Window Fullscreen");
        },
        // i3's kill closes the focused con (cmd_kill, con_close): a window; on a container (focus
        // parent) every window in it, on a workspace every window there, floating ones too; on an
        // empty workspace nothing. The tree's focus, not KWin's active window (a panel or the
        // desktop can hold the keyboard).
        Close: function () {
            var f = model.focused;
            if (
                f &&
                f.win === null &&
                (f.type === "con" ||
                    f.nodes.length ||
                    (f.floating && f.floating.length))
            ) {
                var all = model
                    .leaves(f)
                    .concat(f.type === "ws" ? model.floatingWindows(f) : []);
                all.forEach(function (c) {
                    if (wins[c.win]) wins[c.win].closeWindow();
                });
                return;
            }
            var w = f && f.win !== null ? wins[f.win] : null;
            if (w) w.closeWindow();
        },
        // The helper's mode (plugin/resizemode.cpp): without it nothing happens, and the settings
        // page's banner says the plugins aren't loaded.
        "Resize Mode": function () {
            callDBus(
                MODE[0],
                MODE[1],
                MODE[2],
                "SetMode",
                mode ? "" : "resize"
            );
        },
        // i3's exit, Plasma's way to leave as endSession says (K17): its logout screen's prompts
        // (log out and shut down ask, then go ahead after 30 s; docs/kwin-notes.md, "Plasma"), or
        // PowerDevil's suspend, which asks nothing.
        Exit: function () {
            var how = Settings.get("endSession");
            if (how === "sleep") {
                callDBus(
                    "org.kde.Solid.PowerManagement",
                    "/org/kde/Solid/PowerManagement/Actions/SuspendSession",
                    "org.kde.Solid.PowerManagement.Actions.SuspendSession",
                    "suspendToRam"
                );
                return;
            }
            var prompt = {
                logout: "promptLogout",
                shutdown: "promptShutDown",
                ask: "promptAll",
            }[how];
            callDBus(
                "org.kde.LogoutPrompt",
                "/LogoutPrompt",
                "org.kde.LogoutPrompt",
                prompt
            );
        },
        Terminal: function () {
            callDBus(MODE[0], MODE[1], MODE[2], "LaunchTerminal");
        },
        Launcher: function () {
            callDBus(
                "org.kde.krunner",
                "/App",
                "org.kde.krunner.App",
                "display"
            );
        },
        // i3's resize mode, as direct keys (a script can't have mode-only keys): resizeStep ppt,
        // or floatingStep px on a floating window.
        "Shrink Width": function (c) {
            if (!growFloating(c, "width", -1))
                model.resize(c, "width", -step(), splitSize);
        },
        "Grow Width": function (c) {
            if (!growFloating(c, "width", 1))
                model.resize(c, "width", step(), splitSize);
        },
        "Shrink Height": function (c) {
            if (!growFloating(c, "height", -1))
                model.resize(c, "height", -step(), splitSize);
        },
        "Grow Height": function (c) {
            if (!growFloating(c, "height", 1))
                model.resize(c, "height", step(), splitSize);
        },
        // i3's reload: KWin reconfigures (reparses kwinrc), and settingsChanged below takes the
        // new values (a hand edit of kwinrc is taken so).
        "Reload Settings": function () {
            callDBus("org.kde.KWin", "/KWin", "org.kde.KWin", "reconfigure");
        },
    };
    Object.keys(DIRS).forEach(function (d) {
        var cap = d.charAt(0).toUpperCase() + d.slice(1);
        // syncShown first: the output a key crosses to has its shown workspace made and placed.
        actions["Focus " + cap] = function () {
            syncShown();
            model.focusDir(DIRS[d], Settings.get("focusWrapping"));
        };
        actions["Move " + cap] = function (c) {
            if (!nudgeFloating(c, d)) {
                syncShown();
                model.move(c, DIRS[d]);
            }
        };
    });

    // Meta+N: show workspace N where it lives and focus it; an empty, hidden one opens on the
    // focused output, as i3's workspace_show (§4 S4); with nothing focused, KWin's active output.
    function gotoWorkspace(n) {
        Workspaces.ensure(n);
        if (!deskOf(n)) return;
        // i3's old_focus is the focus before the switch (workspace.c:464-468): read here, not after
        // KWin's own activation at the switch has reached the model.
        var old = model.focused;
        if (!Workspaces.showing(n)) {
            var m = model.workspaces[n],
                fws = focusedWs();
            var occupied =
                m && (m.nodes.length || m.floating.length) && hasHome(n);
            // An empty one opens on its assigned monitor if that is here, else the focused one.
            var s = occupied
                ? outputOfNum(n)
                : Workspaces.assignedScreen(n) ||
                  (fws ? outputOf(fws) : workspace.activeScreen);
            // An occupied workspace keeps its home even while that monitor is away, or it would
            // never go back (reproduced with Meta+2 during an unplug).
            if (!occupied) claimHome(n, s);
            showOn(deskOf(n), s);
        }
        var ws = wsModel(n);
        // The desktop switch above makes KWin activate the window it last used there, which
        // focusWin takes into the model before this line; under a fullscreen window that is a
        // newcomer sent there while hidden, and activating it drops the fullscreen window
        // from the top layer. As in i3, a fullscreen window keeps the focus on its workspace
        // (con_fullscreen_permits_focusing).
        var fs = model.fullscreenOn(ws);
        model.activate(fs || model.descendFocused(ws));
        pushSticky(outputOf(ws), old);
    }

    // i3's output_push_sticky_windows (output.c:83-120):
    // after a change of what output s shows, every sticky floating window on its other
    // workspaces moves to the shown one, in the model only (KWin draws a window on all desktops
    // wherever its output is). `old`, the focus before the switch: a sticky window that had it
    // keeps it (workspace_show calls with old_focus); null otherwise (a move, an output change).
    function pushSticky(s, old) {
        var ws = shownWs(s),
            others = [];
        if (!ws) return; // a desktop past 10 is no workspace (plan.md decision 9)
        Object.keys(model.workspaces).forEach(function (n) {
            var m = model.workspaces[n];
            if (m !== ws && m.floating.some(Tree.isSticky) && outputOf(m) === s)
                others.push(m);
        });
        if (!others.length) return;
        var moved = model.pushSticky(ws, others, old);
        if (!moved.length) return;
        log(
            "STICKY " +
                moved
                    .map(function (c) {
                        return wins[c.win] ? shortCaption(wins[c.win]) : "?";
                    })
                    .join(", ") +
                " pushed to workspace " +
                ws.num +
                " on " +
                s.name
        );
        others.forEach(schedule);
        schedule(ws);
        wantFocus();
    }
    // A window put on all desktops (X4): i3's sticky floating. Floated if tiling (its tile left),
    // marked, pushed to what its output shows.
    function makeSticky(w, con) {
        if (!floats(con)) {
            con = model.toggleFloating(con);
            setFloatingLook(w, true);
            untile(w);
            floatAtRecord(w);
            clampFloating(w);
        }
        model.setSticky(con, true);
        log(
            "STICKY " +
                shortCaption(w) +
                " on: floating, on every workspace of " +
                (w.output ? w.output.name : "its output")
        );
        schedule(Tree.wsOf(con));
        if (w.output) pushSticky(w.output, null);
    }
    // Off all desktops, onto its workspace's desktop, by kwin-i3 (Sticky Toggle, Floating Toggle):
    // the model's flag goes here, and desktopsChanged sees kwin-i3's own move (placing).
    function unstick(w, con) {
        var key = id(w),
            ws = Tree.wsOf(con);
        model.setSticky(con, false);
        placing[key] = true;
        relocating++;
        try {
            w.desktops = [deskOf(ws.num)];
        } finally {
            delete placing[key];
            relocating--;
        }
        log("STICKY " + shortCaption(w) + " off: on workspace " + ws.num);
    }

    // Meta+Shift+N: send the window to workspace N, on N's monitor; an
    // empty, hidden N comes to the window's monitor.
    function moveToWorkspace(n, con) {
        if (!con) return;
        Workspaces.ensure(n);
        if (!deskOf(n)) return;
        if (!Workspaces.showing(n)) {
            var m = model.workspaces[n];
            var occupied =
                m && (m.nodes.length || m.floating.length) && hasHome(n);
            if (!occupied) claimHome(n, outputOf(Tree.wsOf(con)));
        }
        model.moveToWorkspace(con, wsModel(n));
        // A sticky window sent to N stays on N, hidden if N is, until the next workspace shown on
        // that output pushes it there: i3 pushes only at workspace_show, a new window, a sticky
        // change and _NET_WM_DESKTOP (output_push_sticky_windows' five callers), not at a move,
        // as in i3.
    }

    // ---- workspace commands with no default key -------------

    // The focused workspace's number: the focused con's, else what the active monitor shows.
    function focusedWsNum() {
        var f = model.focused ? Tree.wsOf(model.focused) : null;
        return f
            ? f.num
            : deskNum(
                  workspace.currentDesktopForScreen(workspace.activeScreen)
              );
    }
    // i3's previous_workspace_name, if that desktop still exists.
    function previousWs() {
        var p = model.previousWs;
        return p && p <= Math.min(workspace.desktops.length, NAMES.length)
            ? p
            : null;
    }
    // Meta+N and Meta+Shift+N with workspaceAutoBackAndForth (i3's maybe_back_and_forth): N is
    // the focused workspace, so go (send the window) back instead.
    function autoBack(n) {
        if (!Settings.get("workspaceAutoBackAndForth") || n !== focusedWsNum())
            return n;
        return previousWs() || n;
    }
    // A workspace exists (i3: it has windows or is shown) and, for on-output, lives there.
    function existingWorkspaces(screen) {
        var out = [];
        for (
            var n = 1;
            n <= Math.min(workspace.desktops.length, NAMES.length);
            n++
        ) {
            var m = model.workspaces[n];
            if (!(
                (m && (m.nodes.length || m.floating.length)) ||
                Workspaces.showing(n)
            ))
                continue;
            if (screen && outputOfNum(n) !== screen) continue;
            out.push(n);
        }
        return out;
    }
    // With con, i3's "move container to workspace next" (cmd_move_con_to_workspace): the window
    // goes there and focus stays behind, as for Meta+Shift+N.
    function stepWorkspace(dir, onOutput, con) {
        var cur = focusedWsNum();
        var t = Tree.nextWorkspace(
            existingWorkspaces(onOutput ? outputOfNum(cur) : null),
            cur,
            dir
        );
        if (!t) return;
        if (con) moveToWorkspace(t, con);
        else gotoWorkspace(t);
    }
    // i3's get_output_from_string (output.c) for an `assign … output X`: current, a direction from
    // the current output (wrapping), primary (the first output), nonprimary, or a name, case-insensitive
    // (randr.c get_output_by_name: the exact name only).
    function outputNamed(name, current) {
        var n = String(name).toLowerCase(),
            all = Workspaces.ordered();
        if (n === "current") return current;
        if (n === "left" || n === "right" || n === "up" || n === "down")
            return screenToward(current, n, true);
        if (n === "primary") return all[0] || null;
        if (n === "nonprimary") return all.length > 1 ? all[1] : null;
        for (var i = 0; i < all.length; i++)
            if (String(all[i].name).toLowerCase() === n) return all[i];
        return null;
    }
    // The output a direction names from `from` (i3's get_output_next_wrap, as the commands'
    // get_output_from_string), or "next" (the outputs' order, wrapping) or "primary" (the first in
    // it, Workspaces.ordered); null for none, or the same output.
    function screenBy(spec, from) {
        var all = Workspaces.ordered(),
            i = all.indexOf(from),
            t;
        if (spec === "next")
            t = all.length > 1 ? all[(i + 1) % all.length] : null;
        else if (spec === "primary") t = all[0];
        else t = screenToward(from, spec, true);
        return t && t !== from ? t : null;
    }
    // The screen next to the focused workspace's, in a direction (or next, primary).
    function screenFrom(spec) {
        return screenBy(spec, outputOfNum(focusedWsNum()));
    }
    // The model workspace an output shows, or null for a desktop past 10.
    function visibleWsOn(t) {
        return shownWs(t);
    }
    // i3's cmd_focus_output: show the target's visible workspace, focusing its focused window.
    function focusOutput(dir) {
        var t = screenFrom(dir);
        if (t) gotoWorkspace(deskNum(workspace.currentDesktopForScreen(t)));
    }
    // i3's con_move_to_output: to the target's visible workspace; focus stays behind.
    function moveToOutput(spec, con) {
        var t = con ? screenBy(spec, outputOf(Tree.wsOf(con))) : null;
        var to = t ? visibleWsOn(t) : null;
        if (to) model.moveToWorkspace(con, to);
    }
    // i3's workspace_move_to_output: the focused workspace lives on the target and is shown
    // there, focused; the monitor it left, if it showed it, shows the one it showed most recently
    // that still lives there, else an unused one. Reconcile's relocate carries the windows.
    function moveWorkspaceToOutput(spec) {
        var n = focusedWsNum(),
            src = outputOfNum(n),
            t = screenBy(spec, src);
        if (!t) return;
        var old = model.focused; // i3's old_focus, before the switches (workspace.c)
        var wasShown = Workspaces.showing(n) === src;
        // i3's focus stack holds only workspaces with windows (an empty hidden one is closed):
        // the most recently shown of those, else the lowest, else an unused one.
        function candidate(k) {
            var m = model.workspaces[k];
            return (
                k !== n &&
                deskOf(k) &&
                m &&
                (m.nodes.length || m.floating.length) &&
                outputOfNum(k) === src &&
                !Workspaces.showing(k)
            );
        }
        var back = null;
        if (wasShown) {
            back = focusOrderOn(src.name).filter(candidate)[0] || null;
            for (
                var k = 1;
                !back && k <= Math.min(workspace.desktops.length, NAMES.length);
                k++
            )
                if (candidate(k)) back = k;
            if (!back) back = unusedWorkspace(src, true);
            if (!back) {
                log("WSMOVE refused: no workspace left for " + src.name);
                return;
            }
        }
        setHome(n, t);
        if (back) showOn(deskOf(back), src);
        showOn(deskOf(n), t);
        var ws = wsModel(n),
            fs = model.fullscreenOn(ws);
        model.activate(fs || model.descendFocused(ws));
        // Both are i3's workspace_show, which pushes sticky windows (workspace.c:566): each
        // output's sticky windows go to what it shows now.
        if (back) pushSticky(src, old);
        pushSticky(t, old);
        // i3 shows the source's next workspace, then this one: the previous is the former.
        if (back) model.previousWs = back;
        log(
            "WSMOVE " +
                n +
                " to " +
                t.name +
                (back ? ", " + src.name + " shows " + back : "")
        );
    }

    var SHIFTED = ["!", "@", "#", "$", "%", "^", "&", "*", "(", ")"];

    var KEYS = {
        "Split H": ["Meta+H"],
        "Split V": ["Meta+V"],
        "Toggle Split": ["Meta+E"],
        // Meta+W is Plasma's Overview on a stock install: the key override runs kwin-i3's, as any other.
        "Layout Stacking": ["Meta+S"],
        "Layout Tabbed": ["Meta+W"],
        "Focus Parent": ["Meta+A"],
        "Floating Toggle": ["Meta+Shift+Space"],
        // i3's fallback config's keys (etc/config:121, :125; §8): Shift+minus arrives as "_".
        "Move to Scratchpad": ["Meta+_"],
        "Scratchpad Show": ["Meta+-"],
        "Focus Mode Toggle": ["Meta+Space"],
        Fullscreen: ["Meta+F"],
        Close: ["Meta+Shift+Q"],
        "Focus Left": ["Meta+Left", "Meta+J"],
        "Focus Down": ["Meta+Down", "Meta+K"],
        "Focus Up": ["Meta+Up", "Meta+L"],
        "Focus Right": ["Meta+Right", "Meta+;"],
        "Move Left": ["Meta+Shift+Left", "Meta+Shift+J"],
        "Move Down": ["Meta+Shift+Down", "Meta+Shift+K"],
        "Move Up": ["Meta+Shift+Up", "Meta+Shift+L"],
        // Shift+; arrives as ":": only Meta+: fires, Meta+Shift+; never does (probed,
        // KWin 6.7.5). The same holds for Shift+digit below.
        "Move Right": ["Meta+Shift+Right", "Meta+:"],
        // i3's resize mode (§8 K4): Meta+R enters, then the helper takes J K L ; and
        // the arrows and runs these four, unbound (a user who wants them flat binds them).
        "Resize Mode": ["Meta+R"],
        "Shrink Width": [],
        "Grow Height": [],
        "Shrink Height": [],
        "Grow Width": [],
        "Reload Settings": ["Meta+Shift+C"],
        // i3's exit, terminal and launcher (K17, K18): Plasma's way to leave (endSession), the
        // default terminal, KRunner.
        Exit: ["Meta+Shift+E"],
        Terminal: ["Meta+Return"],
        Launcher: ["Meta+D"],
    };

    var UNBOUND = {
        // i3's `focus child`, commented out in i3's shipped config (Meta+D there).
        "Focus Child": function () {
            model.focusChild();
        },
        // i3's `sticky toggle`: KWin's "on all desktops" flag;
        // desktopsChanged does the rest (makeSticky, or off it onto its workspace's desktop).
        "Sticky Toggle": function (c) {
            var w = c && wins[c.win];
            if (!w) return;
            if (w.onAllDesktops) unstick(w, c);
            else w.onAllDesktops = true;
        },
        "Workspace Back and Forth": function () {
            var p = previousWs();
            if (p) gotoWorkspace(p);
        },
        "Move to Workspace Back and Forth": function (c) {
            var p = previousWs();
            if (p) moveToWorkspace(p, c);
        },
        "Workspace Next": function () {
            stepWorkspace(1, false);
        },
        "Workspace Prev": function () {
            stepWorkspace(-1, false);
        },
        "Workspace Next on Output": function () {
            stepWorkspace(1, true);
        },
        "Workspace Prev on Output": function () {
            stepWorkspace(-1, true);
        },
        "Move to Workspace Next": function (c) {
            if (c) stepWorkspace(1, false, c);
        },
        "Move to Workspace Prev": function (c) {
            if (c) stepWorkspace(-1, false, c);
        },
        "Move to Workspace Next on Output": function (c) {
            if (c) stepWorkspace(1, true, c);
        },
        "Move to Workspace Prev on Output": function (c) {
            if (c) stepWorkspace(-1, true, c);
        },
    };
    ["left", "right", "up", "down", "next", "primary"].forEach(function (d) {
        var cap = d.charAt(0).toUpperCase() + d.slice(1);
        UNBOUND["Focus Output " + cap] = function () {
            focusOutput(d);
        };
        UNBOUND["Move to Output " + cap] = function (c) {
            moveToOutput(d, c);
        };
        UNBOUND["Move Workspace to Output " + cap] = function () {
            moveWorkspaceToOutput(d);
        };
    });
    // i3's --no-auto-back-and-forth (§4 S5): Meta+N's and Meta+Shift+N's work without the
    // setting's back-and-forth, unbound as in i3's config.
    NAMES.forEach(function (k, i) {
        var n = i + 1;
        UNBOUND["Workspace " + n + " (no back-and-forth)"] = function () {
            gotoWorkspace(n);
        };
        UNBOUND["Move to Workspace " + n + " (no back-and-forth)"] = function (
            c
        ) {
            moveToWorkspace(n, c);
        };
    });

    // Not through act(). Fullscreen is KWin's own action on KWin's active window: act()'s focus
    // request would activate kwin-i3's focused window before KWin's queued action ran, and a
    // window kwin-i3 doesn't manage would lose the key to it. Close would have act()'s focus
    // request and pass refocus the window being closed. The mode, exit, terminal and launcher act
    // on no window.
    var KWIN_OWN = {
        Fullscreen: true,
        Close: true,
        "Resize Mode": true,
        Exit: true,
        Terminal: true,
        Launcher: true,
    };
    function askMode() {
        callDBus(
            MODE[0],
            MODE[1],
            MODE[2],
            "Mode",
            guard("mode", function (m) {
                m = String(m || "");
                if (m === mode) return;
                mode = m;
                log("MODE " + (mode || "off"));
            })
        );
    }

    function registerKeys() {
        Object.keys(KEYS).forEach(function (name) {
            var fn = KWIN_OWN[name]
                ? guard(name, function () {
                      if (keyboardHeld(name) || inMode(name)) return;
                      actions[name]();
                      log("ACTION " + name);
                  })
                : act(name, actions[name]);
            // No default key (the mode's four): registered all the same, for the mode and the Keys page.
            (KEYS[name].length ? KEYS[name] : [""]).forEach(function (key, i) {
                var action =
                    "kwin-i3 " +
                    name +
                    (i ? " (" + key.split("+").pop() + ")" : "");
                registerShortcut(
                    action,
                    "kwin-i3: " +
                        name.toLowerCase() +
                        (i ? " (" + key + ")" : ""),
                    key,
                    fn
                );
            });
        });
        NAMES.forEach(function (k, i) {
            var n = i + 1;
            var go = act("Workspace " + n, function () {
                gotoWorkspace(autoBack(n));
            });
            var mv = act("Move to Workspace " + n, function (c) {
                moveToWorkspace(autoBack(n), c);
            });
            registerShortcut(
                "kwin-i3 Workspace " + n,
                "kwin-i3: workspace " + n,
                "Meta+" + k,
                go
            );
            // Meta+Shift+digit arrives as Meta+<symbol> (US layout: Meta+!), so a
            // Meta+Shift+digit action never fires. The id keeps its
            // "(symbol)" so an install keeps the key it already holds.
            registerShortcut(
                "kwin-i3 Move to Workspace " + n + " (symbol)",
                "kwin-i3: move to workspace " + n,
                "Meta+" + SHIFTED[i],
                mv
            );
        });
        // No default key, as in i3: bound by the user in
        // System Settings > Shortcuts.
        Object.keys(UNBOUND).forEach(function (name) {
            registerShortcut(
                "kwin-i3 " + name,
                "kwin-i3: " + name.toLowerCase(),
                "",
                act(name, UNBOUND[name])
            );
        });
        // Only with debug logging (the live tests): an action that throws, to prove the guard
        // logs it and kwin-i3 carries on. No key; never registered in normal use.
        if (DEBUG_LOG) {
            registerShortcut(
                "kwin-i3 Selftest Throw",
                "kwin-i3: self-test (throws)",
                "",
                act("Selftest Throw", function () {
                    throw new Error("selftest");
                })
            );
            registerShortcut(
                "kwin-i3 Selftest Break Reconcile",
                "kwin-i3: self-test (reconcile throws)",
                "",
                function () {
                    selftestBroken = !selftestBroken;
                    scheduleAll();
                }
            );
        }
    }

    // ---- the load-time checks ---------------------------------------

    // What the user should fix in their setup, logged at load for a capture to show; the settings
    // page's banners are where the user meets it (behaviour.md §13). i3 has no load report either:
    // it says only a config error, with i3-nagbar.

    // Without the helper plugin the keys stay US symbols: a layout that isn't US is logged.
    function checkLayoutKeys() {
        callDBus(
            "org.kde.KWin",
            "/Plugins",
            "org.freedesktop.DBus.Properties",
            "Get",
            "org.kde.KWin.Plugins",
            "LoadedPlugins",
            guard("layout keys", function (loaded) {
                if (String(loaded).indexOf("kwini3helper") >= 0) {
                    log("LAYOUTS fitted by the helper");
                    return;
                }
                callDBus(
                    "org.kde.keyboard",
                    "/Layouts",
                    "org.kde.KeyboardLayouts",
                    "getLayoutsList",
                    guard("layout keys", function (list) {
                        // "" is KWin's xkb default, US, where the system sets no layout (Arch's own
                        // default: the long name still says English (US)).
                        var names = (list || []).map(function (l) {
                            return String(l[0]) || "us";
                        });
                        var other = names.filter(function (n) {
                            return n !== "us";
                        });
                        log(
                            "LAYOUTS " +
                                names.join(",") +
                                (other.length ? ", not fitted (no helper)" : "")
                        );
                    })
                );
            })
        );
    }

    // Plasma's "Switch desktops independently for each screen" (off by default): with it off a
    // desktop switch changes every monitor, so with two or more, login numbering alone puts
    // both on workspace 2 and windows tile on the wrong one.
    // Logged, never set: a script's value would last only to the next reconfigure; the settings
    // page's banner offers it (behaviour.md §11). Checked at load and at each change of outputs or
    // of the setting.
    // The product is the script and its two plugins (plan.md, "Scope"): without either, logged,
    // and the settings page's banner says so. The helper from KWin's loaded plugins, the effect
    // from its loaded effects (each loaded under a hashed name: kwini3helper-<hash>,
    // kwini3hold-<hash>). Asked at load and at every reconfigure (each plugin queues one when it
    // loads, so one loaded mid-session is followed), logged when it changes. At load, a plugin
    // missing starts the user unit that rebuilds them for the running KWin (tools/plugin-rebuild.sh,
    // a no-op when they are current): it catches an update made while logged out. No unit (not
    // installed, a test KWin's bus): the call fails in KWin's journal, nothing else.
    var holdLoaded = null; // as helperLoaded, the effect
    function checkHelperKeys(atLoad) {
        var asked = 0;
        function answered() {
            if (++asked < 2 || !atLoad || (helperLoaded && holdLoaded)) return;
            callDBus(
                "org.freedesktop.systemd1",
                "/org/freedesktop/systemd1",
                "org.freedesktop.systemd1.Manager",
                "StartUnit",
                "kwin-i3-plugins.service",
                "replace"
            );
        }
        callDBus(
            "org.kde.KWin",
            "/Plugins",
            "org.freedesktop.DBus.Properties",
            "Get",
            "org.kde.KWin.Plugins",
            "LoadedPlugins",
            guard("helper keys", function (loaded) {
                var now = String(loaded).indexOf("kwini3helper") >= 0;
                if (now !== helperLoaded)
                    log(
                        now
                            ? "HELPER loaded"
                            : "HELPER not loaded: the mouse, frame focus, the resize mode and the terminal key do nothing"
                    );
                helperLoaded = now;
                answered();
            })
        );
        callDBus(
            "org.kde.KWin",
            "/Effects",
            "org.freedesktop.DBus.Properties",
            "Get",
            "org.kde.kwin.Effects",
            "loadedEffects",
            guard("effect loaded", function (loaded) {
                var now = String(loaded).indexOf("kwini3hold") >= 0;
                if (now !== holdLoaded)
                    log(
                        now
                            ? "EFFECT loaded"
                            : "EFFECT not loaded: no frame, no hold"
                    );
                holdLoaded = now;
                answered();
            })
        );
    }
    function checkPerOutput() {
        var n = workspace.screens.length;
        log(
            "PEROUTPUT " +
                (n >= 2 && !options.perOutputVirtualDesktops
                    ? "off, " + n + " screens"
                    : "ok")
        );
    }

    // The setting turned on: each monitor showing a workspace that lives on another one (left
    // by the switches made while it was off) gets its own, as the setting takes effect where it
    // is set: the lowest workspace living there and shown nowhere, else an unused one. Windows
    // opened meanwhile stay on the workspaces they joined.
    function reshowHomes() {
        showHomes();
        log("PEROUTPUT on: each monitor shows its own");
        syncShown();
        scheduleAll();
        wantFocus();
    }
    // A monitor showing a workspace whose home is another monitor shows one of its own instead
    // (or an unused one): per-monitor desktops turned on, or a desktop removed that two monitors
    // then showed (KWin gives every monitor that showed it the same next desktop).
    function showHomes() {
        workspace.screens.forEach(function (s) {
            var hs = homes(),
                h = hs[deskNum(workspace.currentDesktopForScreen(s))];
            if (!h || h === s.name) return;
            var pick = null;
            for (var n = 1; n <= NAMES.length && !pick; n++)
                if (deskOf(n) && hs[n] === s.name && !Workspaces.showing(n))
                    pick = n;
            if (!pick) pick = unusedWorkspace(s);
            if (pick) showOn(deskOf(pick), s);
        });
    }

    // ---- release (the safety valve) --------------------------------------------------------

    // Every step on its own: the safety valve must never stop half-way.
    function release() {
        if (released) return;
        released = true;
        floatDragging = false;
        try {
            tellDrag(false);
        } catch (e) {
            log("ERROR in release (drag): " + e);
        }
        // The drop indicator has no timeout of its own in the effect.
        try {
            if (drag) endDrag("released");
        } catch (e) {
            log("ERROR in release (drag end): " + e);
        }
        // A window crossing to another output is on all desktops until it arrives (relocate).
        try {
            Object.keys(crossing).forEach(function (key) {
                if (wins[key]) arrive(wins[key]);
            });
        } catch (e) {
            log("ERROR in release (crossing): " + e);
        }
        try {
            if (mode) callDBus(MODE[0], MODE[1], MODE[2], "SetMode", "");
        } catch (e) {
            log("ERROR in release (mode): " + e);
        }
        try {
            forgetRings();
        } catch (e) {
            log("ERROR in release (rings): " + e);
        }
        // A hidden scratchpad window (sendOne: minimized, on all desktops) shown again: released,
        // kwin-i3 never shows it (P5). Off all desktops, KWin puts it on its output's current
        // desktop; each flag alone, as KWin brings a parent's hidden dialogs back with it. The
        // handlers are off (released), so nothing of kwin-i3's reacts.
        try {
            Object.keys(wins).forEach(function (key) {
                var w = wins[key],
                    c = model.byWin[key];
                if (!c || !model.inScratch(c)) return;
                if (w.onAllDesktops) w.onAllDesktops = false;
                if (w.minimized) w.minimized = false;
            });
        } catch (e) {
            log("ERROR in release (scratchpad): " + e);
        }
        Object.keys(wins).forEach(function (key) {
            var w = wins[key];
            try {
                untile(w);
                if (keptAbove[key]) w.keepAbove = false;
                giveBorder(w);
                tellFloated(key, ""); // the effect's mark for a container floated whole
            } catch (e) {
                log("ERROR in release (window): " + e);
            }
        });
        workspace.screens.forEach(function (s) {
            workspace.desktops.forEach(function (d) {
                try {
                    var root = workspace.rootTile(s, d),
                        rk = s.name + "/" + d.id;
                    if (!root) return;
                    // Roots kwin-i3 touched, and any a predecessor left inset by gaps (a reload):
                    // KWin's whole area and no padding again. A root it didn't touch that holds
                    // tiles is the user's own layout (Meta+T's editor): Plasma's, left as it is
                    // (reason (e); §6 Y4). kwin-i3 empties a workspace's root when its last
                    // window goes, so a leftover of its own holds none.
                    var full = { x: 0, y: 0, width: 1, height: 1 };
                    if (
                        !(rk in touchedRoots) &&
                        (sameRect(root.relativeGeometry, full) ||
                            root.tiles.length)
                    )
                        return;
                    var stray = tiledWindowsOf(root, []);
                    stray.forEach(function (w) {
                        root.unmanage(w);
                    });
                    for (var n = 0; root.tiles.length && n < 256; n++)
                        root.tiles[root.tiles.length - 1].remove();
                    root.relativeGeometry = full;
                    root.padding = 0;
                } catch (e) {
                    log("ERROR in release (tiles): " + e);
                }
            });
        });
        // The helper's key override holds no key now (kwin-i3's actions do nothing after this).
        try {
            callDBus(
                "org.kde.KWin",
                "/kwini3helper",
                "net.local.kwini3helper",
                "SetReleased",
                true
            );
        } catch (e) {
            log("ERROR in release (keys): " + e);
        }
        // Plasma's own values for what winOptions wrote (kwinrc was never changed).
        try {
            callDBus("org.kde.KWin", "/KWin", "org.kde.KWin", "reconfigure");
        } catch (e) {
            log("ERROR in release (options): " + e);
        }
        log("RELEASED");
        log("ACTION Release");
    }

    // ---- dump (tools/capture, Meta+Shift+B) ------------------------------------------------

    // Everything needed to turn a bug seen live into a test, sent line by line to whoever owns
    // net.local.kwini3.dump (tools/capture). Never throws: a broken part says so and the rest goes.
    function dump() {
        // Collected, then sent in a few large calls: hundreds of small ones would each be a D-Bus
        // round on KWin's main thread.
        var lines = [];
        function out(s) {
            lines.push(String(s));
        }
        function part(name, fn) {
            out("== " + name);
            try {
                fn();
            } catch (e) {
                out("ERROR in dump " + name + ": " + e);
            }
        }
        function rect(g) {
            return (
                Math.round(g.x) +
                "," +
                Math.round(g.y) +
                " " +
                Math.round(g.width) +
                "x" +
                Math.round(g.height)
            );
        }
        out("DUMP BEGIN released=" + released + " debugLog=" + DEBUG_LOG);
        part("outputs", function () {
            workspace.screens.forEach(function (s) {
                out(
                    s.name +
                        " " +
                        rect(s.geometry) +
                        " shows " +
                        deskNum(workspace.currentDesktopForScreen(s)) +
                        (s === workspace.activeScreen ? " active" : "")
                );
            });
            var c = workspace.cursorPos;
            out("cursor " + Math.round(c.x) + "," + Math.round(c.y));
            out("homes " + JSON.stringify(homes()));
            model.describeOutputs().forEach(function (l) {
                out("model " + l);
            });
        });
        part("tree", function () {
            // __i3_scratch, oldest first: the next a bare show brings.
            out(
                "SCRATCH " +
                    model.scratch.floating
                        .map(function (f) {
                            return (
                                f.nodes.map(conCaption).join(" ") +
                                " (" +
                                f.scratchpadState +
                                ")"
                            );
                        })
                        .join(", ")
            );
            Object.keys(model.workspaces).forEach(function (n) {
                var ws = model.workspaces[n];
                out("TREE " + n + " " + named(model.describe(n)));
                (function walk(c, depth) {
                    out(
                        new Array(depth + 1).join("  ") +
                            (c.win !== null
                                ? named(String(c.win))
                                : c.type + " " + c.layout) +
                            " percent=" +
                            (+c.percent).toFixed(4) +
                            " focus=" +
                            named(model.focusOrder(c).join(","))
                    );
                    c.nodes.forEach(function (k) {
                        walk(k, depth + 1);
                    });
                })(ws, 1);
                model.floatingWindows(ws).forEach(function (f) {
                    out("  ~" + named(String(f.win)));
                });
            });
        });
        part("windows", function () {
            var active = workspace.activeWindow;
            workspace.windowList().forEach(function (w) {
                var m = w.minSize;
                out(
                    [
                        JSON.stringify(String(w.caption)),
                        "class=" + w.resourceClass,
                        "id=" + id(w),
                        !wins[id(w)]
                            ? "not-in-tree"
                            : model.byWin[id(w)] && floats(model.byWin[id(w)])
                              ? "floating"
                              : "tiled",
                        "rule=" + Rules.classify(w),
                        "frame=" + rect(w.frameGeometry),
                        "client=" + rect(w.clientGeometry),
                        "min=" +
                            Math.round(m.width) +
                            "x" +
                            Math.round(m.height),
                        "output=" + (w.output ? w.output.name : "-"),
                        "desktops=" + w.desktops.map(deskNum).join("+"),
                        "tile=" +
                            (w.tile ? rect(w.tile.absoluteGeometry) : "-"),
                        "expected=" + (expected[id(w)] ? "set" : "-"),
                        w.minimized ? "minimized" : "",
                        w.fullScreen ? "fullscreen" : "",
                        w.transient ? "transient" : "",
                        w.keepAbove ? "above" : "",
                        w === active ? "ACTIVE" : "",
                    ]
                        .filter(Boolean)
                        .join(" ")
                );
            });
        });
        // The same facts as one JSON line, for a program to read (one snapshot, ids rather than captions).
        part("json", function () {
            function r(g) {
                return [
                    Math.round(g.x),
                    Math.round(g.y),
                    Math.round(g.width),
                    Math.round(g.height),
                ];
            }
            var active = workspace.activeWindow,
                j = { outputs: [], windows: [], ws: {} };
            workspace.screens.forEach(function (s) {
                j.outputs.push({
                    name: s.name,
                    geom: r(s.geometry),
                    shows: deskNum(workspace.currentDesktopForScreen(s)),
                    active: s === workspace.activeScreen,
                });
            });
            workspace.windowList().forEach(function (w) {
                j.windows.push({
                    id: id(w),
                    caption: String(w.caption),
                    rule: Rules.classify(w),
                    managed: !!wins[id(w)],
                    frame: r(w.frameGeometry),
                    client: r(w.clientGeometry),
                    min: [
                        Math.round(w.minSize.width),
                        Math.round(w.minSize.height),
                    ],
                    output: w.output ? w.output.name : null,
                    desktops: w.desktops.map(deskNum),
                    tile: w.tile ? r(w.tile.absoluteGeometry) : null,
                    minimized: !!w.minimized,
                    // the rect kwin-i3 asks for in that tile: inside its padding (the frame, the gaps)
                    want: w.tile ? r(windowRect(w.tile)) : null,
                    fullscreen: !!w.fullScreen,
                    active: w === active,
                    // a fullscreen request the client hasn't acknowledged yet
                    pending: Rules.pendingFullscreen(w),
                });
            });
            Object.keys(model.workspaces).forEach(function (n) {
                var ws = model.workspaces[n];
                j.ws[n] = {
                    tiled: model.leaves(ws).map(function (l) {
                        return String(l.win);
                    }),
                    floating: model.floatingWindows(ws).map(function (f) {
                        return String(f.win);
                    }),
                    tree: named(model.describe(n)),
                };
            });
            out("JSON " + JSON.stringify(j));
        });
        part("log", function () {
            logRing.forEach(out);
        });
        out("DUMP END");
        for (var i = 0; i < lines.length; i += 200)
            callDBus(
                "net.local.kwini3.dump",
                "/",
                "net.local.kwini3.dump",
                "Log",
                lines.slice(i, i + 200).join("\n")
            );
    }

    // ---- start -----------------------------------------------------------------------------

    // Read a root tile into a tree.adopt() spec; null if it holds nothing of ours.
    function specOf(tile, total, desk) {
        if (!tile.tiles.length) {
            // Only windows that really are on this desktop: KWin can leave a window in a tile
            // after its desktop changed; those go through adoptWindow instead.
            var mine = tile.windows.filter(function (w) {
                return (
                    Rules.classify(w) === "tiling" &&
                    w.desktops.length === 1 &&
                    w.desktops[0] === desk
                );
            });
            if (!mine.length) return null;
            if (mine.length === 1) return { win: id(mine[0]), percent: total };
            // Several windows in one tile: a group kwin-i3 placed (projectGroup), its bar the empty
            // tile just before: a bar of one row per window is stacked, else tabbed. The tabs in
            // the order KWin lists them, kwin-i3's tab order; the one on top is shown. A
            // group whose shown tab was a split comes back as a group of that tab's windows.
            var sib = tile.parent ? tile.parent.tiles : [],
                at = sib.indexOf(tile),
                bar = at > 0 ? sib[at - 1] : null;
            var rows =
                bar && !bar.tiles.length && !bar.windows.length
                    ? Math.round(bar.absoluteGeometry.height / BAR_ROW)
                    : 1;
            return {
                layout: rows > 1 && rows === mine.length ? "stacked" : "tabbed",
                percent: total,
                kids: mine.map(function (w) {
                    return { win: id(w), percent: 0 };
                }),
            };
        }
        var dir = tile.layoutDirection === 2 ? "v" : "h";
        var kids = [];
        tile.tiles.forEach(function (c) {
            var g = c.relativeGeometry,
                pg = tile.relativeGeometry;
            var share =
                dir === "h"
                    ? g.width / (pg.width || 1)
                    : g.height / (pg.height || 1);
            var s = specOf(c, share, desk);
            if (s) kids.push(s);
        });
        if (!kids.length) return null;
        // A group with its bar is a vertical pair of tiles: alone in it, it is that group.
        if (
            kids.length === 1 &&
            (kids[0].layout === "tabbed" || kids[0].layout === "stacked")
        ) {
            kids[0].percent = total;
            return kids[0];
        }
        return { layout: dir, percent: total, kids: kids };
    }

    function start() {
        model = Tree.create();
        // The safety valve first, so it exists whatever happens below.
        registerShortcut(
            "kwin-i3 Release",
            "kwin-i3: release every window (safety valve)",
            "Meta+Ctrl+Shift+Q",
            release
        );
        // No key: tools/capture (on Meta+Shift+B) invokes it, after starting its sink.
        registerShortcut(
            "kwin-i3 Dump State",
            "kwin-i3: dump state for a bug report",
            "",
            dump
        );
        try {
            startRest();
        } catch (e) {
            log(
                "ERROR in start: " +
                    e +
                    (e.stack ? " " + e.stack : "") +
                    "; releasing"
            );
            release();
        }
    }

    // Windows already in KWin's tiles keep their layout (plan decision 5): at load, and when the
    // model is rebuilt after a desktop removal or reorder (KWin's tiles belong to desktops).
    function adoptTiled() {
        workspace.screens.forEach(function (s) {
            workspace.desktops.forEach(function (d) {
                var root = workspace.rootTile(s, d);
                var spec = root ? specOf(root, 1, d) : null;
                if (!spec) return;
                setHome(deskNum(d), s);
                var ws = wsModel(deskNum(d));
                model.adopt(
                    ws,
                    spec.kids ? spec : { win: spec.win, percent: 1 }
                );
                model.leaves(ws).forEach(function (leaf) {
                    var w = null;
                    workspace.windowList().forEach(function (x) {
                        if (id(x) === leaf.win) w = x;
                    });
                    if (!w) {
                        model.close(leaf.win);
                        return;
                    }
                    wins[leaf.win] = w;
                    expected[leaf.win] = w.tile;
                    if (w.fullScreen) model.setFullscreen(leaf.win, true);
                    if (w.minimized && !undoMinimize(w))
                        model.setMinimized(leaf.win, true);
                    connectWindow(w);
                });
                // The focus order from the stacking, bottom first, before any pass: a group's tab
                // on top is its focused one, so the first pass shows (and raises) that one, not
                // the first tab. adoptRest sets the global focus after.
                workspace.stackingOrder.forEach(function (w) {
                    var c = model.byWin[id(w)];
                    if (
                        c &&
                        c.type === "con" &&
                        !floats(c) &&
                        Tree.wsOf(c) === ws
                    )
                        model.focusWin(id(w));
                });
            });
        });
    }
    // Then every other window, bottom of the stack first, so focus order follows stacking,
    // once the effect has said which were floating (250 ms at most, without it).
    // stackingOrder can leave out a window that is still mapping, which then never got a
    // windowAdded either (it came before the script): windowList() supplies those (found by
    // 60-load.sh, after a live desktop showed a window left out). `done`: the line logged
    // when every window is adopted (the tests and captures wait for "kwin-i3 loaded").
    // A window kwin-i3 doesn't manage closing: KWin then activates its own next choice before
    // windowRemoved (workspace.cpp removeWindow), which is not the user's (windowActivated).
    // Every window, those there at load too; once each (a rebuild adopts again).
    function watchClose(w) {
        var key = id(w);
        if (closeWatched[key]) return;
        closeWatched[key] = true;
        w.closed.connect(
            guard("closed outside", function () {
                if (!wins[id(w)]) closingOutside = w;
            })
        );
    }
    function adoptRest(m, done) {
        atLoadFloating = {};
        if (m && m.floating)
            m.floating.forEach(function (k) {
                atLoadFloating[k] = true;
            });
        var all = workspace.stackingOrder.slice();
        workspace.windowList().forEach(function (w) {
            if (all.indexOf(w) < 0) all.push(w);
        });
        var memo = adoptMemos(m);
        all.forEach(function (w) {
            watchClose(w);
            if (!wins[id(w)]) adoptWindow(w);
            else {
                // A workspace from its memo keeps the memo's focus order; the global focus is
                // KWin's active window, below.
                var c = model.byWin[id(w)],
                    ws = c ? Tree.wsOf(c) : null;
                if (!ws || !memo[ws.num]) model.focusWin(id(w));
            }
        });
        atLoadFloating = {};
        if (workspace.activeWindow && wins[id(workspace.activeWindow)])
            model.focusWin(id(workspace.activeWindow));
        log(
            "ADOPTED " +
                (m ? "with the effect's floating set" : "without the effect")
        );
        var wasRebuild = rebuilding;
        rebuilding = false;
        if (wasRebuild) {
            // A desktop change while this rebuild waited: again.
            if (rebuildAgain || desktopIds().join() !== rebuiltFor) {
                rebuildAgain = false;
                startRebuild();
                return;
            }
            if (options.perOutputVirtualDesktops) showHomes(); // the homes as the new desktops have them
        }
        scheduleAll();
        wantFocus();
        log(done);
    }
    function adoptRestSoon(done) {
        checkFrame(function (m) {
            try {
                adoptRest(m, done);
            } catch (e) {
                log(
                    "ERROR in adopting the rest: " +
                        e +
                        (e.stack ? " " + e.stack : "") +
                        "; releasing"
                );
                release();
            }
        });
    }

    // A desktop removed or moved: workspace N is desktop N by
    // position, so the numbers now name other desktops. Desktops only appended: nothing. Else
    // the model is rebuilt from KWin's state as at a load: nothing is reconciled meanwhile
    // (`rebuilding`: a pass now would move windows to their old numbers), and the rebuild waits
    // a turn, for KWin to finish moving the removed desktop's windows (slotDesktopRemoved).
    function desktopIds() {
        return workspace.desktops.map(function (d) {
            return d.id;
        });
    }
    function desktopListChanged() {
        var now = desktopIds(),
            before = deskIds;
        deskIds = now;
        var appended =
            now.length >= before.length &&
            before.every(function (d, i) {
                return now[i] === d;
            });
        if (appended) return;
        if (rebuilding) {
            rebuildAgain = true;
            return;
        }
        log("DESKTOPS removed or moved: the model rebuilt from KWin's state");
        startRebuild();
    }
    function startRebuild() {
        rebuilding = true;
        later(0, function () {
            // Never left half done: a failure releases, as a failing load does.
            try {
                deskIds = desktopIds();
                rebuiltFor = deskIds.join();
                model = Tree.create();
                wins = {};
                expected = {};
                armed = {};
                lastFit = {};
                refitAsked = {};
                pinFit = {};
                fsFit = {};
                selfFitAt = {};
                selfFitLater = {};
                ruleRan = {};
                dirty = {};
                placing = {};
                // borderGone stays, as tookBorder: the windows and their taken borders outlive the
                // model, and the GTK 4 bounds are learnt only when the border goes (the
                // fuzzer: a desktop removed, then a taller tile stayed 26 px short).
                pendingHome = {}; // numbers by the old positions
                syncOutputs();
                adoptTiled();
                syncShown();
                adoptRestSoon("DESKTOPS adopted again");
            } catch (e) {
                log(
                    "ERROR in rebuilding after a desktop change: " +
                        e +
                        (e.stack ? " " + e.stack : "") +
                        "; releasing"
                );
                release();
            }
        });
    }

    function startRest() {
        syncOutputs(); // the outputs into the model before anything is placed on them
        // A login (no windows yet): number the monitors as i3 did. A reload: leave them alone.
        var login =
            workspace.windowList().filter(function (w) {
                return w.normalWindow;
            }).length === 0;
        if (login) {
            switching++;
            try {
                Workspaces.numberScreens(setHome);
            } finally {
                switching--;
            }
            focusUnderPointer();
        }
        adoptTiled();
        workspace.windowAdded.connect(
            guard("windowAdded", function (w) {
                watchClose(w);
                adoptWindow(w, true);
            })
        );
        workspace.windowRemoved.connect(
            guard("windowRemoved", function (w) {
                closingOutside = null;
                closingTree = null;
                forgetWindow(w);
            })
        );
        workspace.windowActivated.connect(
            guard("windowActivated", function (w) {
                // Every activation, and whether kwin-i3 asked for it: who moved focus, in a capture.
                log(
                    "ACTIVE " +
                        (w ? shortCaption(w) : "none") +
                        (switching ? " (kwin-i3)" : " (KWin)")
                );
                // KWin's pick while a minimize about to be refused is under way (undoMinimize): the
                // window that had KWin's focus has its flag set, its own signal still to come.
                var was = lastActive;
                lastActive = w;
                if (!switching && was && was !== w && refusesMinimize(was)) {
                    if (!model.byWin[id(was)]) minimizedActive = was;
                    wantFocus();
                    return;
                }
                if (!w || !wins[id(w)]) {
                    if (w && !w.deleted && w.desktopWindow && !switching)
                        desktopActivated(w);
                    return;
                }
                // KWin's own choice after a popup or another window outside the tree closed: the focus
                // stays where the model has it, as in i3 the focus is where it was when such a window
                // goes (§5 D7); the close's pass puts it back.
                if (closingOutside && !switching) {
                    log(
                        "ACTIVE " +
                            shortCaption(w) +
                            " after " +
                            shortCaption(closingOutside) +
                            " closed: the focus stays " +
                            conCaption(model.focused)
                    );
                    wantFocus();
                    return;
                }
                // The focused window being minimized (§5 C9, i3's move scratchpad): KWin activates its
                // own choice inside doMinimize, before minimizedChanged (xdgshellwindow.cpp:858), so the
                // flag on the window is already set while the model's isn't. The focus goes to i3's
                // next, over KWin's choice; the next pass applies it.
                if (model.inScratch(model.byWin[id(w)])) {
                    log(
                        "ACTIVE " +
                            shortCaption(w) +
                            " refused: in the scratchpad"
                    );
                    wantFocus();
                    return;
                }
                if (
                    !switching &&
                    justShown[id(w)] &&
                    model.focused !== model.byWin[id(w)]
                ) {
                    log(
                        "ACTIVE " +
                            shortCaption(w) +
                            " under the still pointer after its show: the focus stays " +
                            conCaption(model.focused)
                    );
                    wantFocus();
                    return;
                }
                var had = model.focused;
                if (
                    !switching &&
                    had &&
                    had.win !== null &&
                    wins[had.win] &&
                    wins[had.win].minimized &&
                    !had.minimized &&
                    wins[had.win] !== w
                ) {
                    model.setMinimized(had.win, true);
                    var next = model.nextFocused(had);
                    log(
                        "ACTIVE " +
                            shortCaption(w) +
                            " on the minimize of " +
                            conCaption(had) +
                            ": i3's choice " +
                            conCaption(next)
                    );
                    model.activate(next);
                    wantFocus();
                    return;
                }
                // KWin itself activating a window its monitor isn't showing: KWin switches the desktop
                // before it activates a window elsewhere, so this is a stale choice, not a request.
                // A monitor unplugged while it showed the focused, empty workspace: kwin-i3 showed that
                // workspace on the other, as i3 does (randr.c move_content), and a millisecond later
                // KWin activated a window of the workspace it replaced (fuzzer I8).
                // Not taken into the model; the next pass puts the focus back where the model has it.
                if (
                    !switching &&
                    !w.onAllDesktops &&
                    w.output &&
                    w.desktops.indexOf(
                        workspace.currentDesktopForScreen(w.output)
                    ) < 0
                ) {
                    log(
                        "ACTIVE " +
                            shortCaption(w) +
                            " refused: its workspace isn't shown"
                    );
                    wantFocus();
                    return;
                }
                // An activation on a workspace with another window fullscreen ends that fullscreen
                // (unblocksFullscreen, §10 V6b).
                var back = !switching && opening[id(w)];
                if (back && back !== true && !back.deleted) {
                    log(
                        "FULLSCREEN " +
                            shortCaption(back) +
                            ": keeps the focus over " +
                            shortCaption(w) +
                            " (opening)"
                    );
                    workspace.activeWindow = back;
                    return;
                }
                var unblock = switching || back ? null : unblocksFullscreen(w);
                if (unblock) {
                    var ended = model.activateUnblock(unblock);
                    log(
                        "FULLSCREEN " +
                            (ended && wins[ended.win]
                                ? shortCaption(wins[ended.win])
                                : "?") +
                            ": ends, " +
                            shortCaption(w) +
                            " activated"
                    );
                    schedule(Tree.wsOf(unblock));
                }
                // kwin-i3's own activation of a window, answered with its modal dialog.
                if (switching && standsIn(w)) return;
                // A modal dialog activated: its parent takes the place right behind it in the focus
                // order, as in i3 the parent was focused at its opening (KWin activates a new window's modal dialog in its place, so the parent never got in).
                if (
                    w.modal &&
                    w.transientFor &&
                    !w.transientFor.deleted &&
                    model.byWin[id(w.transientFor)]
                )
                    model.focusWin(id(w.transientFor));
                model.focusWin(id(w));
                // The pointer follows an activation to another output (Alt+Tab, the task manager, an
                // app's request; i3's focus_on_window_activation ends in workspace_show), unless it
                // is there already (§5 A2); kwin-i3's own activations warp from applyFocus. Not KWin's
                // pick at a close (closingTree): the close's pass corrects it, and i3 sets no warp
                // at a close (tree.c).
                if (w.output && !closingTree) {
                    var crossed =
                        focusedOutput !== null &&
                        focusedOutput !== w.output.name;
                    focusedOutput = w.output.name;
                    if (
                        crossed &&
                        !switching &&
                        warps() &&
                        pointerOn() !== w.output &&
                        !pointerInside(w)
                    )
                        invoke("MoveMouseToFocus");
                }
                // No pass follows KWin's own activation (focus follows mouse, a click, Alt+Tab): the
                // rings and the group bars' colours are told here, in the same turn (plan.md
                // "Focus"); kwin-i3's own are told at the end of its pass.
                if (!switching) {
                    tellRings();
                    tellBars();
                }
            })
        );
        workspace.cursorPosChanged.connect(guard("pointer", pointerMoved));
        seedPointer();
        readShowing();
        workspace.currentDesktopChanged.connect(
            guard("desktop shown", function (previous, current, output) {
                log(
                    "SHOWN " +
                        (output ? output.name : "?") +
                        " " +
                        (previous ? deskNum(previous) : "-") +
                        " -> " +
                        (current ? deskNum(current) : "-") +
                        (switching ? " (kwin-i3)" : " (outside)")
                );
                // What the output shows now, into the model at once (KWin has written it before
                // emitting); the focus order waits for syncShown.
                var o =
                        output && !rebuilding
                            ? model.output(output.name)
                            : null,
                    n = current ? deskNum(current) : 0;
                if (o)
                    model.setShows(
                        o,
                        n >= 1 && n <= NAMES.length
                            ? model.workspaces[n] || null
                            : null
                    );
                // A window floated while this workspace was hidden is given its size now (floatDue).
                if (
                    n >= 1 &&
                    n <= NAMES.length &&
                    model.workspaces[n] &&
                    hasFloatDue(model.workspaces[n])
                )
                    schedule(model.workspaces[n]);
                recordShown(previous, current, output);
            })
        );
        workspace.screensChanged.connect(guard("screens", screensChanged));
        // KWin emits it before screensChanged within one output change (workspace.cpp
        // updateOutputs), and alone for a priority change: the order only, so screensChanged
        // still tells a new output from the model's.
        workspace.screenOrderChanged.connect(
            guard("screen order", function () {
                model.orderOutputs(
                    Workspaces.ordered().map(function (s) {
                        return s.name;
                    })
                );
            })
        );
        winOptions();
        options.configChanged.connect(guard("settings", settingsChanged));
        workspace.desktopsChanged.connect(
            guard("desktops", desktopListChanged)
        );
        deskIds = desktopIds();
        // The helper's action, not a key (startDrag): bound to one, it finds no drag and does
        // nothing. Not in registerKeys, so not on the Keys page.
        registerShortcut(
            "kwin-i3 Tiling Drag",
            "kwin-i3: tiling drag (run by the mouse, no key)",
            "",
            guard("Tiling Drag", startDrag)
        );
        registerShortcut(
            "kwin-i3 Tiling Resize",
            "kwin-i3: tiling resize (run by the mouse, no key)",
            "",
            guard("Tiling Resize", startResize)
        );
        registerShortcut(
            "kwin-i3 Floated Moving",
            "kwin-i3: a floated container is being moved (run by the mouse, no key)",
            "",
            guard("Floated Moving", floatedMoving)
        );
        registerShortcut(
            "kwin-i3 Floated Moved",
            "kwin-i3: a floated container moved (run by the mouse, no key)",
            "",
            guard("Floated Moved", floatedMoved)
        );
        registerShortcut(
            "kwin-i3 Tab Click",
            "kwin-i3: a group's tab clicked (run by the mouse, no key)",
            "",
            guard("Tab Click", tabEvent)
        );
        registerShortcut(
            "kwin-i3 Window Pressed",
            "kwin-i3: a window pressed inside the focused container (run by the mouse, no key)",
            "",
            guard("Window Pressed", windowPressed)
        );
        // The helper's resize mode changed (plugin/resizemode.cpp): read it. Not in registerKeys,
        // so not on the Keys page.
        registerShortcut(
            "kwin-i3 Mode Changed",
            "kwin-i3: the resize mode changed (run by the helper, no key)",
            "",
            guard("Mode Changed", askMode)
        );
        askMode();
        tellDrag(true);
        adoptRestSoon("kwin-i3 loaded");
        // At login Plasma's activity service connects after scripts load and KWin then restores
        // the desktop each screen showed at logout; number the screens again on that first
        // activity event, once. Connected even when this
        // load didn't look like a login (a session-restored window can exist already);
        // with one activity it never fires mid-session.
        // Armed only at a login: after a reload mid-session (windows open), the next activity
        // switch would renumber every monitor back to 1, 2 ….
        var renumbered = !login;
        workspace.currentActivityChanged.connect(
            guard("activity", function () {
                if (renumbered) return;
                renumbered = true;
                switching++;
                try {
                    Workspaces.numberScreens(setHome);
                } finally {
                    switching--;
                }
                focusUnderPointer();
                scheduleAll();
                wantFocus();
            })
        );
        registerKeys();
        // The helper plugin fits the keys that mean a key position to the keyboard layout.
        // No reply asked: without the plugin, nothing happens.
        callDBus(
            "org.kde.KWin",
            "/kwini3helper",
            "net.local.kwini3helper",
            "SetReleased",
            false
        );
        callDBus(
            "org.kde.KWin",
            "/kwini3helper",
            "net.local.kwini3helper",
            "FitKeys"
        );
        checkLayoutKeys();
        checkHelperKeys(true);
        checkPerOutput();
        options.perOutputVirtualDesktopsChanged.connect(
            guard("per-output", function () {
                checkPerOutput();
                if (options.perOutputVirtualDesktops) reshowHomes();
            })
        );
        scheduleAll();
        syncShown();
    }

    // KWin reconfigured: take the settings again and act on what changed. Also called once just
    // after a load (KWin's own start-up reconfigure), with nothing changed.
    var RULE_KEYS = ["forWindow", "assign"];
    // Is the effect there to draw the frame? Asked at load and on every reconfigure (the effect
    // asks for one when it loads or goes): its answer says whether it can draw the frame
    // (supported). callDBus calls back only on a reply: no answer within a second is a miss, and
    // two misses in a row turn the frame off (one slow answer must not re-tile
    // everything).
    // after(m): run once with the first answer, or with null after 250 ms (the load path).
    var effectAsk = 0,
        frameMisses = 0,
        frameKnown = false;
    function checkFrame(after) {
        var n = ++effectAsk,
            answered = false,
            done = false;
        var finish = function (m) {
            if (done || !after) return;
            done = true;
            after(m);
        };
        if (after)
            later(250, function () {
                finish(null);
            });
        callDBus(
            "org.kde.KWin",
            "/kwini3hold",
            "net.local.kwini3hold",
            "Stats",
            guard("frame check", function (m) {
                answered = true;
                // Every answer, not only the latest: the load's rebuild runs on any (adoptRest).
                if (m) takeBarRow(Number(m.barRow));
                if (n === effectAsk) {
                    frameMisses = 0;
                    effectSeen = !!m;
                    if (!m || m.focused !== focusTold) focusTold = null; // a reloaded effect: tell it again
                    // The frame first, so the windows adopted below see it.
                    setFrame(
                        !!(m && m.supported && m.frameWidth !== undefined)
                    );
                    tellRing(); // again on every answer: a reloaded effect starts with the ring on
                    // An effect that lost what it was told (reloaded while the frame stayed on): tell
                    // it again.
                    if (m) {
                        var has = {};
                        for (var i = 0; i < m.floating.length; i++)
                            has[m.floating[i]] = true;
                        var lost = Object.keys(told).some(function (k) {
                            return told[k] === true && !has[k];
                        });
                        // The rings likewise (SetRing; Stats lists the windows it holds a class for).
                        var rings = {};
                        (m.rings || []).forEach(function (k) {
                            rings[k] = true;
                        });
                        if (
                            Object.keys(ringTold).some(function (k) {
                                return !rings[k];
                            })
                        ) {
                            ringTold = {};
                            lost = true;
                        }
                        // The bars likewise: a reloaded effect lost them; a reloaded script never
                        // told the ones the effect still draws.
                        var bars = {};
                        (m.bars || []).forEach(function (k) {
                            bars[k] = true;
                            if (!barTold[k])
                                callDBus(
                                    "org.kde.KWin",
                                    "/kwini3hold",
                                    "net.local.kwini3hold",
                                    "SetBar",
                                    k,
                                    0,
                                    0,
                                    0,
                                    0,
                                    false,
                                    0,
                                    "",
                                    ""
                                );
                        });
                        Object.keys(barTold).forEach(function (k) {
                            if (!bars[k]) {
                                delete barTold[k];
                                delete spanTold[k];
                                kick();
                            }
                        });
                        // The saved trees likewise (SetMemo): a reloaded effect has none, and a tree is
                        // told only when it changes, so a workspace left alone would come back at the
                        // next load from the tiles alone (a plugin install, a capture).
                        var memo = m.memo || {};
                        if (
                            Object.keys(memoTold).some(function (k) {
                                return memoTold[k] && memo[k] !== memoTold[k];
                            })
                        ) {
                            memoTold = {};
                            lost = true;
                        }
                        if (lost) {
                            told = {};
                            scheduleAll();
                        }
                    }
                }
                finish(m);
            })
        );
        later(1000, function () {
            if (answered || n !== effectAsk) return;
            if (++frameMisses >= 2 || !frameOn) setFrame(false);
            else checkFrame();
        });
    }
    function setFrame(on) {
        if (on === frameOn && frameKnown) return;
        var first = !frameKnown;
        frameKnown = true;
        frameOn = on;
        told = {};
        ringTold = {};
        barTold = {};
        spanTold = {};
        memoTold = {}; // a new effect knows nothing: the next pass tells it again
        log(
            "FRAME " +
                (on
                    ? "on: the effect draws it"
                    : "off: no effect, decorations as they are")
        );
        // The first answer either way, and every change: a border no frame will replace is given
        // back, including one a reload's predecessor took (not recorded here). Tiled
        // windows lose theirs again on the next pass if the frame is on.
        Object.keys(wins).forEach(function (key) {
            var w = wins[key],
                con = model.byWin[key];
            var tiled = con && !floats(con);
            if (on && tiled && tiledBorderless()) return;
            giveBorder(w);
            if (first && !w.deleted && w.noBorder) w.noBorder = false;
        });
        scheduleAll();
    }

    function settingsChanged() {
        if (released) return;
        var changed = Settings.load();
        winOptions();
        checkFrame();
        checkHelperKeys(false);
        // Every reconfigure, the helper may be new (it asks for one at load); after the load, or a
        // changed gap would leave Meta+right's and the gap press's reach at the old one.
        tellDrag(true);
        if (!changed.length) return;
        log("SETTINGS " + changed.join(" "));
        if (changed.indexOf("allowMinimize") >= 0)
            Object.keys(wins).forEach(function (key) {
                if (refusesMinimize(wins[key])) undoMinimize(wins[key]);
            });
        // The rules changed: every rule runs anew on every window (each window's record cleared),
        // as a reload would in i3; a window a rule doesn't
        // reach stays as it is, floated or tiled by hand included (reclassify).
        if (
            changed.some(function (k) {
                return RULE_KEYS.indexOf(k) >= 0;
            })
        ) {
            ruleRan = {};
            workspace.windowList().forEach(function (w) {
                if (!w.deleted) reclassify(w);
            });
        }
        // A new look: the effect told now; the next pass gives or takes each tiled window's
        // border (tiledBorder) and redoes the padding. No loop gives borders back here: the pass
        // does.
        if (changed.indexOf("tiledLook") >= 0) tellRing();
        scheduleAll();
        wantFocus();
    }

    // The lowest workspace with no windows, shown nowhere, and not assigned to another output
    // (i3's create_workspace_on_output; §4 M1, W4: an empty hidden workspace has no lasting output,
    // whatever home it last had); it becomes s's, created if every existing one is taken. null if
    // all ten are.
    // preferAssigned: Move Workspace to Output replacing an output's last workspace first takes one
    // assigned to that output and not yet in use, as i3 (workspace_move_to_output); else, as
    // i3's create_workspace_on_output, the lowest not assigned elsewhere.
    function unusedWorkspace(s, preferAssigned) {
        if (preferAssigned) {
            for (var k = 1; k <= NAMES.length; k++) {
                var used = model.workspaces[k];
                if (
                    Workspaces.assigned(k) !== s.name ||
                    (used && holdsWindows(used)) ||
                    Workspaces.showing(k)
                )
                    continue;
                Workspaces.ensure(k);
                if (!deskOf(k)) continue;
                setHome(k, s);
                return k;
            }
        }
        for (var n = 1; n <= NAMES.length; n++) {
            var m = model.workspaces[n],
                a = Workspaces.assigned(n);
            if (a && a !== s.name) continue;
            Workspaces.ensure(n);
            if (
                !deskOf(n) ||
                (m && (m.nodes.length || m.floating.length)) ||
                Workspaces.showing(n)
            )
                continue;
            setHome(n, s);
            return n;
        }
        return null;
    }
    // What each output shows, into the model (i3's workspace_show, for the focus order): the
    // workspace made and given a home if it had none (shownWs), set as what the output shows,
    // and at the head of its output's focus order when it lives there. At each pass end and the
    // other settled moments, never inside an outside switch's own signal, so a switch undone
    // within the turn (a new window's) never enters the order. Before a directional key too, so
    // the output it crosses to has its workspace (as the crossing made it before).
    function syncShown() {
        workspace.screens.forEach(function (s) {
            var o = model.output(s.name);
            if (!o) return;
            var ws = shownWs(s);
            model.setShows(o, ws);
            if (ws && model.outputOf(ws) === o) model.show(ws);
        });
        // A workspace left empty comes back as new (wsModel). Not while every output is away
        // (wake shows each again as it was), nor while an outside switch waits: it may be undone.
        if (noted || pendingTimer) return;
        for (var n in model.workspaces) {
            var m = model.workspaces[n];
            if (
                !holdsWindows(m) &&
                m !== model.focused &&
                !Workspaces.showing(+n)
            )
                m.left = true;
        }
    }
    // A monitor's desktop switched outside kwin-i3 (the Overview, a pager, KWin's own desktop
    // keys, an activation by Alt+Tab or the task manager, a new window's activation): recorded,
    // and handled a turn later, once adoptWindow has claimed the switches new windows caused
    // (pendingShown, above). Not while kwin-i3 switches, or the model is rebuilt.
    function recordShown(previous, current, output) {
        if (switching || rebuilding || !current || !output) return;
        pendingShown.push({
            output: output.name,
            previous: previous ? deskNum(previous) : 0,
            current: deskNum(current),
        });
        if (pendingTimer) return;
        pendingTimer = true;
        later(0, function () {
            pendingTimer = false;
            var list = pendingShown;
            pendingShown = [];
            list.forEach(shownOutside);
        });
    }
    // What is left unclaimed is i3's `workspace N` on that output (workspace_show; §5 D2, D3): N
    // shows on its own output and the focus goes to it, on any output, not only the focused one.
    // N living on another output (windows there, that output here): the switched output shows
    // what it did again and N shows on its own, so two outputs never show one workspace (the
    // Overview included). Else N is
    // that output's. Not while monitors come and go: screensChanged settles those. A focus change
    // across outputs brings the pointer, as a key does (§5 A2).
    function shownOutside(e) {
        if (rebuilding) return;
        var names = workspace.screens.map(function (s) {
            return s.name;
        });
        var known = model.outputs().map(function (o) {
            return o.name;
        });
        if (
            known.some(function (n) {
                return names.indexOf(n) < 0;
            }) ||
            names.some(function (n) {
                return known.indexOf(n) < 0;
            })
        )
            return;
        var num = e.current,
            output = null;
        workspace.screens.forEach(function (s) {
            if (s.name === e.output) output = s;
        });
        if (!output || num < 1 || !deskOf(num)) return;
        // A virtual desktop past 10 shown from outside (the Overview): not kwin-i3's (decision 9),
        // so the output goes back to what it showed.
        if (num > NAMES.length) {
            if (
                e.previous >= 1 &&
                e.previous <= NAMES.length &&
                deskOf(e.previous)
            ) {
                showOn(deskOf(e.previous), output);
                log(
                    "SHOWN " +
                        num +
                        " on " +
                        output.name +
                        " outside kwin-i3: past 10, not a workspace; " +
                        e.previous +
                        " again"
                );
            }
            return;
        }
        if (workspace.currentDesktopForScreen(output) !== deskOf(num)) return; // switched again since
        var m = model.workspaces[num];
        var occupied = !!(
            m &&
            (m.nodes.length || m.floating.length) &&
            hasHome(num)
        );
        var where = occupied
            ? outputOfNum(num)
            : Workspaces.assignedScreen(num) || output;
        if (where !== output) {
            if (e.previous >= 1 && deskOf(e.previous))
                showOn(deskOf(e.previous), output);
            if (workspace.currentDesktopForScreen(where) !== deskOf(num))
                showOn(deskOf(num), where);
            log(
                "SHOWN " +
                    num +
                    " on " +
                    output.name +
                    " outside kwin-i3: it lives on " +
                    where.name +
                    ", shown there; the focus follows"
            );
        } else {
            if (!occupied) claimHome(num, output);
            log(
                "SHOWN " +
                    num +
                    " on " +
                    output.name +
                    " outside kwin-i3: the focus follows"
            );
        }
        var ws = wsModel(num),
            old = model.focused;
        model.activate(focusOf(ws));
        pushSticky(outputOf(ws), old);
        wantFocus(true);
        syncShown();
    }
    // Outputs came or went (i3's randr.c): a lost output's workspaces
    // move to the first output for good, assignments not read (i3's move_content);
    // a new output takes the workspaces assigned to it and shows its lowest, else its first
    // assigned, else the lowest free one; then the first output's visible workspace gets the
    // focus (§5 D5), the pointer following (A2). src/outputs.js decides from a snapshot; the
    // reconcile's relocate carries the windows, over KWin's own moves (plan.md decision 10).
    function outputState() {
        var st = {
            outputs: Workspaces.ordered().map(function (s) {
                return s.name;
            }),
            homes: {},
            assigned: {},
            occupied: {},
            focused: null,
        };
        var hs = homes();
        Object.keys(hs).forEach(function (n) {
            st.homes[n] = hs[n];
        });
        for (var n = 1; n <= NAMES.length; n++) {
            var list = Workspaces.assignedList(n),
                m = model.workspaces[n];
            if (list.length) st.assigned[n] = list.slice();
            if (m && (m.nodes.length || m.floating.length))
                st.occupied[n] = true;
        }
        var fws = focusedWs();
        st.focused = fws ? fws.num : null;
        return st;
    }

    // i3 never ends a fullscreen at an output change (randr.c move_content moves workspaces only).
    // KWin's PlacementTracker::restore, just before this signal in the same call
    // (Workspace::updateOutputs), sets each window's fullscreen to what it was the last time that
    // set of outputs was in use: every monitor gone (a suspend) is a set of its own, saved "not
    // fullscreen", so a video's fullscreen would end, and the wake's re-request make the whole
    // browser fullscreen. On Wayland the client hasn't been told yet (the configure waits on a
    // 0 ms timer, XdgSurfaceWindow::scheduleConfigure), so asking for fullscreen again here
    // cancels the request unseen. A request to leave reads as fullScreen (applied, until the
    // client acks) with resizeable (false only while fullscreen is requested); the model's flag
    // tells KWin's request from kwin-i3's own endFullscreen. X11 tells the client at once.
    function keepFullscreen() {
        Object.keys(model.byWin).forEach(function (key) {
            var w = wins[key],
                con = model.byWin[key];
            if (
                !w ||
                !con.fullscreen ||
                isX11(w) ||
                !w.fullScreen ||
                !w.resizeable
            )
                return;
            w.fullScreen = true;
            log(
                "FULLSCREEN " +
                    shortCaption(w) +
                    ": kept through the output change (KWin ended it)"
            );
        });
    }

    // The other half: nor does an output change start one. The set of outputs entered keeps the
    // fullscreen a window once had in it, long after the window left fullscreen on the others, and
    // restore asks for it again. Withdrawn here as above, before the client hears. KWin restores
    // only when the outputs or their rects change (outputLayoutId; the model has the old ones
    // until syncOutputs), and signals other changes too, where a request pending is the client's.
    function refuseFullscreen() {
        var same =
            model.outputs().length === workspace.screens.length &&
            workspace.screens.every(function (s) {
                var o = model.output(s.name);
                return o && rectLog(o.rect) === rectLog(s.geometry);
            });
        if (same) return;
        Object.keys(model.byWin).forEach(function (key) {
            var w = wins[key],
                con = model.byWin[key];
            if (
                !w ||
                con.fullscreen ||
                pendingFs[key] !== undefined ||
                !Rules.pendingFullscreen(w)
            )
                return;
            var f = w.frameGeometry,
                g = { x: f.x, y: f.y, width: f.width, height: f.height };
            w.fullScreen = false;
            if (!w.resizeable) return; // a KWin rule forcing the size reads as a request: none was
            // KWin puts back the rect it had before that old fullscreen; a floating one stays put.
            if (floats(con)) w.frameGeometry = g;
            log(
                "FULLSCREEN " +
                    shortCaption(w) +
                    ": not started by the output change (KWin asked for it)"
            );
        });
    }

    function noteOutputs() {
        var out = {};
        model.outputs().forEach(function (o) {
            var ws = model.visibleOn(o);
            out[o.name] = {
                shows: ws ? ws.num : null,
                order: focusOrderOn(o.name),
            };
        });
        return out;
    }
    // Each output that is back gets its own again, in its focus order (placeWorkspace appends).
    // Returns the outputs whose workspace this settled, by name.
    function wake() {
        var back = Outputs.wakes(noted, outputState());
        noted = null;
        back.homes.forEach(function (h) {
            setHomeName(h[0], null);
            setHomeName(h[0], h[1]);
        });
        Object.keys(back.shows).forEach(function (name) {
            var n = back.shows[name],
                s = screenNamed(name);
            Workspaces.ensure(n);
            if (!deskOf(n)) {
                delete back.shows[name];
                return;
            }
            if (workspace.currentDesktopForScreen(s) !== deskOf(n))
                showOn(deskOf(n), s);
            log("OUTPUT " + name + " back from sleep: it shows " + n);
        });
        return back.shows;
    }

    function screensChanged() {
        keepFullscreen();
        refuseFullscreen();
        checkPerOutput();
        var names = Workspaces.ordered().map(function (s) {
            return s.name;
        });
        var known = model.outputs().map(function (o) {
            return o.name;
        });
        var lost = known.filter(function (n) {
            return names.indexOf(n) < 0;
        });
        var added = names.filter(function (n) {
            return known.indexOf(n) < 0;
        });
        // Desktop changes queued this turn are the outputs' own (KWin giving a new or a lost
        // output's desktop away), not a user's `workspace N`: shownOutside, a turn later, would
        // see the model's outputs refreshed below and take them for one.
        if (lost.length || added.length) pendingShown = [];
        var asleep = Outputs.asleep(names);
        if (asleep && !noted && !Outputs.asleep(known)) noted = noteOutputs();
        var waking = !!noted && !asleep;
        syncOutputs(); // the new outputs and every rect, before anything is placed on them
        var first = Workspaces.ordered()[0],
            fws = focusedWs(),
            gained = {}; // the outputs the lost ones' workspaces went to
        // B. Lost outputs: their workspaces move for good; the focused one is shown on the first
        // output (i3's workspace_show(next) in move_content).
        lost.forEach(function (name) {
            var moves = Outputs.homesAfterLoss(name, outputState()),
                moved = [];
            Object.keys(moves).forEach(function (n) {
                setHomeName(+n, moves[n]);
                if (!moves[n]) return;
                gained[moves[n]] = true;
                moved.push(n + " to " + moves[n]);
            });
            model.removeOutput(name);
            log(
                "OUTPUT " +
                    name +
                    " lost" +
                    (moved.length ? ": workspace " + moved.join(", ") : "")
            );
            if (!waking && fws && moves[fws.num] && first && deskOf(fws.num))
                showOn(deskOf(fws.num), screenNamed(moves[fws.num]) || first);
        });
        // D. Back from the placeholder: each output as it was, then the focused workspace on the
        // output it has now.
        var woken = waking ? wake() : {},
            fwsOn = waking && fws ? screenNamed(homes()[fws.num]) : null;
        if (
            fwsOn &&
            deskOf(fws.num) &&
            workspace.currentDesktopForScreen(fwsOn) !== deskOf(fws.num)
        )
            showOn(deskOf(fws.num), fwsOn);
        // C. New outputs, in KWin's order: the assigned workspaces move to each; a source left
        // showing one of them shows its most recently focused one with windows (S10's rule), else
        // an unused one; then the new output shows the focused one if it moved there, else its own
        // lowest, else its first assigned, else the lowest free one, over whatever KWin picked
        // (M5). One the lost outputs' workspaces went to keeps what it shows (received).
        added.forEach(function (name) {
            var X = screenNamed(name);
            if (!X || woken[name]) return;
            var has = gained[name]
                    ? Outputs.received(name, focusOrderOn(name), outputState())
                    : null,
                moving = has ? [] : Outputs.movingTo(name, outputState()),
                shown = [];
            moving.forEach(function (n) {
                var src = homes()[n];
                Workspaces.ensure(n);
                if (!deskOf(n)) return;
                setHome(n, X);
                if (
                    src &&
                    src !== name &&
                    Workspaces.showing(n) &&
                    Workspaces.showing(n).name === src
                ) {
                    var back =
                        Outputs.sourceShows(
                            src,
                            focusOrderOn(src),
                            outputState()
                        ) || unusedWorkspace(screenNamed(src));
                    if (back && deskOf(back)) {
                        showOn(deskOf(back), screenNamed(src));
                        shown.push(src + " shows " + back);
                    }
                }
            });
            // The workspace focused before is shown again when it moved here (i3's restore_focus,
            // randr.c:520-523).
            var show =
                (has
                    ? has.show
                    : fws && moving.indexOf(fws.num) >= 0
                      ? fws.num
                      : Outputs.newShows(name, outputState())) ||
                unusedWorkspace(X);
            if (show) Workspaces.ensure(show); // its first assigned one may not exist yet (i3 makes it)
            if (show && deskOf(show)) {
                if (!hasHome(show)) setHome(show, X);
                if (workspace.currentDesktopForScreen(X) !== deskOf(show))
                    showOn(deskOf(show), X);
            }
            log(
                "OUTPUT " +
                    name +
                    " here" +
                    (moving.length
                        ? ": workspace " + moving.join(", ") + " moved to it"
                        : "") +
                    (show ? "; it shows " + show : "") +
                    (shown.length ? "; " + shown.join(", ") : "")
            );
        });
        syncShown();
        // Sticky windows follow what each output shows now; asleep, each stays where it was.
        if (!asleep)
            workspace.screens.forEach(function (s) {
                pushSticky(s, null);
            });
        seedPointer();
        armRefit();
        scheduleAll();
        // E. The first output's visible workspace gets the focus (i3 focuses the primary output
        // after every output change); the pointer follows when it isn't there (A2).
        // Back from sleep it stays on its workspace, as nothing changed.
        if ((lost.length || added.length) && first) {
            var ws = fwsOn ? fws : shownWs(first);
            if (ws) {
                model.activate(focusOf(ws));
                wantFocus(true);
                return;
            }
        }
        wantFocus();
    }
    return {
        start: start,
        // for the live tests: the model as text
        describe: function (n) {
            return model.describe(n);
        },
    };
})();
// ---- src/main.js
// Entry point: runs last, after every other src/ file is defined.
KI3.start();
