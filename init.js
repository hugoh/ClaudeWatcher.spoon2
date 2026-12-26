// @ts-check
const { name } = require("./spoon.json");
const {
  createLog,
  createMenuBarItem,
  every,
} = require("./lib/vendor/hs2-kit.js");

const ICON = "✻";
// Hex, as HSColor.named() turns "systemOrange" and the like into black.
const ORANGE = "#FF9500";
const GREY = "#8E8E93";
const COMMAND_TIMEOUT = 10;
const CANNOT_LIST = "Cannot list Claude sessions";

/** @typedef {"waiting" | "idle" | "busy"} Status */

/**
 * An entry of `claude agents --json`.
 * @typedef {object} Listed
 * @property {number} [pid] absent for a background session without a process
 * @property {string} [sessionId]
 * @property {string} [id]
 * @property {string} [name]
 * @property {string} cwd
 * @property {string} [status] absent while a session starts up
 * @property {string} [state] for a background session
 * @property {string} [waitingFor]
 */

/**
 * @typedef {object} Session
 * @property {string} key
 * @property {number | undefined} pid
 * @property {string | undefined} title
 * @property {string} folder
 * @property {Status} status
 * @property {string | undefined} reason what it is waiting for
 * @property {number} since when it was first seen in this status
 * @property {boolean} entered whether it was seen entering this status, rather than found in it
 */

/** @type {Status[]} as the menu lists them */
const ORDER = ["waiting", "busy", "idle"];
/** @type {Record<Status, string>} */
const HEADINGS = { waiting: "Waiting for you", busy: "Busy", idle: "Idle" };

/** @type {Session[]} */
let sessions = [];
let failed = false;
let missing = false;
let listedOnce = false;
let listing = false;
let listAgain = false;
/** Changes at each start() and stop(), so that a listing begun before one is dropped. */
let run = 0;
/** @type {HSTimer | null} */
let timer = null;
/** @type {HSPathWatcher | null} */
let watcher = null;

const log = createLog(name);
const menuBarItem = createMenuBarItem(name, (item) => item.setMenu(menu));

/** @param {string} path */
const expand = (path) => path.replace(/^~(?=\/)/, hs.fs.homeDirectory());

/** @param {Listed} listed @returns {Status} */
function statusOf({ status, state }) {
  if (status === "waiting" || state === "blocked") return "waiting";
  // A background session between steps, as in a /loop, has an idle process.
  return status === "idle" && state !== "working" ? "idle" : "busy";
}

/** @param {Listed} listed @returns {Session} */
function toSession(listed) {
  const key = String(listed.sessionId ?? listed.id ?? listed.pid);
  const status = statusOf(listed);
  const known = sessions.find((session) => session.key === key);
  const unchanged = known?.status === status ? known : null;
  return {
    key,
    pid: listed.pid,
    title: listed.name,
    folder: listed.cwd.split("/").pop() || listed.cwd,
    status,
    reason: listed.waitingFor,
    since: unchanged?.since ?? hs.timer.secondsSinceEpoch(),
    entered: unchanged?.entered ?? listedOnce,
  };
}

/** @param {number} seconds */
function duration(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** @param {Status} status */
const withStatus = (status) =>
  sessions.filter((session) => session.status === status);

/** @param {Session} session @returns {HSMenuItem} */
function menuEntry(session) {
  const { title, folder, status, reason, since, entered } = session;
  const seconds = hs.timer.secondsSinceEpoch() - since;
  const parts = [title ? `${title} — ${folder}` : folder];
  if (reason) parts.push(reason);
  if (entered) parts.push(duration(seconds));
  else if (seconds >= 60) parts.push(`${duration(seconds)}+`);
  /** @type {HSMenuItem} */
  const entry = { title: parts.join(" · ") };
  if (status === "waiting") entry.color = ORANGE;
  if (status === "idle" && seconds >= ClaudeWatcher.dormantAfter)
    entry.color = GREY;
  if (session.pid) entry.fn = () => focus(session);
  else entry.disabled = true;
  return entry;
}

/** @returns {HSMenuItem[]} */
function menu() {
  const groups = ORDER.filter((status) => withStatus(status).length).map(
    (status) => [
      { title: HEADINGS[status], disabled: true },
      ...withStatus(status).map(menuEntry),
    ],
  );
  if (failed) groups.unshift([{ title: CANNOT_LIST, disabled: true }]);
  return groups.flatMap((group, i) => (i ? [{ title: "-" }, ...group] : group));
}

/** @returns {{ title: string, color: string | null }} */
function summary() {
  if (failed) return { title: `${ICON} ?`, color: GREY };
  const title = `${ICON} ${sessions.length}`;
  if (withStatus("waiting").length)
    return { title: `${title}!`, color: ORANGE };
  return { title, color: withStatus("idle").length ? null : GREY };
}

function render() {
  if (!failed && sessions.length === 0) return menuBarItem.hide();
  const { title, color } = summary();
  const item = menuBarItem.item();
  item.title = title;
  item.titleColor = color ? HSColor.hex(color) : null;
  item.setTooltip(
    failed
      ? CANNOT_LIST
      : ORDER.map((status) => `${withStatus(status).length} ${status}`).join(
          ", ",
        ),
  );
  menuBarItem.show();
}

/**
 * Brings forward the app a session runs in: the nearest app above its process.
 * @param {Session} session
 */
async function focus({ pid, title, folder }) {
  try {
    const { stdout } = await hs.task.runAsync(
      "/bin/ps",
      ["-axo", "pid=,ppid="],
      { timeout: COMMAND_TIMEOUT },
    );
    /** @type {Map<number, number>} */
    const parents = new Map();
    for (const line of stdout.trim().split("\n")) {
      const [child, parent] = line.trim().split(/\s+/).map(Number);
      parents.set(child, parent);
    }
    for (let at = parents.get(pid ?? 0); at; at = parents.get(at)) {
      const app = hs.application.fromPID(at);
      if (!app) continue;
      app.activate();
      return;
    }
    hs.ui.alert(`No app found for ${title ?? folder}`).show();
  } catch (error) {
    log.error(`cannot find the terminal of ${title ?? folder}: ${error}`);
  }
}

/** @param {Session[]} previous */
function notifyNewlyWaiting(previous) {
  const before = new Set(
    previous.filter((s) => s.status === "waiting").map((s) => s.key),
  );
  for (const session of withStatus("waiting")) {
    if (before.has(session.key)) continue;
    const { title, folder, reason } = session;
    const body = reason ? `${folder} · ${reason}` : folder;
    hs.notify.show(title ?? folder, body, () => focus(session));
  }
}

/** @param {unknown} error */
function listingFailed(error) {
  if (!failed) log.warn(`cannot list the sessions: ${error}`);
  failed = true;
}

/** @param {string} path */
function claudeMissing(path) {
  if (!missing)
    log.warn(`no Claude at ${path}: if it is elsewhere, set claudePath`);
  missing = true;
  failed = false;
  sessions = [];
}

async function list() {
  const current = run;
  const claude = expand(ClaudeWatcher.claudePath);
  if (!hs.fs.exists(claude)) {
    claudeMissing(claude);
    return render();
  }
  missing = false;
  try {
    const { stdout } = await hs.task.runAsync(claude, ["agents", "--json"], {
      timeout: COMMAND_TIMEOUT,
    });
    if (current !== run) return;
    const previous = sessions;
    sessions = JSON.parse(stdout).map(toSession);
    failed = false;
    if (listedOnce && ClaudeWatcher.notifyOnWaiting)
      notifyNewlyWaiting(previous);
    listedOnce = true;
  } catch (error) {
    if (current !== run) return;
    listingFailed(error);
  }
  render();
}

async function refresh() {
  if (listing) {
    listAgain = true;
    return;
  }
  const current = run;
  listing = true;
  try {
    do {
      listAgain = false;
      await list();
    } while (listAgain && current === run);
  } catch (error) {
    log.error(`refresh failed: ${error}`);
  } finally {
    if (current === run) listing = false;
  }
}

/**
 * Claude Code sessions in the menu bar, and whether they are waiting, busy or
 * idle. Nothing is there while no Claude is running.
 * @namespace ClaudeWatcher
 */
const ClaudeWatcher = {
  /** The `claude` command. */
  claudePath: "~/.local/bin/claude",
  /** Where Claude Code records its sessions. A change here refreshes the list; the files are not read. */
  sessionsDir: "~/.claude/sessions",
  /** Seconds between refreshes when no change is seen, which catches a session that crashed. */
  pollInterval: 30,
  /** Seconds after which an idle session is greyed out in the menu, as one you may have left behind. */
  dormantAfter: 900,
  /** Whether to show a notification when a session starts waiting for you. */
  notifyOnWaiting: false,

  /** Shows the menu bar item, when there are sessions, and follows them. */
  start() {
    ClaudeWatcher.stop();
    // Hammerspoon 2 cannot name a menu bar item, so macOS remembers its position by
    // creation order. Making it now, not at the first session, keeps that order fixed.
    menuBarItem.item();
    watcher = hs.fs
      .createPathWatcher(ClaudeWatcher.sessionsDir)
      .setCallback(() => {
        refresh();
      })
      .start();
    timer = every(ClaudeWatcher.pollInterval, refresh, (error) =>
      log.error(`refresh failed: ${error}`),
    );
    refresh();
    log.info("started");
    return ClaudeWatcher;
  },

  /** Removes the menu bar item and stops following the sessions. */
  stop() {
    run++;
    watcher?.destroy();
    watcher = null;
    timer?.stop();
    timer = null;
    menuBarItem.destroy();
    sessions = [];
    failed = false;
    missing = false;
    listedOnce = false;
    listing = false;
    listAgain = false;
    return ClaudeWatcher;
  },
};

module.exports = ClaudeWatcher;
