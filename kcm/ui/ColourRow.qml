import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM
import org.kde.kquickcontrols as KQC

// A colour's row (the frame's, the bar's): a bar, then a Default button, together as wide as Appearance's dropdowns.
// The button greys out at the default (disabled, not hidden: docs/style-settings-page.md, "Layout").
RowLayout {
    property string settingName
    property real columnWidth: Kirigami.Units.gridUnit * 14   // its section's dropdowns
    property string name                  // the bar's accessible name
    // With alpha, the value is i3's #rrggbbaa (alpha last; #rrggbb when opaque), where Qt's color
    // reads and writes #aarrggbb: converted both ways here, never through Qt's string.
    property bool alpha: false
    property color shown: alpha ? fromI3(kcm.settings[settingName]) : kcm.settings[settingName]
    function fromI3(v) {
        const m = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(v);
        if (!m)
            return v;
        const n = parseInt(m[1], 16);
        return Qt.rgba((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, m[2] ? parseInt(m[2], 16) / 255 : 1);
    }
    function toI3(c) {
        const hex = x => Math.round(x * 255).toString(16).padStart(2, "0");
        const a = Math.round(c.a * 255);
        return "#" + hex(c.r) + hex(c.g) + hex(c.b) + (a < 255 ? hex(c.a) : "");
    }
    readonly property string defaultValue: kcm.settings["default" + settingName[0].toUpperCase() + settingName.slice(1) + "Value"]
    // The frame's colours by default; another row says its own.
    property bool applies: kcm.frameAvailable && (kcm.settings.tiledLook === "frame" || kcm.settings.frameOnFloating)
    Kirigami.FormData.buddyFor: bar
    spacing: Kirigami.Units.smallSpacing
    KQC.ColorButton {
        id: bar
        Layout.preferredWidth: columnWidth - defaultButton.implicitWidth - parent.spacing
        showAlphaChannel: parent.alpha
        color: parent.shown
        onAccepted: c => kcm.settings[parent.settingName] = parent.alpha ? parent.toI3(c) : c.toString()
        Accessible.name: parent.name
        KCM.SettingStateBinding {
            configObject: kcm.settings
            // qmllint disable missing-property
            // The row's own properties, through bar.parent, which qmllint types as a plain Item.
            settingName: bar.parent.settingName
            extraEnabledConditions: bar.parent.applies
            // qmllint enable missing-property
        }
    }
    QQC2.Button {
        id: defaultButton
        text: i18nc("@action:button a colour back to its default", "Default")
        enabled: parent.applies && kcm.settings[parent.settingName] !== parent.defaultValue
        onClicked: kcm.settings[parent.settingName] = parent.defaultValue
        Accessible.name: i18nc("@action:button", "%1: default", parent.name)
    }
}
