# ClaudeWatcher

A [Hammerspoon 2](https://github.com/Hammerspoon/Hammerspoon2) Spoon. Claude Code sessions in the menu bar, and whether
they are waiting, busy or idle. Nothing is there while no Claude is running.

| Menu bar | Means |
| --- | --- |
| nothing | no Claude session is running, or there is no Claude at `claudePath` (the console says so) |
| grey `✻ 3` | three sessions, all busy |
| `✻ 3` | three sessions, at least one idle |
| orange `✻ 3!` | three sessions, at least one waiting for a permission or an answer |
| grey `✻ ?` | the sessions could not be listed; the Hammerspoon console says why |

The menu groups the sessions under "Waiting for you", "Busy" and "Idle", with how long each has been in that state. A `+`
marks a session that was already in it when the Spoon started, so the time is a minimum. A session idle for 15 minutes or
more is greyed out, but can still be chosen.

Choose one to bring its terminal app forward. It does not pick the window or tab, and finds no app for a session inside
tmux.

It needs no Claude Code hooks: it runs `claude agents --json` when a file in `~/.claude/sessions` changes, and every
30 seconds.

Hammerspoon 2 cannot name a menu bar item, so macOS tells them apart by the order they are created in. The position can
change when Spoons that add menu bar items are added, removed or started in another order.

## Install

Add this to your Hammerspoon 2 config:

```js
hs.spoons.use("ClaudeWatcher", {
  source:
    "https://github.com/hugoh/ClaudeWatcher.spoon2/releases/latest/download/ClaudeWatcher.spoon2.zip",
  start: true,
});
```

The first time it runs, it downloads and installs the Spoon in the background, with a notification when it is ready.
After that it loads the installed copy.

- **Update**: run `hs.spoons.update("ClaudeWatcher")` in the console, then reload your config.
- **Pin a version**: use a [release](https://github.com/hugoh/ClaudeWatcher.spoon2/releases)'s own zip URL as `source`, and
  its SHA-256, shown on the release page, as `sha256`.
- **Install by hand**: download `ClaudeWatcher.spoon2.zip` from the
  [latest release](https://github.com/hugoh/ClaudeWatcher.spoon2/releases/latest), unzip it, and double-click
  `ClaudeWatcher.spoon2`. `source` is then not needed, but `hs.spoons.update()` can't update it.

Use the release zip, not `source: "hugoh/ClaudeWatcher.spoon2"`: the repository is not a ready-to-run Spoon.

## Configure

```js
hs.spoons.use("ClaudeWatcher", {
  config: { notifyOnWaiting: true },
  start: true,
});
```

| Setting           | Default                 | Does                                                    |
| ----------------- | ----------------------- | ------------------------------------------------------- |
| `notifyOnWaiting` | `false`                 | shows a notification when a session starts waiting      |
| `dormantAfter` | `900` | seconds after which an idle session is greyed out in the menu |
| `claudePath`      | `~/.local/bin/claude`   | the `claude` command                                    |
| `sessionsDir`     | `~/.claude/sessions`    | the directory whose changes refresh the list            |
| `pollInterval`    | `30`                    | seconds between refreshes when no change is seen        |

`notifyOnWaiting` and `dormantAfter` apply at once, and `claudePath` from the next refresh. The others are read when `start()` runs: call it again to apply a change.

## Develop

`mise run test` type-checks and tests against [hs2-mock](https://github.com/hugoh/hs2-mock). To try the working copy, run
`require("~/Code/hugoh/ClaudeWatcher.spoon2/smoke.js")` in the Hammerspoon 2 console.
