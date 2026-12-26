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
