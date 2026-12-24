// The Window Rules tab: new windows over a fullscreen one (popupDuringFullscreen), the floating
// sizes and Plasma's window animations; then i3's for_window and assign, one rule a line: its
// application's name, or its title or role, and buttons to edit and remove it. What a rule does and
// matches is entered in a dialog. The rules added, then the ones kwin-i3 ships, folded; a group is
// how a rule is shown, never where it stands in kwinrc. Add Rule… chooses an application: an open
// window's (kcm.listWindows, or KWin's queryWindowInfo by a click) or an installed one's; or starts
// a rule as i3's text, which is also how a rule the fields can't hold is edited. settings.js reads
// and writes the two strings (parseRules, formatRules).
pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kirigami.delegates as KD
import org.kde.kcmutils as KCM
import "settings.js" as Logic

KCM.SimpleKCM {
    id: page
    title: i18nc("@title", "Window Rules")

    readonly property var settings: kcm.settings
    // Normalised as the page writes rules (formatRule), so the "default" mark doesn't depend on
    // the order of the criteria in the shipped text.
    // Earlier shipped defaults (before an application was given by names only), still marked
    // default in a kwinrc saved with them (they show as text).
    readonly property var oldDefaults: ['[class="^(org\\.kde\\.)?kruler$"] floating enable', '[class="^(org\\.kde\\.)?plasmashell$" window_type="normal"] floating enable']
    readonly property var defaults: Logic.splitRules(kcm.defaultValue("forWindow")).map(t => Logic.formatRule(Logic.parseRule(t, false))).concat(oldDefaults)
    // The rows, read from the settings whenever they change from outside (Reset, Defaults), and
    // written back as one string each on every edit. `editing` stops the read-back mid-edit.
    property var rows: []
    property bool editing: false
    property bool picking: false

    function read() {
        if (editing)
            return;
        // A rule's group is set here, so an edited one doesn't jump to the other.
        rows = Logic.parseRules(settings.forWindow, settings.assign, apps).map(r => Object.assign(r, {
                builtin: defaults.indexOf(Logic.formatRule(r)) >= 0
            }));
    }
    function write() {
        editing = true;
        const out = Logic.formatRules(rows);
        if (settings.forWindow !== out.forWindow)
            settings.forWindow = out.forWindow;
        if (settings.assign !== out.assign)
            settings.assign = out.assign;
        editing = false;
    }
    function replace(i, row) {
        rows = rows.map((r, j) => j === i ? row : r);
        write();
    }
    function remove(i) {
        rows = rows.filter((r, j) => j !== i);
        write();
    }
    function add(row) {
        focusIndex = rows.length;
        rows = rows.concat([row]);
        write();
    }
    // A rule for an application, by its names; the float or tile rule it has already is edited
    // instead (not one narrowed by a title, role or type).
    function addFor(names) {
        const has = rows.findIndex(r => (r.kind === "float" || r.kind === "tile") && !r.title && !r.role && !r.type && (Logic.plainNames(r.cls) || []).some(n => names.indexOf(n) >= 0));
        if (has >= 0)
            editor.edit(has);
        else
            editor.create({
                cls: Logic.wholeClass(names)
            });
    }
    // The same, by an open window's class.
    function addClass(cls) {
        const app = Logic.appOfNames([cls], apps);
        addFor(app ? app.names : [cls]);
    }
    property bool builtinOpen: false
    Component.onCompleted: read()
    Connections {
        target: page.settings
        function onForWindowChanged() {
            page.read();
        }
        function onAssignChanged() {
            page.read();
        }
    }

    function report(type, text) {
        message.type = type;
        message.text = text;
        message.visible = true;
    }
    Connections {
        target: kcm
        function onWindowPicked(info) {
            if (page.picking && info.resourceClass)
                page.addClass(info.resourceClass);
            else if (page.picking)
                page.report(Kirigami.MessageType.Warning, i18nc("@info", "That window has no application name."));
            page.picking = false;
        }
        function onWindowPickFailed(error) {
            if (page.picking)
                page.report(Kirigami.MessageType.Information, error === "org.kde.KWin.Error.InvalidWindow" ? i18nc("@info", "No rule can reach that window.") : i18nc("@info", "No window picked."));
            page.picking = false;
        }
        function onWindowsListed(windows) {
            page.windows = windows;
            page.listed = true;
        }
        function onCurrentTabChanged() {
            if (kcm.currentTab === 3)
                kcm.listWindows();
        }
    }

    header: ColumnLayout {
        spacing: 0
        Kirigami.InlineMessage {
            id: message
            Layout.fillWidth: true
            position: Kirigami.InlineMessage.Position.Header
            showCloseButton: true
            visible: false
        }
        Kirigami.InlineMessage {
            Layout.fillWidth: true
            position: Kirigami.InlineMessage.Position.Header
            type: Kirigami.MessageType.Information
            visible: page.picking
            text: i18nc("@info", "Click a window. Escape cancels.")
        }
    }
    // The rules' help, by the first of their headings: it is the rules' alone, not the settings'.
    readonly property string rulesHelp: i18nc("@info:tooltip", "Rules decide which windows float or tile, and where they open. A rule matches a window's application by name (i3's class), its title and role by regular expressions, and its type, and runs when the window opens or changes its title. If a rule for an installed application does nothing, its windows go by another name: choose it from the open windows instead. Dialogs, transient and modal windows, utility windows, toolbars, splash screens, fixed-size windows and windows on all desktops float anyway; a rule can tile them. In the order kwinrc has them, the last matching rule decides for float or tile, the first for workspace or screen. Removing a rule leaves the windows already open as they are. A rule the fields can't hold (other criteria, a pattern for an application) is edited as text; Write as i3 Text, under Add Rule, starts one. i3: for_window, assign")

    // i3's floating_minimum_size and floating_maximum_size (docs/behaviour.md §3 R20):
    // "WxH"; 0x0 means i3's default (75x50; all monitors together), -1x-1 no limit.
    component SizeRow: RowLayout {
        id: sizeRow
        property string settingName
        property string what
        property bool maximum: false
        readonly property var size: /^\s*(-?\d+)\s*x\s*(-?\d+)\s*$/.exec(page.settings[settingName] || "")
        readonly property int w: size ? parseInt(size[1]) : 0
        readonly property int h: size ? parseInt(size[2]) : 0
        // The smallest size's default is i3's 75x50, stored as such (0x0 means the same to the
        // script); the largest's is 0x0, all screens together.
        readonly property int defW: maximum ? 0 : 75
        readonly property int defH: maximum ? 0 : 50
        property bool custom: false     // Custom chosen: its spin boxes stay, even at the default's size
        readonly property string mode: w < 0 || h < 0 ? "none" : custom ? "size" : (w === 0 && h === 0) || (w === defW && h === defH) ? "default" : "size"
        function write(nw, nh) {
            page.settings[settingName] = nw + "x" + nh;
        }
        spacing: Kirigami.Units.smallSpacing
        QQC2.ComboBox {
            textRole: "text"
            valueRole: "value"
            Layout.preferredWidth: Kirigami.Units.gridUnit * 12
            model: maximum ? [
                {
                    text: i18nc("@item:inlistbox a floating window's largest size", "All screens together"),
                    value: "default"
                },
                {
                    text: i18nc("@item:inlistbox", "No limit"),
                    value: "none"
                },
                {
                    text: i18nc("@item:inlistbox", "Custom"),
                    value: "size"
                },
            ] : [
                {
                    text: i18nc("@item:inlistbox a floating window's smallest size", "75 × 50 px"),
                    value: "default"
                },
                {
                    text: i18nc("@item:inlistbox", "No limit"),
                    value: "none"
                },
                {
                    text: i18nc("@item:inlistbox", "Custom"),
                    value: "size"
                },
            ]
            readonly property string stored: parent.mode
            function sync() {
                currentIndex = Math.max(0, indexOfValue(stored));
            }
            onStoredChanged: sync()
            Component.onCompleted: sync()
            // A custom size starts from the default's own: the largest from the screen's (never
            // 1x1, every floating window shrunk to a pixel), the smallest from 75x50 (never the
            // screen's, every floating window grown to fill it).
            onActivated: {
                const row = parent;
                row.custom = currentValue === "size";
                if (currentValue === "none")
                    row.write(-1, -1);
                else if (currentValue === "default")
                    row.write(row.defW, row.defH);
                else
                    row.write(row.w > 0 ? row.w : row.maximum ? Screen.width : 75, row.h > 0 ? row.h : row.maximum ? Screen.height : 50);
            }
            Accessible.name: i18nc("@label:listbox", "%1 floating window size", what)
            KCM.SettingStateBinding {
                configObject: page.settings
                settingName: sizeRow.settingName
            }
        }
        QQC2.SpinBox {
            visible: parent.mode === "size"
            from: 1
            to: 20000
            value: Math.max(1, parent.w)
            onValueModified: parent.write(value, Math.max(1, parent.h))
            textFromValue: v => i18ncp("@item:valuesuffix pixels", "%1 px", "%1 px", v)
            valueFromText: t => parseInt(t)
            Accessible.name: i18nc("@label:spinbox", "%1 floating window width", what)
            KCM.SettingStateBinding {
                configObject: page.settings
                settingName: sizeRow.settingName
            }
        }
        QQC2.Label {
            visible: parent.mode === "size"
            text: "×"
            Accessible.ignored: true
        }
        QQC2.SpinBox {
            visible: parent.mode === "size"
            from: 1
            to: 20000
            value: Math.max(1, parent.h)
            onValueModified: parent.write(Math.max(1, parent.w), value)
            textFromValue: v => i18ncp("@item:valuesuffix pixels", "%1 px", "%1 px", v)
            valueFromText: t => parseInt(t)
            Accessible.name: i18nc("@label:spinbox", "%1 floating window height", what)
            KCM.SettingStateBinding {
                configObject: page.settings
                settingName: sizeRow.settingName
            }
        }
    }

    // The installed applications (kcm.applications), the open windows (kcm.listWindows; listed:
    // they have come), and the rules of each group, by their place among all.
    property var windows: []
    property bool listed: false
    readonly property var apps: kcm.applications()
    readonly property var openClasses: windows.map(w => w.cls)
    readonly property var addedRows: rows.map((r, i) => i).filter(i => !rows[i].builtin)
    readonly property var builtinRows: rows.map((r, i) => i).filter(i => rows[i].builtin)

    // One rule on one line: what it is for, Edit and remove. Two states show beside its name: a text
    // rule the script can't run, and a name that misses some of its application's windows, with Fix.
    property int focusIndex: -1         // a rule just added: its Edit takes the focus
    component RuleItem: RowLayout {
        id: ruleRow
        property int index
        readonly property var rule: page.rows[index] || ({})
        // An application whose windows this rule may miss: only once the open windows are known.
        readonly property var older: rule.kind !== "raw" && !rule.builtin && page.listed ? Logic.olderRule(rule.cls, page.apps, page.openClasses) : null
        readonly property var app: older ? older.app : Logic.appOfNames(Logic.plainNames(rule.cls), page.apps)
        readonly property string shownName: Logic.ruleName(rule, app)
        spacing: Kirigami.Units.smallSpacing
        // Revealed once the page has laid it out (revealNew): at its creation the row has no
        // height yet and the page's content height is the old one.
        Component.onCompleted: if (index === page.focusIndex) {
            page.focusIndex = -1;
            page.revealing = ruleRow;
        }
        function takeFocus() {
            editButton.forceActiveFocus();
        }
        Kirigami.Icon {
            source: ruleRow.app ? ruleRow.app.icon : ruleRow.rule.cls ? "application-x-executable" : ruleRow.rule.kind === "raw" ? "document-edit" : "preferences-system-windows"
            implicitWidth: Kirigami.Units.iconSizes.smallMedium
            implicitHeight: Kirigami.Units.iconSizes.smallMedium
        }
        QQC2.Label {
            Layout.fillWidth: true
            text: ruleRow.shownName
            textFormat: Text.PlainText
            elide: Text.ElideRight
            // The whole rule, in i3's words.
            HoverHandler {
                id: nameHover
            }
            QQC2.ToolTip.text: Logic.formatRule(ruleRow.rule)
            QQC2.ToolTip.visible: nameHover.hovered
        }
        // A text rule the script can't read or run: said, not skipped silently.
        QQC2.Label {
            visible: !Logic.runnable(ruleRow.rule)
            text: i18nc("@info:status a rule written as text that can't be read", "not used: can't be read")
            color: Kirigami.Theme.neutralTextColor
        }
        // A rule from when the page took a launcher's name for its windows': its names completed.
        QQC2.Button {
            visible: ruleRow.older !== null
            text: i18nc("@action:button make a rule match all of an application's windows", "Fix")
            icon.name: "data-warning"
            onClicked: page.replace(ruleRow.index, Object.assign({}, ruleRow.rule, {
                cls: ruleRow.older.cls
            }))
            Accessible.name: i18nc("@action:button", "Fix rule %1: match every %2 window", ruleRow.index + 1, ruleRow.shownName)
            QQC2.ToolTip.text: i18nc("@info:tooltip %1 is an application", "This rule doesn't match every %1 window. Fix makes it.", ruleRow.shownName)
            QQC2.ToolTip.visible: hovered
        }
        QQC2.ToolButton {
            id: editButton
            text: i18nc("@action:button", "Edit…")
            icon.name: "document-edit"
            onClicked: editor.edit(ruleRow.index)
            Accessible.name: i18nc("@action:button", "Edit rule %1: %2", ruleRow.index + 1, ruleRow.shownName)
        }
        QQC2.ToolButton {
            icon.name: "edit-delete-remove"
            onClicked: page.remove(ruleRow.index)
            Accessible.name: i18nc("@action:button", "Remove rule %1: %2", ruleRow.index + 1, ruleRow.shownName)
            QQC2.ToolTip.text: i18nc("@info:tooltip", "Remove this rule")
            QQC2.ToolTip.visible: hovered
        }
    }

    // A rule just added, revealed and focused once the page's content has grown to hold it.
    property Item revealing: null
    function revealNew() {
        const r = revealing;
        if (!r)
            return;
        revealing = null;
        reveal(r);
        // A rule row's own function; qmllint types r as a plain Item.
        r.takeFocus(); // qmllint disable missing-property
    }
    Connections {
        target: page.flickable
        function onContentHeightChanged() {
            if (page.revealing)
                Qt.callLater(page.revealNew);
        }
    }
    // Scrolls the page so an item shows.
    function reveal(item) {
        const f = page.flickable;
        const y = item.mapToItem(f.contentItem, 0, 0).y;
        if (y < f.contentY || y + item.height > f.contentY + f.height)
            f.contentY = Math.max(0, Math.min(y - Kirigami.Units.gridUnit, f.contentHeight - f.height));
    }

    // A group of rules (indices, their places among all) in a framed list, a line between each, as Plasma's own
    // rule list; empty, it says so and offers Add Rule.
    component RuleList: Rectangle {
        id: group
        property var indices: []
        Layout.fillWidth: true
        implicitHeight: list.implicitHeight + Kirigami.Units.largeSpacing * 2
        Kirigami.Theme.colorSet: Kirigami.Theme.View
        Kirigami.Theme.inherit: false
        color: Kirigami.Theme.backgroundColor
        radius: Kirigami.Units.cornerRadius
        border.color: Kirigami.ColorUtils.linearInterpolation(Kirigami.Theme.backgroundColor, Kirigami.Theme.textColor, Kirigami.Theme.frameContrast)
        ColumnLayout {
            id: list
            x: Kirigami.Units.largeSpacing
            y: Kirigami.Units.largeSpacing
            width: parent.width - Kirigami.Units.largeSpacing * 2
            spacing: Kirigami.Units.largeSpacing
            Repeater {
                model: group.indices.length
                delegate: ColumnLayout {
                    id: cell
                    required property int index
                    Layout.fillWidth: true
                    spacing: Kirigami.Units.largeSpacing
                    Kirigami.Separator {
                        visible: cell.index > 0
                        Layout.fillWidth: true
                    }
                    RuleItem {
                        index: group.indices[cell.index] ?? -1
                        Layout.fillWidth: true
                    }
                }
            }
            Kirigami.PlaceholderMessage {
                visible: group.indices.length === 0
                Layout.fillWidth: true
                Layout.margins: Kirigami.Units.largeSpacing
                text: i18nc("@info:placeholder", "No added rules")
                explanation: i18nc("@info:placeholder", "Dialogs and the other windows that float by themselves float; the rest tile.")
                helpfulAction: Kirigami.Action {
                    text: i18nc("@action:button", "Add Rule…")
                    icon.name: "list-add"
                    onTriggered: chooser.open()
                }
            }
        }
    }

    // Adding stays in view however far the page scrolls, where Plasma's rule page keeps it.
    footer: QQC2.ToolBar {
        position: QQC2.ToolBar.Footer
        RowLayout {
            anchors.fill: parent
            spacing: Kirigami.Units.smallSpacing
            Item {
                Layout.fillWidth: true
            }
            QQC2.Button {
                text: i18nc("@action:button", "Add Rule…")
                icon.name: "list-add"
                enabled: !page.picking
                onClicked: chooser.open()
                Accessible.name: i18nc("@action:button", "Add a rule")
            }
        }
    }

    // Which application a new rule is for: an open window's (its class is known for sure, so
    // first), or an installed one's. What is chosen is done once the dialog has closed: closing
    // gives the focus back to where it was, and a click on a window needs the dialog gone.
    Kirigami.SearchDialog {
        id: chooser
        property var then: null
        property var entries: []
        function choose(what) {
            then = what;
            close();
        }
        function build() {
            const out = [], seen = {};
            page.windows.forEach(w => {
                if (seen[w.cls])
                    return;
                seen[w.cls] = true;
                // Shown as its launcher's application, even where that one's names miss its class.
                const app = Logic.appOfNames([w.cls], page.apps) || page.apps.find(a => a.id === w.desktopFile);
                out.push({
                    section: i18nc("@title:group", "Open windows"),
                    name: app ? app.name : w.cls,
                    detail: w.caption,
                    icon: app ? app.icon : "application-x-executable",
                    words: w.cls + " " + w.caption,
                    run: () => page.addClass(w.cls)
                });
            });
            page.apps.forEach(a => out.push({
                    section: i18nc("@title:group", "Installed applications"),
                    name: a.name,
                    detail: "",
                    icon: a.icon,
                    words: a.names.join(" "),
                    run: () => page.addFor(a.names)
                }));
            entries = out;
            fill();
        }
        function fill() {
            const t = text.trim().toLowerCase();
            found.clear();
            entries.forEach((e, i) => {
                if ((e.name + " " + e.words).toLowerCase().includes(t))
                    found.append({
                        entry: i,
                        group: e.section,
                        name: e.name,
                        detail: e.detail,
                        iconName: e.icon
                    });
            });
        }
        searchFieldPlaceholderText: i18nc("@info:placeholder", "Search applications")
        emptyText: i18nc("@info:placeholder", "Nothing found")
        onTextChanged: fill()
        onAccepted: if (currentItem)
            currentItem.clicked() // qmllint disable missing-property
        onAboutToShow: {
            then = null;
            build();
            kcm.listWindows();
        }
        onClosed: {
            const what = then;
            then = null;
            if (what)
                what();
        }
        model: ListModel {
            id: found
        }
        section.property: "group"
        section.delegate: Kirigami.ListSectionHeader {
            required property string section
            width: ListView.view.width
            text: section
        }
        delegate: KD.SubtitleDelegate {
            required property int entry
            required property string name
            required property string detail
            required property string iconName
            width: ListView.view.width
            text: name
            subtitle: detail
            icon.name: iconName
            highlighted: ListView.isCurrentItem
            onClicked: chooser.choose(chooser.entries[entry].run)
            Accessible.name: detail === "" ? name : i18nc("@item:inlistbox application, its window's title", "%1, %2", name, detail)
        }
        footer: QQC2.ToolBar {
            position: QQC2.ToolBar.Footer
            contentItem: RowLayout {
                spacing: Kirigami.Units.smallSpacing
                Item {
                    Layout.fillWidth: true
                }
                QQC2.Button {
                    text: i18nc("@action:button a rule by title, role or type", "Any Application")
                    icon.name: "preferences-system-windows"
                    onClicked: chooser.choose(() => editor.create({}))
                }
                QQC2.Button {
                    text: i18nc("@action:button", "Click a Window…")
                    icon.name: "edit-select"
                    onClicked: chooser.choose(() => {
                        page.picking = true;
                        message.visible = false;
                        kcm.pickWindow();
                    })
                }
                QQC2.Button {
                    text: i18nc("@action:button", "Write as i3 Text")
                    icon.name: "document-edit"
                    onClicked: chooser.choose(() => editor.create({
                            kind: "raw",
                            text: ""
                        }))
                }
            }
        }
        Connections {
            target: page
            function onWindowsChanged() {
                if (chooser.visible)
                    chooser.build();
            }
        }
    }

    // A field of the dialog below: Return in it is OK. A combo box takes Return for itself, open or
    // not, so a closed one's is caught first.
    component EditorCombo: QQC2.ComboBox {
        textRole: "text"
        valueRole: "value"
        Keys.onPressed: event => {
            event.accepted = !popup.visible && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter);
            if (event.accepted)
                editor.done();
        }
    }

    // A rule's fields, or its text: a copy is edited, and OK puts it in the list (Apply saves).
    Kirigami.Dialog {
        id: editor
        property int at: -1             // the rule edited, or -1: a new one
        property var draft: ({})
        readonly property bool isRaw: draft.kind === "raw"
        readonly property var app: Logic.appOfNames(Logic.plainNames(draft.cls), page.apps)
        // Something to match, else it would be every window: such a rule is not written.
        readonly property bool complete: Logic.formatRule(draft).trim() !== ""
        function edit(i) {
            at = i;
            draft = Object.assign({}, page.rows[i]);
            open();
        }
        function create(row) {
            at = -1;
            draft = Object.assign({
                kind: "float",
                cls: "",
                title: "",
                role: "",
                type: "",
                builtin: false
            }, row);
            open();
        }
        function put(key, value) {
            draft = Object.assign({}, draft, {
                [key]: value
            });
        }
        function done() {
            if (complete)
                accept();
        }
        title: isRaw ? i18nc("@title:window", "Rule as i3 text") : draft.cls ? i18nc("@title:window %1 is an application", "Rule for %1", Logic.ruleName(draft, app)) : at >= 0 ? i18nc("@title:window", "Edit rule") : i18nc("@title:window", "Add rule")
        preferredWidth: Kirigami.Units.gridUnit * 28
        padding: Kirigami.Units.largeSpacing
        standardButtons: Kirigami.Dialog.Ok | Kirigami.Dialog.Cancel
        onCompleteChanged: enableOk()
        onAboutToShow: enableOk()
        function enableOk() {
            const ok = standardButton(Kirigami.Dialog.Ok);
            if (ok)
                ok.enabled = complete;
        }
        onOpened: (isRaw ? textField : draft.cls ? actionBox : titleField).forceActiveFocus()
        property bool taken: false
        onAccepted: taken = true
        // In the list once the dialog has closed, which gives the focus back to where it was.
        onClosed: {
            if (taken && at >= 0)
                page.replace(at, Logic.asFields(draft, page.apps));
            else if (taken)
                page.add(Logic.asFields(draft, page.apps));
            taken = false;
        }
        ColumnLayout {
            QQC2.TextField {
                id: textField
                visible: editor.isRaw
                Layout.fillWidth: true
                font.family: "monospace"
                text: editor.draft.text || ""
                placeholderText: '[class="^firefox$" title="Library"] floating enable'
                onTextEdited: editor.put("text", text)
                onAccepted: editor.done()
                Accessible.name: i18nc("@label:textbox", "Rule as i3 text")
            }
            Kirigami.FormLayout {
                visible: !editor.isRaw
                Layout.fillWidth: true
                RowLayout {
                    Kirigami.FormData.label: i18nc("@label:listbox what a rule does", "Action:")
                    Kirigami.FormData.buddyFor: actionBox
                    spacing: Kirigami.Units.smallSpacing
                    EditorCombo {
                        id: actionBox
                        Layout.preferredWidth: Kirigami.Units.gridUnit * 7
                        model: [
                            {
                                text: i18nc("@item:inlistbox what a rule does", "Float"),
                                value: "float"
                            },
                            {
                                text: i18nc("@item:inlistbox what a rule does", "Tile"),
                                value: "tile"
                            },
                            {
                                text: i18nc("@item:inlistbox what a rule does", "Workspace…"),
                                value: "workspace"
                            },
                            {
                                text: i18nc("@item:inlistbox what a rule does", "Screen…"),
                                value: "output"
                            },
                        ]
                        currentIndex: Math.max(0, ["float", "tile", "workspace", "output"].indexOf(editor.draft.kind))
                        // A rule turned to a screen starts with the first one.
                        onActivated: {
                            if (currentValue === "output" && !editor.draft.output)
                                editor.put("output", Qt.application.screens[0]?.name ?? ""); // qmllint disable missing-property
                            editor.put("kind", currentValue);
                        }
                        Accessible.name: i18nc("@label:listbox", "Action")
                    }
                    QQC2.SpinBox {
                        visible: editor.draft.kind === "workspace"
                        from: 1
                        to: 10
                        Layout.preferredWidth: Kirigami.Units.gridUnit * 4
                        value: editor.draft.workspace || 1
                        onValueModified: editor.put("workspace", value)
                        Accessible.name: i18nc("@label:spinbox", "Workspace it opens on")
                    }
                    EditorCombo {
                        visible: editor.draft.kind === "output"
                        valueRole: "name"
                        Layout.preferredWidth: Kirigami.Units.gridUnit * 9
                        // The connected monitors, and the one set if it isn't connected now. Qt.application's
                        // screens is QtQuick's, which qmllint doesn't know.
                        // qmllint disable missing-property
                        model: Qt.application.screens.map(s => ({
                                    name: s.name,
                                    text: s.model ? i18nc("output name — model", "%1 — %2", s.name, s.model) : s.name
                                })).concat(editor.draft.output && !Qt.application.screens.some(s => s.name === editor.draft.output) ? [
                            {
                                name: editor.draft.output,
                                text: i18nc("@item:inlistbox output name", "%1 (not connected)", editor.draft.output)
                            }
                        ] : [])
                        // qmllint enable missing-property
                        readonly property string stored: editor.draft.output || ""
                        function sync() {
                            currentIndex = Math.max(0, indexOfValue(stored));
                        }
                        onStoredChanged: sync()
                        onModelChanged: sync()
                        Component.onCompleted: sync()
                        onActivated: editor.put("output", currentValue)
                        Accessible.name: i18nc("@label:listbox", "Screen it opens on")
                    }
                }
                QQC2.TextField {
                    id: titleField
                    Kirigami.FormData.label: i18nc("@label:textbox a rule's criterion", "Title:")
                    Layout.preferredWidth: Kirigami.Units.gridUnit * 14
                    text: editor.draft.title || ""
                    placeholderText: i18nc("@info:placeholder a pattern field left empty", "any")
                    onTextEdited: editor.put("title", text)
                    onAccepted: editor.done()
                }
                QQC2.TextField {
                    Kirigami.FormData.label: i18nc("@label:textbox a rule's criterion", "Role:")
                    Layout.preferredWidth: Kirigami.Units.gridUnit * 14
                    text: editor.draft.role || ""
                    placeholderText: i18nc("@info:placeholder a pattern field left empty", "any")
                    onTextEdited: editor.put("role", text)
                    onAccepted: editor.done()
                }
                EditorCombo {
                    Kirigami.FormData.label: i18nc("@label:listbox a rule's criterion", "Type:")
                    Layout.preferredWidth: Kirigami.Units.gridUnit * 7
                    model: [
                        {
                            text: i18nc("@item:inlistbox window type", "any type"),
                            value: ""
                        },
                        {
                            text: i18nc("@item:inlistbox window type", "normal"),
                            value: "normal"
                        },
                        {
                            text: i18nc("@item:inlistbox window type", "dialog"),
                            value: "dialog"
                        },
                        {
                            text: i18nc("@item:inlistbox window type", "utility"),
                            value: "utility"
                        },
                        {
                            text: i18nc("@item:inlistbox window type", "toolbar"),
                            value: "toolbar"
                        },
                        {
                            text: i18nc("@item:inlistbox window type", "splash"),
                            value: "splash"
                        },
                    ]
                    currentIndex: Math.max(0, ["", "normal", "dialog", "utility", "toolbar", "splash"].indexOf(editor.draft.type))
                    onActivated: editor.put("type", currentValue)
                }
            }
        }
    }

    // The settings a form, centred on its label column as the other tabs'; the rules below in a
    // centred column (a FormLayout re-sorts a Repeater's rows).
    ColumnLayout {
        spacing: 0
        Kirigami.FormLayout {
            Layout.fillWidth: true
            RowLayout {
                Kirigami.FormData.label: i18nc("@label:listbox", "New windows over fullscreen:")
                Kirigami.FormData.buddyFor: popupBox
                spacing: Kirigami.Units.smallSpacing
                ChoiceBox {
                    id: popupBox
                    settingName: "popupDuringFullscreen"
                    Accessible.name: i18nc("@label:listbox", "New windows over fullscreen")
                    model: [
                        {
                            text: i18nc("@item:inlistbox", "Behind; the fullscreen app's dialogs in front"),
                            value: "smart"
                        },
                        {
                            text: i18nc("@item:inlistbox", "Always behind"),
                            value: "ignore"
                        },
                        {
                            text: i18nc("@item:inlistbox", "The fullscreen app's dialogs end fullscreen"),
                            value: "leave_fullscreen"
                        },
                        {
                            text: i18nc("@item:inlistbox", "Floating ones in front"),
                            value: "all"
                        },
                    ]
                }
                Help {
                    topic: i18nc("@item help topic", "new windows in fullscreen")
                    toolTipText: i18nc("@info:tooltip", "Where a window goes when it opens on a workspace that has a fullscreen window. i3: popup_during_fullscreen")
                }
            }

            SizeRow {
                Kirigami.FormData.label: i18nc("@label:listbox", "Smallest floating window:")
                settingName: "floatingMinimumSize"
                what: i18nc("@label", "Smallest")
            }
            SizeRow {
                Kirigami.FormData.label: i18nc("@label:listbox", "Largest floating window:")
                settingName: "floatingMaximumSize"
                what: i18nc("@label", "Largest")
                maximum: true
            }
            RowLayout {
                Kirigami.FormData.label: i18nc("@label", "Window animations:")
                spacing: Kirigami.Units.smallSpacing
                PlasmaTick {
                    row: "animations"
                    showName: true
                }
            }
        }
        ColumnLayout {
            Layout.alignment: Qt.AlignHCenter
            Layout.fillWidth: true
            Layout.maximumWidth: Kirigami.Units.gridUnit * 34
            Layout.margins: Kirigami.Units.largeSpacing
            spacing: Kirigami.Units.smallSpacing

            SectionHeading {
                text: i18nc("@title:group", "Added rules")
                help: page.rulesHelp
            }
            RuleList {
                indices: page.addedRows
            }
            QQC2.ToolButton {
                visible: page.builtinRows.length > 0
                Layout.alignment: Qt.AlignHCenter
                Layout.topMargin: Kirigami.Units.largeSpacing
                text: i18nc("@title:group the rules kwin-i3 ships, with their number", "Built-in rules (%1)", page.builtinRows.length)
                icon.name: page.builtinOpen ? "arrow-down" : "arrow-right"
                focusPolicy: Qt.StrongFocus
                onClicked: page.builtinOpen = !page.builtinOpen
            }
            RuleList {
                visible: page.builtinRows.length > 0 && page.builtinOpen
                indices: page.builtinRows
            }
        }
    }
}
