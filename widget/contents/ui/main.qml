// kwin-i3 Workspaces: every workspace in use on one panel, each
// at its own monitor's shape with its windows, the visible ones marked; a click is kwin-i3's Meta+N.
// Everything comes from Plasma's task manager, which follows per-monitor desktops; the logic is
// in workspaces.js.
import QtQuick
import QtQuick.Layouts
import QtQuick.Window
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore
import org.kde.plasma.extras as PlasmaExtras
import org.kde.plasma.components as PlasmaComponents3
import org.kde.kirigami as Kirigami
import org.kde.ksvg as KSvg
import org.kde.taskmanager as TaskManager
import org.kde.plasma.workspace.dbus as DBus
import "workspaces.js" as Logic

PlasmoidItem {
    id: root

    preferredRepresentation: fullRepresentation
    readonly property bool vertical: Plasmoid.formFactor === PlasmaCore.Types.Vertical
    readonly property bool onPanel: Plasmoid.formFactor === PlasmaCore.Types.Horizontal || vertical
    // The style chosen; one not offered (none, or an old "thumbnailNumbers") shows the thumbnails.
    readonly property string style: {
        const s = Plasmoid.configuration.style;
        return ["thumbnails", "text", "i3", "i3Theme", "dots"].indexOf(s) >= 0 ? s : "thumbnails";
    }
    // i3bar's button shape: in i3bar's colours ("i3") or the theme's ("i3Theme").
    readonly property bool i3Shape: style === "i3" || style === "i3Theme"
    readonly property bool showWindows: style === "thumbnails"
    // Off a panel the widget's thickness is its own height, which follows its content: the styles
    // with no shape of their own take a floor across, so the window can't shrink them away.
    readonly property real minAcross: onPanel ? 0 : style === "text" || style === "dots" || i3Shape ? Kirigami.Units.gridUnit * 1.5 : 0
    // Every label: Plasma's general font's family and weight, the panel's other text, sized by the
    // panel: ⅔ of its thickness, 16 px at most (12 pt, from the install's 24 px panel up, the look
    // closest to i3bar's): a taller panel pads round it, as i3bar's bar { height } round its font.
    // Off a panel, where nothing sets a thickness, the general font's own size, as the pager's. Or
    // the user's custom font (i3bar's bar { font }) at its own size. Set member by member where a
    // label adds its own (bold).
    readonly property bool custom: Plasmoid.configuration.customFont && Plasmoid.configuration.fontFamily !== "" && Plasmoid.configuration.fontSize > 0
    readonly property string labelFamily: custom ? Plasmoid.configuration.fontFamily : Kirigami.Theme.defaultFont.family
    readonly property int labelWeight: custom && Plasmoid.configuration.fontWeight > 0 ? Plasmoid.configuration.fontWeight : Kirigami.Theme.defaultFont.weight
    // The panel's thickness, as the grid's (row.thickness, out of scope here).
    readonly property real thickness: vertical ? width : height
    // Points to logical pixels as QFont converts them (pt / 72 × the logical DPI): a font set in
    // points reports pixelSize -1, Plasma's general font included.
    function pointsToPx(pt) {
        return pt * Screen.logicalPixelDensity * 25.4 / 72;
    }
    readonly property real basePx: custom ? pointsToPx(Plasmoid.configuration.fontSize) : onPanel ? Math.max(8, Math.min(16, Math.round(thickness * 2 / 3))) : pointsToPx(Kirigami.Theme.defaultFont.pointSize)
    // On a vertical panel the widest label must fit across its button: one size for all, so no
    // label is smaller than another (the button's padding: i3bar's 4 px and 1 px border a side).
    readonly property real labelPx: {
        if (!vertical || widest.advanceWidth <= 0)
            return basePx;
        const room = thickness - (i3Shape ? 2 * 4 + 2 : 4);
        const fit = Math.min(basePx, Math.floor(basePx * room / widest.advanceWidth));
        return custom ? Math.min(basePx, Math.max(1, fit)) : Math.max(8, fit);
    }
    readonly property font labelFont: Qt.font({
        family: labelFamily,
        weight: labelWeight,
        pixelSize: labelPx
    })
    TextMetrics {
        id: widest
        font: Qt.font({
            family: root.labelFamily,
            weight: root.labelWeight,
            pixelSize: root.basePx
        })
        text: root.spaces.map(s => Logic.label(s.num, s.name, i18nd("kwin", "Desktop %1", s.num))).reduce((a, b) => b.length > a.length ? b : a, "")
    }
    FontMetrics {
        id: i3Font
        font: root.labelFont
    }
    property var spaces: []
    property string spacesJson: ""
    property int pending: 0                 // the workspace a scroll last asked for, until the next gather
    property real wheelRest: 0              // angleDelta not yet a whole step (a touchpad's small ones)

    TaskManager.VirtualDesktopInfo {
        id: desktops
    }
    TaskManager.TasksModel {
        id: tasks
        groupMode: TaskManager.TasksModel.GroupDisabled
        filterByVirtualDesktop: false
        filterByScreen: false
        filterByActivity: false
        filterNotMinimized: false
    }

    function role(row, r) {
        return tasks.data(tasks.index(row, 0), r);
    }
    function gather() {
        const R = TaskManager.AbstractTasksModel;
        const screens = Qt.application.screens.map(s => ({
                    name: s.name,
                    x: s.virtualX,
                    y: s.virtualY,
                    width: s.width,
                    height: s.height
                }));
        const shown = {};
        screens.forEach(s => {
            const d = desktops.currentDesktopByScreenName(s.name);
            if (d !== undefined && d !== null)
                shown[s.name] = d;
        });
        const windows = [];
        for (let i = 0; i < tasks.count; i++) {
            if (!role(i, R.IsWindow))
                continue;
            // A hidden scratchpad window: minimized, on all desktops (kwin-i3's mark).
            if (role(i, R.IsMinimized) && role(i, R.IsOnAllVirtualDesktops))
                continue;
            const g = role(i, R.Geometry);
            if (!g || g.width === undefined)
                continue;          // a window not placed yet
            windows.push({
                desktops: (role(i, R.VirtualDesktops) || []).map(String),
                onAll: !!role(i, R.IsOnAllVirtualDesktops),
                x: g.x,
                y: g.y,
                width: g.width,
                height: g.height,
                active: !!role(i, R.IsActive),
                minimized: !!role(i, R.IsMinimized),
                stacking: role(i, R.StackingOrder)
            });
        }
        const ids = desktops.desktopIds.map(String);
        Object.keys(shown).forEach(k => shown[k] = String(shown[k]));
        const next = Logic.workspaces({
            desktops: ids,
            names: desktops.desktopNames,
            screens: screens,
            shown: shown,
            windows: windows
        });
        // Only a real change rebuilds the thumbnails (a title or icon change would recreate every
        // delegate, and a click landing mid-rebuild would be lost).
        const json = JSON.stringify(next);
        if (json === root.spacesJson)
            return;
        root.spacesJson = json;
        root.spaces = next;
        root.pending = 0;
        // For tests/live/67-workspace-widget.sh (QT_LOGGING_RULES="qml.debug=true"); silent otherwise.
        console.debug("kwin-i3 workspaces: " + JSON.stringify(next.map(s => [s.num, s.screen, s.width, s.height, s.windows.length, s.shown, s.focused])));
    }
    Timer {
        id: refresh
        interval: 30
        onTriggered: root.gather()
    }
    Connections {
        target: desktops
        function onDesktopIdsChanged() {
            refresh.restart();
        }
        function onCurrentDesktopChanged() {
            refresh.restart();
        }
        function onCurrentDesktopForScreenChanged() {
            refresh.restart();
        }
        function onDesktopNamesChanged() {
            refresh.restart();
        }
    }
    Connections {
        target: tasks
        function onDataChanged() {
            refresh.restart();
        }
        function onRowsInserted() {
            refresh.restart();
        }
        function onRowsRemoved() {
            refresh.restart();
        }
        function onModelReset() {
            refresh.restart();
        }
    }
    Connections {
        target: Qt.application
        function onScreensChanged() {
            refresh.restart();
        }
    }
    Component.onCompleted: gather()

    // A workspace's name is its desktop's, KWin's (docs/plan.md decision 9): set over D-Bus, read
    // back through desktopNamesChanged. An empty name gives back KWin's default ("Desktop N"), so
    // the desktop is unnamed again.
    function rename(id, num, name) {
        const n = name.trim();
        const reply = DBus.SessionBus.asyncCall({
            "service": "org.kde.KWin",
            "path": "/VirtualDesktopManager",
            "iface": "org.kde.KWin.VirtualDesktopManager",
            "member": "setDesktopName",
            "arguments": [new DBus.string(id), new DBus.string(n || i18nd("kwin", "Desktop %1", num))],
            "signature": "(ss)"
        });
        reply.finished.connect(() => {
            if (reply.isError)
                console.warn("kwin-i3 workspaces: " + reply.error.message);
        });
    }

    // A workspace's own menu on a right-click, as the task manager's on a task (plasma-desktop
    // applets/taskmanager/qml/ContextMenu.qml): Rename, then the widget's and the panel's own
    // entries, since this menu takes the place of Plasma's on a button.
    // The workspace the menu is open for, as values: the buttons are rebuilt whenever a window's
    // state changes (giving the rename field the focus is one), so a button can't be held.
    property var menuFor: null              // { num, id, name, button }
    PlasmaExtras.Menu {
        id: menu
        placement: {
            if (Plasmoid.location === PlasmaCore.Types.LeftEdge)
                return PlasmaExtras.Menu.RightPosedTopAlignedPopup;
            if (Plasmoid.location === PlasmaCore.Types.TopEdge)
                return PlasmaExtras.Menu.BottomPosedLeftAlignedPopup;
            if (Plasmoid.location === PlasmaCore.Types.RightEdge)
                return PlasmaExtras.Menu.LeftPosedTopAlignedPopup;
            return PlasmaExtras.Menu.TopPosedLeftAlignedPopup;
        }
        PlasmaExtras.MenuItem {
            text: root.menuFor ? i18n("Rename Workspace %1…", root.menuFor.num) : ""
            icon: "edit-rename"
            // A turn later: Qt hides the menu before it runs the item, so by then the menu is
            // gone and can't take the focus back from the field.
            onClicked: {
                const target = root.menuFor;
                Qt.callLater(() => renamePopup.openFor(target));
            }
        }
        PlasmaExtras.MenuItem {
            separator: true
        }
        PlasmaExtras.MenuItem {
            property PlasmaCore.Action configureAction: null
            enabled: configureAction && configureAction.enabled
            visible: configureAction && configureAction.visible
            text: configureAction ? configureAction.text : ""
            icon: configureAction ? configureAction.icon : ""
            onClicked: configureAction.trigger()
            Component.onCompleted: configureAction = Plasmoid.internalAction("configure")
        }
        PlasmaExtras.MenuItem {
            property PlasmaCore.Action editModeAction: null
            enabled: editModeAction && editModeAction.enabled
            visible: editModeAction && editModeAction.visible
            text: editModeAction ? editModeAction.text : ""
            icon: editModeAction ? editModeAction.icon : ""
            onClicked: editModeAction.trigger()
            Component.onCompleted: editModeAction = Plasmoid.containment ? Plasmoid.containment.internalAction("configure") : null
        }
    }
    function openMenu(button) {
        root.menuFor = {
            num: button.modelData.num,
            id: button.modelData.id,
            name: button.isNamed ? button.modelData.name : "",
            button: button
        };
        menu.visualParent = button;
        menu.openRelative();
    }

    // The rename field, by the button, as the task manager's group popup sits by its task
    // (GroupDialog.qml): Enter applies, Escape or clicking away leaves the name as it was.
    PlasmaCore.PopupPlasmaWindow {
        id: renamePopup
        property var target: null           // as root.menuFor
        removeBorderStrategy: Plasmoid.location === PlasmaCore.Types.Floating ? PlasmaCore.AppletPopup.AtScreenEdges : PlasmaCore.AppletPopup.AtScreenEdges | PlasmaCore.AppletPopup.AtPanelEdges
        popupDirection: Plasmoid.location === PlasmaCore.Types.TopEdge ? Qt.BottomEdge : Plasmoid.location === PlasmaCore.Types.LeftEdge ? Qt.RightEdge : Plasmoid.location === PlasmaCore.Types.RightEdge ? Qt.LeftEdge : Qt.TopEdge
        width: field.implicitWidth + leftPadding + rightPadding
        height: field.implicitHeight + topPadding + bottomPadding
        function openFor(t) {
            target = t;
            visualParent = t.button;
            field.text = t.name;
            visible = true;
            field.selectAll();
            field.forceActiveFocus();
        }
        // Clicking away closes it, after a moment, as the task manager's group popup does
        // (GroupDialog.qml): the focus can flicker as the popup maps.
        Timer {
            id: closeOnTimer
            interval: 100
            onTriggered: {
                if (!renamePopup.active)
                    renamePopup.visible = false;
            }
        }
        onActiveChanged: {
            if (!active)
                closeOnTimer.restart();
        }
        mainItem: PlasmaComponents3.TextField {
            id: field
            implicitWidth: Kirigami.Units.gridUnit * 12
            maximumLength: 32
            placeholderText: renamePopup.target ? i18n("Workspace %1's name", renamePopup.target.num) : ""
            Accessible.name: placeholderText
            onAccepted: {
                const t = renamePopup.target;
                if (t)
                    root.rename(t.id, t.num, text);
                renamePopup.visible = false;
            }
            Keys.onEscapePressed: renamePopup.visible = false
        }
    }

    // kwin-i3's "Workspace N" (Meta+N), so the widget and the key do the same.
    function show(num) {
        console.debug("kwin-i3 workspaces: show " + num);
        const reply = DBus.SessionBus.asyncCall({
            "service": "org.kde.kglobalaccel",
            "path": "/component/kwin",
            "iface": "org.kde.kglobalaccel.Component",
            "member": "invokeShortcut",
            "arguments": [new DBus.string("kwin-i3 Workspace " + num)],
            "signature": "(s)"
        });
        reply.finished.connect(() => {
            if (reply.isError)
                console.warn("kwin-i3 workspaces: " + reply.error.message);
        });
    }

    fullRepresentation: GridLayout {
        id: row
        // i3bar's 1 px between buttons (xcb.c ws_spacing_px) in the i3 style.
        columnSpacing: root.i3Shape ? 1 : Kirigami.Units.smallSpacing
        rowSpacing: root.i3Shape ? 1 : Kirigami.Units.smallSpacing
        flow: root.vertical ? GridLayout.TopToBottom : GridLayout.LeftToRight
        rows: root.vertical ? -1 : 1
        columns: root.vertical ? 1 : -1
        Layout.minimumWidth: root.vertical ? -1 : implicitWidth
        Layout.minimumHeight: root.vertical ? implicitHeight : root.minAcross > 0 ? root.minAcross : -1

        // The thumbnail's short side: the panel's thickness.
        readonly property real thickness: root.vertical ? root.width : root.height
        readonly property real lead: Logic.lead(root.onPanel, root.vertical, taskFrame.margins)

        // The task manager's own frame, read for its margins as the task manager reads it.
        KSvg.FrameSvgItem {
            id: taskFrame
            visible: false
            imagePath: "widgets/tasks"
            prefix: [({
                        [PlasmaCore.Types.LeftEdge]: "west",
                        [PlasmaCore.Types.TopEdge]: "north",
                        [PlasmaCore.Types.RightEdge]: "east"
                    }[Plasmoid.location] || "south") + "-normal", "normal"]
        }
        // For tests/live/67-workspace-widget.sh, as the workspaces line below.
        readonly property string frameReport: [taskFrame.margins.left, taskFrame.margins.right, taskFrame.margins.top, taskFrame.margins.bottom, lead].join(" ")
        onFrameReportChanged: console.debug("kwin-i3 workspaces frame: " + frameReport)
        // The gap before the first workspace (Logic.lead); the grid's spacing after it makes up the
        // rest. The panel mirrors it to the right in a right-to-left language.
        Item {
            visible: row.lead > row.columnSpacing
            Layout.preferredWidth: root.vertical ? 0 : row.lead - row.columnSpacing
            Layout.preferredHeight: root.vertical ? row.lead - row.rowSpacing : 0
        }

        // One workspace per wheel notch (120), a touchpad's small deltas added up; steps taken
        // before kwin-i3's answer reaches the widget go on from the one last asked for.
        WheelHandler {
            onWheel: event => {
                const d = event.angleDelta.y !== 0 ? event.angleDelta.y : event.angleDelta.x;
                root.wheelRest += d;
                while (Math.abs(root.wheelRest) >= 120) {
                    const dir = root.wheelRest < 0 ? 1 : -1;
                    root.wheelRest += dir * 120;
                    const n = Logic.step(root.spaces, dir, root.pending);
                    if (n !== null) {
                        root.pending = n;
                        root.show(n);
                    }
                }
            }
        }

        Repeater {
            model: root.spaces
            // The tooltip area is the button and the mouse area its child, as the pager nests them, so
            // the tooltip doesn't take the hover.
            delegate: PlasmaCore.ToolTipArea {
                id: space
                required property var modelData
                readonly property bool focused: modelData.focused
                readonly property bool shown: modelData.shown && !modelData.focused
                readonly property bool hovered: area.containsMouse
                // KWin's own default name for an unnamed desktop, in KWin's translation domain
                // (virtualdesktops.cpp: i18n("Desktop %1")), so "Desktop 2" is no name of its own.
                readonly property string defaultName: i18nd("kwin", "Desktop %1", modelData.num)
                readonly property bool isNamed: Logic.named(modelData.num, modelData.name, defaultName)
                readonly property string label: Logic.label(modelData.num, modelData.name, defaultName)
                readonly property string fullName: isNamed ? i18n("Workspace %1: %2", modelData.num, modelData.name) : i18n("Workspace %1", modelData.num)
                readonly property real aspect: root.showWindows ? modelData.width / modelData.height : 1
                // Along the panel and across it, by style.
                readonly property real along: {
                    switch (root.style) {
                    case "i3":
                    case "i3Theme":
                        // i3bar: the label + 4 px padding + a 1 px border each side
                        // (predict_button_width); stacked on a vertical panel, which i3bar has not.
                        // The label's advance, pango's logical width as i3 measures it (libi3
                        // font.c:142), not its ink: a "1" as wide as a "2" in a font whose digits are.
                        return root.vertical ? i3Font.height + 2 * 3 + 2 : Math.ceil(i3Label.advanceWidth) + 2 * 4 + 2;
                    case "dots":
                        return Math.max(Kirigami.Units.gridUnit, row.thickness * 0.6);
                    case "text":
                        // A named workspace's button widens to fit its name.
                        return root.vertical ? row.thickness : Math.max(row.thickness, isNamed ? metrics.width + row.thickness * 0.4 : 0);
                    default:
                        return root.vertical ? row.thickness / aspect : row.thickness * aspect;
                    }
                }
                // i3bar's button is the bar's height less 1 px each side (draw_button).
                readonly property real across: Math.max(root.i3Shape ? row.thickness - 2 : row.thickness, root.minAcross)
                Layout.preferredWidth: root.vertical ? across : along
                Layout.preferredHeight: root.vertical ? along : across
                Layout.alignment: Qt.AlignCenter

                mainText: fullName
                subText: modelData.focused ? i18n("Visible, with the focus") : modelData.shown ? i18n("Visible on its output") : ""

                TextMetrics {
                    id: metrics
                    font: root.labelFont
                    text: space.label
                }
                TextMetrics {
                    id: i3Label
                    font: root.labelFont
                    text: space.label
                }

                // Thumbnails and Text: the focused and visible ones tinted in the highlight colour,
                // windows outlined, the active one's in the highlight colour.
                Rectangle {
                    anchors.fill: parent
                    visible: root.style === "thumbnails" || root.style === "text"
                    radius: 2
                    color: space.modelData.focused ? Qt.alpha(Kirigami.Theme.highlightColor, 0.55) : space.modelData.shown ? Qt.alpha(Kirigami.Theme.highlightColor, 0.25) : Qt.alpha(Kirigami.Theme.textColor, 0.08)
                    border.width: 1
                    border.color: space.modelData.shown ? Kirigami.Theme.highlightColor : Qt.alpha(Kirigami.Theme.textColor, 0.3)

                    Repeater {
                        model: root.showWindows ? space.modelData.windows : []
                        delegate: Rectangle {
                            required property var modelData
                            x: modelData.x * space.width
                            y: modelData.y * space.height
                            width: Math.max(1, modelData.width * space.width)
                            height: Math.max(1, modelData.height * space.height)
                            color: Qt.alpha(Kirigami.Theme.backgroundColor, 0.6)
                            border.width: 1
                            border.color: modelData.active ? Kirigami.Theme.highlightColor : Qt.alpha(Kirigami.Theme.textColor, 0.6)
                        }
                    }
                    Text {
                        anchors.fill: parent
                        anchors.margins: 2
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                        text: space.label
                        color: Kirigami.Theme.textColor
                        // Bold marks the focused thumbnail; Text stays quiet, its tint enough.
                        font.family: root.labelFamily
                        font.weight: root.style === "thumbnails" && space.focused ? Font.Bold : root.labelWeight
                        font.pixelSize: root.labelPx
                        // A name shrinks to fit a small thumbnail's width; never for its line box's
                        // height, which is a third taller than the font, so every style's label is one
                        // size (labelPx). A vertical panel's short tiles fit both ways.
                        fontSizeMode: root.vertical ? Text.Fit : Text.HorizontalFit
                        minimumPixelSize: 8
                        elide: Text.ElideRight
                    }
                }

                // i3: i3bar's button in i3bar's default colours (i3bar/src/xcb.c, the colours'
                // defaults), the one style that doesn't follow the theme; i3Theme: the same button in
                // the thumbnails' and Text's tints, the label dimmed where i3's is grey.
                Rectangle {
                    readonly property bool own: root.style === "i3"
                    anchors.fill: parent
                    visible: root.i3Shape
                    color: own ? (space.focused ? "#285577" : space.shown ? "#333333" : "#222222") : space.focused ? Qt.alpha(Kirigami.Theme.highlightColor, 0.55) : space.shown ? Qt.alpha(Kirigami.Theme.highlightColor, 0.25) : Qt.alpha(Kirigami.Theme.textColor, 0.08)
                    border.width: 1
                    border.color: own ? (space.focused ? "#4c7899" : "#333333") : space.focused || space.shown ? Kirigami.Theme.highlightColor : Qt.alpha(Kirigami.Theme.textColor, 0.3)
                    Text {
                        anchors.fill: parent
                        anchors.leftMargin: 1 + 4
                        anchors.rightMargin: 1 + 4
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                        text: space.label
                        color: parent.own ? (space.focused || space.shown ? "#FFFFFF" : "#888888") : space.focused || space.shown ? Kirigami.Theme.textColor : Qt.alpha(Kirigami.Theme.textColor, 0.6)
                        font.family: root.labelFamily
                        font.weight: root.labelWeight
                        font.pixelSize: root.labelPx
                        // Never shrunk on a horizontal panel: its button's width is this size's.
                        fontSizeMode: root.vertical ? Text.Fit : Text.FixedSize
                        minimumPixelSize: 8
                        elide: Text.ElideRight
                    }
                }

                // Dots: focused filled, visible a ring with a centre, in use a ring.
                Rectangle {
                    readonly property real d: Kirigami.Units.gridUnit * 0.5
                    visible: root.style === "dots"
                    anchors.centerIn: parent
                    width: d
                    height: d
                    radius: d / 2
                    color: space.focused ? Kirigami.Theme.highlightColor : "transparent"
                    border.width: space.focused ? 0 : 1.5
                    border.color: space.shown ? Kirigami.Theme.highlightColor : Qt.alpha(Kirigami.Theme.textColor, space.hovered ? 1 : 0.6)
                    Rectangle {
                        visible: space.shown
                        anchors.centerIn: parent
                        width: parent.d / 3
                        height: parent.d / 3
                        radius: parent.d / 6
                        color: Kirigami.Theme.highlightColor
                    }
                }

                MouseArea {
                    id: area
                    anchors.fill: parent
                    z: 10
                    hoverEnabled: true
                    acceptedButtons: Qt.LeftButton | Qt.RightButton
                    // The menu opens on the press, as the task manager's (Task.qml): a popup asks
                    // for the pointer while the button is held.
                    onPressed: mouse => {
                        if (mouse.button === Qt.RightButton)
                            root.openMenu(space);
                    }
                    onClicked: mouse => {
                        if (mouse.button === Qt.LeftButton)
                            root.show(space.modelData.num);
                    }
                    Accessible.role: Accessible.Button
                    Accessible.name: space.fullName
                    Accessible.onPressAction: root.show(space.modelData.num)
                }
            }
        }
    }
}
