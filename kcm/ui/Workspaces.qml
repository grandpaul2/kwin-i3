// The Workspaces tab: new workspaces' layout and split direction (workspaceLayout,
// defaultOrientation), splitting by window shape (autoSplit), back and forth (workspaceAutoBackAndForth); then each workspace's
// monitors in order (workspaceOutputs, "1=DP-4 HDMI-A-1": the first connected one is used, as
// i3's workspace N output A B), and whether its new windows open floating (the rule
// [workspace="^N$"] floating enable in forWindow), and its name (KWin's desktop name, kcm.names), one
// row per workspace.
import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM
import "settings.js" as Logic

KCM.SimpleKCM {
    id: page
    title: i18nc("@title", "Workspaces")

    readonly property var settings: kcm.settings
    readonly property var lists: Logic.parseOutputLists(settings.workspaceOutputs)
    readonly property var plasma: Logic.floatingWorkspaceList(settings.forWindow)
    readonly property var names: kcm.names
    // Connected monitors, by name and model ("DP-1 — the monitor's model"). Qt.application's screens
    // is QtQuick's, which qmllint doesn't know.
    // qmllint disable missing-property
    readonly property var screens: Qt.application.screens.map(s => ({
                name: s.name,
                text: s.model ? i18nc("output name — model", "%1 — %2", s.name, s.model) : s.name
            }))
    // qmllint enable missing-property

    // The page sets the first two monitors of a workspace's list; a longer list from kwinrc
    // keeps its tail.
    function outputAt(n, i) {
        return ((lists[n] || "").split(" ").filter(s => s))[i] || "";
    }
    function setOutput(n, i, name) {
        const map = Logic.parseOutputLists(settings.workspaceOutputs);
        const list = (map[n] || "").split(" ").filter(s => s);
        if ((list[i] || "") === name)
            return;
        // "Any monitor" in the first slot is no assignment at all, its fallbacks with it; in a
        // fallback slot, that fallback gone (slot 0 promoted the fallback).
        if (name)
            list[i] = name;
        else if (i === 0)
            list.length = 0;
        else
            list.splice(i, 1);
        map[n] = list.filter(s => s).join(" ");
        settings.workspaceOutputs = Logic.formatOutputs(map);
    }
    function setPlasma(n, on) {
        settings.forWindow = Logic.setWorkspaceFloating(settings.forWindow, n, on);
    }
    // A monitor box: any, the connected ones, and one set but not connected now.
    component MonitorBox: QQC2.ComboBox {
        property int num
        property int slot
        property string first: ""
        property bool applies: true
        readonly property string output: page.outputAt(num, slot)
        // The column headings above say which box is which, so the items are plain names.
        model: [
            {
                name: "",
                text: slot ? i18nc("@item:inlistbox no second screen", "None") : i18nc("@item:inlistbox", "Any screen")
            }
        ].concat(page.screens.filter(s => s.name !== first)).concat(output && !page.screens.some(s => s.name === output) ? [
            {
                name: output,
                text: i18nc("@item:inlistbox output name", "%1 (not connected)", output)
            }
        ] : [])
        textRole: "text"
        valueRole: "name"
        Layout.preferredWidth: page.screenWidth
        // Re-synced rather than bound: a choice breaks a binding, and Reset and Defaults
        // must still show (as main.qml's ChoiceBox).
        function sync() {
            currentIndex = Math.max(0, indexOfValue(output));
        }
        readonly property string stored: output
        onStoredChanged: sync()
        onModelChanged: sync()
        Component.onCompleted: sync()
        onActivated: page.setOutput(num, slot, currentValue)
        Accessible.name: slot ? i18nc("@label:listbox", "Workspace %1 second screen, used when the first is not connected", num) : i18nc("@label:listbox", "Workspace %1 screen", num)
        KCM.SettingStateBinding {
            configObject: page.settings
            settingName: "workspaceOutputs"
            extraEnabledConditions: parent.applies
        }
    }

    readonly property real workspacesColumn: Math.max(workspaceLayoutBox.implicitWidth, orientationBox.implicitWidth)
    readonly property real screenWidth: Kirigami.Units.gridUnit * 10
    readonly property real newWidth: Kirigami.Units.gridUnit * 7
    readonly property real nameWidth: Kirigami.Units.gridUnit * 8

    // Two forms: the settings above, the workspaces' table below. One form would take the long
    // labels above for the table's label column too, and drop the whole tab to labels over their
    // controls at half a screen; each fits side by side alone.
    ColumnLayout {
        spacing: 0
        Kirigami.FormLayout {
            Layout.fillWidth: true
            RowLayout {
                Kirigami.FormData.label: i18nc("@label:listbox", "New workspaces:")
                Kirigami.FormData.buddyFor: workspaceLayoutBox
                spacing: Kirigami.Units.smallSpacing
                ChoiceBox {
                    id: workspaceLayoutBox
                    columnWidth: page.workspacesColumn
                    settingName: "workspaceLayout"
                    model: [
                        {
                            text: i18nc("@item:inlistbox", "Split"),
                            value: "default"
                        },
                        {
                            text: i18nc("@item:inlistbox", "Tabbed"),
                            value: "tabbed"
                        },
                        {
                            text: i18nc("@item:inlistbox", "Stacked"),
                            value: "stacking"
                        },
                    ]
                }
                Help {
                    topic: i18nc("@item help topic", "new workspaces")
                    toolTipText: i18nc("@info:tooltip", "How the windows of each new workspace are arranged: split, or one group shown as tabs or as stacked rows. A layout key changes it later. i3: workspace_layout")
                }
            }
            RowLayout {
                Kirigami.FormData.label: i18nc("@label:listbox", "Split direction:")
                Kirigami.FormData.buddyFor: orientationBox
                spacing: Kirigami.Units.smallSpacing
                ChoiceBox {
                    id: orientationBox
                    columnWidth: page.workspacesColumn
                    settingName: "defaultOrientation"
                    model: [
                        {
                            text: i18nc("@item:inlistbox", "By screen shape"),
                            value: "auto"
                        },
                        {
                            text: i18nc("@item:inlistbox", "Side by side"),
                            value: "horizontal"
                        },
                        {
                            text: i18nc("@item:inlistbox", "Top to bottom"),
                            value: "vertical"
                        },
                    ]
                }
                Help {
                    topic: i18nc("@item help topic", "the split direction")
                    toolTipText: i18nc("@info:tooltip", "Which way a new workspace starts to split. By screen shape: top to bottom on a screen taller than wide, side by side otherwise. i3: default_orientation")
                }
            }
            RowLayout {
                Kirigami.FormData.label: i18nc("@label", "Split by window shape:")
                Kirigami.FormData.buddyFor: autoSplitBox
                spacing: Kirigami.Units.smallSpacing
                Tick {
                    id: autoSplitBox
                    name: i18nc("@option:check", "Split by the focused window's shape")
                    checked: page.settings.autoSplit
                    onToggled: page.settings.autoSplit = checked
                    KCM.SettingStateBinding {
                        configObject: page.settings
                        settingName: "autoSplit"
                    }
                }
                Help {
                    topic: i18nc("@item help topic", "splitting by window shape")
                    toolTipText: i18nc("@info:tooltip", "Once two windows share a split, a new window opens below the focused one if that is taller than wide, and beside it otherwise. A split key pressed first decides instead; in a tabbed or stacked group it opens as a tab or row. Off, it follows the split it opens in, as in i3.")
                }
            }
            RowLayout {
                Kirigami.FormData.label: i18nc("@label", "Workspace back and forth:")
                Kirigami.FormData.buddyFor: backAndForthBox
                spacing: Kirigami.Units.smallSpacing
                Tick {
                    id: backAndForthBox
                    name: i18nc("@option:check", "Repeat a workspace key to go back and forth")
                    checked: page.settings.workspaceAutoBackAndForth
                    onToggled: page.settings.workspaceAutoBackAndForth = checked
                    KCM.SettingStateBinding {
                        configObject: page.settings
                        settingName: "workspaceAutoBackAndForth"
                    }
                }
                Help {
                    topic: i18nc("@item help topic", "back and forth")
                    toolTipText: i18nc("@info:tooltip", "Pressing the key of the current workspace goes to the previous one. i3: workspace_auto_back_and_forth")
                }
            }

            RowLayout {
                Kirigami.FormData.label: i18nc("@label", "Screens switch workspaces separately:")
                Kirigami.FormData.buddyFor: perOutputBox
                spacing: Kirigami.Units.smallSpacing
                PlasmaTick {
                    id: perOutputBox
                    row: "perOutput"
                    recommended: true
                }
            }
        }

        // Its help is the table's alone, so it sits by the table's heading, not atop the tab.
        SectionHeading {
            text: i18nc("@title:group", "Each workspace")
            help: i18nc("@info:tooltip", "A workspace given a screen opens there, or on its second screen while the first isn't connected. Others open on the screen that has the focus when they are first shown. On a floating workspace new windows float (a rule in Window Rules). Meta+Shift+Space tiles a floating window or floats a tiling one. A screen that isn't connected is kept for when it returns. A name shows as typed, in place of the number, in the widget, the pager and the Overview; naming a workspace not used yet makes its virtual desktop. i3: workspace N output")
        }
        Kirigami.FormLayout {
            Layout.fillWidth: true
            // The columns' headings, over the boxes.
            RowLayout {
                spacing: Kirigami.Units.smallSpacing
                Kirigami.Heading {
                    level: 5
                    text: i18nc("@title:column a workspace's screen", "Screen")
                    Layout.preferredWidth: page.screenWidth
                }
                Kirigami.Heading {
                    level: 5
                    text: i18nc("@title:column the screen used when the first isn't connected", "Else")
                    Layout.preferredWidth: page.screenWidth
                }
                Kirigami.Heading {
                    level: 5
                    text: i18nc("@title:column how a workspace's new windows open", "New windows")
                    Layout.preferredWidth: page.newWidth
                }
                Kirigami.Heading {
                    level: 5
                    text: i18nc("@title:column a workspace's name", "Name")
                    Layout.preferredWidth: page.nameWidth
                }
            }
            Repeater {
                model: 10
                RowLayout {
                    id: row
                    required property int index
                    readonly property int num: index + 1
                    readonly property string output: page.outputAt(num, 0)
                    Kirigami.FormData.label: i18nc("@label", "Workspace %1:", num)
                    spacing: Kirigami.Units.smallSpacing

                    MonitorBox {
                        num: row.num
                        slot: 0
                    }
                    // The second box is there on every row (the rows share one shape), greyed with no first.
                    MonitorBox {
                        num: row.num
                        slot: 1
                        first: page.outputAt(row.num, 0)
                        applies: page.outputAt(row.num, 0) !== ""
                    }
                    QQC2.ComboBox {
                        model: [
                            {
                                value: false,
                                text: i18nc("@item:inlistbox a workspace's new windows", "Tile")
                            },
                            {
                                value: true,
                                text: i18nc("@item:inlistbox a workspace's new windows", "Float")
                            }
                        ]
                        Layout.preferredWidth: page.newWidth
                        textRole: "text"
                        valueRole: "value"
                        readonly property bool stored: page.plasma.indexOf(row.num) >= 0
                        function sync() {
                            currentIndex = stored ? 1 : 0;
                        }
                        onStoredChanged: sync()
                        Component.onCompleted: sync()
                        onActivated: page.setPlasma(row.num, currentValue)
                        Accessible.name: i18nc("@label:listbox", "Workspace %1 new windows", row.num)
                        KCM.SettingStateBinding {
                            configObject: page.settings
                            settingName: "forWindow"
                        }
                    }
                    // KWin's desktop name, not a kwin-i3 setting: Apply and Reset take it,
                    // Defaults leaves it. Re-synced rather than bound, as the boxes: typing
                    // breaks a binding, and Reset must still show.
                    QQC2.TextField {
                        Layout.preferredWidth: page.nameWidth
                        maximumLength: page.names.maxLength
                        readonly property string stored: page.names.names[row.index] || ""
                        function sync() {
                            if (text !== stored)
                                text = stored;
                        }
                        onStoredChanged: sync()
                        Component.onCompleted: sync()
                        // Reset reloads the names: a field whose name didn't change (only spaces
                        // typed) shows it again too.
                        Connections {
                            target: page.names
                            function onChanged() {
                                parent.sync();
                            }
                        }
                        onTextEdited: page.names.setName(row.num, text)
                        Accessible.name: i18nc("@label:textbox", "Workspace %1 name", row.num)
                    }
                }
            }
        }
    }
}
