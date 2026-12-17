# OpenCode Session Groups

An OpenCode Desktop sidebar plugin that replaces the built-in session list with a grouped view.

## Features

- Groups sessions by server, or by project via the header menu.
- Expand and collapse each group; collapsed state is remembered.
- Sorts sessions by latest activity first, with a toggle for oldest first.
- Shows each session's worktree folder and current git branch.
- Shows a spinner next to running sessions.
- Clicking a row opens or focuses that session on its server.
- Labels each row with its server.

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
