"use strict";

// Sessions by server: a custom sidebar section with sessions grouped under their server
// or project, plus an ungrouped unread inbox at the top. Every group expands and collapses,
// sessions are ordered by activity, and rows show worktree, branch, status, and hover delete.
// Clicking a row opens the session on that server.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const model = require("./model");
const stateModule = require("./state");
const { createLoaders } = require("./loaders");

function resolveTask() {
    return typeof task !== "undefined" ? task : globalThis.task;
}

function createRuntime(task) {
    let disposed = false;
    const handles = new Set();

    return {
        isDisposed() {
            return disposed;
        },
        spawn(fn) {
            if (disposed) return null;
            let settled = false;
            let handle = null;
            handle = task.spawn(async () => {
                try {
                    return await fn();
                } finally {
                    settled = true;
                    if (handle) handles.delete(handle);
                }
            });
            if (!settled && handle) handles.add(handle);
            return handle;
        },
        delay(seconds, fn) {
            if (disposed) return null;
            let done = false;
            let handle = null;
            handle = task.delay(seconds, async () => {
                done = true;
                if (handle) handles.delete(handle);
                if (disposed) return;
                await fn();
            });
            if (!done && handle) handles.add(handle);
            return handle;
        },
        defer(fn) {
            if (disposed) return null;
            let done = false;
            let handle = null;
            handle = task.defer(async () => {
                done = true;
                if (handle) handles.delete(handle);
                if (disposed) return;
                await fn();
            });
            if (!done && handle) handles.add(handle);
            return handle;
        },
        cancelAll() {
            const active = Array.from(handles);
            handles.clear();
            for (let i = 0; i < active.length; i++) {
                const handle = active[i];
                try {
                    if (task && typeof task.cancel === "function") task.cancel(handle);
                    else if (handle && typeof handle.cancel === "function") handle.cancel();
                } catch (err) {
                    // The host may already have released the handle.
                }
            }
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            this.cancelAll();
        },
    };
}

module.exports = plugin.defineWindow((ctx) => {
    const Sessions = ctx.GetService("Sessions");
    const Servers = ctx.GetService("Servers");
    const Tabs = ctx.GetService("Tabs");
    const Store = ctx.GetService("Store");
    const Theme = ctx.GetService("Theme");
    const Server = ctx.GetService("Server");
    const Menu = ctx.GetService("Menu");
    function getServiceSafe(name) {
        try {
            return ctx.GetService(name) || null;
        } catch (err) {
            return null;
        }
    }
    const System = getServiceSafe("System");
    const Dialog = getServiceSafe("Dialog");
    const Toast = getServiceSafe("Toast");
    const Layout = getServiceSafe("Layout");

    const taskApi = resolveTask();
    const runtime = createRuntime(taskApi);
    const pluginId = ctx.id || "session-groups";
    function pluginIcon(name) {
        return `${pluginId}:${name}`;
    }
    const layoutChanged = ctx.CreateSignal();
    const branchesChanged = ctx.CreateSignal();
    const projectsChanged = ctx.CreateSignal();
    const unreadChanged = ctx.CreateSignal();
    const deletionsChanged = ctx.CreateSignal();
    const archiveChanged = ctx.CreateSignal();
    const renameChanged = ctx.CreateSignal();
    const hoverChanged = ctx.CreateSignal();
    let hoveredRowKey = "";

    const state = Store.Value("ui", stateModule.defaultState());

    const loaders = createLoaders({
        ctx,
        Server,
        Servers,
        task: taskApi,
        runtime,
        branchesChanged,
        projectsChanged,
        unreadChanged,
        onSessionDeleted: (serverKey, sessionId) =>
            stateModule.unpinSession(state, serverKey, sessionId),
    });
    loaders.wire();

    let rightHeight = 0;
    ctx.AddSlot({
        id: "layout-probe",
        at: "window.right",
        render: (view, props) => {
            if (runtime.isDisposed()) return null;
            const h = typeof props.height === "number" ? Math.round(props.height) : 0;
            if (h > 0 && h !== rightHeight) {
                rightHeight = h;
                runtime.defer(() => {
                    if (!runtime.isDisposed()) layoutChanged.Fire();
                });
            }
            return null;
        },
    });

    const parsedOptions = model.parseOptions(ctx.options);

    function stateValue() {
        return stateModule.stateValue(state);
    }

    function storeVersion() {
        if (state && typeof state.Version === "function") return String(state.Version());
        return JSON.stringify(stateValue());
    }

    if (typeof ctx.AddSetting === "function") {
        ctx.AddSetting({
            id: "status-position",
            title: "Status indicator position",
            description: "Show session status indicators on the right, on the left, or not at all.",
            keywords: "status indicator working finished unread position",
            render: (view) => {
                const current = stateValue();
                return ui.select({
                    key: "session-groups-status-position",
                    label: "Status indicator position",
                    value: current.statusSide,
                    options: [
                        { value: "right", label: "Right" },
                        { value: "left", label: "Left" },
                        { value: "disabled", label: "Disabled" },
                    ],
                    onChange: view.Handler((event) => {
                        if (!event || typeof event.value !== "string") return;
                        stateModule.setStatusSide(state, event.value);
                    }),
                });
            },
        });
    }

    const deletedSessions = {};
    const deletingSessions = {};
    const deleteGuards = {};
    const archivedSessions = {};
    const archivingSessions = {};
    const archiveGuards = {};
    const titleOverrides = {};

    function noteArchivedSession(event, archived) {
        if (!event || !event.data) return;
        const sessionId = event.data.sessionID || event.data.id;
        if (!sessionId) return;
        const serverKey = event.serverId || "local";
        const key = `${serverKey}\n${sessionId}`;
        if (archived) {
            archivedSessions[key] = true;
        } else {
            delete archivedSessions[key];
        }
        archiveChanged.Fire();
    }

    if (Server && typeof Server.OnEvent === "function") {
        Server.OnEvent("session.archived", { server: "*" }).Connect((event) =>
            noteArchivedSession(event, true)
        );
        Server.OnEvent("session.unarchived", { server: "*" }).Connect((event) =>
            noteArchivedSession(event, false)
        );
    }

    function currentGroupKeys(projectMode) {
        const value = stateValue();
        const data = model.buildRowModel({
            sessions: Sessions.List({ server: "*" }) || [],
            servers: Servers.List() || [],
            routed: Sessions.Routed() || null,
            uiState: Object.assign({}, value, { groupByProject: projectMode }),
            unreadByServer: loaders.getUnreadByServer(),
            projectNames: loaders.getProjectNames(),
            projectDirectories: loaders.getProjectDirectories(),
            deletedSessions,
            archivedSessions,
            titleOverrides,
            branchFor: () => "",
        });
        return data.order;
    }

    function showDeleteError(detail) {
        if (Toast && typeof Toast.Error === "function") {
            Toast.Error("Failed to delete session", detail || "Try again.");
        }
    }

    function cleanupDeletedSessions(sessionList) {
        const keys = Object.keys(deletedSessions);
        if (keys.length === 0) return;
        const present = {};
        for (let i = 0; i < sessionList.length; i++) {
            const session = sessionList[i];
            if (!session || !session.id) continue;
            present[`${session.serverId || "local"}\n${session.id}`] = true;
        }
        for (let i = 0; i < keys.length; i++) {
            if (!present[keys[i]]) delete deletedSessions[keys[i]];
        }
    }

    async function deleteSession(row) {
        if (!row || !row.session || !row.session.id) return false;
        const session = row.session;
        const serverKey = row.serverKey || session.serverId || "local";
        const sessionId = session.id;
        const sessionKey = `${serverKey}\n${sessionId}`;
        if (deleteGuards[sessionKey] || deletingSessions[sessionKey] || deletedSessions[sessionKey]) {
            return false;
        }
        deleteGuards[sessionKey] = true;
        try {
            if (Dialog && typeof Dialog.ConfirmAsync === "function") {
                let confirmed = false;
                try {
                    confirmed = await Dialog.ConfirmAsync({
                        title: "Delete session?",
                        body: `Delete "${row.title || model.sessionTitle(session)}"? This cannot be undone.`,
                        confirmLabel: "Delete",
                        cancelLabel: "Cancel",
                        destructive: true,
                    });
                } catch (err) {
                    confirmed = false;
                }
                if (!confirmed) return false;
            }
            if (runtime.isDisposed()) return false;
            deletingSessions[sessionKey] = true;
            deletionsChanged.Fire();
            let ok = false;
            let detail = "Try again.";
            try {
                const res = await Server.RequestAsync(
                    "DELETE",
                    `/api/session/${Server.EncodeUri(sessionId)}`,
                    undefined,
                    { server: serverKey, timeout: 10 }
                );
                if (res && res.ok) {
                    ok = true;
                } else if (res && res.status) {
                    detail = `Server returned ${res.status}`;
                }
            } catch (err) {
                detail = err && err.message ? String(err.message) : "Try again.";
            }
            delete deletingSessions[sessionKey];
            if (runtime.isDisposed()) return ok;
            if (ok) {
                deletedSessions[sessionKey] = true;
                loaders.removeUnread(serverKey, sessionId);
                stateModule.unpinSession(state, serverKey, sessionId);
                deletionsChanged.Fire();
                return true;
            }
            deletionsChanged.Fire();
            showDeleteError(detail);
            return false;
        } finally {
            delete deleteGuards[sessionKey];
        }
    }

    function cleanupArchivedSessions(sessionList) {
        const keys = Object.keys(archivedSessions);
        if (keys.length === 0) return;
        const present = {};
        for (let i = 0; i < sessionList.length; i++) {
            const session = sessionList[i];
            if (!session || !session.id) continue;
            present[`${session.serverId || "local"}\n${session.id}`] = true;
        }
        for (let i = 0; i < keys.length; i++) {
            if (!present[keys[i]]) delete archivedSessions[keys[i]];
        }
    }

    function cleanupTitleOverrides(sessionList) {
        const keys = Object.keys(titleOverrides);
        if (keys.length === 0) return;
        const titles = {};
        for (let i = 0; i < sessionList.length; i++) {
            const session = sessionList[i];
            if (!session || !session.id) continue;
            titles[`${session.serverId || "local"}\n${session.id}`] = session.title || "";
        }
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            if (!Object.prototype.hasOwnProperty.call(titles, key)) {
                delete titleOverrides[key];
            } else if (titles[key] === titleOverrides[key]) {
                delete titleOverrides[key];
            }
        }
    }

    async function archiveSession(row) {
        if (!row || !row.session || !row.session.id) return false;
        const session = row.session;
        const serverKey = row.serverKey || session.serverId || "local";
        const sessionId = session.id;
        const sessionKey = `${serverKey}\n${sessionId}`;
        if (archiveGuards[sessionKey] || archivingSessions[sessionKey]) return false;
        archiveGuards[sessionKey] = true;
        archivingSessions[sessionKey] = true;
        archivedSessions[sessionKey] = true;
        archiveChanged.Fire();
        let ok = false;
        let detail = "Try again.";
        try {
            const res = await Server.RequestAsync(
                "PATCH",
                `/api/session/${Server.EncodeUri(sessionId)}`,
                { archived: true },
                { server: serverKey, timeout: 10 }
            );
            if (res && res.ok) {
                ok = true;
            } else if (res && res.status) {
                detail = `Server returned ${res.status}`;
            }
        } catch (err) {
            detail = err && err.message ? String(err.message) : "Try again.";
        }
        delete archivingSessions[sessionKey];
        delete archiveGuards[sessionKey];
        if (runtime.isDisposed()) return ok;
        if (ok) {
            loaders.removeUnread(serverKey, sessionId);
            archiveChanged.Fire();
            return true;
        }
        delete archivedSessions[sessionKey];
        archiveChanged.Fire();
        if (Toast && typeof Toast.Error === "function") {
            Toast.Error("Failed to archive session", detail);
        }
        return false;
    }

    async function renameSession(row) {
        if (!row || !row.session || !row.session.id) return false;
        if (!Dialog || typeof Dialog.PromptAsync !== "function") return false;
        let answer;
        try {
            answer = await Dialog.PromptAsync({
                title: "Rename session",
                initial: row.title,
                confirmLabel: "Rename",
                cancelLabel: "Cancel",
            });
        } catch (err) {
            return false;
        }
        if (answer === null || answer === undefined) return false;
        const title = String(answer);
        if (title.trim() === "" || title === row.title) return false;
        const serverKey = row.serverKey || row.session.serverId || "local";
        const sessionId = row.session.id;
        const sessionKey = `${serverKey}\n${sessionId}`;
        titleOverrides[sessionKey] = title;
        renameChanged.Fire();
        let ok = false;
        let detail = "Try again.";
        try {
            const res = await Server.RequestAsync(
                "PATCH",
                `/api/session/${Server.EncodeUri(sessionId)}`,
                { title },
                { server: serverKey, timeout: 10 }
            );
            if (res && res.ok) {
                ok = true;
            } else if (res && res.status) {
                detail = `Server returned ${res.status}`;
            }
        } catch (err) {
            detail = err && err.message ? String(err.message) : "Try again.";
        }
        if (runtime.isDisposed()) return ok;
        if (!ok) {
            delete titleOverrides[sessionKey];
            renameChanged.Fire();
            if (Toast && typeof Toast.Error === "function") {
                Toast.Error("Failed to rename session", detail);
            }
        }
        return ok;
    }

    function openNewSession(directory, serverKey) {
        if (!directory) return;
        const targetServer = serverKey || "local";
        if (Layout && typeof Layout.OpenDraft === "function") {
            Layout.OpenDraft({ serverKey: targetServer, directory });
            return;
        }
        Tabs.Open({ server: targetServer, directory, focus: true });
    }

    function revealDirectory(directory) {
        if (!directory) return;
        if (System && typeof System.Reveal === "function") {
            System.Reveal(directory);
        }
    }

    function isLocalServer(serverKey) {
        const list = Servers.List() || [];
        for (let i = 0; i < list.length; i++) {
            const server = list[i];
            if (server && server.key === serverKey) return server.isLocal === true;
        }
        return serverKey === "local";
    }

    if (typeof ctx.AddCommand === "function") {
        ctx.AddCommand({
            id: "toggle-group-by-project",
            title: "Session groups: Toggle group by project",
            description: "Switch between server groups and project groups",
            run: () => {
                stateModule.toggleGroupByProject(state);
            },
        });
        ctx.AddCommand({
            id: "toggle-latest-first",
            title: "Session groups: Toggle latest first",
            description: "Sort sessions newest or oldest first",
            run: () => {
                stateModule.toggleLatestFirst(state);
            },
        });
        ctx.AddCommand({
            id: "collapse-all-groups",
            title: "Session groups: Collapse all groups",
            description: "Collapse every group in the current grouping",
            run: () => {
                const value = stateValue();
                const keys = currentGroupKeys(value.groupByProject);
                stateModule.collapseAllGroups(state, value.groupByProject, keys);
            },
        });
        ctx.AddCommand({
            id: "expand-all-groups",
            title: "Session groups: Expand all groups",
            description: "Expand every group in the current grouping",
            run: () => {
                const value = stateValue();
                stateModule.expandAllGroups(state, value.groupByProject);
            },
        });
    }

    ctx.AddSlot({
        id: "sidebar-session-groups",
        at: "sidebar.section",
        order: 0,
        render: (view) => {
            const servers = Servers.List() || [];
            const sessions = Sessions.List({ server: "*" }) || [];
            const routed = Sessions.Routed() || null;
            const theme = Theme.Current();
            const routedKey = routed ? `${routed.serverId || "local"}\n${routed.id}` : "";
            const themeKey = theme ? `${theme.id}:${theme.scheme || ""}` : "";
            const serverDigest = servers
                .map((server) =>
                    server
                        ? `${server.key}:${server.name || ""}:${server.label || ""}:${server.state || ""}`
                        : ""
                )
                .join("|");
            const sessionDigest = sessions
                .map((session) => {
                    if (!session) return "";
                    return [
                        session.serverId || "local",
                        session.id,
                        session.version,
                        session.title || "",
                        session.directory || "",
                        session.projectId || "",
                        session.parentId ? 1 : 0,
                        session.updated || 0,
                        session.created || 0,
                        session.usageCreated || 0,
                        session.busy ? 1 : 0,
                        session.status || "",
                    ].join(":");
                })
                .join("|");
            const stateVersion = storeVersion();
            const layoutHeight = model.resolveListHeight(parsedOptions, rightHeight);
            const version = [
                stateVersion,
                serverDigest,
                sessionDigest,
                `r:${routedKey}:${routed ? routed.version || "" : ""}`,
                `t:${themeKey}`,
                `h:${layoutHeight}:${rightHeight}:${layoutChanged.Version()}:${branchesChanged.Version()}:${projectsChanged.Version()}:${unreadChanged.Version()}:${deletionsChanged.Version()}:${archiveChanged.Version()}:${renameChanged.Version()}:${hoverChanged.Version()}`,
            ].join("#");

            return view.Memo("session-groups-section", version, () => {
                cleanupDeletedSessions(sessions);
                cleanupArchivedSessions(sessions);
                cleanupTitleOverrides(sessions);
                const currentState = stateValue();
                const modelData = model.buildRowModel({
                    sessions,
                    servers,
                    routed,
                    uiState: currentState,
                    unreadByServer: loaders.getUnreadByServer(),
                    projectNames: loaders.getProjectNames(),
                    projectDirectories: loaders.getProjectDirectories(),
                    deletedSessions,
                    archivedSessions,
                    titleOverrides,
                    deletingSessions,
                    hoveredRowKey,
                    branchFor: (serverKey, directory) => loaders.branchRecord(serverKey, directory).branch,
                });
                const rows = modelData.rows;
                const order = modelData.order;

                for (let i = 0; i < modelData.ensureUnreadServers.length; i++) {
                    loaders.ensureUnread(modelData.ensureUnreadServers[i]);
                }
                for (let i = 0; i < modelData.missingProjects.length; i++) {
                    const missing = modelData.missingProjects[i];
                    loaders.ensureProjectForMissing(missing.serverKey, missing.projectId);
                }

                function openSession(row) {
                    Tabs.Open({
                        server: row.serverKey,
                        sessionId: row.session.id,
                        focus: true,
                    });
                }

                function copyText(text) {
                    if (!text) return;
                    if (System && typeof System.CopyText === "function") System.CopyText(text);
                }

                async function openContextMenu(event, label, items) {
                    if (!items || items.length === 0) return null;
                    const x = event && typeof event.x === "number" ? event.x : 0;
                    const y = event && typeof event.y === "number" ? event.y : 0;
                    try {
                        return await Menu.OpenAsync({ x, y, label, items });
                    } catch (err) {
                        return null;
                    }
                }

                async function handleSessionContextMenu(row, event) {
                    const copyItems = [
                        { id: "copy-session-id", title: "Session ID" },
                        { id: "copy-session-title", title: "Session title" },
                    ];
                    if (row.session.projectId) {
                        copyItems.push({ id: "copy-project-id", title: "Project ID" });
                    }
                    if (row.session.directory) {
                        copyItems.push({ id: "copy-directory", title: "Directory" });
                    }
                    const items = [
                        {
                            id: "toggle-pin",
                            title: row.pinned ? "Unpin session" : "Pin session",
                        },
                        {
                            id: "rename-session",
                            title: "Rename session",
                            enabled: Boolean(Dialog && typeof Dialog.PromptAsync === "function"),
                        },
                        { id: "copy", title: "Copy", children: copyItems },
                        { id: "archive-session", title: "Archive session" },
                        { kind: "separator" },
                        { id: "delete-session", title: "Delete session", danger: true },
                    ];
                    const picked = await openContextMenu(event, "Session actions", items);
                    if (!picked) return;
                    if (picked === "toggle-pin") {
                        stateModule.togglePinSession(state, row.serverKey, row.session.id);
                    } else if (picked === "rename-session") {
                        await renameSession(row);
                    } else if (picked === "copy-session-id") {
                        copyText(row.session.id);
                    } else if (picked === "copy-session-title") {
                        copyText(row.title);
                    } else if (picked === "copy-project-id") {
                        copyText(row.session.projectId);
                    } else if (picked === "copy-directory") {
                        copyText(row.session.directory);
                    } else if (picked === "archive-session") {
                        await archiveSession(row);
                    } else if (picked === "delete-session") {
                        await deleteSession(row);
                    }
                }

                function groupMenuItems(row) {
                    const current = stateValue();
                    const field = row.groupByProject ? "projectOrder" : "serverOrder";
                    const hasCustomOrder =
                        Array.isArray(current[field]) && current[field].length > 0;
                    const index = order.indexOf(row.groupKey);
                    const items = [
                        {
                            id: "toggle",
                            title: row.collapsed ? "Expand group" : "Collapse group",
                        },
                    ];
                    if (index > 0) items.push({ id: "move-up", title: "Move up" });
                    if (index !== -1 && index < order.length - 1) {
                        items.push({ id: "move-down", title: "Move down" });
                    }
                    if (row.canShowFewer) {
                        items.push({ id: "show-fewer", title: "Show fewer" });
                    }
                    items.push({ id: "collapse-all", title: "Collapse all groups" });
                    items.push({ id: "expand-all", title: "Expand all groups" });
                    if (hasCustomOrder) {
                        items.push({ id: "reset-order", title: "Reset group order" });
                    }
                    return { items, index };
                }

                async function runGroupMenuAction(row, picked, index) {
                    if (picked === "toggle") {
                        stateModule.toggleGroup(state, row.groupKey, row.groupByProject);
                    } else if (picked === "move-up" && index > 0) {
                        stateModule.reorderGroups(
                            state,
                            row.groupByProject,
                            order,
                            row.groupKey,
                            order[index - 1],
                            "before"
                        );
                    } else if (picked === "move-down" && index !== -1 && index < order.length - 1) {
                        stateModule.reorderGroups(
                            state,
                            row.groupByProject,
                            order,
                            row.groupKey,
                            order[index + 1],
                            "after"
                        );
                    } else if (picked === "show-fewer") {
                        stateModule.resetVisibleLimit(state, row.groupKey, row.groupByProject);
                    } else if (picked === "collapse-all") {
                        stateModule.collapseAllGroups(state, row.groupByProject, order);
                    } else if (picked === "expand-all") {
                        stateModule.expandAllGroups(state, row.groupByProject);
                    } else if (picked === "reset-order") {
                        stateModule.resetGroupOrder(state, row.groupByProject);
                    }
                }

                function sessionTooltip(row) {
                    const nowMs =
                        System && typeof System.Now === "function" ? System.Now() : Date.now();
                    const age = model.formatRelativeAge(row.activity, nowMs);
                    const headerChildren = [
                        ui.text(row.title, {
                            key: `${row.key}:tip-title`,
                            size: 13,
                            weight: "medium",
                            color: "text-strong",
                            noWrap: true,
                            truncate: true,
                            grow: 1,
                            shrink: true,
                        }),
                    ];
                    if (age) {
                        headerChildren.push(
                            ui.text(age, {
                                key: `${row.key}:tip-age`,
                                size: 11,
                                color: "text-faint",
                                noWrap: true,
                                shrink: true,
                            })
                        );
                    }

                    const metaChildren = [];

                    function pushIconMeta(key, icon, iconColor, text) {
                        metaChildren.push(
                            ui.row({ key, w: "full", gap: 8, align: "center" }, [
                                ui.icon(pluginIcon(icon), {
                                    key: `${key}:icon`,
                                    size: 13,
                                    color: iconColor,
                                    shrink: true,
                                }),
                                ui.text(text, {
                                    key: `${key}:text`,
                                    size: 12,
                                    color: "text-weak",
                                    noWrap: true,
                                    truncate: true,
                                    grow: 1,
                                    shrink: true,
                                }),
                            ])
                        );
                    }

                    if (row.projectLabel) {
                        pushIconMeta(
                            `${row.key}:tip-project`,
                            "folder",
                            "icon-weak",
                            row.projectLabel
                        );
                    }
                    pushIconMeta(`${row.key}:tip-server`, "server", "status-info", row.serverLabel);
                    if (row.worktree && row.worktree !== row.projectLabel) {
                        pushIconMeta(
                            `${row.key}:tip-worktree`,
                            "worktree",
                            "icon-weak",
                            row.worktree
                        );
                    }
                    if (row.branch) {
                        pushIconMeta(`${row.key}:tip-branch`, "branch", "icon-weak", row.branch);
                    }
                    if (row.status.text) {
                        metaChildren.push(
                            ui.row(
                                { key: `${row.key}:tip-status`, w: "full", gap: 8, align: "center" },
                                [
                                    ui.box(
                                        {
                                            key: `${row.key}:tip-status-slot`,
                                            w: 13,
                                            h: 13,
                                            center: true,
                                            shrink: true,
                                        },
                                        [
                                            ui.box({
                                                key: `${row.key}:tip-status-dot`,
                                                w: 6,
                                                h: 6,
                                                radius: 3,
                                                fill: row.status.fill || "accent",
                                                shrink: true,
                                            }),
                                        ]
                                    ),
                                    ui.text(row.status.text, {
                                        key: `${row.key}:tip-status-text`,
                                        size: 12,
                                        color: "text-weak",
                                        noWrap: true,
                                        truncate: true,
                                        grow: 1,
                                        shrink: true,
                                    }),
                                ]
                            )
                        );
                    }

                    return ui.col(
                        {
                            key: `${row.key}:tip-card`,
                            w: 260,
                            gap: 6,
                            pad: 4,
                        },
                        [
                            ui.row(
                                { key: `${row.key}:tip-header`, w: "full", gap: 8, align: "center" },
                                headerChildren
                            ),
                            ui.divider({
                                key: `${row.key}:tip-div`,
                                w: "full",
                                color: "border-weak",
                            }),
                            ui.col(
                                { key: `${row.key}:tip-meta`, w: "full", gap: 6 },
                                metaChildren
                            ),
                        ]
                    );
                }

                async function handleGroupContextMenu(row, event) {
                    const group = groupMenuItems(row);
                    let items = group.items;
                    let label = "Group actions";
                    if (row.groupByProject) {
                        const projectItems = [];
                        if (row.directory) {
                            projectItems.push({ id: "new-session", title: "New session" });
                        }
                        if (row.projectId) {
                            projectItems.push({
                                id: "copy-project-id",
                                title: "Copy project ID",
                            });
                        }
                        if (row.directory) {
                            projectItems.push({
                                id: "copy-directory",
                                title: "Copy directory",
                            });
                            if (
                                System &&
                                typeof System.Reveal === "function" &&
                                isLocalServer(row.serverKey)
                            ) {
                                projectItems.push({
                                    id: "reveal-directory",
                                    title: "Reveal in file manager",
                                });
                            }
                        }
                        if (projectItems.length > 0) {
                            projectItems.push({ kind: "separator" });
                            items = projectItems.concat(items);
                            label = "Project actions";
                        }
                    }
                    const picked = await openContextMenu(event, label, items);
                    if (!picked) return;
                    if (picked === "new-session") {
                        openNewSession(row.directory, row.serverKey);
                        return;
                    }
                    if (picked === "copy-project-id") {
                        copyText(row.projectId);
                        return;
                    }
                    if (picked === "copy-directory") {
                        copyText(row.directory);
                        return;
                    }
                    if (picked === "reveal-directory") {
                        revealDirectory(row.directory);
                        return;
                    }
                    await runGroupMenuAction(row, picked, group.index);
                }

                function sessionStatusNode(row) {
                    const key = `${row.key}:status-indicator`;
                    if (row.status.kind === "busy") {
                        return ui.loader({
                            key,
                            size: 14,
                            label: "Working",
                            help: "Working",
                        });
                    }
                    if (row.status.kind === "waiting-permission") {
                        return ui.box({
                            key,
                            w: 7,
                            h: 7,
                            radius: 3.5,
                            fill: "status-warning",
                            shrink: true,
                            role: "status",
                            label: "Needs approval",
                            help: "Needs approval",
                        });
                    }
                    if (row.status.kind === "waiting-question") {
                        return ui.box({
                            key,
                            w: 7,
                            h: 7,
                            radius: 3.5,
                            fill: "status-info",
                            shrink: true,
                            role: "status",
                            label: "Question",
                            help: "Question",
                        });
                    }
                    if (row.status.kind === "error") {
                        return ui.box({
                            key,
                            w: 7,
                            h: 7,
                            radius: 3.5,
                            fill: "status-danger",
                            shrink: true,
                            role: "status",
                            label: "Failed",
                            help: "Failed",
                        });
                    }
                    if (row.unread) {
                        return ui.box({
                            key,
                            w: 7,
                            h: 7,
                            radius: 3.5,
                            fill: "accent",
                            shrink: true,
                            role: "status",
                            label: "Unread",
                            help: "Unread",
                        });
                    }
                    return ui.box(
                        {
                            key,
                            w: 14,
                            h: 14,
                            center: true,
                            shrink: true,
                            role: "status",
                            label: "Finished",
                            help: "Finished",
                        },
                        [
                            ui.icon("circle-check", {
                                key: `${key}:icon`,
                                size: 12,
                                color: "status-success",
                                shrink: true,
                            }),
                        ]
                    );
                }

                function sessionRow(row) {
                    const active = row.active;
                    const status = row.status;
                    const deleting = row.deleting === true;
                    const statusSide = row.statusSide || "right";
                    const statusEnabled = statusSide !== "disabled";
                    const statusNode = statusEnabled ? sessionStatusNode(row) : null;
                    const titleChildren = [];
                    if (statusSide === "left" && statusNode) {
                        titleChildren.push(statusNode);
                    }
                    if (row.unread && !statusEnabled) {
                        titleChildren.push(
                            ui.box({
                                key: `${row.key}:unread`,
                                w: 6,
                                h: 6,
                                radius: 3,
                                fill: "accent",
                                label: "Unread",
                                help: "Unread",
                            })
                        );
                    }
                    titleChildren.push(
                        ui.text(row.title, {
                            key: `${row.key}:title`,
                            size: 13,
                            color: active ? "text-strong" : "text-chrome",
                            weight: active ? "medium" : undefined,
                            noWrap: true,
                            truncate: true,
                            shrink: true,
                            grow: 1,
                            minW: 0,
                        })
                    );
                    if (!statusEnabled && status.fill) {
                        titleChildren.push(
                            ui.box({
                                key: `${row.key}:status`,
                                w: 6,
                                h: 6,
                                radius: 3,
                                fill: status.fill,
                                role: "status",
                                label: status.text,
                                help: status.text,
                            })
                        );
                    }
                    if (row.showServer) {
                        titleChildren.push(
                            ui.row(
                                {
                                    key: `${row.key}:server`,
                                    px: 4,
                                    h: 16,
                                    radius: 4,
                                    fill: active ? "surface-2" : "surface-1",
                                    align: "center",
                                    shrink: true,
                                    maxW: 78,
                                },
                                [
                                    ui.text(row.serverLabel, {
                                        size: 10,
                                        color: active ? "text-weak" : "text-weaker",
                                        noWrap: true,
                                        truncate: true,
                                    }),
                                ]
                            )
                        );
                    }
                    if (statusSide === "right" && statusNode) {
                        titleChildren.push(statusNode);
                    }

                    const metaChildren = [];
                    if (row.worktree) {
                        metaChildren.push(
                            ui.text(row.worktree, {
                                key: `${row.key}:worktree`,
                                size: 10,
                                color: active ? "text-weak" : "text-weaker",
                                noWrap: true,
                                truncate: true,
                                shrink: true,
                                minW: 0,
                                maxW: 96,
                            })
                        );
                    }
                    if (row.branch) {
                        if (row.worktree) {
                            metaChildren.push(
                                ui.text("·", {
                                    key: `${row.key}:sep`,
                                    size: 10,
                                    color: "text-faint",
                                    noWrap: true,
                                })
                            );
                        }
                        metaChildren.push(
                            ui.text(row.branch, {
                                key: `${row.key}:branch`,
                                size: 10,
                                color: active ? "text-weak" : "text-weaker",
                                noWrap: true,
                                truncate: true,
                                shrink: true,
                                grow: 1,
                                minW: 0,
                            })
                        );
                    }

                    const rowChildren = [
                        ui.row(
                            {
                                key: `${row.key}:line1`,
                                w: "full",
                                minW: 0,
                                h: 18,
                                gap: 6,
                                align: "center",
                            },
                            titleChildren
                        ),
                    ];
                    if (metaChildren.length > 0) {
                        rowChildren.push(
                            ui.row(
                                {
                                    key: `${row.key}:line2`,
                                    w: "full",
                                    minW: 0,
                                    h: 14,
                                    gap: 4,
                                    align: "center",
                                },
                                metaChildren
                            )
                        );
                    }

                    const metaText = [row.worktree, row.branch].filter(Boolean).join(" · ");
                    const labelParts = [row.title];
                    if (metaText) labelParts.push(metaText);
                    if (status.text) labelParts.push(status.text);
                    labelParts.push(row.serverLabel);
                    if (row.pinned) labelParts.push("pinned");

                    const actionChildren = [];
                    if (status.running && !row.hovered && !statusEnabled) {
                        actionChildren.push(
                            ui.loader({ key: `${row.key}:loader`, size: 12, help: "Running" })
                        );
                    }
                    actionChildren.push(
                        ui.box(
                            {
                                key: `${row.key}:delete`,
                                role: "button",
                                label: `Delete ${row.title}`,
                                help: "Delete session",
                                pin: { top: 0, left: 0 },
                                w: 18,
                                h: 18,
                                center: true,
                                radius: 4,
                                focusable: true,
                                disabled: deleting,
                                revealOnHover: true,
                                hover: "surface-hover",
                                press: "surface-press",
                                onPress: view.Handler(() => deleteSession(row)),
                            },
                            [
                                ui.icon(pluginIcon("trash"), {
                                    key: `${row.key}:delete-icon`,
                                    size: 12,
                                    color: "icon-weak",
                                }),
                            ]
                        )
                    );

                    const rowContainerChildren = [
                        ui.col(
                            {
                                key: row.key,
                                role: "button",
                                label: labelParts.join(" — "),
                                grow: 1,
                                shrink: true,
                                minW: 0,
                                gap: 1,
                                focusable: true,
                                onPress: view.Handler(() => openSession(row)),
                            },
                            rowChildren
                        ),
                        ui.row(
                            {
                                key: `${row.key}:actions`,
                                w: 38,
                                h: 18,
                                gap: 2,
                                align: "center",
                                shrink: false,
                            },
                            [
                                ui.box(
                                    {
                                        key: `${row.key}:pin`,
                                        role: "button",
                                        w: 18,
                                        h: 18,
                                        center: true,
                                        radius: 4,
                                        focusable: true,
                                        hover: "surface-hover",
                                        press: "surface-press",
                                        revealOnHover: row.pinned ? undefined : true,
                                        label: row.pinned
                                            ? `Unpin ${row.title}`
                                            : `Pin ${row.title}`,
                                        help: row.pinned ? "Unpin session" : "Pin session",
                                        onPress: view.Handler(() =>
                                            stateModule.togglePinSession(
                                                state,
                                                row.serverKey,
                                                row.session.id
                                            )
                                        ),
                                    },
                                    [
                                        ui.icon(pluginIcon("pin"), {
                                            key: `${row.key}:pin-icon`,
                                            size: 12,
                                            color: row.pinned ? "accent" : "icon-weak",
                                        }),
                                    ]
                                ),
                                ui.box(
                                    {
                                        key: `${row.key}:action`,
                                        w: 18,
                                        h: 18,
                                        center: true,
                                    },
                                    actionChildren
                                ),
                            ]
                        ),
                    ];
                    if (typeof ui.tooltip === "function") {
                        rowContainerChildren.push(
                            ui.tooltip(
                                {
                                    key: `${row.key}:tip`,
                                    pin: { top: 0, right: 0, bottom: 0 },
                                    w: 0,
                                    side: "right",
                                    align: "start",
                                    gap: 8,
                                    open: row.hovered,
                                },
                                [
                                    ui.box({ key: `${row.key}:tip-anchor`, w: 0, h: "full" }),
                                    sessionTooltip(row),
                                ]
                            )
                        );
                    }

                    return ui.frame(
                        {
                            key: `${row.key}:frame`,
                            w: "full",
                            minW: 0,
                            onContextMenu: view.Handler((event) =>
                                handleSessionContextMenu(row, event)
                            ),
                        },
                        [
                            ui.row(
                                {
                                    key: `${row.key}:row`,
                                    w: "full",
                                    minW: 0,
                                    py: 3,
                                    px: 6,
                                    gap: 4,
                                    align: "start",
                                    radius: 4,
                                    selected: active,
                                    hover: active ? undefined : "surface-hover",
                                    hoverGroup: true,
                                    onHover: view.Handler((event) => {
                                        const entered = Boolean(event && event.entered);
                                        if (entered) {
                                            if (hoveredRowKey !== row.key) {
                                                hoveredRowKey = row.key;
                                                hoverChanged.Fire();
                                            }
                                            if (
                                                row.session.projectId &&
                                                row.session.projectId !== "global"
                                            ) {
                                                loaders.ensureProjectForMissing(
                                                    row.serverKey,
                                                    row.session.projectId
                                                );
                                            }
                                        } else if (hoveredRowKey === row.key) {
                                            hoveredRowKey = "";
                                            hoverChanged.Fire();
                                        }
                                    }),
                                },
                                rowContainerChildren
                            ),
                        ]
                    );
                }

                function groupRow(row) {
                    const dragGroup = row.groupByProject
                        ? "session-groups-project"
                        : "session-groups-server";
                    const toggleLabel = row.collapsed
                        ? `Show ${row.label} sessions`
                        : `Hide ${row.label} sessions`;
                    return ui.dropZone(
                        {
                            key: row.key,
                            group: dragGroup,
                            w: "full",
                            onDrop: view.Handler((event) => {
                                if (!event || typeof event.data !== "string") return;
                                stateModule.reorderGroups(
                                    state,
                                    row.groupByProject,
                                    order,
                                    event.data,
                                    row.groupKey,
                                    event.placement
                                );
                            }),
                        },
                        [
                            ui.dragItem(
                                {
                                    key: `${row.key}:drag`,
                                    group: dragGroup,
                                    data: row.groupKey,
                                    label: row.label,
                                    w: "full",
                                },
                                [
                                    ui.frame(
                                        {
                                            key: `${row.key}:frame`,
                                            w: "full",
                                            onContextMenu: view.Handler((event) =>
                                                handleGroupContextMenu(row, event)
                                            ),
                                        },
                                        [
                                            ui.row(
                                                {
                                                    key: `${row.key}:row`,
                                                    role: "group",
                                                    label: `${row.label}, ${model.countLabel(row.count)}`,
                                                    w: "full",
                                                    h: 28,
                                                    px: 6,
                                                    gap: 6,
                                                    align: "center",
                                                    radius: 4,
                                                },
                                                [
                                                    ui.box(
                                                        {
                                                            key: `${row.key}:toggle`,
                                                            role: "button",
                                                            label: toggleLabel,
                                                            help: toggleLabel,
                                                            w: 20,
                                                            h: 20,
                                                            center: true,
                                                            radius: 4,
                                                            focusable: true,
                                                            hover: "surface-hover",
                                                            press: "surface-press",
                                                            onPress: view.Handler(() =>
                                                                stateModule.toggleGroup(
                                                                    state,
                                                                    row.groupKey,
                                                                    row.groupByProject
                                                                )
                                                            ),
                                                        },
                                                        [
                                                            ui.icon(
                                                                pluginIcon(
                                                                    row.collapsed
                                                                        ? "chevron-right"
                                                                        : "chevron-down"
                                                                ),
                                                                {
                                                                    key: `${row.key}:chevron`,
                                                                    size: 12,
                                                                    color: "icon-weak",
                                                                    shrink: true,
                                                                }
                                                            ),
                                                        ]
                                                    ),
                                                    ui.text(row.label, {
                                                        size: 13,
                                                        weight: "medium",
                                                        color: "text-weak",
                                                        noWrap: true,
                                                        truncate: true,
                                                        shrink: true,
                                                        grow: 1,
                                                        minW: 0,
                                                    }),
                                                    ui.text(String(row.count), {
                                                        size: 11,
                                                        color: "text-faint",
                                                        noWrap: true,
                                                    }),
                                                ]
                                            ),
                                        ]
                                    ),
                                ]
                            ),
                        ]
                    );
                }

                function moreRow(row) {
                    return ui.row(
                        {
                            key: row.key,
                            role: "button",
                            label: `Show more, ${row.remaining} remaining`,
                            help: "Show more sessions",
                            w: "full",
                            h: 28,
                            px: 6,
                            align: "center",
                            justify: "center",
                            radius: 4,
                            focusable: true,
                            hover: "surface-hover",
                            press: "surface-press",
                            onPress: view.Handler(() =>
                                stateModule.showMore(state, row.groupKey, row.groupByProject)
                            ),
                        },
                        [
                            ui.text("Show more", {
                                key: `${row.key}:label`,
                                size: 12,
                                weight: "medium",
                                color: "text-weak",
                                noWrap: true,
                                textAlign: "center",
                            }),
                        ]
                    );
                }

                function dividerRow(row) {
                    return ui.divider({
                        key: row.key,
                        w: "full",
                        my: 2,
                        color: "border-weak",
                    });
                }

                const header = ui.row(
                    {
                        key: "session-groups-header",
                        w: "full",
                        h: 28,
                        pl: 8,
                        pr: 0,
                        gap: 8,
                        align: "center",
                    },
                    [
                        ui.icon(pluginIcon("sessions"), {
                            key: "session-groups-icon",
                            size: 16,
                            color: "icon-weak",
                            shrink: true,
                        }),
                        ui.text("Sessions", {
                            key: "session-groups-title",
                            size: 13,
                            weight: "medium",
                            color: "text-weak",
                            noWrap: true,
                            shrink: true,
                            grow: 1,
                        }),
                        ui.iconButton({
                            key: "session-groups-menu",
                            icon: pluginIcon("menu"),
                            label: "Session options",
                            help: "Options",
                            variant: "ghost",
                            size: "small",
                            w: 20,
                            h: 20,
                            menuTrigger: true,
                            onPress: view.Handler(async () => {
                                const current = stateValue();
                                let picked;
                                try {
                                    picked = await Menu.OpenAsync({
                                        anchorKey: "session-groups-menu",
                                        label: "Session options",
                                        items: [
                                            {
                                                id: "group-by-project",
                                                title: "Group by project",
                                                detail: current.groupByProject ? "On" : "Off",
                                                checked: current.groupByProject,
                                            },
                                            {
                                                id: "latest-first",
                                                title: "Latest first",
                                                detail: current.latestFirst ? "On" : "Off",
                                                checked: current.latestFirst,
                                            },
                                        ],
                                    });
                                } catch (err) {
                                    return;
                                }
                                if (picked === "group-by-project") {
                                    stateModule.toggleGroupByProject(state);
                                } else if (picked === "latest-first") {
                                    stateModule.toggleLatestFirst(state);
                                }
                            }),
                        }),
                    ]
                );

                const body =
                    rows.length === 0
                        ? ui.col(
                              {
                                  key: "session-groups-empty",
                                  w: "full",
                                  h: layoutHeight,
                                  gap: 4,
                              },
                              [
                                  ui.text("No sessions", {
                                      size: 12,
                                      color: "text-faint",
                                      px: 6,
                                      py: 4,
                                  }),
                              ]
                          )
                        : ui.virtualList({
                              key: "session-groups-list",
                              w: "full",
                              h: layoutHeight,
                              count: rows.length,
                              estimatedRowHeight: 36,
                              gap: 1,
                              version,
                              rowVersions: rows.map((row) => row.version),
                              rowKey: (index) => rows[index].key,
                              renderRow: (index) => {
                                  const row = rows[index];
                                  if (row.kind === "group") return groupRow(row);
                                  if (row.kind === "more") return moreRow(row);
                                  if (row.kind === "divider") return dividerRow(row);
                                  return sessionRow(row);
                              },
                          });

                return ui.col({ key: "session-groups", w: "full", gap: 2 }, [header, body]);
            });
        },
    });
});
