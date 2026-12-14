#pragma once
// The Plasma settings kwin-i3 is designed around (docs/plan.md, "Install and first run"), shown as
// a row each on the tab they belong with (per-output desktops on Workspaces, the animations on
// Window Rules, i3bar's look for the panels on Appearance), each with Plasma's value now and the one kwin-i3 would
// set: only what kwin-i3 can't win at runtime (docs/plan.md, reason (e)), and the look. A row's tick is a
// pending edit like any setting on the page: the page's Apply makes it (ticked: kwin-i3's value;
// unticked where kwin-i3 changed it: Plasma's given back), Reset drops it, Defaults puts Plasma's
// back (givePlasmaBack). Each change is saved first (its old value and the value written,
// plasma-settings.json) and given back where Plasma still has what kwin-i3 wrote.

#include <QObject>
#include <QStringList>
#include <QVariantList>

#include <functional>
#include <optional>

class SetupModel : public QObject
{
    Q_OBJECT
    // One map per row shown: id, title, why, note (a caution the give-back carries), optional,
    // changed (by kwin-i3, can be given back), plasmaSide (the Plasma column's line: Plasma's
    // current way where it differs, else what choosing Plasma brings back).
    Q_PROPERTY(QVariantList rows MEMBER m_rows NOTIFY changed)
    // A Plasma setting kwin-i3 needs differs: the banner.
    Q_PROPERTY(bool needed MEMBER m_needed NOTIFY changed)
    // Each row's tick, by id: true for kwin-i3's value. Edited with setWanted().
    Q_PROPERTY(QVariantMap wanted MEMBER m_wanted NOTIFY changed)
    Q_PROPERTY(QString error MEMBER m_error NOTIFY changed)

public:
    explicit SetupModel(QObject *parent = nullptr);

    Q_INVOKABLE void load();
    Q_INVOKABLE void setWanted(const QString &id, bool on);
    // The page's Apply, Defaults; whether the ticks differ from Plasma, or from kwin-i3's.
    void save();
    // Defaults on the tab that holds row `only`: that row, if kwin-i3 changed it, to Plasma's way
    // (Apply gives back what Plasma had before); as it is otherwise.
    void givePlasmaBack(const QString &only);
    bool isPlasmaBack(const QString &only) const;
    // The bar's colour into the installed style's panel SVG, before save(), so a tick that turns
    // the style on loads it drawn; a style already in use is reloaded. A failure is the page's
    // error, with save()'s.
    void drawBar(const QString &choice, const QString &custom);
    bool wants(const QString &id) const
    {
        return m_wanted.value(id).toBool();
    }
    bool isSaveNeeded() const
    {
        return m_wanted != m_initial;
    }

    struct Change {
        QString file, group, key, value;
        QString stock = {}; // its stock value where kwin.kcfg has none (an effect's EnabledByDefault)
        QString other = {}; // Plasma's side where the stock value is kwin-i3's own (empty: left as it is)
    };
    // A value as Plasma holds it, from wherever it is read (Plasma's settings, or the save).
    using Getter = std::function<QString(const Change &)>;
    struct Row {
        QString id, title, why, note;
        bool optional = false;
        QList<Change> changes; // config rows
        std::function<QString(const Getter &)> plasma; // what Plasma does with these values
    };

Q_SIGNALS:
    void changed();
    void edited(); // a tick changed: the page's Apply and Reset follow

private:
    QString effective(const Change &c) const;
    QString before(const Change &c) const;
    QString plasmaSide(const Change &c) const;
    void setPlasmaSide(const Row &r);
    bool differs(const Row &r) const;
    bool changedByUs(const Row &r) const;
    QStringList applyRow(const Row &r);
    void giveBackRow(const Row &r);
    void reconfigure() const;
    void setPanels();
    QString barWrite(const QString &choice, const QString &custom);

    QList<Row> m_defs;
    QVariantList m_rows;
    bool m_needed = false;
    QVariantMap m_wanted, m_initial;
    QString m_error;
    QString m_barFailed;
    int m_panelRow = -1; // the Panel row's index in m_defs
};
