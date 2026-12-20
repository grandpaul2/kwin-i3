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
