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
