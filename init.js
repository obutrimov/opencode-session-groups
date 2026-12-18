// Sessions by server: a custom sidebar section with sessions grouped under their server.
// Every group expands and collapses, sessions inside a group are ordered by last activity,
// and every row carries its worktree, branch, server name and a loader while it is running.
// Clicking a row opens the session on that server.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

// Window-right height is the window content height; the sidebar chrome above the list
// (header, actions, tabs gap, padding) takes the rest. Tuned for the Tabs side layout.
const LIST_HEIGHT_OFFSET = 237;
const MIN_LIST_HEIGHT = 120;
const SESSIONS_PER_PAGE = 6;

function serverName(server, key) {
    if (server && server.name) return server.name;
    if (server && server.label) return server.label;
    if (!key || key === "local") return "local";
    return String(key).replace(/^https?:\/\//, "");
}

function sessionTitle(session) {
    return session.title && session.title.length > 0 ? session.title : "Untitled session";
}

function lastActivity(session) {
    return session.updated || session.usageCreated || session.created || 0;
}

function countLabel(count) {
    return `${count} ${count === 1 ? "session" : "sessions"}`;
}

function worktreeName(directory) {
    if (!directory) return "";
    const trimmed = String(directory).replace(/[\\/]+$/, "");
    const parts = trimmed.split(/[\\/]/);
    return parts[parts.length - 1] || trimmed;
}

module.exports = plugin.defineWindow((ctx) => {
    const Sessions = ctx.GetService("Sessions");
    const Servers = ctx.GetService("Servers");
    const Tabs = ctx.GetService("Tabs");
    const Store = ctx.GetService("Store");
    const Theme = ctx.GetService("Theme");
    const Server = ctx.GetService("Server");
    const Menu = ctx.GetService("Menu");

    const layoutChanged = ctx.CreateSignal();
    let rightHeight = 0;
    ctx.AddSlot({
        id: "layout-probe",
        at: "window.right",
        render: (view, props) => {
            const h = typeof props.height === "number" ? Math.round(props.height) : 0;
            if (h > 0 && h !== rightHeight) {
                rightHeight = h;
                task.defer(() => layoutChanged.Fire());
            }
            return null;
        },
    });

    const branchesChanged = ctx.CreateSignal();
    const branchCache = {};
    const branchQueue = [];
    let branchActive = 0;
    let branchFireScheduled = false;
    const MAX_BRANCH_FETCHES = 4;

    function scheduleBranchFire() {
        if (branchFireScheduled) return;
        branchFireScheduled = true;
        task.delay(0.1, () => {
            branchFireScheduled = false;
            branchesChanged.Fire();
        });
    }

    function pumpBranchQueue() {
        while (branchActive < MAX_BRANCH_FETCHES && branchQueue.length > 0) {
            const job = branchQueue.shift();
            branchActive += 1;
            task.spawn(async () => {
                let branch = "";
                try {
                    for (let attempt = 0; attempt < 6 && branch === ""; attempt++) {
                        if (attempt > 0) await task.wait(0.4 * Math.pow(2, attempt - 1));
                        try {
                            const res = await Server.RequestAsync("GET", "/api/vcs", undefined, {
                                server: job.serverKey,
                                directory: job.directory,
                                timeout: 10,
                            });
                            if (!res || !res.ok) {
                                if (res && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) break;
                                continue;
                            }
                            const data = res.json && res.json.data;
                            const current = data && data.branch && data.branch.current;
                            if (current) {
                                branch = String(current);
                            } else if (data && data.provider) {
                                branch = "detached";
                            }
                        } catch (err) {
                            continue;
                        }
                    }
                } finally {
                    job.record.branch = branch;
                    branchActive -= 1;
                    pumpBranchQueue();
                    if (branch !== "") scheduleBranchFire();
                }
            });
        }
    }

    function branchRecord(serverKey, directory) {
        const key = `${serverKey}\n${directory}`;
        const existing = branchCache[key];
        if (existing) return existing;
        const record = { branch: "" };
        branchCache[key] = record;
        branchQueue.push({ serverKey: serverKey || "local", directory, record });
        pumpBranchQueue();
        return record;
    }

    Server.OnEvent("vcs.branch.updated", { server: "*" }).Connect((event) => {
        if (!event || !event.serverId || !event.directory || !event.data) return;
        const key = `${event.serverId}\n${event.directory}`;
        const record = branchCache[key];
        const next = event.data.branch ? String(event.data.branch) : "";
        if (record && next && record.branch !== next) {
            record.branch = next;
            scheduleBranchFire();
        }
    });

    const projectsChanged = ctx.CreateSignal();
    const projectNames = {};
    const projectsLoading = {};

    function ensureProjects(serverKey) {
        if (projectsLoading[serverKey]) return;
        projectsLoading[serverKey] = true;
        task.spawn(async () => {
            try {
                const res = await Server.RequestAsync("GET", "/api/project", undefined, {
                    server: serverKey,
                    timeout: 10,
                });
                if (res && res.ok && Array.isArray(res.json)) {
                    for (let i = 0; i < res.json.length; i++) {
                        const project = res.json[i];
                        if (project && project.id) {
                            const name = worktreeName(project.canonical || project.directory || "");
                            projectNames[`${serverKey}\n${project.id}`] = name || String(project.id);
                        }
                    }
                }
            } catch (err) {
                // Fall back to the session directory name when projects can't be listed.
            }
            projectsChanged.Fire();
        });
    }

    function projectLabel(serverKey, session) {
        const id = session.projectId;
        if (!id) return worktreeName(session.directory) || "No project";
        const key = `${serverKey}\n${id}`;
        if (!projectNames[key]) ensureProjects(serverKey);
        return projectNames[key] || worktreeName(session.directory) || String(id);
    }

    const unreadChanged = ctx.CreateSignal();
    const unreadByServer = {};
    const unreadLoaded = {};
    const unreadLoading = {};
    const unreadRefresh = {};

    async function fetchUnread(serverKey) {
        if (unreadLoading[serverKey]) return;
        unreadLoading[serverKey] = true;
        try {
            const found = {};
            let cursor = "";
            const seenCursors = {};
            for (let page = 0; page < 20; page++) {
                let requestPath = "/api/session?parentID=null&archived=false&limit=200&order=desc";
                if (cursor !== "") requestPath += `&cursor=${Server.EncodeUri(cursor)}`;
                const res = await Server.RequestAsync("GET", requestPath, undefined, {
                    server: serverKey,
                    timeout: 10,
                });
                if (!res || !res.ok) break;
                const body = res.json || {};
                const list = Array.isArray(body.data) ? body.data : [];
                for (let i = 0; i < list.length; i++) {
                    const session = list[i];
                    if (!session || !session.id) continue;
                    const time = session.time || {};
                    const idle = time.idle;
                    const viewed = time.viewed;
                    found[session.id] = typeof idle === "number" && (typeof viewed !== "number" || idle > viewed);
                }
                const next = body.cursor && body.cursor.next;
                if (
                    typeof next !== "string" ||
                    next === "" ||
                    next === cursor ||
                    seenCursors[next] ||
                    list.length < 200
                ) {
                    break;
                }
                seenCursors[next] = true;
                cursor = next;
            }
            unreadByServer[serverKey] = found;
            unreadLoaded[serverKey] = true;
        } catch (err) {
            if (!unreadLoaded[serverKey]) {
                unreadByServer[serverKey] = unreadByServer[serverKey] || {};
                unreadLoaded[serverKey] = true;
            }
        } finally {
            unreadLoading[serverKey] = false;
            unreadChanged.Fire();
        }
    }

    function ensureUnread(serverKey) {
        if (unreadLoaded[serverKey] || unreadLoading[serverKey]) return;
        task.spawn(() => fetchUnread(serverKey));
    }

    function refreshUnread(serverKey) {
        if (unreadRefresh[serverKey] || !unreadLoaded[serverKey]) return;
        unreadRefresh[serverKey] = true;
        task.delay(0.25, () => {
            unreadRefresh[serverKey] = false;
            task.spawn(() => fetchUnread(serverKey));
        });
    }

    function onSessionEvent(type, event) {
        if (!event || !event.serverId || !event.data) return;
        const id = event.data.sessionID;
        const map = unreadByServer[event.serverId];
        if (map && id) {
            if (type === "session.viewed") {
                if (map[id]) {
                    map[id] = false;
                    unreadChanged.Fire();
                }
            } else if (type === "session.idle") {
                if (map[id] !== true) {
                    map[id] = true;
                    unreadChanged.Fire();
                }
            }
        }
        refreshUnread(event.serverId);
    }

    Server.OnEvent("session.idle", { server: "*" }).Connect((event) => onSessionEvent("session.idle", event));
    Server.OnEvent("session.viewed", { server: "*" }).Connect((event) => onSessionEvent("session.viewed", event));

    const optionHeight = Number(ctx.options && ctx.options.listHeight);
    const optionOffset = Number(ctx.options && ctx.options.offset);
    const state = Store.Value("ui", {
        collapsedServers: {},
        collapsedProjects: {},
        visibleServers: {},
        visibleProjects: {},
        serverOrder: [],
        projectOrder: [],
        groupByProject: false,
        latestFirst: true,
    });

    function stateValue() {
        const value = state.Get() || {};
        return {
            collapsedServers: value.collapsedServers || {},
            collapsedProjects: value.collapsedProjects || {},
            visibleServers: value.visibleServers || {},
            visibleProjects: value.visibleProjects || {},
            serverOrder: Array.isArray(value.serverOrder) ? value.serverOrder : [],
            projectOrder: Array.isArray(value.projectOrder) ? value.projectOrder : [],
            groupByProject: value.groupByProject === true,
            latestFirst: value.latestFirst !== false,
        };
    }

    function saveState(value) {
        state.Set({
            collapsedServers: value.collapsedServers,
            collapsedProjects: value.collapsedProjects,
            visibleServers: value.visibleServers,
            visibleProjects: value.visibleProjects,
            serverOrder: value.serverOrder,
            projectOrder: value.projectOrder,
            groupByProject: value.groupByProject,
            latestFirst: value.latestFirst,
        });
    }

    function reorderGroup(draggedKey, targetKey, projectMode, placement, displayedOrder) {
        if (!draggedKey || !targetKey || draggedKey === targetKey) return;
        const value = stateValue();
        const field = projectMode ? "projectOrder" : "serverOrder";
        const current = Array.isArray(displayedOrder) && displayedOrder.length > 0 ? displayedOrder : value[field];
        const without = [];
        for (let i = 0; i < current.length; i++) {
            if (current[i] !== draggedKey && without.indexOf(current[i]) === -1) {
                without.push(current[i]);
            }
        }
        const target = without.indexOf(targetKey);
        if (target === -1) return;
        const insertAt = placement === "before" ? target : target + 1;
        without.splice(insertAt, 0, draggedKey);
        const updated = Object.assign({}, value);
        updated[field] = without;
        saveState(updated);
    }

    function toggleGroup(key, projectMode) {
        const value = stateValue();
        const field = projectMode ? "collapsedProjects" : "collapsedServers";
        const next = {};
        const source = value[field];
        const keys = Object.keys(source);
        for (let i = 0; i < keys.length; i++) {
            next[keys[i]] = source[keys[i]];
        }
        next[key] = !next[key];
        const updated = Object.assign({}, value);
        updated[field] = next;
        saveState(updated);
    }

    function showMore(groupKey, projectMode) {
        const value = stateValue();
        const field = projectMode ? "visibleProjects" : "visibleServers";
        const source = value[field];
        const current = typeof source[groupKey] === "number" && source[groupKey] > 0 ? source[groupKey] : SESSIONS_PER_PAGE;
        const next = {};
        const keys = Object.keys(source);
        for (let i = 0; i < keys.length; i++) {
            next[keys[i]] = source[keys[i]];
        }
        next[groupKey] = current + SESSIONS_PER_PAGE;
        const updated = Object.assign({}, value);
        updated[field] = next;
        saveState(updated);
    }

    ctx.AddSlot({
        id: "sidebar-session-groups",
        at: "sidebar.section",
        order: 0,
        render: (view, props) => {
            const uiState = stateValue();
            const listHeight = optionHeight > 0
                ? optionHeight
                : Math.max(MIN_LIST_HEIGHT, Math.round(rightHeight - (optionOffset > 0 ? optionOffset : LIST_HEIGHT_OFFSET)));
            const servers = Servers.List() || [];
            const sessions = Sessions.List({ server: "*" }) || [];
            const routed = Sessions.Routed() || null;

            const names = {};
            for (let i = 0; i < servers.length; i++) {
                const server = servers[i];
                names[server.key] = serverName(server, server.key);
            }

            function sessionEntry(session, showServer) {
                const serverKey = session.serverId || "local";
                const directory = session.directory || "";
                const branch = directory ? branchRecord(serverKey, directory).branch : "";
                return {
                    kind: "session",
                    key: `session:${serverKey}:${session.id}`,
                    session,
                    serverKey,
                    serverLabel: names[serverKey] || String(serverKey),
                    worktree: worktreeName(directory),
                    branch,
                    showServer,
                };
            }

            const byProject = uiState.groupByProject;
            const groups = {};
            const groupLabels = {};
            const order = [];
            const unreadSessions = [];
            for (let i = 0; i < sessions.length; i++) {
                const session = sessions[i];
                if (!session || !session.id || session.parentId) continue;
                const serverKey = session.serverId || "local";
                ensureUnread(serverKey);
                const routedHere = routed && (routed.serverId || "local") === serverKey && routed.id === session.id;
                const unreadMap = unreadByServer[serverKey];
                if (unreadMap && unreadMap[session.id] === true && !routedHere) {
                    unreadSessions.push(session);
                    continue;
                }
                let key;
                let label;
                if (byProject) {
                    key = session.projectId || `dir:${serverKey}:${session.directory || ""}`;
                    label = projectLabel(serverKey, session);
                } else {
                    key = serverKey;
                    label = names[serverKey] || String(serverKey);
                }
                if (!groups[key]) {
                    groups[key] = [];
                    groupLabels[key] = label;
                    order.push(key);
                } else if (byProject && label && label !== groupLabels[key]) {
                    const current = String(groupLabels[key]);
                    if (current > label) groupLabels[key] = label;
                }
                groups[key].push(session);
            }

            const latestSort = uiState.latestFirst
                ? (a, b) => lastActivity(b) - lastActivity(a)
                : (a, b) => lastActivity(a) - lastActivity(b);
            unreadSessions.sort(latestSort);
            for (let i = 0; i < order.length; i++) {
                groups[order[i]].sort(latestSort);
            }
            const savedOrder = byProject ? uiState.projectOrder : uiState.serverOrder;
            const orderIndex = {};
            for (let i = 0; i < savedOrder.length; i++) {
                orderIndex[savedOrder[i]] = i;
            }
            order.sort((a, b) => {
                const ai = orderIndex[a];
                const bi = orderIndex[b];
                if (ai !== undefined || bi !== undefined) {
                    if (ai === undefined) return 1;
                    if (bi === undefined) return -1;
                    return ai - bi;
                }
                const aName = String(groupLabels[a] || a).toLowerCase();
                const bName = String(groupLabels[b] || b).toLowerCase();
                return aName < bName ? -1 : aName > bName ? 1 : 0;
            });

            const collapsedMap = byProject ? uiState.collapsedProjects : uiState.collapsedServers;
            const visibleMap = byProject ? uiState.visibleProjects : uiState.visibleServers;
            const rows = [];
            for (let i = 0; i < unreadSessions.length; i++) {
                rows.push(sessionEntry(unreadSessions[i], true));
            }
            for (let i = 0; i < order.length; i++) {
                const groupKey = order[i];
                const group = groups[groupKey];
                const collapsed = collapsedMap[groupKey] === true;
                rows.push({
                    kind: "group",
                    key: `group:${byProject ? "p" : "s"}:${groupKey}`,
                    groupKey,
                    groupByProject: byProject,
                    label: groupLabels[groupKey] || String(groupKey),
                    count: group.length,
                    collapsed,
                });
                if (!collapsed) {
                    const savedLimit = visibleMap[groupKey];
                    const limit = typeof savedLimit === "number" && savedLimit > 0 ? savedLimit : SESSIONS_PER_PAGE;
                    const visibleCount = Math.min(group.length, limit);
                    for (let j = 0; j < visibleCount; j++) {
                        rows.push(sessionEntry(group[j], byProject));
                    }
                    if (group.length > visibleCount) {
                        rows.push({
                            kind: "more",
                            key: `more:${byProject ? "p" : "s"}:${groupKey}`,
                            groupKey,
                            groupByProject: byProject,
                            remaining: group.length - visibleCount,
                        });
                    }
                }
            }

            const routedKey = routed ? `${routed.serverId || "local"}\n${routed.id}` : "";
            const sessionDigest = sessions
                .map((s) => `${s.serverId || "local"}:${s.id}:${s.version}:${s.title || ""}:${s.updated || 0}:${s.busy ? 1 : 0}:${s.status || ""}`)
                .join("|");
            const serverDigest = servers.map((s) => `${s.key}:${s.name || ""}:${s.label || ""}:${s.state || ""}`).join("|");
            const theme = Theme.Current();
            const themeKey = theme ? `${theme.id}:${theme.scheme || ""}` : "";
            const version = `${sessionDigest}#${serverDigest}#${routedKey}#${JSON.stringify(uiState)}#${themeKey}#${rightHeight}:${layoutChanged.Version()}:${branchesChanged.Version()}:${projectsChanged.Version()}:${unreadChanged.Version()}`;

            function sessionRow(row) {
                const session = row.session;
                const active = routedKey === `${row.serverKey}\n${session.id}`;
                const running = session.busy === true || session.status === "busy";
                const titleChildren = [
                    ui.text(sessionTitle(session), {
                        key: `${row.key}:title`,
                        size: 13,
                        color: active ? "text-strong" : "text-chrome",
                        weight: active ? "medium" : undefined,
                        noWrap: true,
                        truncate: true,
                        shrink: true,
                        grow: 1,
                    }),
                ];
                if (running) {
                    titleChildren.push(ui.loader({ key: `${row.key}:loader`, size: 12, help: "Running" }));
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
                        })
                    );
                }

                const rowChildren = [
                    ui.row(
                        {
                            key: `${row.key}:line1`,
                            w: "full",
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
                                h: 14,
                                gap: 4,
                                align: "center",
                            },
                            metaChildren
                        )
                    );
                }

                const metaText = [row.worktree, row.branch].filter(Boolean).join(" · ");
                const labelParts = [sessionTitle(session)];
                if (metaText) labelParts.push(metaText);
                if (running) labelParts.push("running");
                labelParts.push(row.serverLabel);

                return ui.col(
                    {
                        key: row.key,
                        role: "button",
                        label: labelParts.join(" — "),
                        help: `${sessionTitle(session)}${metaText ? " · " + metaText : ""} on ${row.serverLabel}`,
                        w: "full",
                        py: 3,
                        px: 6,
                        gap: 1,
                        radius: 4,
                        selected: active,
                        hover: active ? undefined : "surface-hover",
                        press: active ? undefined : "surface-press",
                        onPress: view.Handler(() => {
                            Tabs.Open({
                                server: row.serverKey,
                                sessionId: session.id,
                                focus: true,
                            });
                        }),
                    },
                    rowChildren
                );
            }

            function groupRow(row) {
                const dragGroup = row.groupByProject ? "session-groups-project" : "session-groups-server";
                return ui.dropZone(
                    {
                        key: row.key,
                        group: dragGroup,
                        w: "full",
                        onDrop: view.Handler((event) => {
                            if (!event || typeof event.data !== "string") return;
                            reorderGroup(event.data, row.groupKey, row.groupByProject, event.placement, order);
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
                                ui.row(
                                    {
                                        key: `${row.key}:row`,
                                        role: "group",
                                        label: `${row.label}, ${countLabel(row.count)}`,
                                        w: "full",
                                        h: 28,
                                        px: 6,
                                        gap: 6,
                                        align: "center",
                                        radius: 4,
                                        hover: "surface-hover",
                                        press: "surface-press",
                                    },
                                    [
                                        ui.box(
                                            {
                                                key: `${row.key}:toggle`,
                                                role: "button",
                                                label: row.collapsed ? `Show ${row.label} sessions` : `Hide ${row.label} sessions`,
                                                help: row.collapsed ? `Show ${row.label} sessions` : `Hide ${row.label} sessions`,
                                                w: 20,
                                                h: 20,
                                                center: true,
                                                radius: 4,
                                                focusable: true,
                                                hover: "surface-hover",
                                                press: "surface-press",
                                                onPress: view.Handler(() => toggleGroup(row.groupKey, row.groupByProject)),
                                            },
                                            [
                                                ui.icon(row.collapsed ? "chevron-right" : "chevron-down", {
                                                    key: `${row.key}:chevron`,
                                                    size: 12,
                                                    color: "icon-weak",
                                                    shrink: true,
                                                }),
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
                        hover: "surface-hover",
                        press: "surface-press",
                        onPress: view.Handler(() => showMore(row.groupKey, row.groupByProject)),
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

            return view.Memo("session-groups-section", version, () => {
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
                        ui.icon("sessions", {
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
                            icon: "menu",
                            label: "Session options",
                            help: "Options",
                            variant: "ghost",
                            size: "small",
                            w: 20,
                            h: 20,
                            onPress: view.Handler(async () => {
                                let picked;
                                try {
                                    picked = await Menu.OpenAsync({
                                        anchorKey: "session-groups-menu",
                                        label: "Session options",
                                        items: [
                                            {
                                                id: "group-by-project",
                                                title: "Group by project",
                                                detail: uiState.groupByProject ? "On" : "Off",
                                                checked: uiState.groupByProject,
                                            },
                                            {
                                                id: "latest-first",
                                                title: "Latest first",
                                                detail: uiState.latestFirst ? "On" : "Off",
                                                checked: uiState.latestFirst,
                                            },
                                        ],
                                    });
                                } catch (err) {
                                    return;
                                }
                                if (picked === "group-by-project") {
                                    const value = stateValue();
                                    value.groupByProject = !value.groupByProject;
                                    saveState(value);
                                } else if (picked === "latest-first") {
                                    const value = stateValue();
                                    value.latestFirst = !value.latestFirst;
                                    saveState(value);
                                }
                            }),
                        }),
                    ]
                );

                const body = rows.length === 0
                    ? ui.col({ key: "session-groups-empty", w: "full", h: listHeight, gap: 4 }, [
                        ui.text("No sessions", { size: 12, color: "text-faint", px: 6, py: 4 }),
                    ])
                    : ui.virtualList({
                        key: "session-groups-list",
                        w: "full",
                        h: listHeight,
                        count: rows.length,
                        estimatedRowHeight: 44,
                        gap: 1,
                        version,
                        rowKey: (index) => rows[index].key,
                        renderRow: (index) => {
                            const row = rows[index];
                            return row.kind === "group" ? groupRow(row) : row.kind === "more" ? moreRow(row) : sessionRow(row);
                        },
                    });

                return ui.col({ key: "session-groups", w: "full", gap: 2 }, [header, body]);
            });
        },
    });
});
