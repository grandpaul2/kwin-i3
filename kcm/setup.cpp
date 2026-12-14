#include "setup.h"

#include <KConfig>
#include <KConfigGroup>
#include <KLocalizedString>
#include <KSharedConfig>

#include <QDBusConnection>
#include <QDBusMessage>
#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QKeySequence>
#include <QRegularExpression>
#include <QSaveFile>
#include <QStandardPaths>

// The save: what each change replaced ("old", null where the key wasn't set) and what it wrote
// ("set"), by "file|group|key". tools/plasma-settings.py restore (make uninstall) reads it too.
static QString savePath()
{
    const QString state = qEnvironmentVariable("XDG_STATE_HOME", QDir::homePath() + QStringLiteral("/.local/state"));
    return state + QStringLiteral("/kwin-i3/plasma-settings.json");
}

static QJsonObject readSave()
{
    QFile f(savePath());
    return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject();
}

static bool writeSave(const QJsonObject &save)
{
    if (save.isEmpty())
        return !QFile::exists(savePath()) || QFile::remove(savePath());
    QDir().mkpath(QFileInfo(savePath()).path());
    QSaveFile out(savePath());
    return out.open(QIODevice::WriteOnly) && out.write(QJsonDocument(save).toJson()) >= 0 && out.commit();
}

// A panel's setting (the Panel row): file "plasmashell", group "Panel <id>", key the scripting
// property (height, floating, lengthMode); or a kwin-i3 widget's on it, group "Panel <id> Applet <id>", key
// its config key (style). Plasma keeps them in plasmashell's own config, which it rewrites from
// memory, so they are read and written through plasmashell's scripting
// (plasma-workspace shell/scripting/panel.h, applet.h), as Plasma's own scripts do.
static bool isPanel(const SetupModel::Change &c)
{
    return c.file == QLatin1String("plasmashell");
}

static bool isWidget(const SetupModel::Change &c)
{
    return isPanel(c) && c.group.contains(QLatin1String(" Applet "));
}

// A panel's length mode as plasmashell's scripting names it (plasma-workspace shell/scripting/panel.cpp
// lengthMode, setLengthMode).
static bool isLengthMode(const QString &mode)
{
    return mode == QLatin1String("fill") || mode == QLatin1String("fit") || mode == QLatin1String("custom");
}

// The workspace widget's i3bar button styles (widget/contents/ui/main.qml i3Shape).
static bool isI3Style(const QString &style)
{
    return style == QLatin1String("i3") || style == QLatin1String("i3Theme");
}

// plasmashell's evaluateScript: what the script printed, or nothing where plasmashell isn't there
// or refuses (locked widgets, a kiosk policy: shellcorona.cpp evaluateScript).
static std::optional<QString> panelScript(const QString &js)
{
    auto msg = QDBusMessage::createMethodCall(QStringLiteral("org.kde.plasmashell"),
                                              QStringLiteral("/PlasmaShell"),
                                              QStringLiteral("org.kde.PlasmaShell"),
                                              QStringLiteral("evaluateScript"));
    msg << js;
    const QDBusMessage reply = QDBusConnection::sessionBus().call(msg, QDBus::Block, 3000);
    if (reply.type() != QDBusMessage::ReplyMessage || reply.arguments().isEmpty())
        return std::nullopt;
    return reply.arguments().first().toString();
}

// Every panel's values, read in one script ("Panel <id>|height" -> "20"), and the horizontal
// panels shown on a screen, in plasmashell's order: a panel with no screen has no view, and the
// scripting reads its defaults there (panel.cpp height(), floating()). Read at each load and
// after each write, so a panel added or removed while the page is open is seen.
static QHash<QString, QString> s_panelValues;
static QStringList s_panelGroups;
static QHash<QString, QStringList> s_panelWidgets; // "Panel <id>" -> its kwin-i3 widgets' groups

static bool readPanels()
{
    s_panelValues.clear();
    s_panelGroups.clear();
    s_panelWidgets.clear();
    // JSON. Each panel's kwin-i3 widgets and their style (the widget's config, its General
    // group). The scripting's readConfig doesn't fall back to the widget's own default
    // (applet.cpp readConfig), so it is given here (its main.xml).
    const auto out = panelScript(
        QStringLiteral("print(JSON.stringify(panels().map(function (p) { return { id: p.id, height: p.height, floating: p.floating, lengthMode: p.lengthMode,"
                       " form: p.formFactor, screen: p.screen, widgets: p.widgets('net.local.kwini3.workspaces').map(function (w) {"
                       " w.currentConfigGroup = ['General']; return { id: w.id, style: String(w.readConfig('style', 'thumbnails')) }; }) }; })));"));
    if (!out)
        return false;
    const QJsonArray panels = QJsonDocument::fromJson(out->toUtf8()).array();
    for (const QJsonValue &v : panels) {
        const QJsonObject p = v.toObject();
        if (p.value(QStringLiteral("screen")).toInt(-1) < 0)
            continue;
        const QString group = QStringLiteral("Panel ") + QString::number(p.value(QStringLiteral("id")).toInt());
        s_panelValues[group + QStringLiteral("|height")] = QString::number(p.value(QStringLiteral("height")).toInt());
        s_panelValues[group + QStringLiteral("|floating")] = p.value(QStringLiteral("floating")).toBool() ? QStringLiteral("true") : QStringLiteral("false");
        // Only Plasma's three modes (scripting panel.cpp lengthMode): anything else reads as unset.
        const QString length = p.value(QStringLiteral("lengthMode")).toString();
        if (isLengthMode(length))
            s_panelValues[group + QStringLiteral("|lengthMode")] = length;
        if (p.value(QStringLiteral("form")).toString() != QLatin1String("horizontal"))
            continue;
        s_panelGroups << group;
        for (const QJsonValue &wv : p.value(QStringLiteral("widgets")).toArray()) {
            const QJsonObject w = wv.toObject();
            const QString widget = group + QStringLiteral(" Applet ") + QString::number(w.value(QStringLiteral("id")).toInt());
            s_panelWidgets[group] << widget;
            s_panelValues[widget + QStringLiteral("|style")] = w.value(QStringLiteral("style")).toString();
        }
    }
    return true;
}

static QString panelOf(const SetupModel::Change &c)
{
    return c.group.section(QLatin1Char(' '), 1, 1);
}

static QString appletOf(const SetupModel::Change &c)
{
    return c.group.section(QLatin1Char(' '), 3, 3);
}

static QString idOf(const SetupModel::Change &c)
{
    return c.file + QLatin1Char('|') + c.group + QLatin1Char('|') + c.key;
}

static KConfigGroup groupOf(const SetupModel::Change &c)
{
    auto config = KSharedConfig::openConfig(c.file);
    config->reparseConfiguration();
    return KConfigGroup(config, c.group);
}

// A key's stock value, as the installed KWin declares it (kwin.kcfg), so a KWin whose stock
// changed is read right.
static QString stock(const SetupModel::Change &c)
{
    // A panel's has none: Plasma's side leaves it as it is.
    if (isPanel(c))
        return QString();
    if (!c.stock.isEmpty())
        return c.stock;
    static QString kcfg;
    if (kcfg.isNull()) {
        QFile f(QStandardPaths::locate(QStandardPaths::GenericDataLocation, QStringLiteral("config.kcfg/kwin.kcfg")));
        kcfg = f.open(QIODevice::ReadOnly) ? QString::fromUtf8(f.readAll()) : QStringLiteral("");
    }
    const auto m =
        QRegularExpression(QStringLiteral("<entry name=\"%1\"[^>]*>(.*?)</entry>").arg(c.key), QRegularExpression::DotMatchesEverythingOption).match(kcfg);
    const auto d = QRegularExpression(QStringLiteral("<default>([^<]*)</default>")).match(m.captured(1));
    // An enum's default is its C++ name (Options::ClickToFocus); kwinrc holds the choice alone.
    return d.captured(1).section(QStringLiteral("::"), -1);
}

static QJsonValue raw(const SetupModel::Change &c)
{
    if (isPanel(c)) {
        const auto v = s_panelValues.constFind(c.group + QLatin1Char('|') + c.key);
        return v == s_panelValues.constEnd() ? QJsonValue(QJsonValue::Null) : QJsonValue(*v);
    }
    const KConfigGroup g = groupOf(c);
    return g.hasKey(c.key) ? QJsonValue(g.readEntry(c.key, QString())) : QJsonValue(QJsonValue::Null);
}

// Returns false where the write didn't happen (a panel's: plasmashell refused or isn't there).
static bool write(const SetupModel::Change &c, const QJsonValue &v)
{
    if (isWidget(c)) {
        // A style's name, as read: checked, as it becomes script text. A gone widget is skipped.
        const QString s = v.toString();
        static const QRegularExpression name(QStringLiteral("^[A-Za-z0-9]+$"));
        if (!name.match(s).hasMatch())
            return true;
        const bool ok = panelScript(QStringLiteral("var p = panelById(%1); var w = p && p.widgetById(%2); if (w) { w.currentConfigGroup = ['General'];"
                                                   " w.writeConfig('%3', '%4'); }")
                                        .arg(panelOf(c), appletOf(c), c.key, s))
                            .has_value();
        readPanels();
        return ok;
    }
    if (isPanel(c)) {
        // A number or a boolean, or a length mode quoted, as read: checked, as it becomes script
        // text. A gone panel is skipped.
        QString s = v.toString();
        static const QRegularExpression literal(QStringLiteral("^([0-9]+|true|false)$"));
        if (c.key == QLatin1String("lengthMode")) {
            if (!isLengthMode(s))
                return true;
            s = QLatin1Char('\'') + s + QLatin1Char('\'');
        } else if (!literal.match(s).hasMatch())
            return true;
        const bool ok = panelScript(QStringLiteral("var p = panelById(%1); if (p) p.%2 = %3;").arg(panelOf(c), c.key, s)).has_value();
        readPanels();
        return ok;
    }
    KConfigGroup g = groupOf(c);
    if (v.isNull())
        g.deleteEntry(c.key, KConfig::Notify);
    else
        g.writeEntry(c.key, v.toString(), KConfig::Notify);
    g.sync();
    return true;
}

SetupModel::SetupModel(QObject *parent)
    : QObject(parent)
{
    const auto w = [](const QString &key, const QString &value) {
        return Change{QStringLiteral("kwinrc"), QStringLiteral("Windows"), key, value};
    };
    const auto on = [](const QString &v) {
        return v == QLatin1String("true");
    };
    // The Plasma column's line: "Plasma: " and the value in the words of Plasma's own settings, so
    // it can be found there; what the setting does is in the row's help
    // (docs/style-settings-page.md, "Saying what to pick").
    const auto said = [](const QString &v) {
        return i18nc("@info Plasma's value for a setting, in Plasma's own words", "Plasma: %1", v);
    };
    Row perOutput{QStringLiteral("perOutput"),
                  i18nc("@option:check", "Screens switch workspaces separately"),
                  i18n("In i3 a workspace lives on one screen; switching every screen together puts windows on the wrong one. Turned off, every screen is put "
                       "on the same workspace. Plasma's setting: Virtual Desktops, \"Switch desktops independently for each screen\"."),
                  {},
                  false,
                  {w(QStringLiteral("PerOutputVirtualDesktops"), QStringLiteral("true"))},
                  nullptr};
    perOutput.plasma = [ch = perOutput.changes, on, said](const Getter &g) {
        return said(on(g(ch[0])) ? i18nc("@item a setting's state", "On") : i18nc("@item a setting's state", "Off"));
    };
    m_defs << perOutput;

    // The window animations of Plasma's Animations page (KWin 6.7.5 src/kcms/animations: Window
    // open/close, maximize, minimize, full screen, virtual desktop switching), each set to None:
    // every effect of its group off (the effects' X-KWin-Exclusive-Category), the stock ones first.
    // Other animations, and the global speed, stay as they are.
    const auto fx = [](const QString &effect, bool onByDefault) {
        return Change{QStringLiteral("kwinrc"),
                      QStringLiteral("Plugins"),
                      effect + QStringLiteral("Enabled"),
                      QStringLiteral("false"),
                      onByDefault ? QStringLiteral("true") : QStringLiteral("false")};
    };
    Row anim{QStringLiteral("animations"),
             i18nc("@option:check", "Set window animations to none"),
             i18n("Opening and closing, maximizing, minimizing, full screen and virtual desktop switching, each set to None, as i3 has none. Other animations "
                  "and the animation speed stay as they are. Plasma's setting: Animations, Desktop animations."),
             {},
             true,
             {fx(QStringLiteral("scale"), true),
              fx(QStringLiteral("glide"), false),
              fx(QStringLiteral("fade"), false),
              fx(QStringLiteral("maximize"), true),
              fx(QStringLiteral("squash"), true),
              fx(QStringLiteral("magiclamp"), false),
              fx(QStringLiteral("fullscreen"), true),
              fx(QStringLiteral("slide"), true),
              fx(QStringLiteral("fadedesktop"), false)},
             nullptr};
    anim.plasma = [ch = anim.changes, said](const Getter &g) {
        const auto on = [&](int i) {
            return g(ch[i]) == QLatin1String("true");
        };
        QStringList what;
        if (on(0) || on(1) || on(2))
            what << i18nc("@item an animation, in a list", "Open/close");
        if (on(3))
            what << i18nc("@item an animation, in a list", "Maximize");
        if (on(4) || on(5))
            what << i18nc("@item an animation, in a list", "Minimize");
        if (on(6))
            what << i18nc("@item an animation, in a list", "Full screen");
        if (on(7) || on(8))
            what << i18nc("@item an animation, in a list", "Desktop switching");
        return said(what.isEmpty() ? i18nc("@item no animations", "None") : what.join(QStringLiteral(", ")));
    };
    m_defs << anim;

    // i3bar's look (docs/plan.md, "In"): the Plasma Style style/ installs, and each horizontal
    // panel as i3bar's bar: 24 px (panelHeight), the screen's width and not floating (flush to the edges, xcb.c:1895-1896), and its kwin-i3 widgets as i3bar's
    // workspace buttons, the i3 style (i3bar draws both from one bar { colors }, xcb.c:452-471). A panel keeps its place, as i3's bar `position` is the user's;
    // a vertical one is left as it is (i3bar has none).
    Row panel{QStringLiteral("panel"),
              i18nc("@option:check", "Panels look like i3bar"),
              i18n("Sets the Plasma Style \"kwin-i3 (i3bar)\": a flat panel in the bar colour below (a custom one may be see-through), square and without a "
                   "shadow, over the colour scheme. Each "
                   "horizontal panel is "
                   "set to 24 px, the screen's full width and not floating, its workspace widget in the i3 style, and stays where it is. The widget's labels "
                   "follow the panel's "
                   "height up to 16 px, set in its Edit Mode, not Plasma's font size, unless the widget has a custom font. Plasma's settings: "
                   "Colors & Themes, Plasma Style; a "
                   "panel's Edit Mode. i3: bar "
                   "{ colors { background }; height }"),
              {},
              true,
              {Change{QStringLiteral("plasmarc"), QStringLiteral("Theme"), QStringLiteral("name"), QStringLiteral("kwin-i3"), QStringLiteral("default")}},
              nullptr};
    // The panels' changes are added at each load (setPanels), so the row follows the panels there are.
    panel.plasma = [this, said](const Getter &g) {
        const QList<Change> &ch = m_defs[m_panelRow].changes;
        // The style by its name, as Plasma's Plasma Style page lists it; then each panel's height,
        // "floating" where it floats and its length where it doesn't fill; then each workspace widget not in an i3 style, by the
        // name its Configure page gives the style.
        const QString style = g(ch[0]);
        QFile f(QStandardPaths::locate(QStandardPaths::GenericDataLocation, QStringLiteral("plasma/desktoptheme/%1/metadata.json").arg(style)));
        const QString name = f.open(QIODevice::ReadOnly)
            ? QJsonDocument::fromJson(f.readAll()).object().value(QStringLiteral("KPlugin")).toObject().value(QStringLiteral("Name")).toString(style)
            : style;
        QStringList what{name};
        int i = 1;
        for (; i + 2 < ch.size() && !isWidget(ch[i]); i += 3) {
            const QString h = g(ch[i]);
            if (h.isEmpty())
                continue;
            QString p = g(ch[i + 1]) == QLatin1String("true") ? i18nc("@item a panel's height, in a list", "a floating panel %1 px", h)
                                                              : i18nc("@item a panel's height, in a list", "a panel %1 px", h);
            const QString l = g(ch[i + 2]);
            if (l == QLatin1String("fit"))
                p = i18nc("@item a panel in a list, %1 its height and floating", "%1, fit to content", p);
            else if (l == QLatin1String("custom"))
                p = i18nc("@item a panel in a list, %1 its height and floating", "%1, custom width", p);
            what << p;
        }
        for (; i < ch.size(); ++i) {
            const QString s = g(ch[i]);
            if (s.isEmpty() || isI3Style(s))
                continue;
            // An unknown style shows as Thumbnails (widget/contents/ui/main.qml style).
            const QString name = s == QLatin1String("text") ? i18nc("@item the workspace widget's style", "Text")
                : s == QLatin1String("dots")                ? i18nc("@item the workspace widget's style", "Dots")
                                                            : i18nc("@item the workspace widget's style", "Thumbnails");
            what << i18nc("@item the workspace widget's style, in a list", "workspace widget: %1", name);
        }
        return said(what.join(QStringLiteral(", ")));
    };
    m_panelRow = m_defs.size();
    m_defs << panel;
}

// i3bar's bar { height 24 } (i3bar/src/xcb.c:1461-1467: the bar's height set, its font as it
// is): the look, with the workspace widget's label at 2/3 of it (widget/contents/ui/main.qml
// labelPx) unless the widget has a custom font. At least Plasma's 20 (PanelConfiguration.qml).
static constexpr int panelHeight = 24;

// The Panel row's changes: the Plasma Style, then each horizontal panel's height, floating and
// length (the screen's width, as i3bar's bar, i3bar/src/xcb.c:1895-1896), then
// each kwin-i3 widget's style on those panels, as plasmashell has them now. A widget already in an
// i3 style keeps it: both are i3bar's buttons, and under this Plasma Style the theme's colours are
// i3's focused ones (style/colors).
void SetupModel::setPanels()
{
    readPanels();
    QList<Change> &ch = m_defs[m_panelRow].changes;
    ch.erase(ch.begin() + 1, ch.end());
    for (const QString &group : std::as_const(s_panelGroups))
        ch << Change{QStringLiteral("plasmashell"), group, QStringLiteral("height"), QString::number(panelHeight)}
           << Change{QStringLiteral("plasmashell"), group, QStringLiteral("floating"), QStringLiteral("false")}
           << Change{QStringLiteral("plasmashell"), group, QStringLiteral("lengthMode"), QStringLiteral("fill")};
    for (const QString &group : std::as_const(s_panelGroups))
        for (const QString &widget : s_panelWidgets.value(group)) {
            const QString now = s_panelValues.value(widget + QStringLiteral("|style"));
            ch << Change{QStringLiteral("plasmashell"), widget, QStringLiteral("style"), isI3Style(now) ? now : QStringLiteral("i3")};
        }
}

QString SetupModel::before(const Change &c) const
{
    // A key kwin-i3 didn't change had its value already.
    const QJsonObject e = readSave().value(idOf(c)).toObject();
    if (e.isEmpty())
        return effective(c);
    const QJsonValue old = e.value(QStringLiteral("old"));
    return old.isString() ? old.toString() : stock(c);
}

// The value of a key on Plasma's side of a row: Plasma's stock value, or where that is kwin-i3's
// own, the row's named other (empty: the key is left as it is).
QString SetupModel::plasmaSide(const Change &c) const
{
    const QString s = stock(c);
    return s != c.value ? s : c.other;
}

// A row moved to Plasma's side with nothing kwin-i3 saved to give back: each key to its Plasma
// value (stock: the key removed). Nothing is saved: the reader chose Plasma's way, so there is
// nothing for kwin-i3 to give back, and choosing kwin-i3 again saves this value as the one to
// return to.
void SetupModel::setPlasmaSide(const Row &r)
{
    for (const Change &c : r.changes) {
        const QString p = plasmaSide(c);
        if (p.isEmpty() || effective(c) == p)
            continue;
        write(c, p == stock(c) ? QJsonValue(QJsonValue::Null) : QJsonValue(p));
    }
}

QString SetupModel::effective(const Change &c) const
{
    if (isPanel(c))
        return raw(c).toString();
    const KConfigGroup g = groupOf(c);
    return g.hasKey(c.key) ? g.readEntry(c.key, QString()) : stock(c);
}

bool SetupModel::differs(const Row &r) const
{
    return std::any_of(r.changes.begin(), r.changes.end(), [this](const Change &c) {
        return effective(c) != c.value;
    });
}

bool SetupModel::changedByUs(const Row &r) const
{
    const QJsonObject save = readSave();
    return std::any_of(r.changes.begin(), r.changes.end(), [&save](const Change &c) {
        return save.contains(idOf(c));
    });
}

void SetupModel::load()
{
    setPanels();
    m_rows.clear();
    m_needed = false;
    m_initial.clear();
    for (const Row &r : m_defs) {
        // Every row is shown, as KDE's rule is disabled, not hidden.
        const bool d = differs(r), c = changedByUs(r);
        m_needed = m_needed || (d && !r.optional);
        m_initial[r.id] = !d;
        const Getter now = [this](const Change &ch) {
            return effective(ch);
        };
        const Getter was = [this](const Change &ch) {
            return before(ch);
        };
        const Getter plasmaG = [this](const Change &ch) {
            const QString p = plasmaSide(ch);
            return p.isEmpty() ? effective(ch) : p;
        };
        const QString earlier = r.plasma(was);
        m_rows << QVariantMap{{QStringLiteral("id"), r.id},
                              {QStringLiteral("title"), r.title},
                              {QStringLiteral("why"), r.why},
                              {QStringLiteral("note"), r.note},
                              {QStringLiteral("optional"), r.optional},
                              {QStringLiteral("changed"), c},
                              // What the Plasma column means for this row: Plasma's current way where
                              // it differs, else what choosing Plasma brings back.
                              {QStringLiteral("plasmaSide"),
                               d ? r.plasma(now)
                                   : c ? earlier
                                       : r.plasma(plasmaG)}};
    }
    m_wanted = m_initial;
    Q_EMIT changed();
    Q_EMIT edited();
}

void SetupModel::setWanted(const QString &id, bool on)
{
    if (m_wanted.value(id) == QVariant(on))
        return;
    m_wanted[id] = on;
    Q_EMIT changed();
    Q_EMIT edited();
}

// A row kwin-i3 changed goes back to Plasma; one it didn't change is Plasma's already, whichever
// column it shows (a setting that happens to be kwin-i3's value is the reader's own).
void SetupModel::givePlasmaBack(const QString &only)
{
    for (const QVariant &v : std::as_const(m_rows)) {
        const QVariantMap row = v.toMap();
        const QString id = row.value(QStringLiteral("id")).toString();
        if (id != only)
            continue;
        m_wanted[id] = row.value(QStringLiteral("changed")).toBool() ? false : m_initial.value(id);
    }
    Q_EMIT changed();
    Q_EMIT edited();
}

bool SetupModel::isPlasmaBack(const QString &only) const
{
    for (const QVariant &v : m_rows) {
        const QVariantMap row = v.toMap();
        const QString id = row.value(QStringLiteral("id")).toString();
        if (id != only)
            continue;
        const QVariant want = row.value(QStringLiteral("changed")).toBool() ? QVariant(false) : m_initial.value(id);
        if (m_wanted.value(id) != want)
            return false;
    }
    return true;
}

void SetupModel::save()
{
    if (!isSaveNeeded())
        return;
    // The panels as they are at Apply, not at load: one added or removed since is followed.
    setPanels();
    QStringList failed;
    if (!m_barFailed.isEmpty())
        failed << m_barFailed;
    m_barFailed.clear(); // one Apply's: the next draws anew or, unticked, not at all
    for (const Row &r : m_defs) {
        if (!m_wanted.contains(r.id) || m_wanted.value(r.id) == m_initial.value(r.id))
            continue;
        if (m_wanted.value(r.id).toBool()) {
            // The Plasma Style is make install's; without it Plasma would keep a name with
            // nothing behind it.
            if (r.id == QLatin1String("panel")
                && QStandardPaths::locate(QStandardPaths::GenericDataLocation, QStringLiteral("plasma/desktoptheme/kwin-i3/metadata.json")).isEmpty()) {
                failed << r.title + i18nc("@info the reason a change failed", " (the Plasma Style isn't installed: make install)");
                continue;
            }
            failed << applyRow(r);
        } else if (changedByUs(r))
            giveBackRow(r); // what the reader had before kwin-i3 changed it
        else
            setPlasmaSide(r);
    }
    reconfigure();
    // KWin's reconfigure loads an effect turned on but doesn't unload one turned off: unloaded
    // here, as Plasma's Animations page does through the same interface.
    for (const Row &r : m_defs)
        for (const Change &c : r.changes)
            if (c.group == QLatin1String("Plugins") && effective(c) == QLatin1String("false")) {
                auto msg = QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"),
                                                          QStringLiteral("/Effects"),
                                                          QStringLiteral("org.kde.kwin.Effects"),
                                                          QStringLiteral("unloadEffect"));
                msg << c.key.chopped(int(qstrlen("Enabled")));
                QDBusConnection::sessionBus().call(msg);
            }
    m_error = failed.isEmpty() ? QString() : i18n("These could not be changed: %1.", failed.join(QStringLiteral(", ")));
    load();
}

void SetupModel::reconfigure() const
{
    QDBusConnection::sessionBus().call(
        QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"), QStringLiteral("/KWin"), QStringLiteral("org.kde.KWin"), QStringLiteral("reconfigure")));
}

// The bar's colour (barColour, barCustomColour; docs/behaviour.md H1, H1a), drawn into the
// installed Plasma Style's panel SVG: i3bar's bar { colors { background } } (i3bar/src/xcb.c:458,
// :2130). tools/install.sh writes the same text after `kpackagetool6 -u` puts back the shipped one.
// "scheme": the colour scheme's Window background, which KSvg fills in only inside a <style
// id="current-color-scheme"> element (ksvg svg.cpp:108-130).
// A custom colour's alpha (i3's #rrggbbaa) goes in fill-opacity: QtSvg, SVG Tiny 1.2, draws an
// 8-digit fill opaque. Opaque (no alpha, or ff) writes no attribute, so its file is the same text.
static QString barSvg(const QString &choice, const QString &custom)
{
    static const QRegularExpression hex(QRegularExpression::anchoredPattern(QStringLiteral("#([0-9A-Fa-f]{6})([0-9A-Fa-f]{2})?")));
    const QString head = QStringLiteral(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        "<!-- i3bar's bar (i3 4.24 i3bar/src/xcb.c:458, :2130): one fill, no borders, margins, mask or shadow, so square and flush. The settings page's Bar "
        "colour rewrites the installed copy. -->\n"
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"16\" height=\"16\" viewBox=\"0 0 16 16\">\n");
    QString body;
    if (choice == QLatin1String("scheme"))
        body = QStringLiteral(
            "  <style type=\"text/css\" id=\"current-color-scheme\">.ColorScheme-Background{color:#232629;}</style>\n"
            "  <rect id=\"center\" x=\"0\" y=\"0\" width=\"16\" height=\"16\" class=\"ColorScheme-Background\" style=\"fill:currentColor\"/>\n");
    else {
        const auto m = hex.match(custom);
        const bool ours = choice == QLatin1String("custom") && m.hasMatch();
        const int alpha = ours && m.hasCaptured(2) ? m.captured(2).toInt(nullptr, 16) : 255;
        const QString opacity = alpha < 255 ? QStringLiteral(" fill-opacity=\"%1\"").arg(QString::number(alpha / 255.0, 'f', 3)) : QString();
        body = QStringLiteral("  <rect id=\"center\" x=\"0\" y=\"0\" width=\"16\" height=\"16\" fill=\"%1\"%2/>\n")
                   .arg(ours ? QLatin1Char('#') + m.captured(1).toLower() : QStringLiteral("#000000"), opacity);
    }
    return head + body + QStringLiteral("</svg>\n");
}

// The user's own copy of the style (kpackagetool6 installs there): a system-wide one isn't ours to
// write. Empty where there is none.
static QString barSvgPath()
{
    const QString path =
        QStandardPaths::locate(QStandardPaths::GenericDataLocation, QStringLiteral("plasma/desktoptheme/kwin-i3/widgets/panel-background.svg"));
    return path.startsWith(QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation) + QLatin1Char('/')) ? path : QString();
}

static bool styleInUse()
{
    auto config = KSharedConfig::openConfig(QStringLiteral("plasmarc"));
    config->reparseConfiguration();
    return config->group(QStringLiteral("Theme")).readEntry("name", QString()) == QLatin1String("kwin-i3");
}

void SetupModel::drawBar(const QString &choice, const QString &custom)
{
    // Each Apply says what failed anew; save() adds its rows' to this.
    m_barFailed = barWrite(choice, custom);
    m_error = m_barFailed.isEmpty() ? QString() : i18n("These could not be changed: %1.", m_barFailed);
    Q_EMIT changed();
}

// Returns what failed, else empty.
QString SetupModel::barWrite(const QString &choice, const QString &custom)
{
    const QString path = barSvgPath();
    if (path.isEmpty()) {
        // Only a system-wide copy (or none, which the row's own check reports): not ours to write.
        const bool elsewhere =
            !QStandardPaths::locate(QStandardPaths::GenericDataLocation, QStringLiteral("plasma/desktoptheme/kwin-i3/metadata.json")).isEmpty();
        return elsewhere && (choice != QLatin1String("i3"))
            ? i18nc("@info the reason a change failed", "the bar's colour (the Plasma Style is installed system-wide: make install)")
            : QString();
    }
    const QByteArray want = barSvg(choice, custom).toUtf8();
    QFile now(path);
    if (now.open(QIODevice::ReadOnly) && now.readAll() == want)
        return QString();
    now.close();
    QSaveFile out(path);
    if (!out.open(QIODevice::WriteOnly) || out.write(want) != want.size() || !out.commit())
        return i18nc("@info the reason a change failed", "the bar's colour (%1 couldn't be written)", path);
    // A style in use isn't reloaded for a changed file (libplasma watches plasmarc only:
    // theme_p.cpp:120-123), and setting the name it has does nothing (:362-364): so the name
    // goes to Breeze and back. Each write is its own notification, handled on plasmashell's main
    // thread in the order it came; a call answered there (a script, as the panel rows use) returns
    // only after the first, so plasmashell never reads kwin-i3 twice.
    if (styleInUse()) {
        KConfigGroup theme(KSharedConfig::openConfig(QStringLiteral("plasmarc")), QStringLiteral("Theme"));
        theme.writeEntry("name", QStringLiteral("default"), KConfig::Notify);
        theme.sync();
        panelScript(QString());
        theme.writeEntry("name", QStringLiteral("kwin-i3"), KConfig::Notify);
        theme.sync();
    }
    return QString();
}

// kwin-i3's value for one row; returns what failed.
QStringList SetupModel::applyRow(const Row &r)
{
    QStringList failed;
    for (const Change &c : r.changes) {
        if (effective(c) == c.value)
            continue;
        // Saved before the change, so a failure loses nothing; an earlier save of the same key
        // keeps its old value (the user's).
        QJsonObject save = readSave();
        QJsonObject e = save.value(idOf(c)).toObject();
        if (e.isEmpty())
            e = QJsonObject{{QStringLiteral("file"), c.file},
                            {QStringLiteral("group"), c.group},
                            {QStringLiteral("key"), c.key},
                            {QStringLiteral("old"), raw(c)}};
        e[QStringLiteral("set")] = c.value;
        save[idOf(c)] = e;
        if (!writeSave(save)) {
            failed << r.title;
            break;
        }
        // A panel's value as plasmashell took it (it may clamp a height) is what the give-back
        // compares with; one it didn't take fails the row, its record kept harmless.
        const bool ok = write(c, c.value);
        if (isPanel(c)) {
            e[QStringLiteral("set")] = raw(c);
            save[idOf(c)] = e;
            writeSave(save);
        }
        if (!ok || effective(c) != c.value) {
            failed << r.title;
            break;
        }
    }
    return failed;
}

// Plasma's value back for one row, where Plasma still has what kwin-i3 wrote (a change made since
// is the user's, and stays).
void SetupModel::giveBackRow(const Row &r)
{
    QJsonObject save = readSave();
    for (const Change &c : r.changes) {
        const QJsonObject e = save.value(idOf(c)).toObject();
        if (e.isEmpty())
            continue;
        if (raw(c) == e[QStringLiteral("set")])
            write(c, e[QStringLiteral("old")]);
        save.remove(idOf(c));
    }
    writeSave(save);
}
