// Unit tests for the settings page's reading and writing of the setting strings
// (kcm/ui/settings.js).
const test = require("node:test");
const assert = require("node:assert");
const K = require("../../kcm/ui/settings.js");

test("workspace monitors: read as the script reads them, written back in order", () => {
    assert.deepStrictEqual(K.parseOutputs("2=DP-6, 1=DP-4"), {
        1: "DP-4",
        2: "DP-6",
    });
    assert.deepStrictEqual(
        K.parseOutputs(" 3 = HDMI-A-1 ,11=DP-1, x=DP-2, 4"),
        { 3: "HDMI-A-1" },
        "11, x and 4 dropped"
    );
    assert.deepStrictEqual(K.parseOutputs(""), {});
    assert.deepStrictEqual(
        K.parseOutputs("1=DP-4 HDMI-A-1"),
        { 1: "DP-4" },
        "a list: the first monitor is what the page shows"
    );
    assert.deepStrictEqual(K.parseOutputLists("1=DP-4  HDMI-A-1, 2=DP-6"), {
        1: "DP-4 HDMI-A-1",
        2: "DP-6",
    });
    assert.strictEqual(
        K.formatOutputs(K.parseOutputLists("1=DP-4 HDMI-A-1")),
        "1=DP-4 HDMI-A-1",
        "a list written back whole"
    );
    assert.strictEqual(
        K.formatOutputs({ 2: "DP-6", 1: "DP-4" }),
        "1=DP-4, 2=DP-6"
    );
    assert.strictEqual(
        K.formatOutputs({ 1: "DP-4", 2: "" }),
        "1=DP-4",
        "a workspace set back to any monitor leaves"
    );
    assert.strictEqual(K.formatOutputs({}), "");
});

test("window rules: split on line breaks and on ; outside quotes, as the script reads them", () => {
    assert.deepStrictEqual(
        K.splitRules(
            '[class="^a$"] floating enable; [title="x;y"] floating disable\n\n [all] floating enable '
        ),
        [
            '[class="^a$"] floating enable',
            '[title="x;y"] floating disable',
            "[all] floating enable",
        ]
    );
    assert.deepStrictEqual(K.splitRules(""), []);
});

test("window rules: a picked window's class becomes a floating rule, matched whole, dots escaped", () => {
    assert.strictEqual(
        K.pickRule("org.kde.kate"),
        '[class="^org\\.kde\\.kate$"] floating enable'
    );
    assert.strictEqual(
        K.addRule("", K.pickRule("a")),
        '[class="^a$"] floating enable'
    );
    assert.strictEqual(
        K.addRule("[all] floating enable\n", '[class="^a$"] floating enable'),
        '[all] floating enable\n[class="^a$"] floating enable',
        "on its own line"
    );
    assert.strictEqual(
        K.addRule(
            '[class="^a$"] floating enable',
            '[class="^a$"] floating enable'
        ),
        '[class="^a$"] floating enable',
        "not twice"
    );
});

// The Window Rules tab reads kwinrc's rules into rows and writes them back: a rule read wrong
// is lost at the next Apply.
const APPS = [
    { name: "Dolphin", id: "org.kde.dolphin", wm: "dolphin" },
    { name: "Firefox", id: "firefox", wm: "" },
    { name: "XTerm", id: "xterm", wm: "XTerm" },
].map((a) => ({
    ...a,
    names: [a.id].concat(a.wm && a.wm !== a.id ? [a.wm] : []),
}));

test("window rules: read into rows and written back as they were", () => {
    const rules = [
        '[class="^firefox$"] floating enable',
        '[class="^(org\\.kde\\.dolphin|dolphin)$"] floating disable',
        '[class="^(firefox|chromium)$"] floating enable', // no one application's: text
        '[class="^a\\|b$" title="x \\"y\\""] floating enable',
        '[class="fire"] floating enable',
        '[workspace="^3$"] floating enable',
    ].join("\n");
    const assign =
        '[class="^(com\\.mojang\\.minecraft|Minecraft\\* .*)$"] → 5\n[class="^firefox$"] output DP-1';
    const rows = K.parseRules(rules, assign, APPS);
    assert.deepStrictEqual(
        rows.map((r) => r.kind),
        ["float", "tile", "raw", "float", "raw", "raw", "raw", "output"]
    );
    assert.deepStrictEqual(K.formatRules(rows), { forWindow: rules, assign });
    // Without the applications a list is text, and still whole.
    assert.deepStrictEqual(K.formatRules(K.parseRules(rules, assign)), {
        forWindow: rules,
        assign,
    });
});

test("window rules: an application's names, to a pattern and back", () => {
    for (const names of [["a.b"], ["org.kde.dolphin", "dolphin"], ["a|b", "c"]])
        assert.deepStrictEqual(K.plainNames(K.wholeClass(names)), names);
    for (const p of ["", "^$", "a", "^a|b$", "^(a|)$", "^(a$", "^(a|b.)$"])
        assert.strictEqual(K.plainNames(p), null, p);
});

test("window rules: a rule stored with a launcher's name, lowercased, is told", () => {
    const older = (p, open, apps) =>
        (K.olderRule(p, apps || APPS, open || []) || {}).cls;
    assert.strictEqual(older("^dolphin$"), "^(org\\.kde\\.dolphin|dolphin)$");
    assert.strictEqual(older("^xterm$"), "^(xterm|XTerm)$");
    assert.strictEqual(older("^dolphin$", ["dolphin"]), undefined);
    assert.strictEqual(older("^org\\.kde\\.dolphin$"), undefined);
    assert.strictEqual(older("^firefox$"), undefined);
    // A second launcher that says "Firefox" doesn't make firefox's own rule wrong.
    const esr = { id: "firefox-esr", wm: "Firefox", names: ["firefox-esr"] };
    assert.strictEqual(older("^firefox$", [], APPS.concat(esr)), undefined);
    assert.strictEqual(older("^(org\\.kde\\.dolphin|dolphin)$"), undefined);
});

test("window rules: a rule's name: its application, else its title or role, else its text", () => {
    const name = (rule) => {
        const [r] = K.parseRules(rule, "", APPS);
        return K.ruleName(r, K.appOfNames(K.plainNames(r.cls), APPS));
    };
    const f = " floating enable";
    assert.strictEqual(name('[class="^firefox$" title="Lib"]' + f), "Firefox");
    assert.strictEqual(name('[class="^a\\.b$"]' + f), "a.b");
    assert.strictEqual(name('[title="STAGE \\(x\\)"]' + f), "STAGE (x)");
    assert.strictEqual(name('[title="^a.*b$"]' + f), "^a.*b$");
    assert.strictEqual(name('[window_role="pop-up"]' + f), "pop-up");
    assert.strictEqual(name('[class="fire"]' + f), '[class="fire"]' + f);
});
