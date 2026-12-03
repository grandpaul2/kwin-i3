#!/usr/bin/env bash
# Probe (OPEN.md item 129, the scratchpad): KWin alone, no kwin-i3. What a script's minimize does
# to the focus, when it is refused, and what an activation of a window minimized on all desktops
# does. Prints the order of KWin's signals; the checks state what the spec relies on.
source "$(dirname "$0")/lib.sh"

win='function W(c) { var r = null; workspace.windowList().forEach(function (w) { if (w.caption === c) r = w; }); return r; }'
active() { kjs "log(workspace.activeWindow ? workspace.activeWindow.caption : 'none');"; }
focus_order() { # activate each in turn: the last is active, the one before KWin's MRU next
    local c
    for c in "$@"; do kjs "$win W('$c').minimized = false; workspace.activeWindow = W('$c');" >/dev/null; done
    poll eval "[[ \$(active) == ${!#} ]]"
}
# Signals in the order KWin sends them inside one script call.
spy='var ev = []; workspace.windowActivated.connect(function (w) { ev.push("activated " + (w ? w.caption : "none")); });
W("A").minimizedChanged.connect(function () { ev.push("minimizedChanged A=" + W("A").minimized); });'

client --title A --size 300x200 --color red
client --title B --size 300x200 --color green
client --title C --size 300x200 --color blue

echo "--- 1. minimize the active A, nothing else: KWin's own pick"
focus_order B C A
out=$(kjs "$win $spy W('A').minimized = true; log(ev.join(', ')); log('active ' + workspace.activeWindow.caption);")
echo "$out" | sed 's/^/    /'
check "1: KWin activates its own next (C, the MRU) inside the minimize" grep -q 'active C' <<<"$out"

echo "--- 2. activate B first, then minimize A (no longer active)"
focus_order B C A
out=$(kjs "$win $spy workspace.activeWindow = W('B'); W('A').minimized = true; log(ev.join(', ')); log('active ' + workspace.activeWindow.caption);")
echo "$out" | sed 's/^/    /'
check "2: B stays active at once" grep -q 'active B' <<<"$out"
check "2: KWin activated nothing of its own" eval '! grep -q "activated C" <<<"$out"'
sleep 0.3
check "2: B still active a turn later" eval '[[ $(active) == B ]]'

echo "--- 3. a minimize a KWin rule forbids"
kwriteconfig6 --file kwinrulesrc --group General --key count 1
kwriteconfig6 --file kwinrulesrc --group General --key rules 1
kwriteconfig6 --file kwinrulesrc --group 1 --key Description nomin
kwriteconfig6 --file kwinrulesrc --group 1 --key title N
kwriteconfig6 --file kwinrulesrc --group 1 --key titlematch 1
kwriteconfig6 --file kwinrulesrc --group 1 --key minimize false
kwriteconfig6 --file kwinrulesrc --group 1 --key minimizerule 2
busctl --user call org.kde.KWin /KWin org.kde.KWin reconfigure
client --title N --size 300x200 --color yellow
out=$(kjs "$win var n = W('N'), ev = []; n.minimizedChanged.connect(function () { ev.push('changed'); });
n.minimized = true; log('minimized ' + n.minimized + ' signals [' + ev.join(',') + ']');")
echo "    $out"
check "3: the write doesn't take, and no minimizedChanged" grep -q 'minimized false signals \[\]' <<<"$out"

echo "--- 4. A minimized and on all desktops, desktop 2 current: activate it (the task manager)"
kjs "if (workspace.desktops.length < 2) workspace.createDesktop(1, '2');" >/dev/null
focus_order B C A
kjs "$win W('A').minimized = true; W('A').onAllDesktops = true; workspace.currentDesktop = workspace.desktops[1];" >/dev/null
out=$(kjs "$win $spy var dsk = []; workspace.currentDesktopChanged.connect(function () { dsk.push('switched'); });
workspace.activeWindow = W('A');
log(ev.join(', ') + ' | desktop ' + (workspace.currentDesktop === workspace.desktops[1] ? 2 : 'other') + ' ' + dsk.join(',') + ' | A minimized ' + W('A').minimized);")
echo "    $out"
check "4: un-minimized, then activated, in that order" grep -q 'minimizedChanged A=false, activated A' <<<"$out"
check "4: no desktop switch" grep -q 'desktop 2  |' <<<"$out"

echo "--- 5. the same, by a bare un-minimize (no activation asked)"
kjs "$win W('A').minimized = true; workspace.activeWindow = W('B');" >/dev/null
out=$(kjs "$win $spy W('A').minimized = false; log(ev.join(', ') + ' | active ' + workspace.activeWindow.caption);")
echo "    $out"
finish
