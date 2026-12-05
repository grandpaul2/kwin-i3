#!/usr/bin/env python3
# make uninstall's give-back of the Plasma settings the settings page's Plasma Settings changed
# (kcm/setup.cpp writes the save, by the same rule): each key gets its old value back (deleted
# where it wasn't set) only where Plasma still has what kwin-i3 wrote; one changed since keeps the
# change, its old value printed. Then KWin re-reads its settings.
#   restore
# The save: $XDG_STATE_HOME/kwin-i3/plasma-settings.json (~/.local/state). A record whose file is
# "plasmashell" is a panel's setting (group "Panel <id>", key height or floating) or a kwin-i3
# widget's on a panel (group "Panel <id> Applet <id>", key style), read and written through
# plasmashell's scripting as the page does. Only kreadconfig6, kwriteconfig6, busctl and the
# standard library.
import json
import os
import re
import subprocess
import sys
from pathlib import Path

STATE = os.path.join(
    os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state"),
    "kwin-i3",
    "plasma-settings.json",
)


# The panel settings the page changes, by their save key (kcm/setup.cpp).
PANEL_KEYS = {"height": "height", "floating": "floating"}


def panel_script(js):
    """plasmashell's evaluateScript: what the script printed."""
    out = subprocess.run(
        [
            "busctl",
            "--user",
            "--json=short",
            "call",
            "org.kde.plasmashell",
            "/PlasmaShell",
            "org.kde.PlasmaShell",
            "evaluateScript",
            "s",
            js,
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return json.loads(out)["data"][0]


def panel_id(e):
    return int(e["group"].split()[1])


def applet_id(e):
    """The widget's id, or None for a panel's own setting."""
    parts = e["group"].split()
    return int(parts[3]) if len(parts) == 4 and parts[2] == "Applet" else None


def widget_js(e):
    """Script text: `w`, the widget, or a false value where it or its panel is gone."""
    return (
        f"var p = panelById({panel_id(e)}); var w = p && p.widgetById({applet_id(e)});"
        " if (w) w.currentConfigGroup = ['General'];"
    )


def raw(e):
    """The key as written, or None where it isn't set (kreadconfig6 can't tell "" from unset:
    --default with a value no setting has can); a panel's, None where the panel is gone."""
    if e["file"] == "plasmashell" and applet_id(e) is not None:
        # The widget's own default where the key isn't set (its main.xml), as the page reads it.
        v = panel_script(
            widget_js(e)
            + f" print(w ? String(w.readConfig('{e['key']}', 'thumbnails')) : '')"
        )
        return v or None
    if e["file"] == "plasmashell":
        v = panel_script(
            f"var p = panelById({panel_id(e)}); print(p ? String(p.{PANEL_KEYS[e['key']]}) : '')"
        )
        return v or None
    unset = "\x01kwin-i3-unset"
    v = subprocess.run(
        [
            "kreadconfig6",
            "--file",
            e["file"],
            "--group",
            e["group"],
            "--key",
            e["key"],
            "--default",
            unset,
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.rstrip("\n")
    return None if v == unset else v


def write(e, value):
    if e["file"] == "plasmashell" and applet_id(e) is not None:
        # A style's name, as the page saved it: checked, as it becomes script text.
        if value is not None and re.fullmatch(r"[A-Za-z0-9]+", value):
            panel_script(
                widget_js(e) + f" if (w) w.writeConfig('{e['key']}', '{value}');"
            )
        return
    if e["file"] == "plasmashell":
        # A number or a boolean, as the page saved it: checked, as it becomes script text.
        if value is not None and re.fullmatch(r"[0-9]+|true|false", value):
            panel_script(
                f"var p = panelById({panel_id(e)}); if (p) p.{PANEL_KEYS[e['key']]} = {value};"
            )
        return
    cmd = [
        "kwriteconfig6",
        "--notify",
        "--file",
        e["file"],
        "--group",
        e["group"],
        "--key",
        e["key"],
    ]
    subprocess.run(cmd + (["--delete"] if value is None else [value]), check=True)


def restore():
    if not os.path.exists(STATE):
        print("plasma-settings: nothing saved")
        return
    saved = json.loads(Path(STATE).read_text())
    for id, e in list(saved.items()):
        where = f"{e.get('file')} [{e.get('group')}] {e.get('key')}"
        try:
            now = raw(e)
            if now == e["set"]:
                write(e, e["old"])
                print(
                    f"  {where}: given back ({'unset' if e['old'] is None else e['old']})"
                )
            elif now != e["old"]:
                print(
                    f"  {where}: changed since kwin-i3 set it; left as it is (it was: {'unset' if e['old'] is None else e['old']})"
                )
        except (subprocess.CalledProcessError, ValueError, KeyError, TypeError) as err:
            print(f"  {where}: not given back ({err}); kept in the save")
            continue
        del saved[id]
    if saved:
        with open(STATE, "w") as f:
            json.dump(saved, f, indent=1)
        print(f"plasma-settings: {len(saved)} left in {STATE}")
    else:
        os.remove(STATE)
        print("plasma-settings: done")
    subprocess.run(
        [
            "busctl",
            "--user",
            "call",
            "org.kde.KWin",
            "/KWin",
            "org.kde.KWin",
            "reconfigure",
        ],
        capture_output=True,
        check=False,
    )


if __name__ == "__main__":
    {"restore": restore}[sys.argv[1] if len(sys.argv) > 1 else ""]()
