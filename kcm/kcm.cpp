// kcm_kwin_i3: kwin-i3's page in System Settings > Window Management.
// The settings are the script's own (main.xml, kwinrc [Script-kwin-i3]); Apply writes them and
// asks KWin to reconfigure, which reaches the script and the plugins, so it takes effect with or
// without the plugins. The keys are on the Keys tab (keys.cpp).

#include "keys.h"
#include "kwini3settings.h"
#include "names.h"
#include "setup.h"

#include <KApplicationTrader>
#include <KConfigGroup>
#include <KLocalizedString>
#include <KPluginFactory>
#include <KQuickManagedConfigModule>
#include <KService>
#include <KSharedConfig>
#include <QColor>
#include <QFont>
#include <QFontDatabase>
#include <QFontDialog>
#include <QLocale>

#include <QDBusConnection>
#include <QDBusMessage>
#include <QDBusPendingCall>
#include <QDBusPendingCallWatcher>
#include <QDBusPendingReply>
#include <QDBusVariant>
#include <QMetaProperty>
#include <QQmlEngine>
#include <QRegularExpression>
#include <QTimer>

#include <algorithm>
#include <cmath>
#include <memory>

// The tabs, in main.qml's order. Defaults resets the tab shown: what is Plasma's back to Plasma,
// what is kwin-i3's to its default (docs/philosophy.md, "How it presents itself").
enum Tab {
    TilingTab,
    GapsTab,
    WorkspacesTab,
    RulesTab,
    AppearanceTab,
    KeysTab
};

// Each tab's settings (main.xml). forWindow is two tabs': its workspace rules are Workspaces',
// the rest Window Rules'. debugLog and holdTimeoutMs (internal) are on no tab, so Defaults never
// touches them.
static QStringList tabKeys(int tab)
{
    switch (tab) {
    case TilingTab:
        return {QStringLiteral("resizeStep"),
                QStringLiteral("floatingStep"),
                QStringLiteral("focusFollowsMouse"),
                QStringLiteral("mouseWarping"),
                QStringLiteral("focusWrapping"),
                QStringLiteral("tilingDrag"),
                QStringLiteral("holdEnabled")};
    case GapsTab:
        return {QStringLiteral("gapsInner"),
                QStringLiteral("gapsOuter"),
                QStringLiteral("gapsTop"),
                QStringLiteral("gapsRight"),
                QStringLiteral("gapsBottom"),
                QStringLiteral("gapsLeft"),
                QStringLiteral("smartGaps"),
                QStringLiteral("workspaceGaps")};
    case WorkspacesTab:
        return {QStringLiteral("workspaceLayout"),
                QStringLiteral("defaultOrientation"),
                QStringLiteral("autoSplit"),
                QStringLiteral("workspaceAutoBackAndForth"),
                QStringLiteral("workspaceOutputs")};
    case RulesTab:
        return {QStringLiteral("assign"),
                QStringLiteral("popupDuringFullscreen"),
                QStringLiteral("floatingMinimumSize"),
                QStringLiteral("floatingMaximumSize")};
    case AppearanceTab:
        return {QStringLiteral("tiledLook"),
                QStringLiteral("frameWidth"),
                QStringLiteral("frameActive"),
                QStringLiteral("frameInactive"),
                QStringLiteral("frameIndicatorActive"),
                QStringLiteral("frameIndicatorInactive"),
                QStringLiteral("hideEdgeBorders"),
                QStringLiteral("roundedCorners"),
                QStringLiteral("frameOnFloating"),
                QStringLiteral("titleFont"),
                QStringLiteral("barColour"),
                QStringLiteral("barCustomColour")};
    case KeysTab:
        return {QStringLiteral("endSession"), QStringLiteral("keysOverride")};
    }
    return {};
}

// The Plasma setting a tab shows as one of its rows (kcm/setup.cpp), its Defaults giving it back.
static QString plasmaRow(int tab)
{
    return tab == WorkspacesTab ? QStringLiteral("perOutput")
        : tab == RulesTab       ? QStringLiteral("animations")
        : tab == AppearanceTab  ? QStringLiteral("panel")
                                : QString();
}

// The rules of a forWindow text, as ui/settings.js splitRules (and the script's src/rules.js): a
// line or a ';' outside quotes ends a rule; trimmed, empty ones dropped.
static QStringList splitRules(const QString &text)
{
    QStringList out;
    QString cur;
    bool quoted = false;
    for (int i = 0; i < text.size(); ++i) {
        const QChar c = text.at(i);
        if (c == QLatin1Char('\\') && quoted && i + 1 < text.size()) {
            cur += c;
            cur += text.at(++i);
            continue;
        }
        if (c == QLatin1Char('"'))
            quoted = !quoted;
        if (c == QLatin1Char('\n') || c == QLatin1Char('\r')) {
            out << cur;
            cur.clear();
            quoted = false;
            continue;
        }
        if (c == QLatin1Char(';') && !quoted) {
            out << cur;
            cur.clear();
            continue;
        }
        cur += c;
    }
    out << cur;
    QStringList kept;
    for (const QString &r : std::as_const(out))
        if (!r.trimmed().isEmpty())
            kept << r.trimmed();
    return kept;
}

// A workspace's floating rule, the Workspaces tab's (settings.js floatingWorkspaceList).
static bool workspaceRule(const QString &rule)
{
    static const QRegularExpression re(QStringLiteral(R"(^\[workspace="\^[0-9]+\$"\]\s*floating\s+enable$)"));
    return re.match(rule).hasMatch();
}

// The page's own metadata, whatever it is handed. KWin Scripts' cog loads this plugin with the
// script's metadata (package/metadata.json X-KDE-ConfigModule; KCMUtils KPluginModel::findConfig
// pairs the script's raw metadata with this plugin's file), whose id is the script's, and
// KQuickConfigModule finds its QML under the id (qrc:/kcm/<id>/main.qml): read again from the
// plugin's own file, the id is kcm_kwin_i3 and the page loads.
static KPluginMetaData ownMetaData(const KPluginMetaData &given)
{
    if (given.pluginId() == QLatin1String("kcm_kwin_i3"))
        return given;
    const KPluginMetaData own(given.fileName());
    return own.isValid() && own.pluginId() == QLatin1String("kcm_kwin_i3") ? own : given;
}

class KWinI3Kcm : public KQuickManagedConfigModule
{
    Q_OBJECT
    Q_PROPERTY(KWinI3Settings *settings READ settings CONSTANT)
    Q_PROPERTY(KeysModel *keys READ keys CONSTANT)
    Q_PROPERTY(SetupModel *setup READ setup CONSTANT)
    Q_PROPERTY(NamesModel *names READ names CONSTANT)
    Q_PROPERTY(bool scriptEnabled MEMBER m_scriptEnabled NOTIFY stateChanged)
    Q_PROPERTY(bool scriptLoaded MEMBER m_scriptLoaded NOTIFY stateChanged)
    Q_PROPERTY(bool holdLoaded MEMBER m_holdLoaded NOTIFY stateChanged)
    Q_PROPERTY(bool helperLoaded MEMBER m_helperLoaded NOTIFY stateChanged)
    Q_PROPERTY(bool frameAvailable MEMBER m_frameAvailable NOTIFY stateChanged)
    Q_PROPERTY(bool canSuspend MEMBER m_canSuspend NOTIFY stateChanged)
    Q_PROPERTY(int currentTab READ currentTab WRITE setCurrentTab NOTIFY currentTabChanged)

public:
    KWinI3Kcm(QObject *parent, const KPluginMetaData &data)
        : KQuickManagedConfigModule(parent, ownMetaData(data))
        // Not a child of the module: a managed module folds every child skeleton's isDefaults()
        // into the Defaults button, which here answers for the tab shown (kcmutils 6.31
        // kquickmanagedconfigmodule.cpp:17-23, :74-91). Its load, save and signals by hand.
        , m_settings(new KWinI3Settings(nullptr))
        , m_keys(new KeysModel(this))
        , m_setup(new SetupModel(this))
        , m_names(new NamesModel(this))
    {
        qmlRegisterAnonymousType<KWinI3Settings>("org.kde.kwini3", 1);
        qmlRegisterAnonymousType<KeysModel>("org.kde.kwini3", 1);
        qmlRegisterAnonymousType<SetupModel>("org.kde.kwini3", 1);
        qmlRegisterAnonymousType<NamesModel>("org.kde.kwini3", 1);
        setButtons(Apply | Default);
        // Every setting's change re-asks Apply's and Defaults' state, as registerSettings does.
        const QMetaObject *mo = m_settings->metaObject();
        const QMetaMethod changed = metaObject()->method(metaObject()->indexOfMethod("settingsChanged()"));
        for (int i = mo->propertyOffset(); i < mo->propertyCount(); ++i)
            if (mo->property(i).hasNotifySignal())
                connect(m_settings.get(), mo->property(i).notifySignal(), this, changed);
        connect(m_keys, &KeysModel::changed, this, &KWinI3Kcm::settingsChanged);
        connect(m_setup, &SetupModel::edited, this, &KWinI3Kcm::settingsChanged);
        connect(m_names, &NamesModel::edited, this, &KWinI3Kcm::settingsChanged);
    }

    KWinI3Settings *settings() const
    {
        return m_settings.get();
    }
    int currentTab() const
    {
        return m_tab;
    }
    void setCurrentTab(int tab)
    {
        if (tab == m_tab)
            return;
        m_tab = tab;
        Q_EMIT currentTabChanged();
        settingsChanged(); // Defaults greys or not for the tab now shown
    }
    KeysModel *keys() const
    {
        return m_keys;
    }
    SetupModel *setup() const
    {
        return m_setup;
    }
    NamesModel *names() const
    {
        return m_names;
    }

    void load() override
    {
        m_settings->load();
        refresh();
    }

    void save() override
    {
        // Keys take effect in kglobalaccel; only a setting needs KWin to re-read kwinrc.
        const bool settings = m_settings->isSaveNeeded();
        m_settings->save();
        m_keys->save();
        // Only while the i3bar look is wanted: one being turned off needs no redraw.
        if (m_setup->wants(QStringLiteral("panel")))
            m_setup->drawBar(m_settings->barColour(), m_settings->barCustomColour());
        m_setup->save();
        m_setup->load();
        m_names->save();
        // The helper's key override reads kwin-i3's keys again (a key bound here); without the
        // plugins nothing answers.
        QDBusConnection::sessionBus().asyncCall(QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"),
                                                                               QStringLiteral("/kwini3helper"),
                                                                               QStringLiteral("net.local.kwini3helper"),
                                                                               QStringLiteral("RefreshKeys")));
        if (settings)
            reconfigure();
        settingsChanged();
    }

    // The tab shown, and only it: Plasma's back to Plasma, kwin-i3's to its defaults.
    void defaults() override
    {
        for (const QString &key : tabKeys(m_tab))
            setDefault(key);
        if (m_tab == WorkspacesTab || m_tab == RulesTab) {
            const QString target = forWindowTarget();
            if (m_settings->forWindow() != target)
                m_settings->setForWindow(target);
            m_setup->givePlasmaBack(plasmaRow(m_tab));
        } else if (m_tab == AppearanceTab) {
            m_setup->givePlasmaBack(plasmaRow(m_tab));
        } else if (m_tab == KeysTab) {
            m_keys->defaults();
        }
        settingsChanged();
    }

    // The script is off: turn it on (as KWin Scripts' checkbox does) and have KWin load it.
    Q_INVOKABLE void enableScript()
    {
        KConfigGroup plugins(KSharedConfig::openConfig(QStringLiteral("kwinrc")), QStringLiteral("Plugins"));
        plugins.writeEntry("kwin-i3Enabled", true);
        plugins.sync();
        reconfigure();
        // KWin answers reconfigure at once but starts scripts on its next event loop turn and
        // says nothing when it has; the page shows the state again a moment later.
        QTimer::singleShot(1000, this, &KWinI3Kcm::refresh);
    }

    // Whether the colour scheme's text reads on a bar colour (#rrggbb, or i3's #rrggbbaa): WCAG's
    // contrast ratio of 4.5:1 or more. With alpha, over anything behind: the bar blended (in sRGB,
    // as the compositor) over black and over white bounds its luminance over any background, so
    // text whose luminance lies between them meets about 1:1 somewhere; else the nearer bound. Plasma's panels draw their text in the Window set's (kdeglobals;
    // the kwin-i3 style's own colours leave it to the scheme), so the bar's colour must suit it.
    Q_INVOKABLE bool readsOnBar(const QString &bar) const
    {
        // Read anew: the colour scheme may have changed while the page is open.
        auto globals = KSharedConfig::openConfig(QStringLiteral("kdeglobals"));
        globals->reparseConfiguration();
        // KConfigGui's colour entry: "r,g,b[,a]" or a name; KColorScheme's own default without one.
        const QColor text = globals->group(QStringLiteral("Colors:Window")).readEntry("ForegroundNormal", QColor(35, 38, 41));
        const auto luminance = [](const QColor &c) {
            const auto lin = [](double v) {
                return v <= 0.03928 ? v / 12.92 : std::pow((v + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * lin(c.redF()) + 0.7152 * lin(c.greenF()) + 0.0722 * lin(c.blueF());
        };
        const auto ratio = [](double a, double b) {
            return (std::max(a, b) + 0.05) / (std::min(a, b) + 0.05);
        };
        const double t = luminance(text);
        // QColor reads 8 digits as #aarrggbb: the alpha is taken off first.
        const QColor c(bar.left(7));
        const double alpha = bar.size() == 9 ? bar.mid(7, 2).toInt(nullptr, 16) / 255.0 : 1.0;
        if (alpha >= 1.0)
            return ratio(t, luminance(c)) >= 4.5;
        const auto over = [&](double bg) {
            return QColor::fromRgbF(alpha * c.redF() + (1 - alpha) * bg, alpha * c.greenF() + (1 - alpha) * bg, alpha * c.blueF() + (1 - alpha) * bg);
        };
        const double dark = luminance(over(0)), light = luminance(over(1));
        if (t >= dark && t <= light)
            return false;
        return ratio(t, t < dark ? dark : light) >= 4.5;
    }

    // The group titles' font (titleFont): a Qt font string, its font and its name for the page;
    // empty is Plasma's window title font (kdeglobals [WM] activeFont).
    Q_INVOKABLE QFont fontOf(const QString &spec) const
    {
        QFont f;
        if (spec.isEmpty() || !f.fromString(spec)) {
            const QString plasma = KSharedConfig::openConfig(QStringLiteral("kdeglobals"))->group(QStringLiteral("WM")).readEntry("activeFont", QString());
            if (plasma.isEmpty() || !f.fromString(plasma)) {
                f = QFontDatabase::systemFont(QFontDatabase::TitleFont);
            }
        }
        return f;
    }
    Q_INVOKABLE QString fontName(const QString &spec) const
    {
        const QFont f = fontOf(spec);
        return f.pointSizeF() > 0 ? i18nc("@item a font: its family and size in points", "%1 %2 pt", f.family(), QLocale().toString(f.pointSizeF()))
                                  : i18nc("@item a font: its family and size in pixels", "%1 %2 px", f.family(), f.pixelSize());
    }
    // Qt's font dialog, as Plasma's fonts page opens one (from C++, a Widgets dialog: always there
    // in System Settings). Returns the setting to store: the font picked, or `spec` unchanged when
    // cancelled or when the pick is Plasma's own font with nothing set (nothing pinned).
    Q_INVOKABLE QString pickFont(const QString &spec, const QString &title) const
    {
        bool ok = false;
        const QFont picked = QFontDialog::getFont(&ok, fontOf(spec), nullptr, title);
        if (!ok || (spec.isEmpty() && picked == fontOf(QString()))) {
            return spec;
        }
        return picked.toString();
    }
    // A setting's default as main.xml has it: the Window Rules tab marks default entries.
    Q_INVOKABLE QVariant defaultValue(const QString &key) const
    {
        const KConfigSkeletonItem *item = m_settings->findItem(key);
        return item ? item->getDefault() : QVariant();
    }

    // The installed applications, by name, each with the window class its windows have (the
    // Window Rules tab's application chooser): a Wayland app id is its desktop file's name;
    // an X11 window's class is the StartupWMClass, which KWin reads lowercased. One entry per
    // class, sorted by name.
    Q_INVOKABLE QVariantList applications() const
    {
        QMap<QString, QPair<QString, QString>> byClass; // class -> (sort key, name)
        const auto apps = KApplicationTrader::query([](const KService::Ptr &p) {
            return !p->noDisplay() && !p->exec().isEmpty();
        });
        for (const KService::Ptr &p : apps) {
            const QString wm = p->property<QString>(QStringLiteral("StartupWMClass"));
            // The file name as it is (desktopEntryName may lowercase it: "Alacritty").
            QString file = p->storageId();
            if (file.endsWith(QLatin1String(".desktop")))
                file.chop(8);
            const QString cls = wm.isEmpty() ? file : wm.toLower();
            if (!cls.isEmpty() && !byClass.contains(cls))
                byClass.insert(cls, {p->name().toLower(), p->name()});
        }
        QList<QPair<QString, QVariantMap>> sorted;
        for (auto it = byClass.cbegin(); it != byClass.cend(); ++it)
            sorted.append({it.value().first, QVariantMap{{QStringLiteral("name"), it.value().second}, {QStringLiteral("id"), it.key()}}});
        std::sort(sorted.begin(), sorted.end(), [](const auto &x, const auto &y) {
            return x.first < y.first;
        });
        QVariantList out;
        for (const auto &e : sorted)
            out << e.second;
        return out;
    }

    // Pick a Window (the Window Rules tab): KWin's interactive selection, as Window Rules'
    // Detect Window Properties uses it (dbusinterface.cpp queryWindowInfo). The user clicks a
    // window; its class, name, role and title come back, or nothing (Escape, or a window KWin
    // doesn't manage).
    Q_INVOKABLE void pickWindow()
    {
        auto msg = QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"),
                                                  QStringLiteral("/KWin"),
                                                  QStringLiteral("org.kde.KWin"),
                                                  QStringLiteral("queryWindowInfo"));
        auto *watcher = new QDBusPendingCallWatcher(QDBusConnection::sessionBus().asyncCall(msg, -1), this);
        connect(watcher, &QDBusPendingCallWatcher::finished, this, [this](QDBusPendingCallWatcher *w) {
            QDBusPendingReply<QVariantMap> reply = *w;
            w->deleteLater();
            if (reply.isError())
                Q_EMIT windowPickFailed(reply.error().name());
            else
                Q_EMIT windowPicked(reply.value());
        });
    }

    Q_INVOKABLE void refresh()
    {
        auto config = KSharedConfig::openConfig(QStringLiteral("kwinrc"));
        config->reparseConfiguration();
        m_scriptEnabled = KConfigGroup(config, QStringLiteral("Plugins")).readEntry("kwin-i3Enabled", false);
        m_scriptLoaded = kwinI3Loaded();
        // The installed effect's id carries a hash (tools/plugin-install.sh): kwini3hold-<hash>.
        auto prop = QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"),
                                                   QStringLiteral("/Effects"),
                                                   QStringLiteral("org.freedesktop.DBus.Properties"),
                                                   QStringLiteral("Get"));
        prop << QStringLiteral("org.kde.kwin.Effects") << QStringLiteral("loadedEffects");
        const QStringList effects = QDBusConnection::sessionBus().call(prop).arguments().value(0).value<QDBusVariant>().variant().toStringList();
        m_holdLoaded = std::any_of(effects.begin(), effects.end(), [](const QString &e) {
            return e.startsWith(QLatin1String("kwini3hold"));
        });
        m_frameAvailable = m_holdLoaded; // the effect draws the frame
        // The helper (kwini3helper, a KWin plugin): the tiling drag and resize, frame focus, the
        // resize mode, the layout keys, the key override.
        auto plugins = QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"),
                                                      QStringLiteral("/Plugins"),
                                                      QStringLiteral("org.freedesktop.DBus.Properties"),
                                                      QStringLiteral("Get"));
        plugins << QStringLiteral("org.kde.KWin.Plugins") << QStringLiteral("LoadedPlugins");
        const QStringList loaded = QDBusConnection::sessionBus().call(plugins).arguments().value(0).value<QDBusVariant>().variant().toStringList();
        // Installed, its id carries a hash too (kwini3helper-<hash>); the test KWin's has none.
        m_helperLoaded = std::any_of(loaded.begin(), loaded.end(), [](const QString &p) {
            return p.startsWith(QLatin1String("kwini3helper"));
        });
        // End session's Sleep shows only where the machine can sleep, as Plasma's logout screen.
        auto canSuspend = QDBusMessage::createMethodCall(QStringLiteral("org.freedesktop.login1"),
                                                         QStringLiteral("/org/freedesktop/login1"),
                                                         QStringLiteral("org.freedesktop.login1.Manager"),
                                                         QStringLiteral("CanSuspend"));
        m_canSuspend = QDBusConnection::systemBus().call(canSuspend).arguments().value(0).toString() == QLatin1String("yes");
        m_keys->load();
        m_setup->load();
        m_names->load();
        Q_EMIT stateChanged();
        settingsChanged();
    }

Q_SIGNALS:
    void stateChanged();
    void currentTabChanged();
    void windowPicked(const QVariantMap &info);
    void windowPickFailed(const QString &error);

private:
    bool isSaveNeeded() const override
    {
        return m_settings->isSaveNeeded() || m_keys->isSaveNeeded() || m_setup->isSaveNeeded() || m_names->isSaveNeeded();
    }
    // The tab shown at its defaults (as defaults() makes it).
    bool isDefaults() const override
    {
        for (const QString &key : tabKeys(m_tab)) {
            const KConfigSkeletonItem *item = m_settings->findItem(key);
            if (item && !item->isDefault())
                return false;
        }
        if (m_tab == WorkspacesTab || m_tab == RulesTab)
            return m_settings->forWindow() == forWindowTarget() && m_setup->isPlasmaBack(plasmaRow(m_tab));
        if (m_tab == AppearanceTab)
            return m_setup->isPlasmaBack(plasmaRow(m_tab));
        if (m_tab == KeysTab)
            return m_keys->isDefaults();
        return true;
    }

    // A setting to its default through its property, so the page's bindings and the change
    // signal see it.
    void setDefault(const QString &key)
    {
        KConfigSkeletonItem *item = m_settings->findItem(key);
        if (!item)
            return;
        QString name = item->name();
        name[0] = name[0].toLower();
        const QMetaObject *mo = m_settings->metaObject();
        const int i = mo->indexOfProperty(name.toUtf8().constData());
        if (i >= 0)
            mo->property(i).write(m_settings.get(), item->getDefault());
    }
    // forWindow as the tab shown's Defaults leaves it, as text: Workspaces' drops the workspace
    // rules, Window Rules' puts back the shipped rules and keeps them. The shipped rules alone are
    // the default's own text, so the key leaves kwinrc as any default does; rules already as they
    // would be keep their text.
    QString forWindowTarget() const
    {
        const QString now = m_settings->forWindow(), def = m_settings->defaultForWindowValue();
        const QStringList rules = splitRules(now);
        QStringList out;
        if (m_tab == RulesTab)
            out = splitRules(def);
        for (const QString &r : rules)
            if (workspaceRule(r) == (m_tab == RulesTab))
                out << r;
        if (out == splitRules(def))
            return def;
        if (out == rules)
            return now;
        return out.join(QLatin1Char('\n'));
    }

    static void reconfigure()
    {
        QDBusConnection::sessionBus().asyncCall(QDBusMessage::createMethodCall(QStringLiteral("org.kde.KWin"),
                                                                               QStringLiteral("/KWin"),
                                                                               QStringLiteral("org.kde.KWin"),
                                                                               QStringLiteral("reconfigure")));
    }

    std::unique_ptr<KWinI3Settings> m_settings;
    int m_tab = TilingTab; // the first tab, shown when the page opens
    KeysModel *m_keys;
    SetupModel *m_setup;
    NamesModel *m_names;
    bool m_scriptEnabled = false;
    bool m_scriptLoaded = false;
    bool m_holdLoaded = false;
    bool m_helperLoaded = false;
    bool m_frameAvailable = false;
    bool m_canSuspend = false;
};

K_PLUGIN_CLASS_WITH_JSON(KWinI3Kcm, "kcm_kwin_i3.json")

#include "kcm.moc"
