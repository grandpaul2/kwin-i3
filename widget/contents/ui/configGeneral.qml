import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import QtQuick.Window
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM
import Qt.labs.platform as Platform

KCM.SimpleKCM {
    id: page
    // A value not in the list (or none) shows as Thumbnails, the default.
    property string cfg_style
    property string cfg_styleDefault: "thumbnails"
    // i3bar's bar { font } for the i3 styles, as Plasma's clock keeps its font: empty family, the
    // general font. Italic and the style name aren't kept.
    property string cfg_fontFamily
    property string cfg_fontFamilyDefault: ""
    property real cfg_fontSize
    property real cfg_fontSizeDefault: 0
    property int cfg_fontWeight
    property int cfg_fontWeightDefault: 400
    readonly property bool fontSet: cfg_fontFamily !== "" && cfg_fontSize > 0
    readonly property bool i3Style: cfg_style === "i3" || cfg_style === "i3Theme"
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
            Kirigami.FormData.buddyFor: fontButton
            QQC2.Button {
                id: fontButton
                enabled: page.i3Style
                text: page.fontSet ? i18nc("@action:button %1 the size, %2 the family", "%1 %2 pt", page.cfg_fontFamily, page.cfg_fontSize) : i18nc("@action:button", "Plasma's general font")
                icon.name: "preferences-desktop-font"
                Accessible.name: i18n("Font of the i3 styles: %1", text)
                onClicked: {
                    fontDialog.open();
                    // after open(), as Plasma's clock sets it (configAppearance.qml)
                    fontDialog.currentFont = page.fontSet ? Qt.font({
                        family: page.cfg_fontFamily,
                        pointSize: page.cfg_fontSize,
                        weight: page.cfg_fontWeight
                    }) : Kirigami.Theme.defaultFont;
                }
            }
            QQC2.Button {
                text: i18nc("@action:button", "Default")
                enabled: page.i3Style && page.fontSet
                onClicked: {
                    page.cfg_fontFamily = "";
                    page.cfg_fontSize = 0;
                    page.cfg_fontWeight = 400;
                }
            }
            Kirigami.ContextualHelpButton {
                toolTipText: i18n("The i3 styles' labels, in its family, size and weight (not italic). Unset, Plasma's general font, as the panel's other text. A horizontal panel's height follows it when kwin-i3's \"Panels look like i3bar\" is applied. i3: bar { font }")
            }
        }
    }
    Platform.FontDialog {
        id: fontDialog
        title: i18nc("@title:window", "Font of the i3 styles")
        parentWindow: page.Window.window
        modality: Qt.WindowModal
        onAccepted: {
            const f = font;
            const d = Kirigami.Theme.defaultFont;
            // Plasma's own font accepted with nothing set: nothing stored, so it keeps following.
            if (!page.fontSet && f.family === d.family && Math.abs(f.pointSize - d.pointSize) < 0.05 && f.weight === d.weight)
                return;
            page.cfg_fontFamily = f.family;
            page.cfg_fontSize = f.pointSize > 0 ? f.pointSize : d.pointSize;
            page.cfg_fontWeight = f.weight;
        }
    }
}
