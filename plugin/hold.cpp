#include "hold.h"
#include "customtiled.h"

#include <utility>

#include <core/output.h>
#include <core/region.h>
#include <core/rendertarget.h>
#include <core/renderviewport.h>
#include <effect/effecthandler.h>
#include <opengl/glshader.h>
#include <opengl/glshadermanager.h>
#include <opengl/glvertexbuffer.h>
#include <scene/borderradius.h>
#include <scene/windowitem.h>
#include <window.h>
#include <workspace.h>

#include <KConfigGroup>
#include <KSharedConfig>

#include <QDBusConnection>
#include <QFontDatabase>
#include <QFontMetrics>
#include <QGuiApplication>
#include <QImage>
#include <QPainter>
#include <QPainterPath>
#include <QPalette>
#include <QPen>
#include <QScopeGuard>
#include <QTime>

#include <cmath>

using namespace KWin;

// The blend state as found, put back whole when this goes out of scope: on or off, and the four
// factors (KWin's item renderer sets its own per draw; anything later in the chain may not;
// a path that leaves the function changed breaks the others, which keep only RGB).
namespace
{
struct BlendState {
    BlendState()
        : on(glIsEnabled(GL_BLEND))
    {
        glGetIntegerv(GL_BLEND_SRC_RGB, &srcRgb);
        glGetIntegerv(GL_BLEND_DST_RGB, &dstRgb);
        glGetIntegerv(GL_BLEND_SRC_ALPHA, &srcAlpha);
        glGetIntegerv(GL_BLEND_DST_ALPHA, &dstAlpha);
    }
    ~BlendState()
    {
        glBlendFuncSeparate(srcRgb, dstRgb, srcAlpha, dstAlpha);
        if (on) {
            glEnable(GL_BLEND);
        } else {
            glDisable(GL_BLEND);
        }
    }
    bool on;
    GLint srcRgb = GL_ONE, dstRgb = GL_ZERO, srcAlpha = GL_ONE, dstAlpha = GL_ZERO;
};
}

// kwin-i3's settings group.
static const QString s_group = QStringLiteral("Script-kwin-i3");
static const int s_graceMs = 20; // a closing window waits this long for a neighbour; a new one for a tile
static const int s_quietMs = 3; // kwin-i3's second pass comes microseconds after the first
static const int s_landMs = 1000; // a new window still drawing its tile at the release: hidden this long at most
// Breeze's: 2.5 x smallSpacing (2 on Wayland), breezedecoration.cpp:857. Logical, unsnapped: KWin
// scales and rounds a window's radius per output (itemrenderer_opengl.cpp:190).
static const qreal s_radius = 5.0;
static const int s_eventsKeep = 500;

static QString name(EffectWindow *w)
{
    return w->caption().left(40);
}

static QString rect(const RectF &r)
{
    return QStringLiteral("%1,%2 %3x%4").arg(std::lround(r.x())).arg(std::lround(r.y())).arg(std::lround(r.width())).arg(std::lround(r.height()));
}

Hold::Hold()
    : CrossFadeEffect()
    , m_watcher(KConfigWatcher::create(KSharedConfig::openConfig(QStringLiteral("kwinrc"))))
{
    connect(m_watcher.get(), &KConfigWatcher::configChanged, this, [this](const KConfigGroup &group) {
        if (group.name() == s_group) {
            loadConfig();
        }
    });
    // KWin's reconfigure (Meta+Shift+C, or Apply with kwini3helper) reconfigures no effect by
    // itself: only a --notify write reaches one (effecthandler.cpp). So this hears it directly.
    connect(workspace(), &Workspace::configChanged, this, &Hold::loadConfig);
    loadConfig();
    // The fonts page writes several kdeglobals keys at once: read the title font once they settle.
    m_fontSettle.setSingleShot(true);
    m_fontSettle.setInterval(200);
    connect(&m_fontSettle, &QTimer::timeout, this, &Hold::loadTitleFont);
    m_globalsWatcher = KConfigWatcher::create(KSharedConfig::openConfig(QStringLiteral("kdeglobals")));
    connect(m_globalsWatcher.get(), &KConfigWatcher::configChanged, this, [this](const KConfigGroup &group) {
        if (group.name() == QLatin1String("WM") || group.name() == QLatin1String("General")) {
            m_fontSettle.start();
        }
    });
    // Plasma's fonts page writes kdeglobals without KConfig's notify and announces the change on
    // D-Bus instead (plasma-workspace kcms/fonts/fonts.cpp:132-136, refreshFonts).
    QDBusConnection::sessionBus().connect(QString(),
                                          QStringLiteral("/KDEPlatformTheme"),
                                          QStringLiteral("org.kde.KDEPlatformTheme"),
                                          QStringLiteral("refreshFonts"),
                                          this,
                                          SLOT(fontsRefreshed()));
    loadTitleFont();
    // A new instance holds nothing kwin-i3 told the last one (the saved trees, the floating set,
    // the bars): a reconfigure makes kwin-i3 ask Stats and tell it all again (kwin.js checkFrame),
    // however this one was loaded (an install, KWin's own reload). The helper asks one too.
    QMetaObject::invokeMethod(workspace(), &Workspace::reconfigure, Qt::QueuedConnection);

    m_deadline.setSingleShot(true);
    connect(&m_deadline, &QTimer::timeout, this, [this] {
        release(true);
    });
    m_quiet.setSingleShot(true);
    m_quiet.setTimerType(Qt::PreciseTimer);
    m_quiet.setInterval(s_quietMs);
    connect(&m_quiet, &QTimer::timeout, this, &Hold::queueCheck);
    m_dragCursor.setSingleShot(true);
    m_dragCursor.setInterval(500);
    connect(&m_dragCursor, &QTimer::timeout, this, [this] {
        effects->stopMouseInterception(this);
    });
    m_outlineExpiry.setSingleShot(true);
    m_outlineExpiry.setInterval(500);
    connect(&m_outlineExpiry, &QTimer::timeout, this, [this] {
        SetOutline(0, 0, 0, 0);
    });

    const auto windows = effects->stackingOrder();
    for (EffectWindow *w : windows) {
        watchWindow(w);
    }
    connect(effects, &EffectsHandler::windowAdded, this, &Hold::onAdded);
    connect(effects, &EffectsHandler::windowClosed, this, &Hold::onClosed);
    connect(effects, &EffectsHandler::windowDeleted, this, &Hold::onDeleted);

    // What the effect draws about focus follows kwin-i3's tree, never KWin's active window
    // (plan.md, "Focus"; i3's x.c:498-512): SetFocused says which window that is.

    QDBusConnection::sessionBus().registerObject(QStringLiteral("/kwini3hold"), QStringLiteral("net.local.kwini3hold"), this, QDBusConnection::ExportAllSlots);
    // kwin-i3 draws no frame of its own without this effect: KWin's
    // reconfigure is how it hears that the effect came or went (it asks Stats on every one).
    QMetaObject::invokeMethod(workspace(), &Workspace::reconfigure, Qt::QueuedConnection);
}

Hold::~Hold()
{
    QDBusConnection::sessionBus().unregisterObject(QStringLiteral("/kwini3hold"));
    effects->stopMouseInterception(this);
    releaseAll();
    resetRadii();
    if (workspace()) {
        QMetaObject::invokeMethod(workspace(), &Workspace::reconfigure, Qt::QueuedConnection);
    }
}

bool Hold::supported()
{
    return effects->isOpenGLCompositing();
}

void Hold::reconfigure(ReconfigureFlags)
{
    loadConfig();
}

void Hold::loadConfig()
{
    m_bannersStale = true;
    m_bandsImage.active = -2; // the colours may have changed: drawn again
    for (auto &[id, bar] : m_bars) {
        bar.width = -1; // the colours may have changed
    }
    auto config = m_watcher->config();
    config->reparseConfiguration();
    const KConfigGroup group = config->group(s_group);
    m_enabled = group.readEntry("holdEnabled", true);
    m_timeoutMs = group.readEntry("holdTimeoutMs", 200); // tests raise it to capture mid-hold
    // Out of its range (10-2000 ms, settings.js), the default, as the script reads it (§11): a
    // layout never waits longer than 2 s, nor not at all (a negative timer never fires).
    if (m_timeoutMs < 10 || m_timeoutMs > 2000) {
        m_timeoutMs = 200;
    }
    // The frame's keys (src/settings.js); not affected by holdEnabled.
    const int fw = group.readEntry("frameWidth", 1);
    m_frameWidth = fw >= 1 && fw <= 10 ? fw : 1;
    const auto colour = [&group](const char *key, const QColor &def) {
        const QColor c(group.readEntry(key, def.name()));
        return c.isValid() ? QColor(c.red(), c.green(), c.blue()) : def; // opaque whatever it says
    };
    m_frameColour[0] = colour("frameActive", QColor(0x4c, 0x78, 0x99));
    m_frameColour[1] = colour("frameInactive", QColor(0x33, 0x33, 0x33));
    // An indicator colour left empty (the default for the unfocused class) is its class's
    // frame colour, read at paint time: invalid here.
    const auto optColour = [&group](const char *key, const QColor &def) {
        const QString text = group.readEntry(key, def.isValid() ? def.name() : QString());
        const QColor c(text);
        return text.isEmpty() ? QColor() : c.isValid() ? QColor(c.red(), c.green(), c.blue()) : def;
    };
    m_indicatorColour[0] = optColour("frameIndicatorActive", QColor(0x3d, 0xae, 0xe9));
    m_indicatorColour[1] = optColour("frameIndicatorInactive", QColor());
    m_frameOnFloating = group.readEntry("frameOnFloating", false);
    m_roundedCorners = group.readEntry("roundedCorners", false);
    const QString titleFont = group.readEntry("titleFont", QString());
    if (titleFont != m_titleFontSetting) {
        m_titleFontSetting = titleFont;
        loadTitleFont();
    }
    updateRadii();
    effects->addRepaintFull();
    if (!m_enabled) {
        releaseAll();
    }
}

// ---- windows and their signals --------------------------------------------------------------

void Hold::watchWindow(EffectWindow *w)
{
    connect(w, &EffectWindow::windowFrameGeometryAboutToChange, this, &Hold::onAboutToChange);
    connect(w, &EffectWindow::windowFrameGeometryChanged, this, &Hold::queueCheck);
    // The frame is outside the window: nothing repaints it but this (the old ring and the new).
    connect(w, &EffectWindow::windowFrameGeometryChanged, this, [this](EffectWindow *w, const RectF &old) {
        repaintRing(w, old);
        repaintRing(w, w->frameGeometry());
    });
    const auto ringChanged = [this](EffectWindow *w) {
        repaintRing(w, w->frameGeometry());
    };
    // The radius on signals, not in a paint hook: setDecoration has just reset it (before this
    // signal), and the paint hooks don't run once nothing is framed (the last window fullscreen).
    // These, the tile signals below and loadConfig are every way into or out of framed().
    const auto radiusChanged = [this](EffectWindow *w) {
        updateRadius(w);
        repaintRing(w, w->frameGeometry());
    };
    connect(w, &EffectWindow::windowDecorationChanged, this, radiusChanged);
    connect(w, &EffectWindow::windowFullScreenChanged, this, radiusChanged);
    connect(w, &EffectWindow::minimizedChanged, this, radiusChanged);
    connect(w, &EffectWindow::windowDesktopsChanged, this, ringChanged);
    connect(w, &EffectWindow::windowHiddenChanged, this, ringChanged);
    if (Window *win = w->window()) {
        QPointer<EffectWindow> qp(w);
        const auto tileChanged = [this, qp] {
            if (qp) {
                updateRadius(qp);
                repaintRing(qp, qp->frameGeometry());
            }
        };
        connect(win, &Window::tileChanged, this, tileChanged);
        connect(win, &Window::requestedTileChanged, this, tileChanged);
    }
    connect(w, &EffectWindow::minimizedChanged, this, &Hold::queueCheck);
    connect(w, &EffectWindow::windowDesktopsChanged, this, &Hold::queueCheck);
    connect(w, &EffectWindow::windowHiddenChanged, this, &Hold::queueCheck);
    connect(w, &EffectWindow::windowStartUserMovedResized, this, [this](EffectWindow *w) {
        m_dragging.append(w);
    });
    connect(w, &EffectWindow::windowFinishUserMovedResized, this, [this](EffectWindow *w) {
        m_dragging.removeAll(w);
    });
    updateRadius(w); // one already tiled when it comes (a rule, a restored session)
}

void Hold::onAdded(EffectWindow *w)
{
    watchWindow(w);
    // Glide opens it tilted (its own quads, glide.cpp:109-151), which a ring drawn from the paint
    // data can't follow: none until Glide lets it go (paintWindow). Ahead of the hold's own
    // checks: the ring is drawn with the hold off too.
    if (effects->isEffectLoaded(QStringLiteral("glide"))) {
        m_opening.insert(w);
    }
    if (!m_enabled || !supported()) {
        return;
    }
    // Hidden until a tile places it, or 20 ms: kwin-i3 places it a turn later, and without this
    // the window would show at KWin's default spot for a frame. Not dialogs, modal or transient
    // windows (a Wayland transient is still "Normal" by type): kwin-i3 floats them.
    Window *win = w->window();
    if (win && win->isInternal()) {
        return; // KWin's own windows and kwini3helper's gap strips: nothing kwin-i3 places
    }
    const bool transient = w->isDialog() || w->isModal() || (win && win->transientFor());
    if (w->isNormalWindow() && !transient && shown(w) && !w->isFullScreen() && !w->isDeleted()) {
        hide(w, s_graceMs);
    }
}

void Hold::onClosed(EffectWindow *w)
{
    m_dragging.removeAll(w);
    repaintRing(w, w->frameGeometry());
    if (m_hidden.remove(w)) { // never shown: nothing to keep on screen
        note(QStringLiteral("close %1: never shown").arg(name(w)));
        m_held.remove(w);
        queueCheck();
        return;
    }
    if (!m_enabled || !supported()) {
        return;
    }
    if (auto it = m_held.find(w); it != m_held.end()) {
        if (!it->closed) {
            it->closed = true; // keeps its snapshot; counts as settled
            w->refWindow();
            grabClose(w);
            note(QStringLiteral("close %1: kept, held already").arg(name(w)));
        }
        queueCheck();
        return;
    }
    if (!tiled(w) || !shown(w) || w->isFullScreen()) {
        return;
    }
    w->refWindow();
    grabClose(w);
    if (m_open) {
        Held h;
        h.closed = true;
        m_held.insert(w, h);
        ++m_stats.closeHoldsKept;
        note(QStringLiteral("close %1: kept, hold open").arg(name(w)));
        restartQuiet();
        return;
    }
    // Pending: its neighbours' aboutToChange, if any, promotes it (ensureOpen); else let it go.
    note(QStringLiteral("close %1: kept %2 ms for a neighbour").arg(name(w)).arg(s_graceMs));
    m_pendingClose.insert(w);
    QPointer<EffectWindow> qp(w);
    QTimer::singleShot(s_graceMs, this, [this, qp] {
        if (qp && m_pendingClose.remove(qp)) {
            ++m_stats.closeHoldsDropped;
            note(QStringLiteral("close %1: dropped, no neighbour moved").arg(name(qp)));
            qp->unrefWindow();
        }
    });
}

// Kept as it was, not shrunk and faded by a close animation (Scale, Plasma's default) while its
// neighbours grow: an effect that grabs the close has the others leave it alone, and Scale cancels
// one already running (scale/package/contents/code/main.js:133, :165 in 6.7.5). One another
// effect already grabbed stays that effect's.
void Hold::grabClose(EffectWindow *w)
{
    if (!w->data(WindowClosedGrabRole).value<void *>()) {
        w->setData(WindowClosedGrabRole, QVariant::fromValue(static_cast<void *>(this)));
    }
}

void Hold::onDeleted(EffectWindow *w)
{
    m_floating.remove(w->internalId().toString());
    m_floated.remove(w->internalId().toString());
    m_rings.remove(w->internalId().toString());
    eraseBars(w->internalId().toString());
    m_indicatorShown.remove(w->internalId().toString());
    m_rounded.remove(w->internalId().toString());
    m_held.remove(w);
    m_hidden.remove(w);
    m_opening.remove(w);
    m_drawn.remove(w);
    m_pendingClose.remove(w);
    m_dragging.removeAll(w);
    queueCheck();
}

void Hold::onAboutToChange(EffectWindow *w)
{
    if (!m_enabled || !supported()) {
        return;
    }
    if (auto hidden = m_hidden.find(w); hidden != m_hidden.end()) {
        if (m_held.contains(w)) { // already joined
            restartQuiet();
            queueCheck();
            return;
        }
        if (tiled(w) && shown(w)) { // its tile places it: join, still hidden, no snapshot
            Held h;
            h.joined = true;
            m_held.insert(w, h);
            note(QStringLiteral("new %1: joined, its tile places it").arg(name(w)));
            ensureOpen();
            restartQuiet();
            queueCheck();
        } else if (hidden->named) { // kwin-i3 moving it to its output or desktop: not placed yet
            note(QStringLiteral("new %1: moved, still hidden").arg(name(w)));
        } else { // placed by other means (floated): show it
            note(QStringLiteral("new %1: shown, not tiled").arg(name(w)));
            unhide(w);
        }
        return;
    }
    if (!eligible(w)) {
        return;
    }
    if (!m_held.contains(w)) {
        Held h;
        h.frame = w->frameGeometry();
        note(QStringLiteral("snapshot %1 at %2").arg(name(w), rect(h.frame)));
        snapshot(w);
        h.snapshot = true;
        m_held.insert(w, h);
        ensureOpen();
    }
    restartQuiet();
    queueCheck();
}

// ---- tests on windows -------------------------------------------------------------------------

// In i3's tiling layout: in one of kwin-i3's tiles, or in a container floated whole (SetFloated),
// whose windows i3 renders with the rest of the tree, in one go (x_push_changes): its resize, a
// close inside it and a window opening into it are held as a tiled layout's.
bool Hold::tiled(EffectWindow *w) const
{
    Window *win = w->window();
    return win && (win->requestedTile() || win->tile() || m_floated.contains(w->internalId().toString()));
}

// isHidden() leaves Show Desktop out (KWin window.cpp:4521): Plasma's edit mode and Peek hide
// every window that way, and a tile closing then must not be held.
bool Hold::shown(EffectWindow *w) const
{
    return w->isOnCurrentDesktop() && w->isOnCurrentActivity() && !w->isMinimized() && !w->isHidden() && !w->isHiddenByShowDesktop();
}

bool Hold::outputDragged(EffectWindow *w) const
{
    for (const QPointer<EffectWindow> &d : m_dragging) {
        if (d && d->screen() == w->screen()) {
            return true;
        }
    }
    return false;
}

bool Hold::eligible(EffectWindow *w) const
{
    return tiled(w) && shown(w) && !w->isFullScreen() && !w->isDeleted() && w->screen() && !w->bufferGeometry().isEmpty() && !outputDragged(w);
}

// The frame is where KWin asked it to be (within a device pixel): no configure outstanding.
bool Hold::settled(EffectWindow *w) const
{
    Window *win = w->window();
    if (!win) {
        return true;
    }
    const RectF a = win->frameGeometry(), b = win->moveResizeGeometry();
    const qreal scale = w->screen() ? w->screen()->scale() : 1.0;
    auto near = [scale](qreal x, qreal y) {
        return std::abs((x - y) * scale) < 0.51;
    };
    return near(a.x(), b.x()) && near(a.y(), b.y()) && near(a.width(), b.width()) && near(a.height(), b.height());
}

// ---- the transaction --------------------------------------------------------------------------

void Hold::snapshot(EffectWindow *w)
{
    QElapsedTimer t;
    t.start();
    m_snapshotting = true; // drawWindow: the plain chain, not our snapshot-only path
    redirect(w);
    m_snapshotting = false;
    const double ms = t.nsecsElapsed() / 1e6;
    ++m_stats.snapshots;
    m_stats.lastSnapshotMs = ms;
    m_stats.maxSnapshotMs = std::max(m_stats.maxSnapshotMs, ms);
}

void Hold::hide(EffectWindow *w, int limitMs)
{
    Hidden h;
    h.effect = std::make_shared<ItemEffect>(w->windowItem());
    h.since.start();
    h.limitMs = limitMs;
    m_hidden.insert(w, h);
    ++m_stats.newHidden;
    note(QStringLiteral("new %1: hidden until placed").arg(name(w)));
    armHidden(w, limitMs);
    effects->addRepaintFull();
}

// Shown when its limit runs out without a tile; a limit raised meanwhile (HoldNew) waits on.
void Hold::armHidden(EffectWindow *w, int ms)
{
    QPointer<EffectWindow> qp(w);
    QTimer::singleShot(ms, this, [this, qp] {
        if (!qp) {
            return;
        }
        auto it = m_hidden.find(qp);
        if (it == m_hidden.end() || m_held.contains(qp)) {
            return;
        }
        const int left = it->limitMs - int(it->since.elapsed());
        if (left > 0) {
            armHidden(qp, left);
            return;
        }
        note(it->landing ? QStringLiteral("new %1: shown, not landed in %2 ms").arg(name(qp)).arg(it->limitMs)
                         : QStringLiteral("new %1: shown, no tile in %2 ms").arg(name(qp)).arg(it->limitMs));
        unhide(qp);
    });
}

void Hold::HoldNew(const QString &id, int ms)
{
    ms = std::min(ms, 1000); // kwin-i3 asks 200: a larger ask would keep a window unseen
    EffectWindow *w = nullptr;
    const auto windows = effects->stackingOrder();
    for (EffectWindow *x : windows) {
        if (x->internalId().toString() == id) {
            w = x;
        }
    }
    if (!w || w->isDeleted()) {
        return;
    }
    auto it = m_hidden.find(w);
    if (ms <= 0) { // placed: shown now, unless its tile has it (the release shows it)
        if (it != m_hidden.end() && !m_held.contains(w)) {
            note(QStringLiteral("new %1: shown, placed by kwin-i3").arg(name(w)));
            unhide(w);
        }
        return;
    }
    if (!m_enabled || !supported()) {
        return;
    }
    if (it != m_hidden.end()) {
        it->limitMs = std::max(it->limitMs, ms);
        it->named = true;
        note(QStringLiteral("new %1: hidden up to %2 ms, kwin-i3 moves it").arg(name(w)).arg(it->limitMs));
        return;
    }
    if (m_held.contains(w) || !shown(w) || w->isFullScreen()) {
        return;
    }
    hide(w, ms);
    m_hidden[w].named = true;
}

void Hold::unhide(EffectWindow *w)
{
    auto it = m_hidden.find(w);
    if (it == m_hidden.end()) {
        return;
    }
    const double ms = it->since.nsecsElapsed() / 1e6;
    m_stats.lastHiddenMs = ms;
    m_stats.maxHiddenMs = std::max(m_stats.maxHiddenMs, ms);
    m_hidden.erase(it);
    effects->addRepaintFull();
}

void Hold::ensureOpen()
{
    if (m_open) {
        return;
    }
    m_open = true;
    m_started.start();
    m_deadline.start(m_timeoutMs);
    ++m_stats.transactions;
    note(QStringLiteral("open (%1 closing waited)").arg(m_pendingClose.size()));
    // Closing windows waiting for exactly this.
    const auto pending = m_pendingClose.values();
    m_pendingClose.clear();
    for (EffectWindow *w : pending) {
        Held h;
        h.closed = true;
        m_held.insert(w, h);
        ++m_stats.closeHoldsKept;
    }
    effects->addRepaintFull();
}

void Hold::restartQuiet()
{
    m_quiet.start();
}

void Hold::queueCheck()
{
    if (m_checkQueued) {
        return;
    }
    m_checkQueued = true;
    QMetaObject::invokeMethod(
        this,
        [this] {
            m_checkQueued = false;
            check();
        },
        Qt::QueuedConnection);
}

// Never synchronous (a same-size move settles inside the call that made it, before the next
// window's aboutToChange): queued, after whatever caused it has returned.
void Hold::check()
{
    const auto hidden = m_hidden.keys();
    for (EffectWindow *w : hidden) {
        if (m_hidden[w].landing && settled(w)) {
            note(QStringLiteral("new %1: landed in its tile").arg(name(w)));
            unhide(w);
        }
    }
    if (!m_open) {
        return;
    }
    bool all = true;
    for (auto it = m_held.begin(); it != m_held.end(); ++it) {
        EffectWindow *w = it.key();
        Held &h = it.value();
        if (h.closed || h.settledHidden) {
            continue;
        }
        if (!shown(w)) {
            // Gone to another desktop or minimized: it will never acknowledge, so it counts as
            // settled, but its snapshot stays on screen (a hidden window leaves the stacking
            // order, and its slot would show wallpaper while the neighbours are still held).
            if (h.snapshot) {
                h.visible.emplace(w,
                                  EffectWindow::PAINT_DISABLED | EffectWindow::PAINT_DISABLED_BY_DESKTOP | EffectWindow::PAINT_DISABLED_BY_MINIMIZE
                                      | EffectWindow::PAINT_DISABLED_BY_ACTIVITY);
            }
            h.settledHidden = true;
            continue;
        }
        if (!settled(w)) {
            all = false;
        }
    }
    if (!all || m_quiet.isActive()) {
        return;
    }
    release(false);
}

void Hold::release(bool timedOut)
{
    if (!m_open) {
        return;
    }
    m_open = false;
    m_deadline.stop();
    m_quiet.stop();
    // The bars told while it held, now that the windows take their new places too.
    for (const BarCall &c : std::exchange(m_barsHeld, {})) {
        SetBar(c.id, c.dx, c.dy, c.width, c.height, c.stacked, c.active, c.cls, c.titles);
    }
    const double ms = m_started.nsecsElapsed() / 1e6;
    m_stats.lastMs = ms;
    m_stats.maxMs = std::max(m_stats.maxMs, ms);
    if (timedOut) {
        ++m_stats.timeouts;
    }
    QStringList late; // the ones a timeout gave up on
    if (timedOut) {
        for (auto it = m_held.cbegin(); it != m_held.cend(); ++it) {
            if (!it->closed && !it->settledHidden && !settled(it.key())) {
                late << name(it.key()) + QStringLiteral(" at ") + rect(it.key()->frameGeometry());
            }
        }
    }
    note(QStringLiteral("release after %1 ms, %2 held%3")
             .arg(ms, 0, 'f', 1)
             .arg(m_held.size())
             .arg(timedOut ? QStringLiteral(", TIMED OUT waiting for ") + late.join(QStringLiteral("; ")) : QString()));
    // Taken out whole: unrefWindow can delete a window, and windowDeleted then edits these lists.
    // One container only: a second copy would detach, and its visible refs (reset below) would
    // not be these, which then outlived the window (a use after free).
    QHash<EffectWindow *, Held> held = std::exchange(m_held, {});
    for (auto it = held.cbegin(); it != held.cend(); ++it) {
        if (it->snapshot) {
            unredirect(it.key());
        }
    }
    // A new window shown before its app has drawn its tile would be drawn where KWin first put it
    // (floating, title bar and all: KWin moves it only with the new frame). i3 shows a new window
    // in its tile from the start (x.c:1107, then the map at :1156); one still drawing stays hidden
    // until it lands, its tile empty meanwhile, as i3's frame is before the app draws.
    for (auto it = held.cbegin(); it != held.cend(); ++it) {
        if (!it->joined) {
            continue;
        }
        auto hidden = m_hidden.find(it.key());
        if (hidden == m_hidden.end() || settled(it.key())) {
            unhide(it.key());
            continue;
        }
        hidden->landing = true;
        hidden->limitMs = int(hidden->since.elapsed()) + s_landMs;
        note(QStringLiteral("new %1: still drawing its tile, hidden up to %2 ms more").arg(name(it.key())).arg(s_landMs));
        armHidden(it.key(), s_landMs);
    }
    // Visible refs before the closed windows' refs: unrefWindow can delete the window and its
    // item, and a visible ref dying later would touch it (a window sent away, then closed, in
    // one hold).
    for (auto it = held.begin(); it != held.end(); ++it) {
        it->visible.reset();
    }
    for (auto it = held.cbegin(); it != held.cend(); ++it) {
        if (it->closed) {
            it.key()->unrefWindow();
        }
    }
    effects->addRepaintFull();
}

void Hold::releaseAll()
{
    release(false);
    const auto pending = m_pendingClose.values();
    m_pendingClose.clear();
    for (EffectWindow *w : pending) {
        ++m_stats.closeHoldsDropped;
        w->unrefWindow();
    }
    const auto hidden = m_hidden.keys();
    for (EffectWindow *w : hidden) {
        unhide(w);
    }
}

// ---- painting ---------------------------------------------------------------------------------

bool Hold::holding() const
{
    return m_open || !m_hidden.isEmpty();
}

// While a framed window is shown or painted, for the paint hooks; the screen-wide repaint only while holding.
// Per paint and window: cheap checks first (holding, a drop, the mode), then the stacking order
// until the first shown ring; ringed() builds a window's id string only for a framed window. Kept
// as is: the allocations happen only when every framed window's ring
// is hidden whole (hideEdgeBorders), a setup too rare for a cache.
bool Hold::isActive() const
{
    if (holding() || !m_drop.isEmpty() || !m_bands.isEmpty() || !m_mode.isEmpty() || !m_outline.isEmpty()) {
        return true;
    }
    const auto windows = effects->stackingOrder();
    for (EffectWindow *w : windows) {
        // A group's bar too: in the titlebars and bare looks no window has a ring, and the
        // effect would sit out of the paint chain and draw no bar. And a window not shown that
        // KWin paints all the same, while an effect holds it visible (Slide's departing desktop,
        // Window Aperture's Show Desktop): its item is visible exactly then (6.7.5
        // scene/windowitem.cpp:160-192), and its ring goes with it.
        if ((ringed(w) || hasBar(w)) && (shown(w) || w->windowItem()->isVisible())) {
            return true;
        }
    }
    return false;
}

// Late in the chain, after Slide (50, slide.h:197): the ring and a held snapshot are drawn with
// the paint data the effects before this one gave the window (Slide's offset during a desktop
// switch, Scale's opening, a fade), so they move with it. At the default 0 this effect would run
// first and draw the ring at the window's own place while Slide draws the window elsewhere
// (seen live).
int Hold::requestedEffectChainPosition() const
{
    return 90;
}

// A fullscreen game or video scans out directly unless a hold is on.
bool Hold::blocksDirectScanout() const
{
    return holding();
}

void Hold::prePaintScreen(ScreenPrePaintData &data)
{
    if (holding()) {
        data.mask |= PAINT_SCREEN_WITH_TRANSFORMED_WINDOWS;
    }
    effects->prePaintScreen(data);
}

void Hold::prePaintWindow(RenderView *view, EffectWindow *w, WindowPrePaintData &data)
{
    // Transformed: painted beyond its own rect (a snapshot at its old frame, or its ring), with
    // the region still visible at its place in the stack (WorkspaceScene::paintSimpleScreen).
    if (m_held.contains(w) || m_hidden.contains(w) || ringed(w) || hasBar(w)) {
        data.setTransformed();
    }
    effects->prePaintWindow(view, w, data);
}

PaintResult Hold::paintWindow(const RenderTarget &renderTarget,
                              const RenderViewport &viewport,
                              EffectWindow *w,
                              int mask,
                              const Region &deviceRegion,
                              WindowPaintData &data)
{
    if (auto it = m_held.constFind(w); it != m_held.cend() && it->snapshot) {
        // CrossFadeEffect draws the snapshot over the window's current frame; put it back on
        // the old one. toMatrix is translate-then-scale about the current frame's top left.
        const RectF cur = w->frameGeometry(), old = it->frame;
        if (cur.width() > 0 && cur.height() > 0) {
            data.translate(old.x() - cur.x(), old.y() - cur.y());
            data.setXScale(data.xScale() * old.width() / cur.width());
            data.setYScale(data.yScale() * old.height() / cur.height());
        }
        data.setCrossFadeProgress(0); // the snapshot only, never the live window
    }
    KI3_PAINT(effects->paintWindow(renderTarget, viewport, w, mask, deviceRegion, data));
    const bool hidden = m_hidden.contains(w), barred = hasBar(w);
    bool ringedNow = ringed(w);
    // Opening under Glide (onAdded): while an effect draws the window from its own copy (an item
    // effect on its window item, scene/item.cpp:705; Glide's from windowAdded to its last frame,
    // glide.cpp:161-166), no ring. A hidden window holds the hold's own item effect, and a held
    // one its snapshot's, so neither tells: both wait. The first paint without one ends it, and
    // the whole ring is repainted next frame (this paint was clipped to the window's rect, as at
    // the end of any animation, trackDrawn); Glide repaints the window on its last frame.
    if (!hidden && !m_held.contains(w)) {
        if (auto it = m_opening.find(w); it != m_opening.end()) {
            if (w->windowItem()->hasEffects()) {
                ringedNow = false;
            } else {
                m_opening.erase(it);
                if (ringedNow) {
                    const RectF cur = w->frameGeometry();
                    m_ringDamage.append(
                        {QPointer<EffectWindow>(w),
                         RectF(cur.x() + data.xTranslation(), cur.y() + data.yTranslation(), cur.width() * data.xScale(), cur.height() * data.yScale())});
                }
            }
        }
    }
    if ((ringedNow || barred) && !hidden && !m_held.contains(w)) {
        trackDrawn(w, data);
    }
    if (ringedNow && !hidden) {
        paintFrame(renderTarget, viewport, w, deviceRegion, data);
    }
    if (!hidden && !w->isDeleted() && barred) {
        paintBars(renderTarget, viewport, w, deviceRegion, data);
    }
    if (!m_mode.isEmpty() && !m_focusedId.isEmpty() && w->internalId().toString() == m_focusedId && !w->isDeleted() && !m_hidden.contains(w)) {
        paintBanner(renderTarget, viewport, w, deviceRegion, data);
    }
    KI3_PAINTED;
}

// i3's bar shows the mode's name; here a banner in the focused window, in the
// look of the settings page's inline messages: the frame's active colour, white text, rounded.
// Drawn once as an image at the output's scale and kept as a texture; placed at the top centre
// of wherever the window is drawn, in device pixels, as the ring is. KWin 6.7.5 gives an effect
// no way to draw an offscreen QML scene of its own (OffscreenQuickView has no texture access in
// its public header), so the banner is a plain textured quad.
void Hold::paintBanner(const RenderTarget &renderTarget,
                       const RenderViewport &viewport,
                       EffectWindow *w,
                       const Region &deviceRegion,
                       const WindowPaintData &data)
{
    const double scale = viewport.scale();
    if (m_bannersStale) {
        m_banners.clear();
        m_bannersStale = false;
    }
    Banner &banner = m_banners[scale];
    if (!banner.texture) {
        // i3's bar shows only the mode's name ("resize", i3bar xcb.c draw_button); here with the
        // way out.
        const QString text = QStringLiteral("Resize (Esc)");
        QFont font = QGuiApplication::font();
        const QFontMetrics fm(font);
        const int pad = 10, height = fm.height() + 2 * pad, width = fm.horizontalAdvance(text) + 3 * pad;
        QImage img(QSize(std::lround(width * scale), std::lround(height * scale)), QImage::Format_ARGB32_Premultiplied);
        img.setDevicePixelRatio(scale);
        img.fill(Qt::transparent);
        QPainter p(&img);
        p.setRenderHint(QPainter::Antialiasing);
        QColor bg = m_frameColour[0];
        bg.setAlphaF(0.94);
        p.setPen(QPen(m_frameColour[0].lighter(135), 1));
        p.setBrush(bg);
        p.drawRoundedRect(QRectF(0.5, 0.5, width - 1, height - 1), 6, 6);
        p.setPen(Qt::white);
        p.setFont(font);
        p.drawText(QRect(0, 0, width, height), Qt::AlignCenter, text);
        p.end();
        banner.texture = GLTexture::upload(img);
        banner.size = img.size();
    }
    if (!banner.texture) {
        return;
    }
    const RectF cur = w->frameGeometry();
    const RectF drawn(cur.x() + data.xTranslation(), cur.y() + data.yTranslation(), cur.width() * data.xScale(), cur.height() * data.yScale());
    if (drawn.width() * scale < banner.size.width() + 8) {
        return; // too narrow a window for the banner
    }
    const int x = std::lround(drawn.x() * scale + (drawn.width() * scale - banner.size.width()) / 2);
    const int y = std::lround((drawn.y() + 12) * scale);
    // Only what this paint may touch, as the tab bars: KWin scissors no effect's own draws, and a
    // partial repaint would blend the whole banner again over pixels that already hold it.
    const QPoint origin = viewport.scaledRenderRect().topLeft();
    const Rect device(x - origin.x(), y - origin.y(), banner.size.width(), banner.size.height());
    const Region visible = deviceRegion & device;
    const double opacity = std::clamp(data.opacity(), 0.0, 1.0);
    if (visible.isEmpty() || opacity <= 0.0) {
        return;
    }
    ShaderBinder binder(ShaderTrait::MapTexture | ShaderTrait::TransformColorspace | ShaderTrait::Modulate);
    binder.shader()->setColorspaceUniforms(ColorDescription::sRGB, renderTarget.colorDescription(), RenderingIntent::Perceptual);
    binder.shader()->setUniform(GLShader::Vec4Uniform::ModulationConstant, QVector4D(opacity, opacity, opacity, opacity));
    const BlendState kept;
    glEnable(GL_BLEND);
    glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA); // premultiplied, as the image is
    banner.texture->bind();
    for (const Rect &r : visible.rects()) {
        QMatrix4x4 mvp = viewport.projectionMatrix();
        mvp.translate(r.x() + origin.x(), r.y() + origin.y());
        binder.shader()->setUniform(GLShader::Mat4Uniform::ModelViewProjectionMatrix, mvp);
        const RectF source(r.x() - device.x(), r.y() - device.y(), r.width(), r.height());
        banner.texture->render(source, Region::infinite(), QSizeF(r.width(), r.height()));
    }
    banner.texture->unbind();
}

void Hold::SetMode(const QString &mode)
{
    if (m_mode == mode) {
        return;
    }
    m_mode = mode;
    note(mode.isEmpty() ? QStringLiteral("mode: off") : QStringLiteral("mode: %1").arg(mode));
    effects->addRepaintFull();
}

// A floating window kwin-i3 took the decoration of, with frameOnFloating: the frame in the
// floating colours. Not one that draws its own title bar (its decoration policy is the
// client's), not fullscreen, not minimized.
bool Hold::floatingFramed(EffectWindow *w) const
{
    Window *win = w->window();
    if (!m_frameOnFloating || !win || w->isDeleted() || w->isFullScreen() || w->isMinimized() || w->hasDecoration() || !w->isNormalWindow()) {
        return false;
    }
    return win->noBorder() && m_floating.contains(w->internalId().toString());
}

bool Hold::ringed(EffectWindow *w) const
{
    if (!((m_tiledRing && framed(w)) || floatingFramed(w))) {
        return false;
    }
    const auto it = m_rings.constFind(w->internalId().toString());
    return it == m_rings.cend() || it->hidden != (Left | Right | Top | Bottom);
}

Hold::Ring Hold::ringOf(EffectWindow *w) const
{
    const auto it = m_rings.constFind(w->internalId().toString());
    if (it != m_rings.cend()) {
        return *it;
    }
    Ring r; // not told its class (yet): the tree's focus decides, as SetRing would
    r.cls = !m_focusedId.isEmpty() && w->internalId().toString() == m_focusedId ? 0 : 1;
    return r;
}

void Hold::SetFocused(const QString &id)
{
    if (id == m_focusedId) {
        return;
    }
    const QString was = m_focusedId;
    m_focusedId = id;
    if (!was.isEmpty()) {
        repaintRingOf(was);
    }
    if (!id.isEmpty()) {
        repaintRingOf(id);
    }
    // The tree's focus moved on: a split key's indicator goes (ShowIndicator, L4), also for a
    // window on a workspace no longer shown, which SetRing skips.
    for (auto it = m_indicatorShown.begin(); it != m_indicatorShown.end();) {
        if (*it != id) {
            repaintRingOf(*it);
            it = m_indicatorShown.erase(it);
        } else {
            ++it;
        }
    }
    if (!m_mode.isEmpty()) {
        effects->addRepaintFull(); // the banner moves with it
    }
}

void Hold::SetRing(const QString &id, const QString &cls, const QString &indicator, const QString &hidden)
{
    // The split key's indicator goes once the window isn't focused or alone any more (ShowIndicator).
    if (cls != QLatin1String("focused") || indicator.isEmpty()) {
        m_indicatorShown.remove(id);
    }
    if (cls.isEmpty()) {
        m_rings.remove(id);
    } else if (!windowById(id)) {
        return; // gone already (an async call crossing its deletion): kept, it never left
    } else {
        Ring r;
        r.cls = cls == QLatin1String("focused") ? 0 : 1;
        r.indicator = indicator == QLatin1String("right") ? Right : indicator == QLatin1String("bottom") ? Bottom : 0;
        const QStringList sides = hidden.split(QLatin1Char(' '), Qt::SkipEmptyParts);
        for (const QString &s : sides) {
            r.hidden |= s == QLatin1String("left") ? Left
                : s == QLatin1String("right")      ? Right
                : s == QLatin1String("top")        ? Top
                : s == QLatin1String("bottom")     ? Bottom
                                                   : 0;
        }
        m_rings.insert(id, r);
    }
    repaintRingOf(id);
}

void Hold::SetBar(const QString &id, int dx, int dy, int width, int height, bool stacked, int active, const QString &cls, const QString &titles)
{
    if (m_open) {
        m_barsHeld << BarCall{id, dx, dy, width, height, stacked, active, cls, titles};
        return;
    }
    EffectWindow *w = windowById(barWindow(id));
    if (w) {
        repaintBar(w, id); // where it was
    }
    if (titles.isEmpty() || height <= 0 || width <= 0) {
        if (m_bars.count(id)) {
            effects->makeOpenGLContextCurrent(); // its texture goes with it
            m_bars.erase(id);
        }
        return;
    }
    if (!w) {
        return; // gone already (an async call crossing its deletion)
    }
    TabBar &bar = m_bars[id];
    bar.dx = dx;
    bar.dy = dy;
    bar.w = width;
    bar.height = height;
    bar.stacked = stacked;
    bar.active = active;
    const QStringList clsWords = cls.split(QLatin1Char(' '), Qt::SkipEmptyParts);
    bar.cls = clsWords.value(0) == QLatin1String("focused") ? 0 : 1;
    bar.round = clsWords.contains(QLatin1String("round"));
    bar.fillLeft = clsWords.contains(QLatin1String("fill-left"));
    bar.fillRight = clsWords.contains(QLatin1String("fill-right"));
    bar.titles = titles.split(QChar(0x1f));
    bar.span = m_barSpan.contains(id);
    bar.ratio = m_barSpan.value(id, 1);
    bar.width = -1; // drawn again at the next paint, where GL is current
    repaintBar(w, id);
}

void Hold::SetMemo(const QString &desktop, const QString &json)
{
    if (json.isEmpty()) {
        m_memo.remove(desktop);
    } else {
        m_memo.insert(desktop, json);
    }
}

void Hold::ClearBars()
{
    m_barsHeld.clear();
    for (auto &[id, bar] : m_bars) {
        if (EffectWindow *w = windowById(barWindow(id))) {
            repaintBar(w, id);
        }
    }
    effects->makeOpenGLContextCurrent();
    m_bars.clear();
}

RectF Hold::barRect(const TabBar &bar, const RectF &frame) const
{
    return RectF(frame.x() + bar.dx, frame.y() + bar.dy, bar.span ? std::max(1.0, frame.width() * bar.ratio) : bar.w, bar.height);
}

void Hold::SetBarSpan(const QString &id, bool on, int ratio)
{
    const double r = ratio / 100000.0;
    if (on && r > 0) {
        m_barSpan.insert(id, r);
    } else {
        m_barSpan.remove(id);
    }
    const auto it = m_bars.find(id);
    if (it == m_bars.end()) {
        return;
    }
    it->second.span = on && r > 0;
    it->second.ratio = r > 0 ? r : 1;
    it->second.width = -1; // drawn again at the next paint
    if (EffectWindow *w = windowById(barWindow(id))) {
        repaintBar(w, id);
    }
}

QString Hold::barWindow(const QString &key)
{
    return key.section(QLatin1Char('#'), 0, 0);
}

bool Hold::hasBar(EffectWindow *w) const
{
    const QString id = w->internalId().toString();
    const auto it = m_bars.lower_bound(id);
    return it != m_bars.end() && barWindow(it->first) == id;
}

void Hold::eraseBars(const QString &windowId)
{
    auto it = m_bars.lower_bound(windowId);
    if (it == m_bars.end() || barWindow(it->first) != windowId) {
        return;
    }
    effects->makeOpenGLContextCurrent(); // the textures go with them
    while (it != m_bars.end() && barWindow(it->first) == windowId) {
        it = m_bars.erase(it);
    }
}

void Hold::repaintBar(EffectWindow *w, const QString &key)
{
    auto it = m_bars.find(key);
    if (it == m_bars.end()) {
        return;
    }
    const RectF b = barRect(it->second, w->frameGeometry());
    const double below = s_radius + m_frameWidth + 1; // the notches it may fill under it
    effects->addRepaint(Rect(std::floor(b.x()), std::floor(b.y()), std::ceil(b.width()) + 1, std::ceil(b.height() + below) + 1));
}

// The bar of a tabbed or stacked group, above wherever its shown window is drawn (moved and
// scaled as the paint data says, as the ring), clipped to the region this paint may touch.
// i3 draws each child's title in its decoration (x.c x_draw_decoration: the focused child in
// `focused`, the others in `focused_inactive` or `unfocused`); here the shown tab takes the ring's
// colour of its class and the others Plasma's window colours, so the bar sits in a Plasma desktop
// (docs/plan.md reason (b)). Drawn once as an image per width and scale.
void Hold::paintBars(const RenderTarget &renderTarget, const RenderViewport &viewport, EffectWindow *w, const Region &deviceRegion, const WindowPaintData &data)
{
    const QString id = w->internalId().toString();
    const RectF cur = w->frameGeometry();
    const RectF drawn(cur.x() + data.xTranslation(), cur.y() + data.yTranslation(), cur.width() * data.xScale(), cur.height() * data.yScale());
    // A rounded bar's corners as the ring's outer ones: the window's radius plus the frame's width
    // (base.frag's outer radius), the bar spanning the ring's outer width.
    const double radius = m_roundedCorners ? s_radius + (ringed(w) ? m_frameWidth : 0) : 0;
    for (auto it = m_bars.lower_bound(id); it != m_bars.end() && barWindow(it->first) == id; ++it) {
        paintBar(renderTarget, viewport, it->second, drawn, radius, deviceRegion, data);
    }
}

void Hold::paintBar(const RenderTarget &renderTarget,
                    const RenderViewport &viewport,
                    TabBar &bar,
                    const RectF &drawn,
                    double radius,
                    const Region &deviceRegion,
                    const WindowPaintData &data)
{
    const RectF rect = barRect(bar, drawn);
    const double scale = viewport.scale();
    const int width = std::lround(rect.width());
    if (width <= 0 || bar.titles.isEmpty()) {
        return;
    }
    if (!bar.texture || bar.scale != scale || bar.width != width || bar.radius != radius) {
        const int n = bar.titles.size();
        // Below the bar, room for the notches it fills: as tall as a corner's radius.
        const double below = radius > 0 && (bar.fillLeft || bar.fillRight) ? radius : 0;
        QImage img(QSize(std::lround(width * scale), std::lround((bar.height + below) * scale)), QImage::Format_ARGB32_Premultiplied);
        img.setDevicePixelRatio(scale);
        const QPalette pal = QGuiApplication::palette();
        img.fill(Qt::transparent);
        QPainter p(&img);
        p.setRenderHint(QPainter::Antialiasing);
        p.fillRect(QRectF(0, 0, width, bar.height), pal.color(QPalette::Window));
        QFont font = m_titleFont;
        p.setFont(font);
        const QFontMetrics fm(font);
        // A tab's rect: equal widths (a stacked bar's rows equal heights), the last taking what
        // rounding leaves (render_con_tabbed), its edges on whole device pixels so its border
        // stays sharp at any scale.
        const int dw = img.width(), dh = std::lround(bar.height * scale);
        const auto tabRect = [&](int i) {
            const double x0 = bar.stacked ? 0 : std::floor(double(dw) * i / n);
            const double x1 = bar.stacked || i == n - 1 ? dw : std::floor(double(dw) * (i + 1) / n);
            const double y0 = bar.stacked ? std::round(double(dh) * i / n) : 0;
            const double y1 = bar.stacked && i < n - 1 ? std::round(double(dh) * (i + 1) / n) : dh;
            return QRectF(x0 / scale, y0 / scale, (x1 - x0) / scale, (y1 - y0) / scale);
        };
        for (int i = 0; i < n; ++i) {
            const QRectF r = tabRect(i);
            const bool active = i == bar.active;
            const QColor bg = active ? m_frameColour[bar.cls] : pal.color(QPalette::Window);
            p.fillRect(r, bg);
            p.setPen(active ? QColor(Qt::white) : pal.color(QPalette::WindowText));
            const QRectF text = r.adjusted(8, 0, -8, 0);
            p.drawText(text, Qt::AlignVCenter | Qt::AlignLeft, fm.elidedText(bar.titles[i], Qt::ElideRight, std::max(0, int(text.width()))));
        }
        if (radius > 0 && bar.round) {
            // The topmost bar's two top corners cut round, antialiased (a clip path is not): the
            // image kept only inside a rect rounded at the top, its bottom corners pushed below.
            QImage mask(img.size(), QImage::Format_ARGB32_Premultiplied);
            mask.setDevicePixelRatio(scale);
            mask.fill(Qt::transparent);
            QPainter m(&mask);
            m.setRenderHint(QPainter::Antialiasing);
            QPainterPath path;
            path.addRoundedRect(QRectF(0, 0, width, bar.height + radius), radius, radius);
            m.fillPath(path, Qt::black);
            m.end();
            p.setCompositionMode(QPainter::CompositionMode_DestinationIn);
            p.drawImage(QPointF(0, 0), mask);
            p.setCompositionMode(QPainter::CompositionMode_SourceOver);
        }
        // Each tab's 1 px border on all four sides, in its class's frame colour (i3's
        // x_draw_title_border, x.c:363-381: the shown tab the group's class, the others
        // unfocused, as L3 has no focused_inactive): the band between the tab's shape and that
        // shape inset by the line, the bar's rounded top followed. Filled, not stroked: a whole
        // device pixel wide, on whole device pixels. After the mask, which would fade it twice.
        const double line = std::max(1.0, std::round(scale)) / scale;
        const auto shape = [&](const QRectF &r, double rad) {
            QPainterPath path;
            if (rad <= 0) {
                path.addRect(r);
                return path;
            }
            path.addRoundedRect(r.adjusted(0, 0, 0, rad), rad, rad);
            QPainterPath box;
            box.addRect(r);
            return path.intersected(box);
        };
        const bool rounded = radius > 0 && bar.round;
        const QRectF whole(0, 0, width, bar.height);
        const QPainterPath outer = shape(whole, rounded ? radius : 0);
        const QPainterPath inner = shape(whole.adjusted(line, line, -line, -line), rounded ? std::max(0.0, radius - line) : 0);
        const auto borderColour = [&](int i) {
            return i == bar.active ? m_frameColour[bar.cls] : m_frameColour[1];
        };
        for (int i = 0; i < n; ++i) {
            const QRectF r = tabRect(i);
            QPainterPath tab, inside;
            tab.addRect(r);
            inside.addRect(r.adjusted(line, line, -line, -line));
            p.fillPath(tab.intersected(outer).subtracted(inside.intersected(inner)), borderColour(i));
        }
        // The notches under its corners: between the ring's outer arc (the radius) and the
        // bar's edge, in the colour of the tab above (a stacked bar's last row), its border's
        // outer side carried down to the ring.
        const auto tabColour = [&](int i) {
            return i == bar.active ? m_frameColour[bar.cls] : pal.color(QPalette::Window);
        };
        for (int side = 0; side < 2 && below > 0; ++side) {
            if (!(side ? bar.fillRight : bar.fillLeft)) {
                continue;
            }
            const double x0 = side ? width - radius : 0;
            QPainterPath notch;
            notch.addRect(QRectF(x0, bar.height, radius, radius));
            QPainterPath arc;
            arc.addEllipse(QRectF(side ? width - 2 * radius : 0, bar.height, 2 * radius, 2 * radius));
            const int above = bar.stacked ? n - 1 : side ? n - 1 : 0;
            const QPainterPath fill = notch.subtracted(arc);
            p.fillPath(fill, tabColour(above));
            QPainterPath edge;
            edge.addRect(QRectF(side ? width - line : 0, bar.height, line, radius));
            p.fillPath(fill.intersected(edge), borderColour(above));
            // The bottom line dips with the ring's corner: over the corner it leaves the bar's
            // edge and runs along the ring's outer arc, one line wide, down to the side.
            const QRectF corner(x0, bar.height - line, radius, radius + line);
            QPainterPath straight;
            straight.addRect(QRectF(side ? x0 : line, bar.height - line, radius - line, line));
            p.fillPath(straight, tabColour(above));
            QPainterPath band, square;
            band.addEllipse(QRectF(side ? width - 2 * radius - line : -line, bar.height - line, 2 * (radius + line), 2 * (radius + line)));
            square.addRect(corner);
            p.fillPath(band.subtracted(arc).intersected(square), borderColour(above));
        }
        p.end();
        bar.radius = radius;
        bar.texture = GLTexture::upload(img);
        bar.size = img.size();
        bar.scale = scale;
        bar.width = width;
    }
    if (!bar.texture) {
        return;
    }
    // Device pixels, global, as the ring's: the bar's rect, then only what this paint may touch.
    const QPoint origin = viewport.scaledRenderRect().topLeft();
    const int bx = std::lround(rect.x() * scale), by = std::lround(rect.y() * scale);
    const Rect device(bx - origin.x(), by - origin.y(), bar.size.width(), bar.size.height());
    const Region visible = deviceRegion & device;
    if (visible.isEmpty()) {
        return;
    }
    const double opacity = std::clamp(data.opacity(), 0.0, 1.0);
    ShaderBinder binder(ShaderTrait::MapTexture | ShaderTrait::TransformColorspace | ShaderTrait::Modulate);
    binder.shader()->setColorspaceUniforms(ColorDescription::sRGB, renderTarget.colorDescription(), RenderingIntent::Perceptual);
    binder.shader()->setUniform(GLShader::Vec4Uniform::ModulationConstant, QVector4D(opacity, opacity, opacity, opacity));
    const BlendState kept;
    glEnable(GL_BLEND);
    glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA); // premultiplied, as the image is
    bar.texture->bind();
    for (const Rect &r : visible.rects()) {
        // Each visible piece as its own quad: the texture's matching part, placed there.
        QMatrix4x4 mvp = viewport.projectionMatrix();
        mvp.translate(r.x() + origin.x(), r.y() + origin.y());
        binder.shader()->setUniform(GLShader::Mat4Uniform::ModelViewProjectionMatrix, mvp);
        const RectF source(r.x() - device.x(), r.y() - device.y(), r.width(), r.height());
        bar.texture->render(source, Region::infinite(), QSizeF(r.width(), r.height()));
    }
    bar.texture->unbind();
}

void Hold::ShowIndicator(const QString &id)
{
    if (!windowById(id)) {
        return;
    }
    m_indicatorShown.insert(id);
    repaintRingOf(id);
}

// The shown window with this id, if it is still there (ids from the script's async calls).
EffectWindow *Hold::windowById(const QString &id) const
{
    const auto windows = effects->stackingOrder();
    for (EffectWindow *w : windows) {
        if (!w->isDeleted() && w->internalId().toString() == id) {
            return w;
        }
    }
    return nullptr;
}

void Hold::repaintRingOf(const QString &id)
{
    const auto windows = effects->stackingOrder();
    for (EffectWindow *w : windows) {
        if (w->internalId().toString() == id) {
            repaintRing(w, w->frameGeometry());
        }
    }
}

void Hold::SetTiledRing(bool on)
{
    if (on == m_tiledRing) {
        return;
    }
    m_tiledRing = on;
    note(QStringLiteral("tiled ring %1").arg(on ? QStringLiteral("on") : QStringLiteral("off")));
    effects->addRepaintFull();
}

void Hold::SetDragCursor(bool on, int shape)
{
    if (!on) {
        m_dragCursor.stop();
        effects->stopMouseInterception(this);
        return;
    }
    // 1: left-right and 2: up-down, the tiling resize's (i3's XCURSOR_CURSOR_RESIZE_*); 3: top-left
    // to bottom-right and 4: top-right to bottom-left, a floated container's resize from a corner
    // (floating.c:719-722); else the move's.
    const Qt::CursorShape cursor = shape == 1 ? Qt::SizeHorCursor
        : shape == 2                          ? Qt::SizeVerCursor
        : shape == 3                          ? Qt::SizeFDiagCursor
        : shape == 4                          ? Qt::SizeBDiagCursor
                                              : Qt::SizeAllCursor;
    // A second startMouseInterception while grabbing is ignored (the effect is already grabbing):
    // a new shape mid-grab goes through defineCursor.
    if (!m_dragCursor.isActive()) {
        effects->startMouseInterception(this, cursor);
    } else if (cursor != m_dragShape) {
        effects->defineCursor(cursor);
    }
    m_dragShape = cursor;
    m_dragCursor.start();
}

void Hold::SetOutline(int x, int y, int width, int height)
{
    const auto clamp = [](int v) {
        return std::clamp(v, -100000, 100000);
    };
    x = clamp(x), y = clamp(y), width = clamp(width), height = clamp(height);
    const RectF outline = width > 0 && height > 0 ? RectF(x, y, width, height) : RectF();
    if (outline.isEmpty()) {
        m_outlineExpiry.stop();
    } else {
        m_outlineExpiry.start();
    }
    if (outline == m_outline) {
        return;
    }
    if (!m_outline.isEmpty()) {
        effects->addRepaint(m_outline.adjusted(-1, -1, 1, 1).toAlignedRect());
    }
    if (!outline.isEmpty()) {
        effects->addRepaint(outline.adjusted(-1, -1, 1, 1).toAlignedRect());
    }
    m_outline = outline;
}

void Hold::SetDropIndicator(int x, int y, int width, int height)
{
    // Far past any output, the rounding to device pixels would overflow.
    const auto clamp = [](int v) {
        return std::clamp(v, -100000, 100000);
    };
    x = clamp(x), y = clamp(y), width = clamp(width), height = clamp(height);
    const RectF drop = width > 0 && height > 0 ? RectF(x, y, width, height) : RectF();
    if (drop == m_drop) {
        return;
    }
    // A pixel of slack for the rounding to device pixels.
    if (!m_drop.isEmpty()) {
        effects->addRepaint(m_drop.adjusted(-1, -1, 1, 1).toAlignedRect());
    }
    if (!drop.isEmpty()) {
        effects->addRepaint(drop.adjusted(-1, -1, 1, 1).toAlignedRect());
    }
    m_drop = drop;
}

// The drop indicator over everything, clipped to the repainted region: blended again over
// pixels this frame didn't repaint, it would darken them frame by frame.
PaintResult Hold::paintScreen(const RenderTarget &renderTarget, const RenderViewport &viewport, int mask, const Region &deviceRegion, LogicalOutput *screen)
{
    KI3_PAINT(effects->paintScreen(renderTarget, viewport, mask, deviceRegion, screen));
    // A window's centre: its thirds, outline and highlight (the plain indicator isn't drawn then).
    const auto bands = qScopeGuard([&] {
        if (!m_bands.isEmpty()) {
            paintBands(renderTarget, viewport, deviceRegion);
        }
    });
    // The rects to fill: the indicator (but over a centre, where the thirds draw their own
    // highlight), and the outline's four edges, 2 px each, inside its rect.
    QList<RectF> fills;
    if (!m_drop.isEmpty() && m_bands.isEmpty()) {
        fills << m_drop;
    }
    if (!m_outline.isEmpty()) {
        const RectF &o = m_outline;
        const double t = std::min({2.0, o.width() / 2, o.height() / 2});
        fills << RectF(o.x(), o.y(), o.width(), t) << RectF(o.x(), o.bottom() - t, o.width(), t) << RectF(o.x(), o.y() + t, t, o.height() - 2 * t)
              << RectF(o.right() - t, o.y() + t, t, o.height() - 2 * t);
    }
    if (fills.isEmpty()) {
        KI3_PAINTED;
    }
    const QPoint origin = viewport.scaledRenderRect().topLeft();
    const double scale = viewport.scale();
    QList<QVector2D> verts;
    for (const RectF &f : fills) {
        const Rect device(std::round(f.x() * scale) - origin.x(),
                          std::round(f.y() * scale) - origin.y(),
                          std::round(f.width() * scale),
                          std::round(f.height() * scale));
        for (const Rect &r : (deviceRegion & device).rects()) {
            const float x0 = r.x() + origin.x(), y0 = r.y() + origin.y(), x1 = x0 + r.width(), y1 = y0 + r.height();
            verts << QVector2D(x1, y0) << QVector2D(x0, y0) << QVector2D(x0, y1) << QVector2D(x0, y1) << QVector2D(x1, y1) << QVector2D(x1, y0);
        }
    }
    if (verts.isEmpty()) {
        KI3_PAINTED;
    }
    GLVertexBuffer *vbo = GLVertexBuffer::streamingBuffer();
    vbo->reset();
    ShaderBinder binder(ShaderTrait::UniformColor | ShaderTrait::TransformColorspace);
    binder.shader()->setUniform(GLShader::Mat4Uniform::ModelViewProjectionMatrix, viewport.projectionMatrix());
    binder.shader()->setColorspaceUniforms(ColorDescription::sRGB, renderTarget.colorDescription(), RenderingIntent::Perceptual);
    QColor colour = m_frameColour[0];
    colour.setAlphaF(0.5);
    binder.shader()->setUniform(GLShader::ColorUniform::Color, colour);
    const BlendState kept;
    glEnable(GL_BLEND);
    glBlendFunc(KI3_COLOUR_SRC_FACTOR, GL_ONE_MINUS_SRC_ALPHA);
    vbo->setVertices(verts);
    vbo->render(GL_TRIANGLES);
    KI3_PAINTED;
}

void Hold::SetFloated(const QString &id, bool on)
{
    if (on && windowById(id)) {
        m_floated.insert(id);
    } else {
        m_floated.remove(id);
    }
    const auto windows = effects->stackingOrder();
    for (EffectWindow *w : windows) {
        if (w->internalId().toString() == id) {
            updateRadius(w);
            repaintRing(w, w->frameGeometry());
        }
    }
}

void Hold::SetFloating(const QString &id, bool on)
{
    if (on && windowById(id)) {
        m_floating.insert(id);
    } else {
        m_floating.remove(id);
    }
    const auto windows = effects->stackingOrder();
    for (EffectWindow *w : windows) {
        if (w->internalId().toString() == id) {
            repaintRing(w, w->frameGeometry());
        }
    }
}

// ---- the frame --------------------------------------------------------------------------------

// A window in one of kwin-i3's tiles (KWin's custom tiling; quick tiling is a Plasma window's),
// or in a split floated whole (SetFloated), with no server decoration: kwin-i3 took it, or the
// client draws its own (CSD), framed alike.
bool Hold::framed(EffectWindow *w) const
{
    Window *win = w->window();
    if (!win || w->isDeleted() || w->isFullScreen() || w->isMinimized() || w->hasDecoration() || !w->isNormalWindow()) {
        return false;
    }
    return customTiled(win) || m_floated.contains(w->internalId().toString());
}

// Rounded while framed and roundedCorners is on; set back to none when it stops being either,
// only on windows this effect rounded and only without a decoration (a decorated one has its
// theme's radius from setDecoration, which kwin-i3 never touches).
void Hold::updateRadius(EffectWindow *w)
{
    Window *win = w ? w->window() : nullptr;
    if (!win || w->isDeleted()) {
        return;
    }
    const QString id = w->internalId().toString();
    if (m_roundedCorners && framed(w)) {
        if (win->borderRadius() != BorderRadius(s_radius)) {
            win->setBorderRadius(BorderRadius(s_radius));
        }
        m_rounded.insert(id);
    } else if (m_rounded.remove(id) && !w->hasDecoration()) {
        win->setBorderRadius(BorderRadius());
    }
}

void Hold::updateRadii()
{
    const auto windows = effects->stackingOrder();
    for (EffectWindow *w : windows) {
        updateRadius(w);
    }
}

void Hold::resetRadii()
{
    if (!workspace()) { // stackingOrder() needs it (effecthandler.cpp:975)
        m_rounded.clear();
        return;
    }
    const auto windows = effects->stackingOrder();
    for (EffectWindow *w : windows) {
        if (m_rounded.remove(w->internalId().toString()) && w->window() && !w->isDeleted() && !w->hasDecoration()) {
            w->window()->setBorderRadius(BorderRadius());
        }
    }
    m_rounded.clear();
}

// The bars around `frame`, in device pixels (logical x scale): each from the window's rounded
// edge out to the rounded edge of the frame width beyond it, which is the middle of the padding
// between two windows, so neighbours meet with no overlap and no gap at any scale.
// Top and bottom span the corners, except the right side when it is the indicator: i3 draws
// that side full height (x.c:591). With a radius (device px) each bar reaches that far inside
// the window too: the wedge between a corner and its arc is the frame's, and inside the rect.
// A hidden side is left out, its corners with it (hide_edge_borders: the side at the output's
// edge; the strip stays empty).
QList<Hold::Bar> Hold::ring(const RectF &frame, double scale, double radius, const Ring &how) const
{
    const double f = m_frameWidth, r = radius;
    const double ix0 = std::round(frame.x() * scale), iy0 = std::round(frame.y() * scale);
    const double ix1 = std::round((frame.x() + frame.width()) * scale), iy1 = std::round((frame.y() + frame.height()) * scale);
    const double ox0 = std::round((frame.x() - f) * scale), oy0 = std::round((frame.y() - f) * scale);
    const double ox1 = std::round((frame.x() + frame.width() + f) * scale), oy1 = std::round((frame.y() + frame.height() + f) * scale);
    const bool rightTall = how.indicator == Right; // the right bar owns its corners
    const bool left = !(how.hidden & Left), right = !(how.hidden & Right), top = !(how.hidden & Top), bottom = !(how.hidden & Bottom);
    // Where the top and bottom bars start and end: a hidden side takes its corner away, the
    // tall right bar its own.
    const double hx0 = left ? ox0 : ix0 + r, hx1 = right && !rightTall ? ox1 : ix1 - r;
    QList<Bar> bars;
    if (top) {
        bars << Bar{RectF(hx0, oy0, hx1 - hx0, iy0 + r - oy0), how.indicator == Top};
    }
    if (bottom) {
        bars << Bar{RectF(hx0, iy1 - r, hx1 - hx0, oy1 - iy1 + r), how.indicator == Bottom};
    }
    if (left) {
        bars << Bar{RectF(ox0, iy0 + r, ix0 + r - ox0, iy1 - iy0 - 2 * r), how.indicator == Left};
    }
    if (right) {
        const double y0 = rightTall && top ? oy0 : iy0 + r, y1 = rightTall && bottom ? oy1 : iy1 - r;
        bars << Bar{RectF(ix1 - r, y0, ox1 - ix1 + r, y1 - y0), how.indicator == Right};
    }
    return bars;
}

void Hold::repaintRing(EffectWindow *w, const RectF &frame)
{
    if (!w || frame.isEmpty()) {
        return;
    }
    const QString id = w->internalId().toString();
    for (auto it = m_bars.lower_bound(id); it != m_bars.end() && barWindow(it->first) == id; ++it) {
        const RectF b = barRect(it->second, frame);
        effects->addRepaint(Rect(std::floor(b.x()), std::floor(b.y()), std::ceil(b.width()) + 1, std::ceil(b.height()) + 1));
    }
    const double f = m_frameWidth + 1; // and a pixel of slack for the rounding
    const double r = m_roundedCorners ? s_radius : 0; // the wedges inside the corners
    const RectF outer = frame.adjusted(-f, -f, f, f);
    effects->addRepaint(Rect(std::floor(outer.x()), std::floor(outer.y()), frame.width() + 2 * f + 1, f + 1 + r));
    effects->addRepaint(Rect(std::floor(outer.x()), std::floor(frame.y() + frame.height() - 1 - r), frame.width() + 2 * f + 1, f + 2 + r));
    effects->addRepaint(Rect(std::floor(outer.x()), std::floor(outer.y()), f + 1 + r, frame.height() + 2 * f + 1));
    effects->addRepaint(Rect(std::floor(frame.x() + frame.width() - 1 - r), std::floor(outer.y()), f + 2 + r, frame.height() + 2 * f + 1));
}

// The ring around wherever the window is drawn: its frame moved and scaled as the paint data says
// (a held snapshot at its old frame, a sliding desktop), clipped to the region this paint may
// touch, which leaves out windows above it, and as opaque as the window (a fade).
// Read after effects->paintWindow has returned: the effects after this one in the chain have
// changed the same paint data by then (Hold asks for no chain position).
// Drawn with KWin's border shader (what Breeze's outline uses, base.frag): the inner edge the
// window's rect with the radius KWin clips the window to, so the ring follows its corners; the
// outer edge the frame width beyond. In global device pixels, as the vertices are.
void Hold::paintFrame(const RenderTarget &renderTarget,
                      const RenderViewport &viewport,
                      EffectWindow *w,
                      const Region &deviceRegion,
                      const WindowPaintData &data)
{
    const RectF cur = w->frameGeometry();
    const RectF drawn(cur.x() + data.xTranslation(), cur.y() + data.yTranslation(), cur.width() * data.xScale(), cur.height() * data.yScale());
    const QPoint origin = viewport.scaledRenderRect().topLeft();
    const double scale = viewport.scale();
    const double radius = std::round(w->window()->borderRadius().topLeft() * scale); // as KWin rounds its clip
    const double ix0 = std::round(drawn.x() * scale), iy0 = std::round(drawn.y() * scale);
    const double ix1 = std::round((drawn.x() + drawn.width()) * scale), iy1 = std::round((drawn.y() + drawn.height()) * scale);
    // The class and the indicator side as kwin-i3 said (SetRing), else by KWin's active window;
    // the sides in two colours at most: the class's, and its indicator colour on the indicator.
    const Ring how = ringOf(w);
    const QColor colour = m_frameColour[how.cls];
    // The indicator only after a split key (ShowIndicator), else the frame's colour.
    const QColor indicator = !m_indicatorShown.contains(w->internalId().toString()) ? colour
        : m_indicatorColour[how.cls].isValid()                                      ? m_indicatorColour[how.cls]
                                                                                    : colour;
    QList<QVector2D> verts[2]; // the frame's, the indicator's
    for (const Bar &bar : ring(drawn, scale, radius, how)) {
        const Rect device(bar.rect.x() - origin.x(), bar.rect.y() - origin.y(), bar.rect.width(), bar.rect.height());
        for (const Rect &r : (deviceRegion & device).rects()) {
            const float x0 = r.x() + origin.x(), y0 = r.y() + origin.y(), x1 = x0 + r.width(), y1 = y0 + r.height();
            verts[bar.indicator ? 1 : 0] << QVector2D(x1, y0) << QVector2D(x0, y0) << QVector2D(x0, y1) << QVector2D(x0, y1) << QVector2D(x1, y1)
                                         << QVector2D(x1, y0);
        }
    }
    if (verts[0].isEmpty() && verts[1].isEmpty()) {
        return;
    }
    const double opacity = std::clamp(data.opacity(), 0.0, 1.0);
    if (opacity <= 0.0) {
        return;
    }
    GLVertexBuffer *vbo = GLVertexBuffer::streamingBuffer();
    if (radius <= 0) {
        // Square: plain bars. The border shader would round the outer corner by the frame
        // width even at radius 0 (base.frag: outer radius = radius + thickness).
        ShaderBinder binder(ShaderTrait::UniformColor | ShaderTrait::TransformColorspace);
        binder.shader()->setUniform(GLShader::Mat4Uniform::ModelViewProjectionMatrix, viewport.projectionMatrix());
        binder.shader()->setColorspaceUniforms(ColorDescription::sRGB, renderTarget.colorDescription(), RenderingIntent::Perceptual);
        const BlendState kept;
        if (opacity < 1.0) {
            glEnable(GL_BLEND);
            glBlendFunc(KI3_COLOUR_SRC_FACTOR, GL_ONE_MINUS_SRC_ALPHA);
        }
        for (int i = 0; i < 2; ++i) {
            if (verts[i].isEmpty()) {
                continue;
            }
            QColor c = i ? indicator : colour;
            c.setAlphaF(opacity);
            binder.shader()->setUniform(GLShader::ColorUniform::Color, c);
            vbo->reset();
            vbo->setVertices(verts[i]);
            vbo->render(GL_TRIANGLES);
        }
        return;
    }
    // Border, not UniformColor too: both declare the colour uniform (base.frag). The opacity by
    // Modulate, after the colour transform from sRGB, as KWin draws a decoration's outline.
    ShaderBinder binder(ShaderTrait::Border | ShaderTrait::TransformColorspace | ShaderTrait::Modulate);
    GLShader *shader = binder.shader();
    shader->setUniform(GLShader::Mat4Uniform::ModelViewProjectionMatrix, viewport.projectionMatrix());
    shader->setColorspaceUniforms(ColorDescription::sRGB, renderTarget.colorDescription(), RenderingIntent::Perceptual);
    shader->setUniform(GLShader::Vec4Uniform::Box, QVector4D((ix0 + ix1) / 2, (iy0 + iy1) / 2, (ix1 - ix0) / 2, (iy1 - iy0) / 2));
    shader->setUniform(GLShader::Vec4Uniform::CornerRadius, QVector4D(radius, radius, radius, radius));
    shader->setUniform(GLShader::IntUniform::Thickness, int(std::round(m_frameWidth * scale)));
    shader->setUniform(GLShader::Vec4Uniform::ModulationConstant, QVector4D(opacity, opacity, opacity, opacity));
    // The shader scales all four channels by coverage: premultiplied, blended always (the
    // antialiased arc is partly transparent even at full opacity); the blend state put back.
    const BlendState kept;
    glEnable(GL_BLEND);
    glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    for (int i = 0; i < 2; ++i) {
        if (verts[i].isEmpty()) {
            continue;
        }
        shader->setUniform(GLShader::ColorUniform::Color, i ? indicator : colour);
        vbo->reset();
        vbo->setVertices(verts[i]);
        vbo->render(GL_TRIANGLES);
    }
}

PaintResult
Hold::drawWindow(const RenderTarget &renderTarget, const RenderViewport &viewport, EffectWindow *w, int mask, const Region &deviceRegion, WindowPaintData &data)
{
    if (m_snapshotting) {
        // redirect() renders the window through the chain: the live window, not our snapshot.
        return Effect::drawWindow(renderTarget, viewport, w, mask, deviceRegion, data);
    }
    if (m_hidden.contains(w)) {
        KI3_PAINTED; // not placed yet: nothing at all
    }
    // Held: the snapshot only (progress 0). Anything else: live.
    return CrossFadeEffect::drawWindow(renderTarget, viewport, w, mask, deviceRegion, data);
}

// The ring and the bars lie outside the window, so an effect animating the window repaints only
// the window's own rect (AnimationEffect: its expanded geometry, scaled; 6.7.5
// animationeffect.cpp:912-922 and :683 at the end): each frame the ring is drawn clipped to that,
// its corners only, and it stays so once the animation ends. So where an earlier effect moved,
// scaled or faded the window since the last paint, the old ring and the new are repainted next
// frame. AnimationEffect advances its timeline in prePaintWindow (animationeffect.cpp:469-489),
// so the paint in which an animation ends already has identity data and differs from the one
// before: the whole ring is repainted the frame after. That needs the exact compare below; a
// tolerance would swallow the last step. A held snapshot is left out: the hold repaints the whole
// screen meanwhile.
void Hold::trackDrawn(EffectWindow *w, const WindowPaintData &data)
{
    const RectF cur = w->frameGeometry();
    const Drawn now{RectF(cur.x() + data.xTranslation(), cur.y() + data.yTranslation(), cur.width() * data.xScale(), cur.height() * data.yScale()),
                    std::clamp(data.opacity(), 0.0, 1.0)};
    auto it = m_drawn.find(w);
    if (it == m_drawn.end()) {
        m_drawn.insert(w, now); // an animation changes it at the next paint, which repaints
        return;
    }
    if (it->rect != now.rect || it->opacity != now.opacity) {
        m_ringDamage.append({QPointer<EffectWindow>(w), it->rect});
        m_ringDamage.append({QPointer<EffectWindow>(w), now.rect});
        *it = now;
    }
}

void Hold::postPaintScreen()
{
    ++m_stats.frames;
    // Added after the paint, for the next frame (as AnimationEffect does in its postPaintScreen).
    const auto damage = std::exchange(m_ringDamage, {});
    for (const auto &[w, rect] : damage) {
        if (w) {
            repaintRing(w, rect);
        }
    }
    if (holding()) {
        ++m_stats.framesHolding;
        effects->addRepaintFull();
    }
    if (m_open) {
        // A client that answers a configure with its current size changes no geometry, so no
        // signal would ever say it settled (a window at its minimum size in a smaller tile).
        queueCheck();
    }
    effects->postPaintScreen();
}

// ---- observability ----------------------------------------------------------------------------

// Cheap enough to be always on: a few per layout change. "f" is the frame count (postPaintScreen),
// so two events between the same frames were drawn together.
void Hold::note(const QString &what)
{
    m_events.append(QTime::currentTime().toString(QStringLiteral("HH:mm:ss.zzz")) + QStringLiteral(" f") + QString::number(m_stats.frames) + QLatin1Char(' ')
                    + what);
    if (m_events.size() > s_eventsKeep) {
        m_events.removeFirst();
    }
}

QStringList Hold::Events() const
{
    return m_events;
}

void Hold::fontsRefreshed()
{
    m_fontSettle.start();
}

// kwin-i3's titleFont (i3's font), else Plasma's Window title font (kdeglobals [WM] activeFont, KDecoration's title font), else Qt's
// title font; a tab row from it by i3's render_deco_height (render.c:27-33): the font's height + 4,
// + 1 when odd. A changed row reaches kwin-i3 through a reconfigure (it asks Stats on each).
void Hold::loadTitleFont()
{
    auto config = KSharedConfig::openConfig(QStringLiteral("kdeglobals"));
    config->reparseConfiguration();
    // kwin-i3's own (titleFont, i3's font) first, then Plasma's.
    const QString spec = config->group(QStringLiteral("WM")).readEntry("activeFont", QString());
    QFont font;
    if (m_titleFontSetting.isEmpty() || !font.fromString(m_titleFontSetting)) {
        if (spec.isEmpty() || !font.fromString(spec)) {
            font = QFontDatabase::systemFont(QFontDatabase::TitleFont);
        }
    }
    const int h = QFontMetrics(font).height();
    const int row = h > 0 ? h + 4 + (h & 1) : m_barRow; // a font that measures nothing: the row stays
    if (font != m_titleFont) {
        m_titleFont = font;
        for (auto &[key, bar] : m_bars) {
            bar.width = -1; // drawn again in the new font at the next paint (no GL context here)
        }
        effects->addRepaintFull();
    }
    if (row != m_barRow) {
        m_barRow = row;
        QMetaObject::invokeMethod(workspace(), &Workspace::reconfigure, Qt::QueuedConnection);
    }
}

QVariantMap Hold::Stats() const
{
    QVariantMap m;
    m[QStringLiteral("barRow")] = m_barRow;
    m[QStringLiteral("enabled")] = m_enabled;
    m[QStringLiteral("supported")] = supported();
    m[QStringLiteral("open")] = m_open;
    m[QStringLiteral("held")] = m_held.size();
    m[QStringLiteral("hidden")] = m_hidden.size();
    m[QStringLiteral("pendingClose")] = m_pendingClose.size();
    m[QStringLiteral("timeoutMs")] = m_timeoutMs;
    m[QStringLiteral("transactions")] = m_stats.transactions;
    m[QStringLiteral("timeouts")] = m_stats.timeouts;
    m[QStringLiteral("lastMs")] = m_stats.lastMs;
    m[QStringLiteral("maxMs")] = m_stats.maxMs;
    m[QStringLiteral("closeHoldsKept")] = m_stats.closeHoldsKept;
    m[QStringLiteral("closeHoldsDropped")] = m_stats.closeHoldsDropped;
    m[QStringLiteral("newHidden")] = m_stats.newHidden;
    m[QStringLiteral("lastHiddenMs")] = m_stats.lastHiddenMs;
    m[QStringLiteral("maxHiddenMs")] = m_stats.maxHiddenMs;
    m[QStringLiteral("snapshots")] = m_stats.snapshots;
    m[QStringLiteral("lastSnapshotMs")] = m_stats.lastSnapshotMs;
    m[QStringLiteral("maxSnapshotMs")] = m_stats.maxSnapshotMs;
    m[QStringLiteral("frames")] = m_stats.frames;
    m[QStringLiteral("framesHolding")] = m_stats.framesHolding;
    m[QStringLiteral("frameWidth")] = m_frameWidth;
    m[QStringLiteral("frameOnFloating")] = m_frameOnFloating;
    m[QStringLiteral("tiledRing")] = m_tiledRing;
    m[QStringLiteral("drop")] =
        m_drop.isEmpty() ? QString() : QStringLiteral("%1,%2 %3x%4").arg(m_drop.x()).arg(m_drop.y()).arg(m_drop.width()).arg(m_drop.height());
    m[QStringLiteral("outline")] =
        m_outline.isEmpty() ? QString() : QStringLiteral("%1,%2 %3x%4").arg(m_outline.x()).arg(m_outline.y()).arg(m_outline.width()).arg(m_outline.height());
    m[QStringLiteral("floating")] = QStringList(m_floating.cbegin(), m_floating.cend());
    m[QStringLiteral("rings")] = QStringList(m_rings.keyBegin(), m_rings.keyEnd());
    m[QStringLiteral("floated")] = QStringList(m_floated.cbegin(), m_floated.cend());
    QStringList bars, barRects;
    for (const auto &[id, bar] : m_bars) {
        bars << id;
        // Where it is drawn now, above its window: "x,y wxh" (logical), for the tests.
        if (EffectWindow *w = windowById(barWindow(id))) {
            const RectF r = barRect(bar, w->frameGeometry());
            barRects << QStringLiteral("%1,%2 %3x%4").arg(std::lround(r.x())).arg(std::lround(r.y())).arg(std::lround(r.width())).arg(std::lround(r.height()));
        }
    }
    m[QStringLiteral("bars")] = bars;
    m[QStringLiteral("barRects")] = barRects;
    QVariantMap memo;
    for (auto it = m_memo.cbegin(); it != m_memo.cend(); ++it) {
        memo.insert(it.key(), it.value());
    }
    m[QStringLiteral("memo")] = memo;
    m[QStringLiteral("focused")] = m_focusedId;
    return m;
}

#include "moc_hold.cpp"

void Hold::SetDropBands(int x, int y, int width, int height, int active)
{
    const RectF bands = width > 0 && height > 0 ? RectF(x, y, width, height) : RectF();
    if (bands == m_bands && active == m_bandActive) {
        return;
    }
    if (!m_bands.isEmpty()) {
        effects->addRepaint(m_bands.adjusted(-1, -1, 1, 1).toAlignedRect());
    }
    m_bands = bands;
    m_bandActive = active;
    if (!m_bands.isEmpty()) {
        effects->addRepaint(m_bands.adjusted(-1, -1, 1, 1).toAlignedRect());
    }
}

void Hold::SetDropSwap(bool swap)
{
    if (swap == m_bandSwap) {
        return;
    }
    m_bandSwap = swap;
    m_bandsImage.active = -2; // the third band's name changed: drawn again
    if (!m_bands.isEmpty()) {
        effects->addRepaint(m_bands.adjusted(-1, -1, 1, 1).toAlignedRect());
    }
}

// The window's centre as one rounded outline cut in three (§9 G11), over everything as the
// indicator is: the third under the pointer filled as the indicator (which isn't drawn while the
// thirds are), and in each third a small picture of what a drop there makes and its name. Kept
// as one image until the size, the scale or the third changes.
void Hold::paintBands(const RenderTarget &renderTarget, const RenderViewport &viewport, const Region &deviceRegion)
{
    const double scale = viewport.scale();
    const QSize logical(std::lround(m_bands.width()), std::lround(m_bands.height()));
    if (logical.isEmpty()) {
        return;
    }
    BandsImage &img = m_bandsImage;
    if (!img.texture || img.scale != scale || img.logical != logical || img.active != m_bandActive) {
        QImage image(QSize(std::lround(logical.width() * scale), std::lround(logical.height() * scale)), QImage::Format_ARGB32_Premultiplied);
        image.setDevicePixelRatio(scale);
        image.fill(Qt::transparent);
        QPainter p(&image);
        p.setRenderHint(QPainter::Antialiasing);
        const double W = logical.width(), third = double(logical.height()) / 3, radius = 8;
        const QRectF whole(1, 1, W - 2, logical.height() - 2);
        // The whole centre, rounded: the third under the pointer filled as the indicator was
        // (the frame's active colour at half), clipped to the outline's corners.
        QPainterPath pill;
        pill.addRoundedRect(whole, radius, radius);
        if (m_bandActive >= 0 && m_bandActive < 3) {
            QColor fill = m_frameColour[0];
            fill.setAlphaF(0.5);
            p.save();
            p.setClipPath(pill);
            p.fillRect(QRectF(0, third * m_bandActive, W, third), fill);
            p.restore();
        }
        // The thirds' borders and the outline, in the frame's active colour.
        p.setPen(QPen(m_frameColour[0], 2));
        p.setBrush(Qt::NoBrush);
        p.drawLine(QPointF(whole.left(), third), QPointF(whole.right(), third));
        p.drawLine(QPointF(whole.left(), 2 * third), QPointF(whole.right(), 2 * third));
        p.drawPath(pill);
        // In each third, small: a picture of the result and its name, white over a dark edge so
        // it reads over any window.
        const QString names[3] = {QStringLiteral("Tabbed"), QStringLiteral("Stacked"), m_bandSwap ? QStringLiteral("Swap") : QStringLiteral("Beside")};
        QFont font = QGuiApplication::font();
        font.setBold(true);
        const QFontMetrics fm(font);
        const double s = std::min({third * 0.45, W * 0.2, 36.0});
        for (int i = 0; s >= 10 && i < 3; ++i) {
            const double textW = fm.horizontalAdvance(names[i]);
            const bool label = s + 8 + textW + 16 <= W;
            const double total = s + (label ? 8 + textW : 0);
            const QRectF icon((W - total) / 2, third * i + (third - s) / 2, s, s);
            QPainterPath path;
            const double lw = std::max(1.5, s / 18);
            if (i < 2) {
                const QRectF win = icon.adjusted(lw, lw, -lw, -lw);
                path.addRoundedRect(win, s / 12, s / 12);
                const double row = win.height() / (i == 0 ? 4.5 : 5);
                if (i == 0) {
                    path.moveTo(win.left(), win.top() + row);
                    path.lineTo(win.right(), win.top() + row);
                    path.moveTo(win.center().x(), win.top());
                    path.lineTo(win.center().x(), win.top() + row);
                } else {
                    path.moveTo(win.left(), win.top() + row);
                    path.lineTo(win.right(), win.top() + row);
                    path.moveTo(win.left(), win.top() + 2 * row);
                    path.lineTo(win.right(), win.top() + 2 * row);
                }
            } else if (!m_bandSwap) {
                // Beside: two windows side by side, the dropped one after the target.
                const double w = (s - 3 * lw) / 2, h = s * 0.62, y0 = icon.y() + (s - h) / 2;
                path.addRoundedRect(QRectF(icon.x() + lw, y0, w, h), s / 20, s / 20);
                path.addRoundedRect(QRectF(icon.x() + 2 * lw + w, y0, w, h), s / 20, s / 20);
            } else {
                const double w = s * 0.2, h = s * 0.62, y0 = icon.y() + (s - h) / 2;
                path.addRoundedRect(QRectF(icon.x() + lw, y0, w, h), s / 20, s / 20);
                path.addRoundedRect(QRectF(icon.right() - w - lw, y0, w, h), s / 20, s / 20);
                const double ax0 = icon.x() + w + lw * 3, ax1 = icon.right() - w - lw * 3, a = s * 0.08;
                const double ya = icon.y() + s * 0.42, yb = icon.y() + s * 0.58;
                path.moveTo(ax0, ya);
                path.lineTo(ax1, ya);
                path.moveTo(ax1 - a, ya - a);
                path.lineTo(ax1, ya);
                path.lineTo(ax1 - a, ya + a);
                path.moveTo(ax1, yb);
                path.lineTo(ax0, yb);
                path.moveTo(ax0 + a, yb - a);
                path.lineTo(ax0, yb);
                path.lineTo(ax0 + a, yb + a);
            }
            QPainterPath text;
            if (label) {
                text.addText(QPointF(icon.right() + 8, third * i + (third + fm.capHeight()) / 2), font, names[i]);
            }
            const QColor dark(0, 0, 0, 160);
            p.setBrush(Qt::NoBrush);
            p.setPen(QPen(dark, lw + 2.5, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
            p.drawPath(path);
            p.drawPath(text);
            p.setPen(QPen(Qt::white, lw, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
            p.drawPath(path);
            p.setPen(Qt::NoPen);
            p.setBrush(Qt::white);
            p.drawPath(text);
        }
        p.end();
        img.texture = GLTexture::upload(image);
        img.size = image.size();
        img.scale = scale;
        img.logical = logical;
        img.active = m_bandActive;
    }
    if (!img.texture) {
        return;
    }
    const QPoint origin = viewport.scaledRenderRect().topLeft();
    const Rect device(std::lround(m_bands.x() * scale) - origin.x(), std::lround(m_bands.y() * scale) - origin.y(), img.size.width(), img.size.height());
    const Region visible = deviceRegion & device;
    if (visible.isEmpty()) {
        return;
    }
    ShaderBinder binder(ShaderTrait::MapTexture | ShaderTrait::TransformColorspace);
    binder.shader()->setColorspaceUniforms(ColorDescription::sRGB, renderTarget.colorDescription(), RenderingIntent::Perceptual);
    const BlendState kept;
    glEnable(GL_BLEND);
    glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA); // premultiplied, as the image is
    img.texture->bind();
    for (const Rect &r : visible.rects()) {
        QMatrix4x4 mvp = viewport.projectionMatrix();
        mvp.translate(r.x() + origin.x(), r.y() + origin.y());
        binder.shader()->setUniform(GLShader::Mat4Uniform::ModelViewProjectionMatrix, mvp);
        const RectF source(r.x() - device.x(), r.y() - device.y(), r.width(), r.height());
        img.texture->render(source, Region::infinite(), QSizeF(r.width(), r.height()));
    }
    img.texture->unbind();
}
