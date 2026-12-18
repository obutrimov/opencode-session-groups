"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const PLUGIN_PATH = path.join(__dirname, "..", "init.js");
const ICONS_PATH = path.join(__dirname, "..", "icons");
const MANIFEST_PATH = path.join(__dirname, "..", "plugin.toml");

function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function makeNode(type, props, children) {
    return {
        type,
        props: props || {},
        children: children === undefined ? [] : Array.from(children),
    };
}

function createUi() {
    return {
        row: (props, children) => makeNode("row", props, children),
        col: (props, children) => makeNode("col", props, children),
        box: (props, children) => makeNode("box", props, children),
        text: (content, props) => makeNode("text", Object.assign({}, props, { content })),
        icon: (name, props) => makeNode("icon", Object.assign({}, props, { name })),
        iconButton: (props) => makeNode("icon-button", props),
        loader: (props) => makeNode("loader", props),
        dragItem: (props, children) => makeNode("drag-item", props, children),
        dropZone: (props, children) => makeNode("drop-zone", props, children),
        virtualList: (props) => makeNode("virtual-list", props),
    };
}

function createView() {
    return {
        dark: true,
        Handler(fn) {
            return fn;
        },
        Memo(key, version, build) {
            return build();
        },
    };
}

function createTask(errors) {
    return {
        defer(fn) {
            queueMicrotask(fn);
            return { cancel() {} };
        },
        delay(seconds, fn) {
            queueMicrotask(fn);
            return { cancel() {} };
        },
        async wait() {
            return 0;
        },
        spawn(fn) {
            Promise.resolve()
                .then(fn)
                .catch((error) => errors.push(error));
            return { cancel() {} };
        },
    };
}

async function flush(rounds = 20) {
    for (let i = 0; i < rounds; i++) {
        await Promise.resolve();
        if (i % 4 === 3) {
            await new Promise((resolve) => setImmediate(resolve));
        }
    }
}

function defaultServers() {
    return [
        { key: "cloud", name: "cloud", label: "SSH", state: "ready" },
        { key: "studio", name: "studio", state: "ready" },
    ];
}

function makeSession(overrides) {
    return Object.assign(
        {
            id: "session",
            serverId: "studio",
            directory: "/repo/app",
            title: "Session",
            projectId: "project-app",
            updated: 1,
            version: 1,
            busy: false,
            status: "idle",
        },
        overrides
    );
}

function loadPlugin(config = {}) {
    const env = {
        slots: {},
        events: [],
        opened: [],
        menuCalls: [],
        menuPicks: config.menuPicks || [],
        requests: [],
        taskErrors: [],
        storeValue: clone(
            config.initialState || {
                collapsedServers: {},
                collapsedProjects: {},
                groupByProject: false,
                latestFirst: true,
            }
        ),
        options: config.options || {},
    };

    const store = {
        Value() {
            return {
                Get() {
                    return clone(env.storeValue);
                },
                Set(next) {
                    env.storeValue = clone(next);
                },
            };
        },
    };

    const Sessions = {
        List(options) {
            env.requests.push({ path: "Sessions.List", options });
            return config.sessions || [];
        },
        Routed() {
            return config.routed || null;
        },
    };

    const Servers = {
        List() {
            return config.servers || defaultServers();
        },
    };

    const Tabs = {
        Open(spec) {
            env.opened.push(spec);
        },
    };

    const Theme = {
        Current() {
            return { id: "test-theme", scheme: "dark" };
        },
    };

    const Server = {
        OnEvent(prefix, options) {
            return {
                Connect(callback) {
                    env.events.push({ prefix, options, callback });
                    return { Disconnect() {} };
                },
            };
        },
        RequestAsync(method, path, body, options) {
            env.requests.push({ path, method, body, options });
            if (config.requestAsync) {
                return Promise.resolve(config.requestAsync(method, path, body, options));
            }
            if (path.startsWith("/api/session")) {
                const list =
                    typeof config.unreadSessions === "function"
                        ? config.unreadSessions(options.server)
                        : (config.unreadSessions && config.unreadSessions[options.server]) || [];
                return Promise.resolve({ ok: true, status: 200, json: { data: list } });
            }
            if (path === "/api/vcs") {
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: { data: { provider: "git", branch: { current: "master" } } },
                });
            }
            if (path === "/api/project") {
                const projects = (config.projects && config.projects[options.server]) || [];
                return Promise.resolve({ ok: true, status: 200, json: projects });
            }
            return Promise.resolve({ ok: false, status: 404 });
        },
    };

    const Menu = {
        OpenAsync(spec) {
            env.menuCalls.push(spec);
            const pick = env.menuPicks.shift();
            if (pick instanceof Error) return Promise.reject(pick);
            return Promise.resolve(pick === undefined ? null : pick);
        },
    };

    const services = { Sessions, Servers, Tabs, Store: store, Theme, Server, Menu };

    const ctx = {
        id: "session-groups",
        options: env.options,
        CreateSignal() {
            let version = 0;
            return {
                Fire() {
                    version += 1;
                },
                Version() {
                    return version;
                },
            };
        },
        GetService(name) {
            return services[name];
        },
        AddSlot(spec) {
            env.slots[spec.at] = spec;
        },
    };

    const originalLoad = Module._load;
    const originalCache = require.cache[PLUGIN_PATH];
    const ui = createUi();
    global.task = createTask(env.taskErrors);

    Module._load = function (request, parent, isMain) {
        if (request === "@opencode/plugin") {
            return {
                defineWindow(setup) {
                    setup(ctx);
                    return { setup };
                },
            };
        }
        if (request === "@opencode/ui") return ui;
        return originalLoad.call(this, request, parent, isMain);
    };

    try {
        delete require.cache[PLUGIN_PATH];
        require(PLUGIN_PATH);
    } finally {
        Module._load = originalLoad;
        delete require.cache[PLUGIN_PATH];
        if (originalCache) require.cache[PLUGIN_PATH] = originalCache;
    }

    env.renderSidebar = (props = {}) => {
        const slot = env.slots["sidebar.section"];
        assert.ok(slot, "sidebar.section slot should be registered");
        return slot.render(createView(), props);
    };
    env.renderLayoutProbe = async (height = 1294) => {
        const slot = env.slots["window.right"];
        assert.ok(slot, "window.right layout probe should be registered");
        slot.render(createView(), { height });
        await flush(4);
    };
    return env;
}

function findAll(node, predicate, results = []) {
    if (!node) return results;
    if (predicate(node)) results.push(node);
    if (node.children) {
        for (const child of node.children) findAll(child, predicate, results);
    }
    return results;
}

function findFirst(node, predicate) {
    return findAll(node, predicate)[0];
}

function findVirtualList(tree) {
    return findFirst(tree, (node) => node.type === "virtual-list");
}

function rowsOf(tree) {
    const list = findVirtualList(tree);
    if (!list) return [];
    return Array.from({ length: list.props.count }, (_, index) => list.props.renderRow(index));
}

function rowLabel(row) {
    if (row.props && row.props.label) return row.props.label;
    const nested = findFirst(
        row,
        (node) =>
            node.props &&
            (node.props.role === "group" || node.props.role === "button") &&
            typeof node.props.label === "string"
    );
    return nested ? nested.props.label : "";
}

function rowLabels(tree) {
    return rowsOf(tree).map((row) => rowLabel(row));
}

function sessionRows(tree) {
    return rowsOf(tree)
        .map((row) => findFirst(row, (node) => node.props.role === "button" && node.props.help && node.props.help.includes(" on ")))
        .filter(Boolean);
}

function groupRows(tree) {
    return rowsOf(tree)
        .map((row) =>
            findFirst(
                row,
                (node) =>
                    node.props &&
                    node.props.role === "group" &&
                    /, \d+ sessions?$/.test(node.props.label || "")
            )
        )
        .filter(Boolean);
}

function groupToggle(row) {
    return findFirst(row, (node) => node.props && node.props.role === "button" && typeof node.props.onPress === "function");
}

function serverBadge(row) {
    return findFirst(
        row,
        (node) => node.props && typeof node.props.key === "string" && node.props.key.endsWith(":server")
    );
}

test("manifest and icon assets match the plugin contract", () => {
    const manifest = fs.readFileSync(MANIFEST_PATH, "utf8");
    assert.match(manifest, /^id = "session-groups"$/m);
    assert.match(manifest, /^contract = "1\.21"$/m);
    for (const icon of ["chevron-down", "chevron-right", "menu", "sessions"]) {
        const svg = fs.readFileSync(path.join(ICONS_PATH, `${icon}.svg`), "utf8");
        assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 16 16"/);
    }
});

test("groups sessions by server, sorts latest first, and excludes subagents", async () => {
    const sessions = [
        makeSession({ id: "cloud-old", serverId: "cloud", directory: "/repo/alpha", title: "Older cloud", updated: 100 }),
        makeSession({
            id: "cloud-new",
            serverId: "cloud",
            directory: "/repo/alpha",
            title: "Newer cloud",
            updated: 300,
            busy: true,
            status: "busy",
        }),
        makeSession({ id: "studio-one", serverId: "studio", directory: "/repo/beta", title: "Studio one", updated: 200 }),
        makeSession({ id: "sub", serverId: "studio", parentId: "studio-one", title: "Subagent", updated: 999 }),
    ];
    const env = loadPlugin({
        sessions,
        routed: { id: "cloud-new", serverId: "cloud" },
    });
    await env.renderLayoutProbe(1294);
    let tree = env.renderSidebar();

    const title = findFirst(tree, (node) => node.type === "text" && node.props.content === "Sessions");
    assert.ok(title);
    const headerIcon = findFirst(tree, (node) => node.type === "icon" && node.props.name === "sessions");
    assert.ok(headerIcon);
    assert.equal(findFirst(tree, (node) => node.type === "icon-button").props.label, "Session options");
    assert.equal(findVirtualList(tree).props.h, 1057);

    let labels = rowLabels(tree);
    assert.deepEqual(labels.slice(0, 3), [
        "cloud, 2 sessions",
        "Newer cloud — alpha — running — cloud",
        "Older cloud — alpha — cloud",
    ]);
    assert.ok(labels.includes("studio, 1 session"));
    assert.ok(labels.includes("Studio one — beta — studio"));
    assert.ok(!labels.some((label) => label.includes("Subagent")));

    await flush();
    tree = env.renderSidebar();
    labels = rowLabels(tree);
    assert.deepEqual(labels.slice(0, 3), [
        "cloud, 2 sessions",
        "Newer cloud — alpha · master — running — cloud",
        "Older cloud — alpha · master — cloud",
    ]);

    const cloudNew = sessionRows(tree).find((row) => row.props.label.includes("Newer cloud"));
    assert.ok(cloudNew.props.selected);
    assert.equal(serverBadge(cloudNew), undefined);
    const loader = findFirst(cloudNew, (node) => node.type === "loader");
    assert.ok(loader, "running session should render a loader");
    assert.ok(!findFirst(sessionRows(tree).find((row) => row.props.label.includes("Older cloud")), (node) => node.type === "loader"));

    cloudNew.props.onPress();
    assert.deepEqual(env.opened, [{ server: "cloud", sessionId: "cloud-new", focus: true }]);
    assert.deepEqual(env.taskErrors, []);
});

test("expands and collapses groups and remembers the state", async () => {
    const sessions = [
        makeSession({ id: "a", serverId: "cloud", directory: "/repo/alpha", title: "Cloud A", updated: 20 }),
        makeSession({ id: "b", serverId: "studio", directory: "/repo/beta", title: "Studio B", updated: 10 }),
    ];
    const env = loadPlugin({ sessions });
    await env.renderLayoutProbe();
    let tree = env.renderSidebar();
    let labels = rowLabels(tree);
    assert.equal(labels[0], "cloud, 1 session");
    assert.equal(findFirst(groupRows(tree)[0], (node) => node.type === "icon").props.name, "chevron-down");
    assert.ok(labels.includes("Cloud A — alpha — cloud"));

    groupToggle(groupRows(tree)[0]).props.onPress();
    assert.equal(env.storeValue.collapsedServers.cloud, true);
    tree = env.renderSidebar();
    labels = rowLabels(tree);
    assert.equal(labels[0], "cloud, 1 session");
    assert.equal(findFirst(groupRows(tree)[0], (node) => node.type === "icon").props.name, "chevron-right");
    assert.ok(!labels.some((label) => label.includes("Cloud A")));
    assert.ok(labels.includes("Studio B — beta — studio"));

    groupToggle(groupRows(tree)[0]).props.onPress();
    assert.equal(env.storeValue.collapsedServers.cloud, false);
    tree = env.renderSidebar();
    assert.ok(rowLabels(tree).includes("Cloud A — alpha — cloud"));
});

test("menu toggles latest-first sorting and project grouping", async () => {
    const sessions = [
        makeSession({ id: "studio-old", serverId: "studio", directory: "/repo/web-mcp-demo", title: "Studio old", updated: 100, projectId: "p-web" }),
        makeSession({ id: "studio-new", serverId: "studio", directory: "/repo/web-mcp-demo", title: "Studio new", updated: 300, projectId: "p-web" }),
        makeSession({ id: "cloud-web", serverId: "cloud", directory: "/repo/cloud-web", title: "Cloud web", updated: 400, projectId: "p-web" }),
        makeSession({ id: "cloud-other", serverId: "cloud", directory: "/repo/other", title: "Cloud other", updated: 200, projectId: "p-other" }),
    ];
    const projects = {
        studio: [{ id: "p-web", canonical: "/repo/web-mcp-demo" }],
        cloud: [
            { id: "p-web", canonical: "/repo/web-mcp-demo" },
            { id: "p-other", canonical: "/repo/other" },
        ],
    };
    const env = loadPlugin({ sessions, projects });
    await env.renderLayoutProbe();
    let tree = env.renderSidebar();
    const menuButton = findFirst(tree, (node) => node.type === "icon-button");
    assert.equal(menuButton.props.key, "session-groups-menu");

    env.menuPicks.push("latest-first");
    await menuButton.props.onPress();
    await flush();
    assert.deepEqual(
        env.menuCalls[0].items.map((item) => ({
            id: item.id,
            title: item.title,
            detail: item.detail,
            checked: item.checked,
        })),
        [
            { id: "group-by-project", title: "Group by project", detail: "Off", checked: false },
            { id: "latest-first", title: "Latest first", detail: "On", checked: true },
        ]
    );
    assert.equal(env.storeValue.latestFirst, false);
    tree = env.renderSidebar();
    let labels = rowLabels(tree);
    assert.deepEqual(labels.slice(0, 4), [
        "cloud, 2 sessions",
        "Cloud other — other · master — cloud",
        "Cloud web — cloud-web · master — cloud",
        "studio, 2 sessions",
    ]);

    env.menuPicks.push("group-by-project");
    await findFirst(tree, (node) => node.type === "icon-button").props.onPress();
    await flush();
    tree = env.renderSidebar();
    await flush();
    tree = env.renderSidebar();
    labels = rowLabels(tree);
    assert.deepEqual(labels.slice(0, 3), [
        "other, 1 session",
        "Cloud other — other · master — cloud",
        "web-mcp-demo, 3 sessions",
    ]);
    assert.ok(labels.indexOf("web-mcp-demo, 3 sessions") < labels.indexOf("Cloud web — cloud-web · master — cloud"));

    const webGroup = groupRows(tree).find((row) => row.props.label === "web-mcp-demo, 3 sessions");
    groupToggle(webGroup).props.onPress();
    assert.equal(env.storeValue.collapsedProjects["p-web"], true);
    assert.equal(env.storeValue.collapsedServers.cloud, undefined);
    tree = env.renderSidebar();
    labels = rowLabels(tree);
    assert.equal(labels[0], "other, 1 session");
    assert.equal(labels[1], "Cloud other — other · master — cloud");
    assert.equal(labels[2], "web-mcp-demo, 3 sessions");
    assert.ok(!labels.some((label) => label.startsWith("Cloud web")));
    assert.ok(serverBadge(sessionRows(tree).find((row) => row.props.label.includes("Cloud other"))));

    env.menuPicks.push(Error("menu closed"));
    await findFirst(tree, (node) => node.type === "icon-button").props.onPress();
    assert.equal(env.storeValue.groupByProject, true);
    assert.equal(env.storeValue.latestFirst, false);
    assert.deepEqual(env.taskErrors, []);
});

test("loads branches with retries, handles detached and non-git repos, and follows branch events", async () => {
    const calls = {};
    const requestAsync = (method, requestPath, body, options) => {
        assert.equal(method, "GET");
        if (requestPath.startsWith("/api/session")) {
            return { ok: true, status: 200, json: { data: [] } };
        }
        assert.equal(requestPath, "/api/vcs");
        const key = `${options.server}:${options.directory}`;
        calls[key] = (calls[key] || 0) + 1;
        if (options.directory === "/repo/slow") {
            if (calls[key] === 1) return { ok: true, status: 200, json: { data: { branch: {} } } };
            return { ok: true, status: 200, json: { data: { provider: "git", branch: { current: "feature/x" } } } };
        }
        if (options.directory === "/repo/detached") {
            return { ok: true, status: 200, json: { data: { provider: "git", branch: {} } } };
        }
        if (options.directory === "/repo/nongit") {
            return { ok: true, status: 200, json: { data: { branch: {} } } };
        }
        if (options.directory === "/repo/gone") {
            return { ok: false, status: 404, json: undefined };
        }
        if (options.directory === "/repo/shared") {
            return {
                ok: true,
                status: 200,
                json: {
                    data: {
                        provider: "git",
                        branch: { current: options.server === "cloud" ? "cloud-branch" : "studio-branch" },
                    },
                },
            };
        }
        return { ok: false, status: 500 };
    };
    const sessions = [
        makeSession({ id: "slow", serverId: "studio", directory: "/repo/slow", title: "Slow", updated: 60 }),
        makeSession({ id: "detached", serverId: "studio", directory: "/repo/detached", title: "Detached", updated: 50 }),
        makeSession({ id: "nongit", serverId: "studio", directory: "/repo/nongit", title: "No git", updated: 40 }),
        makeSession({ id: "gone", serverId: "studio", directory: "/repo/gone", title: "Gone", updated: 30 }),
        makeSession({ id: "shared-cloud", serverId: "cloud", directory: "/repo/shared", title: "Shared cloud", updated: 20 }),
        makeSession({ id: "shared-studio", serverId: "studio", directory: "/repo/shared", title: "Shared studio", updated: 10 }),
    ];
    const env = loadPlugin({ sessions, requestAsync });
    await env.renderLayoutProbe();
    let tree = env.renderSidebar();
    assert.ok(rowLabels(tree).every((label) => !label.includes(" · ")));

    await flush(40);
    tree = env.renderSidebar();
    const labels = rowLabels(tree);
    assert.ok(labels.includes("Slow — slow · feature/x — studio"));
    assert.ok(labels.includes("Detached — detached · detached — studio"));
    assert.ok(labels.includes("No git — nongit — studio"));
    assert.ok(labels.includes("Gone — gone — studio"));
    assert.ok(labels.includes("Shared cloud — shared · cloud-branch — cloud"));
    assert.ok(labels.includes("Shared studio — shared · studio-branch — studio"));
    assert.equal(calls["studio:/repo/slow"], 2);
    assert.equal(calls["studio:/repo/detached"], 1);
    assert.equal(calls["studio:/repo/gone"], 1);
    assert.equal(calls["cloud:/repo/shared"], 1);
    assert.equal(calls["studio:/repo/shared"], 1);

    const branchEvent = env.events.find((event) => event.prefix === "vcs.branch.updated");
    assert.ok(branchEvent);
    assert.deepEqual(branchEvent.options, { server: "*" });
    branchEvent.callback({
        serverId: "studio",
        directory: "/repo/nongit",
        data: { branch: "release" },
    });
    await flush();
    tree = env.renderSidebar();
    assert.ok(rowLabels(tree).includes("No git — nongit · release — studio"));
    assert.deepEqual(env.taskErrors, []);
});

test("shows six sessions per group and reveals more in pages", async () => {
    const sessions = [];
    for (let i = 0; i < 8; i++) {
        sessions.push(
            makeSession({
                id: `cloud-${i}`,
                serverId: "cloud",
                directory: "/repo/cloud",
                title: `Cloud ${i}`,
                updated: 100 + i,
            })
        );
    }
    for (let i = 0; i < 7; i++) {
        sessions.push(
            makeSession({
                id: `studio-${i}`,
                serverId: "studio",
                directory: "/repo/studio",
                title: `Studio ${i}`,
                updated: 50 + i,
            })
        );
    }
    const env = loadPlugin({ sessions });
    await env.renderLayoutProbe();
    let tree = env.renderSidebar();
    let labels = rowLabels(tree);
    let cloudTitles = labels.filter((label) => label.startsWith("Cloud ")).map((label) => label.split(" — ")[0]);
    let studioTitles = labels.filter((label) => label.startsWith("Studio ")).map((label) => label.split(" — ")[0]);
    assert.deepEqual(cloudTitles, ["Cloud 7", "Cloud 6", "Cloud 5", "Cloud 4", "Cloud 3", "Cloud 2"]);
    assert.deepEqual(studioTitles, ["Studio 6", "Studio 5", "Studio 4", "Studio 3", "Studio 2", "Studio 1"]);
    let moreRows = rowsOf(tree).filter((row) => (row.props.label || "").startsWith("Show more"));
    assert.deepEqual(
        moreRows.map((row) => row.props.label),
        ["Show more, 2 remaining", "Show more, 1 remaining"]
    );
    for (const moreRow of moreRows) {
        assert.equal(moreRow.props.justify, "center");
        assert.equal(moreRow.children.length, 1);
        assert.equal(moreRow.children[0].type, "text");
        assert.equal(moreRow.children[0].props.content, "Show more");
        assert.equal(moreRow.children[0].props.textAlign, "center");
        assert.ok(!findFirst(moreRow, (node) => node.type === "icon"));
    }

    moreRows[0].props.onPress();
    assert.equal(env.storeValue.visibleServers.cloud, 12);
    tree = env.renderSidebar();
    labels = rowLabels(tree);
    cloudTitles = labels.filter((label) => label.startsWith("Cloud ")).map((label) => label.split(" — ")[0]);
    studioTitles = labels.filter((label) => label.startsWith("Studio ")).map((label) => label.split(" — ")[0]);
    assert.deepEqual(cloudTitles, ["Cloud 7", "Cloud 6", "Cloud 5", "Cloud 4", "Cloud 3", "Cloud 2", "Cloud 1", "Cloud 0"]);
    assert.deepEqual(studioTitles, ["Studio 6", "Studio 5", "Studio 4", "Studio 3", "Studio 2", "Studio 1"]);
    moreRows = rowsOf(tree).filter((row) => (row.props.label || "").startsWith("Show more"));
    assert.deepEqual(
        moreRows.map((row) => row.props.label),
        ["Show more, 1 remaining"]
    );

    moreRows[0].props.onPress();
    tree = env.renderSidebar();
    assert.ok(!rowLabels(tree).some((label) => label.startsWith("Show more")));
    assert.equal(rowLabels(tree).filter((label) => label.startsWith("Studio ")).length, 7);
    assert.equal(env.storeValue.visibleServers.studio, 12);
    assert.deepEqual(env.taskErrors, []);
});

test("reorders server groups by drag and persists the order", async () => {
    const sessions = [
        makeSession({ id: "cloud-one", serverId: "cloud", directory: "/repo/cloud", title: "Cloud one", updated: 10 }),
        makeSession({ id: "studio-one", serverId: "studio", directory: "/repo/studio", title: "Studio one", updated: 20 }),
        makeSession({ id: "work-one", serverId: "work1", directory: "/repo/work", title: "Work one", updated: 30 }),
    ];
    const servers = [
        { key: "cloud", name: "cloud", state: "ready" },
        { key: "studio", name: "studio", state: "ready" },
        { key: "work1", name: "work1", state: "ready" },
    ];
    const env = loadPlugin({ sessions, servers });
    await env.renderLayoutProbe();
    let tree = env.renderSidebar();
    let zones = rowsOf(tree).filter((row) => row.type === "drop-zone");
    let drags = rowsOf(tree).flatMap((row) => findAll(row, (node) => node.type === "drag-item"));
    assert.equal(zones.length, 3);
    assert.deepEqual(
        zones.map((zone) => zone.props.group),
        ["session-groups-server", "session-groups-server", "session-groups-server"]
    );
    assert.deepEqual(
        drags.map((drag) => drag.props.data),
        ["cloud", "studio", "work1"]
    );
    assert.deepEqual(
        drags.map((drag) => drag.props.label),
        ["cloud", "studio", "work1"]
    );
    assert.deepEqual(
        groupRows(tree).map((row) => row.props.label),
        ["cloud, 1 session", "studio, 1 session", "work1, 1 session"]
    );

    zones[1].props.onDrop({ data: "cloud", group: "session-groups-server", placement: "after" });
    assert.deepEqual(env.storeValue.serverOrder, ["studio", "cloud", "work1"]);
    tree = env.renderSidebar();
    assert.deepEqual(
        groupRows(tree).map((row) => row.props.label),
        ["studio, 1 session", "cloud, 1 session", "work1, 1 session"]
    );

    zones = rowsOf(tree).filter((row) => row.type === "drop-zone");
    zones[0].props.onDrop({ data: "work1", group: "session-groups-server", placement: "before" });
    assert.deepEqual(env.storeValue.serverOrder, ["work1", "studio", "cloud"]);
    tree = env.renderSidebar();
    assert.deepEqual(
        groupRows(tree).map((row) => row.props.label),
        ["work1, 1 session", "studio, 1 session", "cloud, 1 session"]
    );

    zones = rowsOf(tree).filter((row) => row.type === "drop-zone");
    zones[0].props.onDrop({ data: "studio", group: "session-groups-server", placement: "inside" });
    zones[0].props.onDrop({ data: "work1", group: "session-groups-server", placement: "before" });
    assert.deepEqual(env.storeValue.serverOrder, ["work1", "studio", "cloud"]);
    assert.deepEqual(env.taskErrors, []);
});

test("renders unread sessions ungrouped under Sessions and refreshes on events", async () => {
    const api = {
        cloud: [
            { id: "cloud-unread", time: { idle: 500, viewed: 100 } },
            { id: "cloud-read", time: { idle: 200, viewed: 300 } },
        ],
        studio: [
            { id: "studio-unread", time: { idle: 400 } },
            { id: "studio-read", time: { idle: 300, viewed: 300 } },
            { id: "studio-routed", time: { idle: 350, viewed: 100 } },
        ],
    };
    const sessions = [
        makeSession({ id: "cloud-unread", serverId: "cloud", directory: "/repo/cloud", title: "Cloud inbox", updated: 500 }),
        makeSession({ id: "cloud-read", serverId: "cloud", directory: "/repo/cloud", title: "Cloud grouped", updated: 200 }),
        makeSession({ id: "studio-unread", serverId: "studio", directory: "/repo/studio", title: "Studio inbox", updated: 400 }),
        makeSession({ id: "studio-read", serverId: "studio", directory: "/repo/studio", title: "Studio grouped", updated: 300 }),
        makeSession({ id: "studio-routed", serverId: "studio", directory: "/repo/studio", title: "Studio routed", updated: 350 }),
    ];
    const env = loadPlugin({
        sessions,
        routed: { id: "studio-routed", serverId: "studio" },
        unreadSessions: (server) => api[server] || [],
    });
    await env.renderLayoutProbe();
    env.renderSidebar();
    await flush(30);
    let tree = env.renderSidebar();
    let labels = rowLabels(tree);
    assert.deepEqual(labels, [
        "Cloud inbox — cloud · master — cloud",
        "Studio inbox — studio · master — studio",
        "cloud, 1 session",
        "Cloud grouped — cloud · master — cloud",
        "studio, 2 sessions",
        "Studio routed — studio · master — studio",
        "Studio grouped — studio · master — studio",
    ]);
    assert.ok(!labels.some((label) => label.startsWith("cloud, 2 sessions")));
    assert.ok(!labels.some((label) => label.startsWith("studio, 3 sessions")));
    const unreadRow = rowsOf(tree)[0];
    assert.ok(serverBadge(unreadRow));
    assert.equal(serverBadge(sessionRows(tree).find((row) => row.props.label.includes("Cloud grouped"))), undefined);

    const sessionEvents = (prefix) => env.events.find((event) => event.prefix === prefix);
    const viewedEvent = sessionEvents("session.viewed");
    const idleEvent = sessionEvents("session.idle");
    assert.ok(viewedEvent);
    assert.ok(idleEvent);
    assert.deepEqual(viewedEvent.options, { server: "*" });
    assert.deepEqual(idleEvent.options, { server: "*" });

    api.studio[0].time.viewed = 400;
    viewedEvent.callback({ serverId: "studio", data: { sessionID: "studio-unread", idle: 400 } });
    await flush(30);
    tree = env.renderSidebar();
    labels = rowLabels(tree);
    assert.equal(labels[0], "Cloud inbox — cloud · master — cloud");
    assert.equal(labels[1], "cloud, 1 session");
    assert.equal(labels[3], "studio, 3 sessions");
    assert.ok(labels.includes("Studio inbox — studio · master — studio"));
    assert.ok(labels.indexOf("Studio inbox — studio · master — studio") > labels.indexOf("studio, 3 sessions"));

    api.cloud[1].time.idle = 600;
    sessions[1].updated = 600;
    idleEvent.callback({ serverId: "cloud", data: { sessionID: "cloud-read" } });
    await flush(30);
    tree = env.renderSidebar();
    labels = rowLabels(tree);
    assert.deepEqual(labels.slice(0, 3), [
        "Cloud grouped — cloud · master — cloud",
        "Cloud inbox — cloud · master — cloud",
        "studio, 3 sessions",
    ]);
    assert.ok(!labels.some((label) => label.startsWith("cloud,")));
    assert.deepEqual(env.taskErrors, []);
});

test("applies window height and option overrides, and renders the empty state", async () => {
    let env = loadPlugin({
        sessions: [],
        options: { offset: 300 },
    });
    await env.renderLayoutProbe(900);
    let tree = env.renderSidebar();
    assert.ok(findFirst(tree, (node) => node.type === "text" && node.props.content === "No sessions"));
    assert.equal(findFirst(tree, (node) => node.type === "col" && node.props.key === "session-groups-empty").props.h, 600);

    env = loadPlugin({
        sessions: [makeSession({ id: "one", serverId: "studio", title: "One" })],
        options: { listHeight: 222, offset: 50 },
    });
    await env.renderLayoutProbe(900);
    tree = env.renderSidebar();
    assert.equal(findVirtualList(tree).props.h, 222);

    env = loadPlugin({ sessions: [] });
    await env.renderLayoutProbe(50);
    tree = env.renderSidebar();
    assert.equal(findFirst(tree, (node) => node.type === "col" && node.props.key === "session-groups-empty").props.h, 120);
});
