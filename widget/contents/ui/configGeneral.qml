import QtQuick
import QtQuick.Controls as QQC2
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: page
    // style unset ("") falls back to the old "Numbers only": on, Text; off, Thumbnails with names.
    // Both keys are the page's, so Defaults resets both; choosing a style clears the old one.
    property string cfg_style
    property string cfg_styleDefault: ""
    property bool cfg_numbersOnly
    property bool cfg_numbersOnlyDefault: false
    readonly property string used: cfg_style || (cfg_numbersOnly ? "text" : "thumbnails")
    readonly property var styles: [
        {
            value: "thumbnails",
            text: i18n("Thumbnails with names")
        },
        {
            value: "thumbnailNumbers",
            text: i18n("Thumbnails with numbers")
        },
        {
            value: "text",
            text: i18n("Text")
        },
        {
            value: "i3",
            text: "i3"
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
    onUsedChanged: styleBox.currentIndex = indexOf(used)

    Kirigami.FormLayout {
        QQC2.ComboBox {
            id: styleBox
            Kirigami.FormData.label: i18n("Style:")
            model: page.styles
            textRole: "text"
            valueRole: "value"
            Component.onCompleted: currentIndex = page.indexOf(page.used)
            onActivated: {
                page.cfg_style = currentValue;
                page.cfg_numbersOnly = false;
            }
        }
    }
}
