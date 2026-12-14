// The Appearance tab: how tiling windows look (tiledLook), the frame's width and colours, hiding it at
// the edges (hideEdgeBorders), rounded corners, and the frame on floating windows, all drawn by
// kwini3hold and greyed without it; then i3bar's look for Plasma's panels (kcm/setup.cpp), which
// is Plasma's own and needs no plugin, with the bar's colour; the group title font (i3's font)
// before it.
import QtQuick
import QtQuick.Controls as QQC2
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kcmutils as KCM

KCM.SimpleKCM {
    id: root
    title: i18nc("@title", "Appearance")
    readonly property var settings: kcm.settings
    // The section's width: its widest dropdown, or the font row's unset label beside its Default
    // button, whichever is wider (a picked font's name elides instead of moving the column).
    readonly property real frameColumn: Math.max(tiledLook.implicitWidth, hideEdgesBox.implicitWidth, fontSizer.implicitWidth + titleFontDefault.implicitWidth + Kirigami.Units.smallSpacing)
    // The frame's width and colours apply wherever a frame is drawn.
    readonly property bool frameDrawn: settings.tiledLook === "frame" || settings.frameOnFloating

    Kirigami.FormLayout {
        // Without the plugins tiled windows keep their title bars, so
        // the choice needs them as the frame does.
        ColumnLayout {
            Kirigami.FormData.label: i18nc("@label:listbox", "Tiling windows show:")
            Kirigami.FormData.buddyFor: tiledLook
            spacing: 0
            RowLayout {
                spacing: Kirigami.Units.smallSpacing
                ChoiceBox {
                    id: tiledLook
                    columnWidth: root.frameColumn
                    settingName: "tiledLook"
                    applies: kcm.frameAvailable
                    model: [
                        {
                            text: i18nc("@item:inlistbox", "A frame"),
                            value: "frame"
                        },
                        {
                            text: i18nc("@item:inlistbox", "Titlebars"),
                            value: "titlebars"
                        },
                        {
                            text: i18nc("@item:inlistbox", "Neither"),
                            value: "bare"
                        },
                    ]
                }
                Help {
                    topic: i18nc("@item help topic", "how tiling windows look")
                    toolTipText: i18nc("@info:tooltip", "A frame: a thin coloured line around each window, in place of its titlebar. Titlebars: Plasma's own. i3: default_border")
                }
            }
            // Nothing marks the focused window then; KWin's own effect can.
            QQC2.Label {
                visible: root.settings.tiledLook === "bare"
                Layout.maximumWidth: Kirigami.Units.gridUnit * 24
                wrapMode: Text.Wrap
                font: Kirigami.Theme.smallFont
                text: i18nc("@info", "Nothing marks the focused window; the Dim Inactive effect can, with its \"Keep above windows\" ticked, as floating windows are kept above.")
            }
        }
        RowLayout {
            Kirigami.FormData.label: i18nc("@label:spinbox", "Width:")
            Kirigami.FormData.buddyFor: frameWidthBox
            spacing: Kirigami.Units.smallSpacing
            UnitSpinBox {
                id: frameWidthBox
                unit: "px"
                from: 1
                to: 10
                value: root.settings.frameWidth
                onValueModified: root.settings.frameWidth = value
                Accessible.name: i18nc("@label:spinbox", "Frame width")
                KCM.SettingStateBinding {
                    configObject: root.settings
                    settingName: "frameWidth"
                    extraEnabledConditions: kcm.frameAvailable && root.frameDrawn
                }
            }
            Help {
                topic: i18nc("@item help topic", "the frame's width")
                toolTipText: i18nc("@info:tooltip", "i3: default_border pixel")
            }
        }
        // i3's colour classes, two (focused_inactive left out; docs/behaviour.md §7 L3), one
        // colour a row, each class's split indicator too (L4).
        ColourRow {
            columnWidth: root.frameColumn
            Kirigami.FormData.label: i18nc("@label", "Focused frame:")
            settingName: "frameActive"
            name: i18nc("@action:button", "Frame colour of the focused window")
        }
        ColourRow {
            columnWidth: root.frameColumn
            Kirigami.FormData.label: i18nc("@label", "Unfocused frame:")
            settingName: "frameInactive"
            name: i18nc("@action:button", "Frame colour of unfocused windows")
        }
        ColourRow {
            columnWidth: root.frameColumn
            Kirigami.FormData.label: i18nc("@label", "Split indicator:")
            settingName: "frameIndicatorActive"
            // Empty in kwinrc: the frame's colour, shown as such.
            shown: root.settings.frameIndicatorActive || root.settings.frameActive
            name: i18nc("@action:button", "Split indicator colour")
            Help {
                topic: i18nc("@item help topic", "the split indicator")
                toolTipText: i18nc("@info:tooltip", "Marks the side where the next window opens, on a window alone in its split, after Split H, Split V or Toggle Split until the focus leaves it. i3: client.focused indicator")
            }
        }
        ColourRow {
            columnWidth: root.frameColumn
            Kirigami.FormData.label: i18nc("@label", "Unfocused split indicator:")
            settingName: "frameIndicatorInactive"
            // Empty in kwinrc: the unfocused frame's colour, shown as such.
            shown: root.settings.frameIndicatorInactive || root.settings.frameInactive
            name: i18nc("@action:button", "Split indicator colour of unfocused windows")
            Help {
                topic: i18nc("@item help topic", "the unfocused split indicator")
                toolTipText: i18nc("@info:tooltip", "The split indicator's colour on an unfocused window. i3: client.unfocused indicator")
            }
        }
        RowLayout {
            Kirigami.FormData.label: i18nc("@label:listbox", "Hide frame:")
            Kirigami.FormData.buddyFor: hideEdgesBox
            spacing: Kirigami.Units.smallSpacing
            ChoiceBox {
                id: hideEdgesBox
                columnWidth: root.frameColumn
                settingName: "hideEdgeBorders"
                applies: kcm.frameAvailable && root.settings.tiledLook === "frame"
                model: [
                    {
                        text: i18nc("@item:inlistbox", "Never"),
                        value: "none"
                    },
                    {
                        text: i18nc("@item:inlistbox", "Left and right edges"),
                        value: "vertical"
                    },
                    {
                        text: i18nc("@item:inlistbox", "Top and bottom edges"),
                        value: "horizontal"
                    },
                    {
                        text: i18nc("@item:inlistbox", "All edges"),
                        value: "both"
                    },
                    {
                        text: i18nc("@item:inlistbox", "On a lone window"),
                        value: "smart"
                    },
                    {
                        text: i18nc("@item:inlistbox", "On a lone window without gaps"),
                        value: "smart_no_gaps"
                    },
                ]
            }
            Help {
                topic: i18nc("@item help topic", "hiding the frame")
                toolTipText: i18nc("@info:tooltip", "Hides the frame at the screen's edges, or on a window alone on its workspace. i3: hide_edge_borders")
            }
        }
        // Drawn by kwini3hold, so they need the plugins too; a title bar brings its theme's corners.
        // A floating window's frame uses the same colour classes (§7 L11).
        Tick {
            id: cornersBox
            Kirigami.FormData.label: i18nc("@label", "Rounded corners:")
            name: i18nc("@option:check", "Round the corners of tiling windows")
            checked: root.settings.roundedCorners
            onToggled: root.settings.roundedCorners = checked
            KCM.SettingStateBinding {
                configObject: root.settings
                settingName: "roundedCorners"
                extraEnabledConditions: kcm.frameAvailable && root.settings.tiledLook !== "titlebars"
            }
        }
        RowLayout {
            Kirigami.FormData.label: i18nc("@label", "Frame on floating windows:")
            Kirigami.FormData.buddyFor: floatingFrameBox
            spacing: Kirigami.Units.smallSpacing
            Tick {
                id: floatingFrameBox
                name: i18nc("@option:check", "Draw the frame on floating windows too")
                checked: root.settings.frameOnFloating
                onToggled: root.settings.frameOnFloating = checked
                KCM.SettingStateBinding {
                    configObject: root.settings
                    settingName: "frameOnFloating"
                    extraEnabledConditions: kcm.frameAvailable
                }
            }
            Help {
                topic: i18nc("@item help topic", "the frame on floating windows")
                toolTipText: i18nc("@info:tooltip", "Floating windows lose their titlebar too and get the frame. i3: default_floating_border")
            }
        }
        // i3's font, for the titles of tabbed and stacked groups only (window title bars are
        // Plasma's). Its place is provisional (OPEN.md item 134). Empty: Plasma's window title font.
        RowLayout {
            Kirigami.FormData.label: i18nc("@label", "Group title font:")
            Kirigami.FormData.buddyFor: titleFontButton
            spacing: Kirigami.Units.smallSpacing
            // Measures the unset label, never shown (a layout skips an invisible item).
            QQC2.Button {
                id: fontSizer
                visible: false
                text: i18nc("@action:button the default font", "Plasma's window title font")
                icon.name: "preferences-desktop-font"
            }
            QQC2.Button {
                id: titleFontButton
                // With its Default button as wide as the section's dropdowns, as a colour row's bar.
                Layout.preferredWidth: root.frameColumn - titleFontDefault.implicitWidth - parent.spacing
                text: root.settings.titleFont ? kcm.fontName(root.settings.titleFont) : i18nc("@action:button the default font", "Plasma's window title font")
                icon.name: "preferences-desktop-font"
                Accessible.name: i18nc("@action:button %1 the font", "Group title font: %1", text)
                onClicked: root.settings.titleFont = kcm.pickFont(root.settings.titleFont, i18nc("@title:window", "Group title font"))
                KCM.SettingStateBinding {
                    configObject: root.settings
                    settingName: "titleFont"
                    extraEnabledConditions: kcm.frameAvailable
                }
            }
            // Back to Plasma's window title font, followed again: picking it in the dialog stores
            // it by name (docs/style-settings-page.md, "A way back from a slip").
            QQC2.Button {
                id: titleFontDefault
                text: i18nc("@action:button a font back to its default", "Default")
                enabled: kcm.frameAvailable && root.settings.titleFont !== ""
                onClicked: root.settings.titleFont = ""
                Accessible.name: i18nc("@action:button", "Group title font: default")
            }
            Help {
                topic: i18nc("@item help topic", "the group title font")
                toolTipText: i18nc("@info:tooltip", "The font of the titles on tabbed and stacked groups; their bar's height follows it. Window title bars keep Plasma's font. Unset, it is Plasma's window title font. i3: font")
            }
        }
        RowLayout {
            Kirigami.FormData.label: i18nc("@label", "Panels look like i3bar:")
            Kirigami.FormData.buddyFor: panelBox
            spacing: Kirigami.Units.smallSpacing
            PlasmaTick {
                id: panelBox
                row: "panel"
            }
        }
        // i3bar's bar { colors { background } } for the panels the row above styles (§11 H1a):
        // i3's black, the colour scheme's, or a colour of the user's; greyed while the row is off.
        RowLayout {
            Kirigami.FormData.label: i18nc("@label:listbox", "Bar colour:")
            Kirigami.FormData.buddyFor: barColourBox
            spacing: Kirigami.Units.smallSpacing
            ChoiceBox {
                id: barColourBox
                columnWidth: root.frameColumn
                settingName: "barColour"
                applies: kcm.setup.wanted.panel === true
                model: [
                    {
                        text: i18nc("@item:inlistbox the bar's colour", "i3 (black)"),
                        value: "i3"
                    },
                    {
                        text: i18nc("@item:inlistbox the bar's colour", "Colour scheme's"),
                        value: "scheme"
                    },
                    {
                        text: i18nc("@item:inlistbox the bar's colour", "Custom colour"),
                        value: "custom"
                    },
                ]
            }
            Help {
                topic: i18nc("@item help topic", "the bar's colour")
                toolTipText: i18nc("@info:tooltip", "The colour of the panels while they look like i3bar. Their text and icons stay the colour scheme's, as Plasma has no text colour for a panel alone. A custom colour's transparency shows what is behind the panels, blurred while Desktop Effects' Blur is on. i3: bar { colors { background } }, its alpha as i3bar -t")
            }
        }
        ColourRow {
            columnWidth: root.frameColumn
            Kirigami.FormData.label: i18nc("@label", "Custom colour:")
            settingName: "barCustomColour"
            alpha: true
            name: i18nc("@action:button", "Custom bar colour")
            applies: kcm.setup.wanted.panel === true && root.settings.barColour === "custom"
        }
    }
}
