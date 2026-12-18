# OpenCode Session Groups

An OpenCode Desktop sidebar plugin that replaces the built-in session list with a grouped view.

## Features

- Groups sessions by server, or by project via the header menu.
- Drag group headers up and down to reorder servers or projects; the order is saved.
- Renders unread sessions at the top under **Sessions**, ungrouped like an inbox.
- Sorts sessions by latest activity first, or oldest first via the header menu.
- Expands and collapses groups; collapsed state is remembered separately for server and project groupings.
- Shows six sessions per expanded group with a **Show more** row that reveals the next six.
- Shows each session's worktree folder and current git branch.
- Shows a spinner next to running sessions.
- Highlights the active session and opens/focuses sessions on their own server.
- Shows a server badge on ungrouped inbox rows and project-grouped rows; server-grouped rows omit it.
- Hides subagent sessions and the built-in sidebar session list while the grouped view is active.
- Unread state follows each server's idle/viewed timestamps and refreshes on session events. Manual unread marks are desktop-local and not exposed to plugins.

## Installation

Requires OpenCode Desktop `2.6.0` or later (plugin contract `1.21`).

Clone this repository into your OpenCode plugins directory:

```sh
git clone https://github.com/vampaz/opencode-session-groups.git ~/.config/opencode/plugins/session-groups
```

Or clone anywhere and add the directory to the `plugins` array in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": [
    "/absolute/path/to/session-groups"
  ]
}
```

OpenCode will ask you to enable the local plugin on first load. The plugin only requests UI and read-only access.

## Options

The defaults work with the default navigation layout. Both options can be set in the plugin entry if you need to adjust the list height for another layout or OS:

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/session-groups",
      "options": {
        "listHeight": 800,
        "offset": 237
      }
    }
  ]
}
```

- `listHeight`: explicit height of the grouped session list in points. Overrides `offset`.
- `offset`: chrome height subtracted from the measured window height when `listHeight` is not set. Defaults to `237`.

## Development

The plugin is plain CommonJS JavaScript using the Psychoscript plugin API. It has no dependencies.

Run the tests with Node's built-in test runner:

```sh
node --test
```

## Structure

```text
plugin.toml        Plugin manifest and declared store
init.js            Window half: sidebar slot, grouping, sorting, menu, branch/project loading
icons/             Plugin SVG icons (chevrons, vertical menu, sessions header)
test/              Node test suite using mocked OpenCode plugin services
```
