#include "names.h"

#include <KLocalizedString>

#include <QDBusArgument>
#include <QDBusConnection>
#include <QDBusMessage>
#include <QDBusVariant>

#include <algorithm>

namespace
{
constexpr int Workspaces = 10; // kwin-i3's keys reach ten (src/workspaces.js MAX)
const QString Service = QStringLiteral("org.kde.KWin");
const QString Path = QStringLiteral("/VirtualDesktopManager");
const QString Interface = QStringLiteral("org.kde.KWin.VirtualDesktopManager");

QDBusMessage call(const QString &method, const QVariantList &args)
{
    auto msg = QDBusMessage::createMethodCall(Service, Path, Interface, method);
    msg.setArguments(args);
    return QDBusConnection::sessionBus().call(msg);
}
}

NamesModel::NamesModel(QObject *parent)
    : QObject(parent)
{
    for (int i = 0; i < Workspaces; ++i)
        m_names << QString();
    m_initial = m_names;
}

// KWin's own name for an unnamed desktop, in its translation domain (virtualdesktops.cpp
// defaultName: i18n("Desktop %1")), as the widget reads it (workspaces.js named()).
QString NamesModel::defaultName(int num)
{
    return i18nd("kwin", "Desktop %1", num);
}

// The desktops property is a(uss): position, id, name (virtualdesktopsdbustypes.cpp).
QList<NamesModel::Desktop> NamesModel::desktops()
{
    auto msg = QDBusMessage::createMethodCall(Service, Path, QStringLiteral("org.freedesktop.DBus.Properties"), QStringLiteral("Get"));
    msg << Interface << QStringLiteral("desktops");
    const QDBusMessage reply = QDBusConnection::sessionBus().call(msg);
    if (reply.type() != QDBusMessage::ReplyMessage)
        return {};
    const QDBusArgument arg = reply.arguments().value(0).value<QDBusVariant>().variant().value<QDBusArgument>();
    QList<std::pair<uint, Desktop>> found;
    arg.beginArray();
    while (!arg.atEnd()) {
        uint position = 0;
        Desktop d;
        arg.beginStructure();
        arg >> position >> d.id >> d.name;
        arg.endStructure();
        found.append({position, d});
    }
    arg.endArray();
    std::sort(found.begin(), found.end(), [](const auto &a, const auto &b) {
        return a.first < b.first;
    });
    QList<Desktop> out;
    for (const auto &f : found)
        out << f.second;
    return out;
}

void NamesModel::load()
{
    const QList<Desktop> list = desktops();
    for (int i = 0; i < Workspaces; ++i) {
        const int num = i + 1;
        const QString name = i < list.size() ? list[i].name.trimmed() : QString();
        // A name of its own, as the widget's named(): not empty, not KWin's default, not the number.
        m_names[i] = name.isEmpty() || name == defaultName(num) || name == QString::number(num) ? QString() : name;
    }
    m_initial = m_names;
    Q_EMIT changed();
    Q_EMIT edited();
}

void NamesModel::setName(int num, const QString &name)
{
    if (num < 1 || num > Workspaces)
        return;
    const QString n = name.trimmed().left(maxLength());
    if (m_names[num - 1] == n)
        return;
    m_names[num - 1] = n;
    Q_EMIT changed();
    Q_EMIT edited();
}

void NamesModel::save()
{
    if (!isSaveNeeded())
        return;
    QList<Desktop> list = desktops();
    // KWin not on the bus: nothing can be written, so the names stay as typed, still to apply.
    if (list.isEmpty())
        return;
    // The highest workspace given a name it has no desktop for: desktops are appended up to it,
    // unnamed, as kwin-i3 makes them (src/workspaces.js ensure), so none moves; then named by id.
    int need = 0;
    for (int i = 0; i < Workspaces; ++i)
        if (m_names[i] != m_initial[i] && !m_names[i].isEmpty() && i >= list.size())
            need = i + 1;
    if (need > list.size()) {
        for (int n = list.size(); n < need; ++n)
            call(QStringLiteral("createDesktop"), {uint(n), QString()});
        list = desktops();
    }
    for (int i = 0; i < Workspaces && i < list.size(); ++i) {
        if (m_names[i] == m_initial[i])
            continue;
        const QString name = m_names[i].isEmpty() ? defaultName(i + 1) : m_names[i];
        call(QStringLiteral("setDesktopName"), {list[i].id, name});
    }
    load();
}
