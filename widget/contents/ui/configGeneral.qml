import QtQuick
import QtQuick.Controls as QQC2
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: page
    // A value not in the list (or none) shows as Thumbnails, the default.
    property string cfg_style
    property string cfg_styleDefault: "thumbnails"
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
    }
}
