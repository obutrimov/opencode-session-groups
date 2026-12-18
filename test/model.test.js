"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const model = require("../model");

test("parses listHeight and offset options defensively", () => {
    assert.deepEqual(model.parseOptions(undefined), { listHeight: null, offset: null });
    assert.deepEqual(model.parseOptions({ listHeight: 300, offset: 0 }), {
        listHeight: 300,
        offset: 0,
    });
    assert.deepEqual(model.parseOptions({ listHeight: "222", offset: " 12 " }), {
        listHeight: 222,
        offset: 12,
    });
    for (const bad of [undefined, null, "", "   ", NaN, Infinity, -Infinity, -1, true]) {
        assert.equal(model.parseOption(bad), null);
    }
    assert.equal(model.resolveListHeight(model.parseOptions({ offset: 0 }), 900), 900);
    assert.equal(model.resolveListHeight(model.parseOptions({ offset: 100 }), 900), 800);
    assert.equal(model.resolveListHeight(model.parseOptions({ offset: -1 }), 900), 663);
    assert.equal(model.resolveListHeight(model.parseOptions({ listHeight: 0 }), 900), 663);
    assert.equal(model.resolveListHeight(model.parseOptions({ listHeight: 250 }), 900), 250);
    assert.equal(model.resolveListHeight(model.parseOptions({}), 50), 120);
});

test("reorders visible groups while preserving hidden saved groups", () => {
    assert.deepEqual(
        model.reorderOrder(
            ["offline", "cloud", "studio"],
            ["cloud", "studio"],
            "studio",
            "cloud",
            "before"
        ),
        ["studio", "offline", "cloud"]
    );
    assert.deepEqual(
        model.reorderOrder(
            ["cloud", "studio", "work1", "hidden"],
            ["cloud", "studio", "work1"],
            "cloud",
            "work1",
            "before"
        ),
        ["studio", "cloud", "work1", "hidden"]
    );
    assert.equal(model.reorderOrder([], ["cloud"], "cloud", "cloud", "before"), null);
    assert.equal(model.reorderOrder([], ["cloud"], "cloud", "missing", "before"), null);
});

test("treats inside placement symmetrically based on drag direction", () => {
    assert.deepEqual(
        model.reorderOrder([], ["a", "b", "c"], "a", "c", "inside"),
        ["b", "c", "a"]
    );
    assert.deepEqual(
        model.reorderOrder([], ["a", "b", "c"], "c", "a", "inside"),
        ["c", "a", "b"]
    );
});

test("prefers resolved labels and compares equal-priority labels case-insensitively", () => {
    const resolved = { label: "Zeta", resolved: true };
    const fallback = { label: "aaa", resolved: false };
    assert.equal(model.pickGroupLabel(fallback, resolved), resolved);
    assert.equal(model.pickGroupLabel(resolved, fallback), resolved);

    const alpha = { label: "Alpha", resolved: true };
    const lower = { label: "alpha", resolved: true };
    assert.deepEqual(model.pickGroupLabel(alpha, lower), alpha);
    assert.deepEqual(model.pickGroupLabel(lower, alpha), alpha);
});

test("scopes global and missing project ids by server and directory", () => {
    const names = { "studio\np1": "Pretty Name" };
    const resolved = model.projectGroupInfo("studio", { projectId: "p1", directory: "/repo/app" }, names);
    assert.deepEqual(resolved, {
        key: "p1",
        label: "Pretty Name",
        resolved: true,
        projectId: "p1",
    });
    const fallback = model.projectGroupInfo("studio", { projectId: "p2", directory: "/repo/app" }, names);
    assert.equal(fallback.key, "p2");
    assert.equal(fallback.label, "app");
    assert.equal(fallback.resolved, false);
    const missing = model.projectGroupInfo("cloud", { directory: "/repo/other" }, names);
    assert.equal(missing.key, "dir:cloud:/repo/other");
    assert.equal(missing.label, "other");
    const global = model.projectGroupInfo("cloud", { projectId: "global", directory: "/repo/other" }, names);
    assert.equal(global.key, "dir:cloud:/repo/other");
    assert.equal(global.label, "other");
});

test("builds rows with deterministic duplicate-label ordering and status descriptors", () => {
    const sessions = [
        { id: "b", serverId: "studio", directory: "/repo/app", projectId: "p-b", title: "B", updated: 2, version: 1, status: "idle" },
        { id: "a", serverId: "studio", directory: "/repo/app", projectId: "p-a", title: "A", updated: 1, version: 1, status: "waiting-permission" },
    ];
    const result = model.buildRowModel({
        sessions,
        servers: [{ key: "studio", name: "studio", state: "ready" }],
        routed: null,
        uiState: {
            groupByProject: true,
            latestFirst: true,
            serverOrder: [],
            projectOrder: [],
            collapsedServers: {},
            collapsedProjects: {},
            visibleServers: {},
            visibleProjects: {},
        },
        unreadByServer: {},
        projectNames: {
            "studio\np-b": "same",
            "studio\np-a": "Same",
        },
        branchFor: () => "main",
    });
    const groups = result.rows.filter((row) => row.kind === "group");
    assert.deepEqual(groups.map((row) => row.groupKey), ["p-a", "p-b"]);
    const sessionRows = result.rows.filter((row) => row.kind === "session");
    assert.equal(sessionRows[0].title, "A");
    assert.equal(sessionRows[0].status.kind, "waiting-permission");
    assert.equal(sessionRows[0].status.fill, "status-warning");
    assert.equal(sessionRows[0].status.text, "waiting for permission");
    assert.equal(sessionRows[1].status.kind, "idle");
    assert.deepEqual(result.missingProjects, []);

    const deletingResult = model.buildRowModel({
        sessions,
        servers: [{ key: "studio", name: "Studio Renamed", state: "ready" }],
        routed: null,
        uiState: {
            groupByProject: true,
            latestFirst: true,
            serverOrder: [],
            projectOrder: [],
            collapsedServers: {},
            collapsedProjects: {},
            visibleServers: {},
            visibleProjects: {},
        },
        unreadByServer: {},
        projectNames: {
            "studio\np-b": "same",
            "studio\np-a": "Same",
        },
        deletingSessions: { "studio\na": true },
        branchFor: () => "main",
    });
    const deletingRows = deletingResult.rows.filter((row) => row.kind === "session");
    assert.equal(deletingRows[0].deleting, true);
    assert.equal(deletingRows[1].deleting, false);
    assert.notEqual(deletingRows[0].version, sessionRows[0].version);
    assert.notEqual(deletingRows[1].version, sessionRows[1].version);
});
