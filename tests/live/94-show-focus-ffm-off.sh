#!/usr/bin/env bash
# needs: plugin
# Probe: the show-focus activation, focus follows mouse off.
FFM_OFF=1
source "$(dirname "$0")/lib.sh"
TC2=/tmp/claude-1000/-home-paul-kwin-i3/214fb3ef-5fea-4922-a4a2-f19853fa9065/scratchpad/tc2.py
win='function W(c) { var r = null; workspace.windowList().forEach(function (w) { if (w.caption === c) r = w; }); return r; }'
act() { kjs "log(workspace.activeWindow ? workspace.activeWindow.caption : 'none')"; }
load_kwin_i3
wait_log 'kwin-i3 loaded$'
[[ -n $FFM_OFF ]] && { kwriteconfig6 --file kwinrc --group Script-kwin-i3 --key focusFollowsMouse false; key "Reload Settings"; sleep 0.5; kjs "log('policy ' + options.focusPolicy + ' nextPrefersMouse ' + options.nextFocusPrefersMouse)"; }
TC_MODELESS=1 "$TC2" --title P --size 400x300 --dialog >/dev/null 2>&1 &
poll _has_window "P dialog"
for i in 1 2 3; do
    point 640 360
    sleep 0.3
    kjs "$win workspace.activeWindow = W('P');" >/dev/null
    sleep 0.3
    key "Move to Scratchpad"
    sleep 0.4
    m=$(mark)
    key "Scratchpad Show"
    sleep 0.6
    echo "run $i: active $(act)"
    after "$m" | grep -E "ACTIVE" | sed "s/^/    /"
done
finish
