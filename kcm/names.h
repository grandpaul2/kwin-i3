#pragma once
// Workspace N's name: KWin's virtual desktop N's name, display only (docs/plan.md decision 9).
// The Workspaces tab's Name column edits it; the page's Apply writes it to KWin over D-Bus
// (setDesktopName), creating the desktops up to N first, appended as kwin-i3 makes them, when
// workspace N has none yet (KWin keeps no name for a desktop that doesn't exist). The names are
// KWin's, not kwin-i3's settings: the page's Defaults leaves them.

#include <QObject>
#include <QStringList>

class NamesModel : public QObject
{
    Q_OBJECT
    // Ten names, workspace N's at N - 1, as edited: "" for an unnamed workspace.
    Q_PROPERTY(QStringList names MEMBER m_names NOTIFY changed)
    // The longest name the column and the widget take.
    Q_PROPERTY(int maxLength READ maxLength CONSTANT)

public:
    explicit NamesModel(QObject *parent = nullptr);

    static int maxLength()
    {
        return 32;
    }
    // Reads KWin's desktops' names; a workspace with no desktop, or one with KWin's default name,
    // is unnamed. Without KWin on the bus, every workspace is.
    Q_INVOKABLE void load();
    // Workspace num's name as typed: trimmed, cut to maxLength.
    Q_INVOKABLE void setName(int num, const QString &name);
    // Writes every name that differs from what load() read; an emptied one gives the desktop back
    // KWin's default name. Then reads them again. Without KWin on the bus, writes nothing and keeps
    // the names as typed.
    void save();
    bool isSaveNeeded() const
    {
        return m_names != m_initial;
    }

Q_SIGNALS:
    void changed();
    void edited(); // a name changed: the page's Apply and Reset follow

private:
    struct Desktop {
        QString id, name;
    };
    // KWin's desktops in order (desktop N at N - 1); empty without KWin.
    static QList<Desktop> desktops();
    static QString defaultName(int num);

    QStringList m_names, m_initial;
};
