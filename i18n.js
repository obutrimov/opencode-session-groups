"use strict";

// English is the source catalog and the fallback for every unsupported locale.
// The host reads locales/en.json and locales/ru.json; this module keeps the
// same English strings available when the I18n service is unavailable.
const en = {
    "app.title": "Sessions",
    "app.empty": "No sessions",
    "menu.sessionOptions": "Session options",
    "menu.options": "Options",
    "menu.groupByProject": "Group by project",
    "menu.latestFirst": "Latest first",
    "settings.status.title": "Status indicator position",
    "settings.status.description": "Show session status indicators on the right, on the left, or not at all.",
    "settings.status.right": "Right",
    "settings.status.left": "Left",
    "settings.status.disabled": "Disabled",
    "common.on": "On",
    "common.off": "Off",
    "common.cancel": "Cancel",
    "common.delete": "Delete",
    "common.rename": "Rename",
    "common.tryAgain": "Try again.",
    "common.serverReturned": "Server returned {{status}}",
    "common.noProject": "No project",
    "server.local": "local",
    "session.untitled": "Untitled session",
    "session.count.one": "{{count}} session",
    "session.count.other": "{{count}} sessions",
    "session.show": "Show {{label}} sessions",
    "session.hide": "Hide {{label}} sessions",
    "session.showMore": "Show more",
    "session.showMoreRemaining": "Show more, {{remaining}} remaining",
    "session.showMoreHelp": "Show more sessions",
    "session.unread": "Unread",
    "session.running": "Running",
    "session.pinned": "pinned",
    "session.status.running": "running",
    "session.status.waitingPermission": "waiting for permission",
    "session.status.waitingQuestion": "waiting for question",
    "session.status.error": "error",
    "session.status.working": "Working",
    "session.status.needsApproval": "Needs approval",
    "session.status.question": "Question",
    "session.status.failed": "Failed",
    "session.status.finished": "Finished",
    "session.delete.title": "Delete session?",
    "session.delete.body": "Delete \"{{title}}\"? This cannot be undone.",
    "session.delete.action": "Delete session",
    "session.delete.label": "Delete {{title}}",
    "session.delete.failed": "Failed to delete session",
    "session.archive.action": "Archive session",
    "session.archive.label": "Archive {{title}}",
    "session.archive.failed": "Failed to archive session",
    "session.rename.action": "Rename session",
    "session.rename.failed": "Failed to rename session",
    "session.new.inWorktree": "New session in {{worktree}}",
    "session.new.onServer": "New session on {{server}}",
    "session.pin.label": "Pin {{title}}",
    "session.unpin.label": "Unpin {{title}}",
    "session.pin.action": "Pin session",
    "session.unpin.action": "Unpin session",
    "session.copy.directory": "Copy directory",
    "session.copy.id": "Copy session ID",
    "session.copy.menu": "Copy",
    "session.copy.sessionId": "Session ID",
    "session.copy.title": "Session title",
    "session.copy.projectId": "Project ID",
    "session.copy.directoryItem": "Directory",
    "session.menu.label": "Session actions",
    "group.label": "{{label}}, {{count}}",
    "project.menu.label": "Project actions",
    "project.new": "New session",
    "project.copyId": "Copy project ID",
    "project.copyDirectory": "Copy directory",
    "project.reveal": "Reveal in file manager",
    "group.menu.label": "Group actions",
    "group.expand": "Expand group",
    "group.collapse": "Collapse group",
    "group.moveUp": "Move up",
    "group.moveDown": "Move down",
    "group.showFewer": "Show fewer",
    "group.collapseAll": "Collapse all groups",
    "group.expandAll": "Expand all groups",
    "group.resetOrder": "Reset group order",
    "commands.toggleGrouping.title": "Session groups: Toggle group by project",
    "commands.toggleGrouping.description": "Switch between server groups and project groups",
    "commands.toggleLatest.title": "Session groups: Toggle latest first",
    "commands.toggleLatest.description": "Sort sessions newest or oldest first",
    "commands.collapseAll.title": "Session groups: Collapse all groups",
    "commands.collapseAll.description": "Collapse every group in the current grouping",
    "commands.expandAll.title": "Session groups: Expand all groups",
    "commands.expandAll.description": "Expand every group in the current grouping",
    "time.now": "now",
    "time.minutesShort": "{{value}}m",
    "time.hoursShort": "{{value}}h",
    "time.daysShort": "{{value}}d",
    "time.weeksShort": "{{value}}w",
    "time.monthsShort": "{{value}}mo",
    "time.yearsShort": "{{value}}y",
};

const ru = {
    "app.title": "Сессии",
    "app.empty": "Нет сессий",
    "menu.sessionOptions": "Параметры сессий",
    "menu.options": "Параметры",
    "menu.groupByProject": "Группировать по проектам",
    "menu.latestFirst": "Сначала новые",
    "settings.status.title": "Положение индикатора статуса",
    "settings.status.description": "Показывать индикаторы статуса справа, слева или скрыть их.",
    "settings.status.right": "Справа",
    "settings.status.left": "Слева",
    "settings.status.disabled": "Отключено",
    "common.on": "Вкл",
    "common.off": "Выкл",
    "common.cancel": "Отмена",
    "common.delete": "Удалить",
    "common.rename": "Переименовать",
    "common.tryAgain": "Повторите попытку.",
    "common.serverReturned": "Сервер вернул {{status}}",
    "common.noProject": "Нет проекта",
    "server.local": "локальный",
    "session.untitled": "Сессия без названия",
    "session.count.one": "{{count}} сессия",
    "session.count.few": "{{count}} сессии",
    "session.count.many": "{{count}} сессий",
    "session.count.other": "{{count}} сессии",
    "session.show": "Показать сессии: {{label}}",
    "session.hide": "Скрыть сессии: {{label}}",
    "session.showMore": "Показать ещё",
    "session.showMoreRemaining": "Показать ещё, осталось {{remaining}}",
    "session.showMoreHelp": "Показать больше сессий",
    "session.unread": "Непрочитанное",
    "session.running": "Выполняется",
    "session.pinned": "закреплено",
    "session.status.running": "выполняется",
    "session.status.waitingPermission": "ожидает разрешения",
    "session.status.waitingQuestion": "ожидает ответа",
    "session.status.error": "ошибка",
    "session.status.working": "Работает",
    "session.status.needsApproval": "Требует одобрения",
    "session.status.question": "Вопрос",
    "session.status.failed": "Ошибка",
    "session.status.finished": "Завершено",
    "session.delete.title": "Удалить сессию?",
    "session.delete.body": "Удалить «{{title}}»? Это действие нельзя отменить.",
    "session.delete.action": "Удалить сессию",
    "session.delete.label": "Удалить {{title}}",
    "session.delete.failed": "Не удалось удалить сессию",
    "session.archive.action": "Архивировать сессию",
    "session.archive.label": "Архивировать {{title}}",
    "session.archive.failed": "Не удалось архивировать сессию",
    "session.rename.action": "Переименовать сессию",
    "session.rename.failed": "Не удалось переименовать сессию",
    "session.new.inWorktree": "Новая сессия в {{worktree}}",
    "session.new.onServer": "Новая сессия на {{server}}",
    "session.pin.label": "Закрепить {{title}}",
    "session.unpin.label": "Открепить {{title}}",
    "session.pin.action": "Закрепить сессию",
    "session.unpin.action": "Открепить сессию",
    "session.copy.directory": "Копировать каталог",
    "session.copy.id": "Копировать ID сессии",
    "session.copy.menu": "Копировать",
    "session.copy.sessionId": "ID сессии",
    "session.copy.title": "Название сессии",
    "session.copy.projectId": "ID проекта",
    "session.copy.directoryItem": "Каталог",
    "session.menu.label": "Действия с сессией",
    "group.label": "{{label}}, {{count}}",
    "project.menu.label": "Действия с проектом",
    "project.new": "Новая сессия",
    "project.copyId": "Копировать ID проекта",
    "project.copyDirectory": "Копировать каталог",
    "project.reveal": "Показать в файловом менеджере",
    "group.menu.label": "Действия с группой",
    "group.expand": "Развернуть группу",
    "group.collapse": "Свернуть группу",
    "group.moveUp": "Переместить вверх",
    "group.moveDown": "Переместить вниз",
    "group.showFewer": "Показать меньше",
    "group.collapseAll": "Свернуть все группы",
    "group.expandAll": "Развернуть все группы",
    "group.resetOrder": "Сбросить порядок групп",
    "commands.toggleGrouping.title": "Группы сессий: переключить группировку по проектам",
    "commands.toggleGrouping.description": "Переключение между группами серверов и проектов",
    "commands.toggleLatest.title": "Группы сессий: переключить сортировку «сначала новые»",
    "commands.toggleLatest.description": "Сортировка сессий от новых к старым или наоборот",
    "commands.collapseAll.title": "Группы сессий: свернуть все группы",
    "commands.collapseAll.description": "Свернуть все группы в текущей группировке",
    "commands.expandAll.title": "Группы сессий: развернуть все группы",
    "commands.expandAll.description": "Развернуть все группы в текущей группировке",
    "time.now": "сейчас",
    "time.minutesShort": "{{value}}м",
    "time.hoursShort": "{{value}}ч",
    "time.daysShort": "{{value}}д",
    "time.weeksShort": "{{value}}н",
    "time.monthsShort": "{{value}}мес",
    "time.yearsShort": "{{value}}г",
};

const catalogs = { en, ru };
let host = null;
let currentLocale = "en";

function has(table, key) {
    return Object.prototype.hasOwnProperty.call(table, key);
}

function interpolate(template, args) {
    if (!args) return template;
    return String(template).replace(/\{\{(\w+)\}\}/g, (match, name) => {
        if (args[name] === undefined || args[name] === null) return "";
        return String(args[name]);
    });
}

function pluralCategory(locale, count) {
    if (locale === "ru") {
        const mod10 = count % 10;
        const mod100 = count % 100;
        if (mod10 === 1 && mod100 !== 11) return "one";
        if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
        return "many";
    }
    return count === 1 ? "one" : "other";
}

function resolveKey(table, key, args) {
    if (args && typeof args.count === "number") {
        const category = pluralCategory(currentLocale, args.count);
        if (has(table, `${key}.${category}`)) return `${key}.${category}`;
        if (has(table, `${key}.other`)) return `${key}.other`;
    }
    return key;
}

function configure(service) {
    host = service || null;
    if (host && typeof host.Locale === "function") {
        try {
            const info = host.Locale();
            if (info && info.id) currentLocale = String(info.id);
        } catch (err) {
            // Keep the previous locale when the host cannot report it.
        }
    }
}

function setLocale(id) {
    if (id) currentLocale = String(id);
}

function locale() {
    return currentLocale;
}

function t(key, args) {
    if (host && typeof host.T === "function") {
        try {
            const value = host.T(key, args);
            if (typeof value === "string" && value !== key) return value;
        } catch (err) {
            // Fall through to the bundled English catalog.
        }
    }
    const table = catalogs[currentLocale] || en;
    const resolved = resolveKey(table, key, args);
    if (has(table, resolved)) return interpolate(table[resolved], args);
    const fallback = resolveKey(en, key, args);
    if (has(en, fallback)) return interpolate(en[fallback], args);
    return key;
}

module.exports = {
    en,
    ru,
    configure,
    setLocale,
    locale,
    t,
};
