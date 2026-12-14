#!/usr/bin/env bash
# make install: every step that needs no choice (docs/plan.md, "Install and first run"): the
# script linked and enabled, the plugins, the settings page, the i3bar look's Plasma Style. Safe to run again: an update is
# git pull, then make install, which reloads a running kwin-i3. The choices (the keys other
# shortcuts hold, Plasma's settings) wait for the first run, after the log-out; this changes none.
#   KI3_SCRIPTS_DIR   KWin's user script dir (default $XDG_DATA_HOME/kwin/scripts; tests)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd -P) # physical, as readlink -f below gives the link's target
scripts=${KI3_SCRIPTS_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/kwin/scripts}
link=$scripts/kwin-i3

# Another tiling script places the same windows. Turning it off is the user's: say so, change nothing.
for other in krohnkite polonium bismuth; do
    if [[ $(kreadconfig6 --file kwinrc --group Plugins --key "${other}Enabled") == true ]]; then
        echo "install: the tiling script '$other' is on, and two scripts would place the same windows." >&2
        echo "  Turn it off in System Settings > Window Management > KWin Scripts, then run make install again." >&2
        exit 1
    fi
done

# The script: a link to this checkout's package/, so git pull updates what KWin loads.
if [[ -L $link && $(readlink -f "$link") == "$here/package" ]]; then
    :
elif [[ -e $link || -L $link ]]; then
    echo "install: $link is already there, and isn't a link to $here/package." >&2
    echo "  Another copy of kwin-i3? Run make uninstall from that one first, or remove $link." >&2
    exit 1
else
    mkdir -p "$scripts"
    ln -s "$here/package" "$link"
    echo "linked $link"
fi
kwriteconfig6 --file kwinrc --group Plugins --key kwin-i3Enabled true

"$here/tools/plugin-install.sh"
# The plugins kept built (docs/plan.md, "Scope"): a user service that rebuilds them for a new KWin,
# started when KWin's development files change (the path unit) and by kwin-i3 at load when KWin
# lacks a plugin. Only with those files, which the build recorded; the units name this checkout.
units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
watched=$(cat "$here/plugin/build/kwin-version-file" 2>/dev/null || true)
if [[ -f $watched ]]; then
    mkdir -p "$units"
    printf '%s\n' "[Unit]" "Description=kwin-i3: rebuild its plugins for the installed KWin" \
        "[Service]" "Type=oneshot" "ExecStart=\"${here//%/%%}/tools/plugin-rebuild.sh\"" \
        "Nice=19" "CPUSchedulingPolicy=idle" "IOSchedulingClass=idle" >"$units/kwin-i3-plugins.service"
    printf '%s\n' "[Unit]" "Description=kwin-i3: rebuild its plugins when KWin is updated" \
        "[Path]" "PathChanged=$watched" "Unit=kwin-i3-plugins.service" \
        "[Install]" "WantedBy=default.target" >"$units/kwin-i3-plugins.path"
    if systemctl --user daemon-reload 2>/dev/null && systemctl --user enable --now kwin-i3-plugins.path >/dev/null 2>&1; then
        echo "install: the plugins rebuild themselves after a KWin update (kwin-i3-plugins.path)"
    else
        echo "install: no systemd user session here: after a KWin update, kwin-i3 asks for the rebuild at the next login"
    fi
fi
"$here/tools/kcm-install.sh"
# The i3bar look's Plasma Style (style/): installed unused; the settings page's Appearance tab picks it.
if kpackagetool6 -t Plasma/Theme -u "$here/style" >/dev/null 2>&1 || kpackagetool6 -t Plasma/Theme -i "$here/style" >/dev/null 2>&1; then
    echo "install: the Plasma Style kwin-i3 (i3bar), for the settings page's Panel row"
    python3 -I "$here/tools/plasma-settings.py" bar || echo "install: the panels' bar colour wasn't drawn again: Apply on the settings page's Appearance tab draws it" >&2
else
    echo "install: the Plasma Style kwin-i3 (i3bar) didn't install: the Panel row can't apply it" >&2
fi
loaded() { [[ $(busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting isScriptLoaded s kwin-i3 2>/dev/null) == "b true" ]]; }
if loaded; then
    # An update: the new script in place of the old (it re-tiles the windows once).
    busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting unloadScript s kwin-i3 >/dev/null
    busctl --user call org.kde.KWin /KWin org.kde.KWin reconfigure
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        loaded && break
        sleep 0.2
    done
    if loaded; then echo "install: kwin-i3 reloaded"; else
        echo "install: kwin-i3 didn't load again: journalctl --user -b | grep kwin-i3" >&2
        exit 1
    fi
else
    echo
    echo "install: done. Log out and in once: KWin finds a new script and its plugins only at login."
    echo "  Then open System Settings > Window Management > kwin-i3: a banner there says so if"
    echo "  your screens don't switch workspaces alone, the one Plasma setting kwin-i3 needs. Plasma's"
    echo "  settings on that page change only when you tick them, and go back when you untick them."
    echo "  make uninstall takes all of it out again."
fi
