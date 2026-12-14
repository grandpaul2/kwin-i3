#!/usr/bin/env python3
# make uninstall's give-back of the Plasma settings the settings page's Plasma Settings changed
# (kcm/setup.cpp writes the save, by the same rule): each key gets its old value back (deleted
# where it wasn't set) only where Plasma still has what kwin-i3 wrote; one changed since keeps the
# change, its old value printed. Then KWin re-reads its settings.
#   restore
# And make install's redraw of the bar (docs/behaviour.md H1a): `kpackagetool6 -u` puts back the
# shipped black panel SVG, so the bar colour the settings page drew is written again.
#   bar
# The save: $XDG_STATE_HOME/kwin-i3/plasma-settings.json (~/.local/state). A record whose file is
# "plasmashell" is a panel's setting (group "Panel <id>", key height, floating or lengthMode) or a kwin-i3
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
PANEL_KEYS = {"height": "height", "floating": "floating", "lengthMode": "lengthMode"}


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
        # A number or a boolean, or a length mode quoted, as the page saved it: checked, as it
        # becomes script text.
        if e["key"] == "lengthMode":
            value = f"'{value}'" if value in ("fill", "fit", "custom") else None
        if value is not None and re.fullmatch(
            r"[0-9]+|true|false|'(fill|fit|custom)'", value
        ):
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


def read(file, group, key, default=""):
    out = subprocess.run(
        [
            "kreadconfig6",
            "--file",
            file,
            "--group",
            group,
            "--key",
            key,
            "--default",
            default,
        ],
        capture_output=True,
        text=True,
        check=False,
    ).stdout
    return out.rstrip("\n")


# The page's text exactly (kcm/setup.cpp barSvg), so a page that finds the same file does nothing.
BAR_HEAD = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    "<!-- i3bar's bar (i3 4.24 i3bar/src/xcb.c:458, :2130): one fill, no borders, margins, mask or shadow,"
    " so square and flush. The settings page's Bar colour rewrites the installed copy. -->\n"
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">\n'
)
BAR_SCHEME = (
    '  <style type="text/css" id="current-color-scheme">.ColorScheme-Background{color:#232629;}</style>\n'
    '  <rect id="center" x="0" y="0" width="16" height="16" class="ColorScheme-Background" style="fill:currentColor"/>\n'
)


def bar_svg(choice, custom):
    if choice == "scheme":
        body = BAR_SCHEME
    else:
        # i3's #rrggbbaa: the alpha in fill-opacity (QtSvg draws an 8-digit fill opaque), none
        # when opaque, so the text is the page's (kcm/setup.cpp barSvg) to the byte.
        m = re.fullmatch(r"#([0-9A-Fa-f]{6})([0-9A-Fa-f]{2})?", custom)
        ours = choice == "custom" and m
        colour = "#" + m.group(1).lower() if ours else "#000000"
        alpha = int(m.group(2), 16) if ours and m.group(2) else 255
        opacity = f' fill-opacity="{alpha / 255:.3f}"' if alpha < 255 else ""
        body = f'  <rect id="center" x="0" y="0" width="16" height="16" fill="{colour}"{opacity}/>\n'
    return BAR_HEAD + body + "</svg>\n"


def reads_on_black():
    """The colour scheme's Window text against #000000, WCAG's 4.5:1 (as the page's readsOnBar)."""
    rgb = read("kdeglobals", "Colors:Window", "ForegroundNormal", "35,38,41").split(",")
    try:
        r, g, b = (int(v) / 255 for v in rgb)
    except ValueError:
        r, g, b = 35 / 255, 38 / 255, 41 / 255
    lin = lambda v: v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    return (lum + 0.05) / 0.05 >= 4.5


def bar():
    data = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
    path = Path(data, "plasma/desktoptheme/kwin-i3/widgets/panel-background.svg")
    if not path.is_file():
        return
    group = "Script-kwin-i3"
    choice = read("kwinrc", group, "barColour")
    in_use = read("plasmarc", "Theme", "name") == "kwin-i3"
    # Once, for a user who had the i3bar look before the bar had a colour of its own: their shell
    # was Breeze Dark, now their colour scheme; a light one's text wouldn't read on black. A
    # marker, as the page stores "i3" (the default) as no key at all, so a later install can't
    # tell a choice from none.
    marker = Path(STATE).with_name("bar-colour-moved")
    if not choice and in_use and not marker.exists() and not reads_on_black():
        subprocess.run(
            [
                "kwriteconfig6",
                "--file",
                "kwinrc",
                "--group",
                group,
                "--key",
                "barColour",
                "scheme",
            ],
            check=True,
        )
        choice = "scheme"
        marker.parent.mkdir(parents=True, exist_ok=True)
        marker.touch()
        print(
            "install: the panels' colour set to the colour scheme's: its text wouldn't read on i3bar's black (settings page, Appearance, Bar colour)"
        )
    want = bar_svg(choice or "i3", read("kwinrc", group, "barCustomColour", "#000000"))
    if path.read_text() != want:
        path.write_text(want)
    # A style in use isn't reloaded for a changed file, its colours included, which the package
    # update just replaced too: to Breeze and back, as the page does, a call answered on
    # plasmashell's main thread between the two, so it handles the first first.
    if in_use:
        theme = [
            "kwriteconfig6",
            "--file",
            "plasmarc",
            "--group",
            "Theme",
            "--key",
            "name",
            "--notify",
        ]
        subprocess.run(theme + ["default"], check=False)
        subprocess.run(
            [
                "busctl",
                "--user",
                "call",
                "org.kde.plasmashell",
                "/PlasmaShell",
                "org.kde.PlasmaShell",
                "evaluateScript",
                "s",
                "",
            ],
            capture_output=True,
            check=False,
        )
        subprocess.run(theme + ["kwin-i3"], check=False)


if __name__ == "__main__":
    {"restore": restore, "bar": bar}[sys.argv[1] if len(sys.argv) > 1 else ""]()
