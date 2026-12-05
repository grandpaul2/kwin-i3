import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import QtQuick.Window
import Qt.labs.platform as Platform
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: page
    // A value not in the list (or none) shows as Thumbnails, the default.
    property string cfg_style
    property string cfg_styleDefault: "thumbnails"
    // i3bar's bar { font }, off by default: the labels are then Plasma's general font sized by
    // the panel. Italic and the style name aren't kept.
    property bool cfg_customFont
    property bool cfg_customFontDefault: false
    property string cfg_fontFamily
    property string cfg_fontFamilyDefault: ""
    property real cfg_fontSize
    property real cfg_fontSizeDefault: 0
    property int cfg_fontWeight
    property int cfg_fontWeightDefault: 400
    readonly property bool fontSet: cfg_fontFamily !== "" && cfg_fontSize > 0
    readonly property bool hasLabel: cfg_style !== "dots"
    readonly property var styles: [
        {
            value: "thumbnails",
            text: i18n("Thumbnails")
        },
        {
            value: "text",
            text: i18n("Text")
        },
        {
            value: "i3",
            text: i18n("i3 (i3bar's colours)")
        },
        {
            value: "i3Theme",
            text: i18n("i3 (theme colours)")
        },
        {
            value: "dots",
            text: i18n("Dots")
        }
    ]
    function indexOf(value) {
        return Math.max(0, styles.findIndex(s => s.value === value));
    }
    // Only the box follows the setting here: writing cfg_ on load would light Apply untouched.
    onCfg_styleChanged: styleBox.currentIndex = indexOf(cfg_style)
    // A click breaks the box's binding; a cancelled picker unticks it here.
    onCfg_customFontChanged: customBox.checked = cfg_customFont

    Kirigami.FormLayout {
        QQC2.ComboBox {
            id: styleBox
            Kirigami.FormData.label: i18n("Style:")
            model: page.styles
            textRole: "text"
            valueRole: "value"
            Component.onCompleted: currentIndex = page.indexOf(page.cfg_style)
            onActivated: page.cfg_style = currentValue
        }
        RowLayout {
            Kirigami.FormData.label: i18n("Font:")
            Kirigami.FormData.buddyFor: customBox
            enabled: page.hasLabel
            QQC2.CheckBox {
                id: customBox
                text: i18n("Use a custom font")
                checked: page.cfg_customFont
                onToggled: {
                    page.cfg_customFont = checked;
                    // Ticked with no font yet: the picker at once; cancelled, unticked again.
                    if (checked && !page.fontSet)
                        page.pickFont();
                }
            }
            QQC2.Button {
                enabled: page.cfg_customFont
                text: page.fontSet ? i18nc("@action:button %1 the size, %2 the family", "%1 %2 pt", page.cfg_fontFamily, page.cfg_fontSize) : i18nc("@action:button", "Choose…")
                icon.name: "preferences-desktop-font"
                Accessible.name: i18n("Custom font: %1", text)
                onClicked: page.pickFont()
            }
            Kirigami.ContextualHelpButton {
                toolTipText: i18n("Workspace labels in this font, at this size, in every style; for icons or other scripts in workspace names. A label too wide for its thumbnail or button shrinks to fit, and on a vertical panel every label takes the size the widest fits. A font taller than a horizontal panel overflows it: make the panel taller in its Edit Mode. Italic isn't kept. Unticked, Plasma's general font, sized by the panel's height, up to 16 px. i3: bar { font }")
            }
        }
    }
    function pickFont() {
        fontDialog.open();
        // after open(), as Plasma's clock sets it (configAppearance.qml)
        fontDialog.currentFont = fontSet ? Qt.font({
            family: cfg_fontFamily,
            pointSize: cfg_fontSize,
            weight: cfg_fontWeight
        }) : Kirigami.Theme.defaultFont;
    }
    Platform.FontDialog {
        id: fontDialog
        title: i18nc("@title:window", "Custom font for the workspace labels")
        parentWindow: page.Window.window
        modality: Qt.WindowModal
        // Always stored, so a ticked box always has a font.
        onAccepted: {
            const f = font;
            page.cfg_fontFamily = f.family;
            page.cfg_fontSize = f.pointSize > 0 ? f.pointSize : Kirigami.Theme.defaultFont.pointSize;
            page.cfg_fontWeight = f.weight;
        }
        onRejected: {
            if (!page.fontSet)
                page.cfg_customFont = false;
        }
    }
}
