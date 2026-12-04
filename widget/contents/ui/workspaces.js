// The workspace widget's logic: from Plasma's data, which
// workspaces to show, the monitor each lives on, and its windows. Plain JS, no QML: main.qml
// imports it, and tests/unit/widget.test.js loads it in node.
//
// Input, as main.qml gathers it from Plasma's task manager:
//   desktops:  [id, ...]                    workspace N is desktops[N - 1] (kwin-i3's rule)
//   names:     [name, ...]                  the desktops' names, same order
//   screens:   [{ name, x, y, width, height }]
//   shown:     { screenName: desktopId }    what each monitor shows (per-monitor desktops)
//   windows:   [{ desktops: [id], onAll, x, y, width, height, active, minimized, stacking }]
//              (stacking: KWin's stacking order, -1 or absent where not known yet)
// Output: one entry per workspace in use, by number:
//   { num, id, name, screen, width, height, windows: [{ x, y, width, height, active }] (fractions
//     of the monitor: the windows on screen, lowest first), shown, focused }

function overlap(a, b) {
    var w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    var h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
}

function clamp(v) {
    return Math.max(0, Math.min(1, v));
}

// The monitor a workspace lives on: the one showing it; else the one most of its windows' area is
// on (with per-monitor desktops a workspace's windows are on its monitor); else the first.
function monitorOf(id, screens, shown, wins) {
    for (var i = 0; i < screens.length; i++)
        if (shown[screens[i].name] === id) return screens[i];
    var best = null,
        bestArea = 0;
    screens.forEach(function (s) {
        var area = 0;
        wins.forEach(function (w) {
            area += overlap(w, s);
        });
        if (area > bestArea) {
            best = s;
            bestArea = area;
        }
    });
    return best || screens[0] || null;
}

// The windows a thumbnail draws: those on screen (behaviour.md §Q), as Plasma's pager orders
// them (by stacking, the topmost last, applets/pager/qml/main.qml `z`). A minimized window is
// out, as in the pager. A window with the same rect as one above it is a group's hidden tab: kwin-i3
// puts a tabbed or stacked group's other windows in the tile of the shown child's focused window,
// as i3 unmaps them (x.c set_hidden_state). The active window, and one KWin hasn't stacked yet,
// are always drawn.
function onScreen(wins) {
    var known = function (w) {
        return typeof w.stacking === "number" && w.stacking >= 0;
    };
    var list = wins
        .filter(function (w) {
            return !w.minimized;
        })
        .map(function (w, i) {
            return { w: w, i: i };
        });
    list.sort(function (a, b) {
        var sa = known(a.w) ? a.w.stacking : Infinity,
            sb = known(b.w) ? b.w.stacking : Infinity;
        return sa !== sb ? sa - sb : a.i - b.i;
    });
    var same = function (a, b) {
        return (
            a.x === b.x &&
            a.y === b.y &&
            a.width === b.width &&
            a.height === b.height
        );
    };
    return list
        .filter(function (e, k) {
            if (e.w.active || !known(e.w)) return true;
            for (var j = k + 1; j < list.length; j++)
                if (same(e.w, list[j].w)) return false;
            return true;
        })
        .map(function (e) {
            return e.w;
        });
}

// Workspaces in use (i3bar's rule): windows on it, or visible on a monitor. Windows on
// all desktops belong to none (kwin-i3 manages none of them).
function workspaces(d) {
    var out = [];
    var shownIds = {};
    Object.keys(d.shown).forEach(function (s) {
        shownIds[d.shown[s]] = s;
    });
    var activeWin =
        d.windows.filter(function (w) {
            return w.active && !w.onAll;
        })[0] || null;
    d.desktops.forEach(function (id, i) {
        var wins = d.windows.filter(function (w) {
            return !w.onAll && w.desktops.indexOf(id) >= 0;
        });
        var isShown = shownIds[id] !== undefined;
        if (!wins.length && !isShown) return;
        var mon = monitorOf(id, d.screens, d.shown, wins);
        if (!mon) return;
        var focused =
            isShown &&
            (activeWin ? activeWin.desktops.indexOf(id) >= 0 : false);
        out.push({
            num: i + 1,
            id: id,
            name: (d.names && d.names[i]) || String(i + 1),
            screen: mon.name,
            width: mon.width,
            height: mon.height,
            windows: onScreen(wins)
                .map(function (w) {
                    var x0 = clamp((w.x - mon.x) / mon.width),
                        y0 = clamp((w.y - mon.y) / mon.height);
                    var x1 = clamp((w.x + w.width - mon.x) / mon.width),
                        y1 = clamp((w.y + w.height - mon.y) / mon.height);
                    return {
                        x: x0,
                        y: y0,
                        width: x1 - x0,
                        height: y1 - y0,
                        active: !!w.active,
                    };
                })
                .filter(function (r) {
                    return r.width > 0 && r.height > 0;
                }),
            shown: isShown,
            focused: focused,
        });
    });
    // With no active window, the focused monitor's workspace is unknown: none is marked focused.
    return out;
}

// The workspace a scroll goes to: the next or previous one in use, from `from` (the
// one a scroll asked for before the widget heard back), else the focused one, else the first
// visible; none past the first or last, as i3bar's and Plasma's pager's wheel (behaviour.md Q9).
// null with nothing to go to.
// (An empty workspace on the focused monitor isn't known as focused: Plasma's task data knows
// focus only through windows. Then the first visible one is the start.)
function step(list, dir, from) {
    if (!list.length) return null;
    var at = -1;
    if (from)
        for (var k = 0; k < list.length; k++) if (list[k].num === from) at = k;
    if (at < 0)
        for (var i = 0; i < list.length; i++) if (list[i].focused) at = i;
    if (at < 0)
        for (var j = 0; j < list.length; j++)
            if (list[j].shown) {
                at = j;
                break;
            }
    if (at < 0) return list[0].num;
    var to = at + (dir > 0 ? 1 : -1);
    return to >= 0 && to < list.length ? list[to].num : null;
}

// A workspace's label: its desktop's name as typed when it has one of its own ("mail", or
// "2:mail" if the user typed the number), as i3bar shows a workspace's name; else its number. An unnamed desktop carries KWin's default, "Desktop 2" in the user's
// language, which the caller passes as defaultName.
function named(num, name, defaultName) {
    return !!name && name !== defaultName && name !== String(num);
}
function label(num, name, defaultName) {
    return named(num, name, defaultName) ? name : String(num);
}

// The gap before the first workspace on a panel: an icons-only task button's inset around its
// icon (Plasma 6.7's Task.qml and LayoutMetrics.js: (left + right) * (iconSpacing + 1) / 2 of the
// theme's "widgets/tasks" frame, iconSpacing at its default 1). In the default panel the launcher
// before the widget fills its cell and the task manager after it pads, so without this the widget
// sits close to the one and far from the other. None outside a panel.
function lead(panel, vertical, margins) {
    if (!panel) return 0;
    return vertical
        ? margins.top + margins.bottom
        : margins.left + margins.right;
}

if (typeof module !== "undefined")
    module.exports = {
        workspaces: workspaces,
        step: step,
        monitorOf: monitorOf,
        named: named,
        label: label,
        lead: lead,
    };
