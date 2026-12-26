const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createHs, loadSpoon } = require("hs2-mock");

const ORANGE = "#FF9500";
const GREY = "#8E8E93";
const GHOSTTY = "com.mitchellh.ghostty";
const FAILURE = { exitCode: 1 };
const CLAUDE = "/Users/mock/.local/bin/claude";

const session = (pid, status, extra = {}) => ({
  pid,
  sessionId: `session-${pid}`,
  cwd: `/Users/mock/Code/project${pid}`,
  kind: "interactive",
  name: `Task ${pid}`,
  status,
  ...extra,
});
const waiting = (pid, waitingFor = "permission prompt") =>
  session(pid, "waiting", { waitingFor });

function setup(t, sessions = []) {
  const { hs, ctl } = createHs();
  ctl.files.set(CLAUDE, "");
  const claude = { sessions, result: null, processes: "" };
  ctl.respondToTasks(({ launchPath }) => {
    if (launchPath === "/bin/ps") return { stdout: claude.processes };
    return claude.result ?? { stdout: JSON.stringify(claude.sessions) };
  });
  const spoon = loadSpoon(path.join(__dirname, ".."), hs);
  t.after(() => spoon.stop());

  const record = () => ctl.menubarItems.find((r) => !r.destroyed);
  /** What is in the menu bar, as [title, colour], or null when nothing is. */
  const shown = () => {
    const item = record();
    if (!item?.visible) return null;
    return [item.item.title, item.titleColor?.hex ?? null];
  };
  const start = async () => {
    spoon.start();
    await ctl.advance(0);
  };
  /** Changes the sessions, as Claude Code does: its session files change too. */
  const change = async (...next) => {
    claude.sessions = next;
    ctl.changePath("/Users/mock/.claude/sessions/1.json");
    await ctl.advance(0);
  };
  const menu = () => record().menu();
  /** The menu's sessions, without the headings and separators. */
  const rows = () =>
    menu().filter(
      ({ title }) => !["Waiting for you", "Busy", "Idle", "-"].includes(title),
    );
  const listings = () =>
    ctl.tasks.filter((task) => task.args[0] === "agents").length;
  return { hs, ctl, claude, spoon, shown, start, change, menu, rows, listings };
}

test("shows nothing while no Claude is running", async (t) => {
  const { start, shown } = setup(t);
  await start();
  assert.equal(shown(), null);
});

test("takes its place in the menu bar at start(), before any session is known", (t) => {
  const { ctl, spoon, shown } = setup(t);
  spoon.start();
  assert.equal(ctl.menubarItems.length, 1);
  assert.equal(shown(), null);
});

test("shows a grey count while every session is busy", async (t) => {
  const { start, shown } = setup(t, [session(1, "busy"), session(2, "busy")]);
  await start();
  assert.deepEqual(shown(), ["✻ 2", GREY]);
});

test("counts every session, in the standard colour once one is idle", async (t) => {
  const { start, shown } = setup(t, [
    session(1, "idle"),
    session(2, "busy"),
    session(3, "idle"),
  ]);
  await start();
  assert.deepEqual(shown(), ["✻ 3", null]);
});

test("the count is orange, with a mark, once a session is waiting", async (t) => {
  const { start, shown } = setup(t, [session(1, "idle"), waiting(2)]);
  await start();
  assert.deepEqual(shown(), ["✻ 2!", ORANGE]);
});

test("a session that has not reported a status yet counts as busy", async (t) => {
  const { start, shown } = setup(t, [session(1, undefined)]);
  await start();
  assert.deepEqual(shown(), ["✻ 1", GREY]);
});

test("a blocked background session is waiting", async (t) => {
  const { start, shown } = setup(t, [
    { id: "a", kind: "background", cwd: "/a", state: "blocked" },
    { id: "b", kind: "background", cwd: "/b", state: "working" },
  ]);
  await start();
  assert.deepEqual(shown(), ["✻ 2!", ORANGE]);
});

test("a background session between steps of its work is busy, though its process is idle", async (t) => {
  const { start, shown } = setup(t, [
    session(1, "idle", { kind: "background", state: "working" }),
  ]);
  await start();
  assert.deepEqual(shown(), ["✻ 1", GREY]);
});

test("a background session that finished its work is idle", async (t) => {
  const { start, shown } = setup(t, [
    session(1, "idle", { kind: "background", state: "done" }),
  ]);
  await start();
  assert.deepEqual(shown(), ["✻ 1", null]);
});

test("the tooltip counts each state, or says that the listing failed", async (t) => {
  const { ctl, claude, spoon, start } = setup(t, [
    session(1, "idle"),
    waiting(2),
  ]);
  t.mock.method(console, "warn", () => {});
  await start();
  const [record] = ctl.menubarItems;
  assert.equal(record.tooltip, "1 waiting, 0 busy, 1 idle");
  claude.result = FAILURE;
  await ctl.advance(spoon.pollInterval);
  assert.equal(record.tooltip, "Cannot list Claude sessions");
});

test("follows the session files, and goes when the last session ends", async (t) => {
  const { ctl, start, change, shown } = setup(t);
  await start();
  await change(session(1, "busy"));
  assert.deepEqual(shown(), ["✻ 1", GREY]);
  await change(waiting(1));
  assert.deepEqual(shown(), ["✻ 1!", ORANGE]);
  await change(session(1, "idle"));
  assert.deepEqual(shown(), ["✻ 1", null]);
  await change();
  assert.equal(shown(), null);
  assert.equal(ctl.menubarItems.length, 1);
});

test("notices a session that vanished without a file change", async (t) => {
  const { ctl, claude, spoon, start, shown } = setup(t, [session(1, "idle")]);
  await start();
  claude.sessions = [];
  await ctl.advance(spoon.pollInterval);
  assert.equal(shown(), null);
});

test("changes during a listing lead to one more, not many", async (t) => {
  const { ctl, start, shown, listings } = setup(t);
  ctl.respondToTasks(() => undefined);
  await start();
  for (let i = 0; i < 5; i++) ctl.changePath("/Users/mock/.claude/sessions/1");
  assert.equal(listings(), 1);
  ctl.tasks[0].finish({ stdout: "[]" });
  await ctl.advance(0);
  assert.equal(listings(), 2);
  ctl.tasks[1].finish({ stdout: JSON.stringify([session(1, "idle")]) });
  await ctl.advance(0);
  assert.equal(listings(), 2);
  assert.deepEqual(shown(), ["✻ 1", null]);
});

test("a failed listing is shown as unknown, warned about once, and recovers", async (t) => {
  const { ctl, claude, spoon, start, shown, menu } = setup(t, [
    session(1, "idle"),
  ]);
  const warn = t.mock.method(console, "warn", () => {});
  claude.result = FAILURE;
  await start();
  assert.deepEqual(shown(), ["✻ ?", GREY]);
  assert.match(menu()[0].title, /Cannot list/);
  claude.result = { stdout: "not JSON" };
  await ctl.advance(spoon.pollInterval);
  assert.deepEqual(shown(), ["✻ ?", GREY]);
  assert.equal(warn.mock.callCount(), 1);
  claude.result = null;
  await ctl.advance(spoon.pollInterval);
  assert.deepEqual(shown(), ["✻ 1", null]);
});

test("shows nothing where Claude is not installed, warns once, and notices it later", async (t) => {
  const { ctl, spoon, start, shown, listings } = setup(t, [session(1, "idle")]);
  const warn = t.mock.method(console, "warn", () => {});
  ctl.files.delete(CLAUDE);
  await start();
  await ctl.advance(spoon.pollInterval * 2);
  assert.equal(shown(), null);
  assert.equal(listings(), 0);
  assert.equal(warn.mock.callCount(), 1);
  assert.ok(warn.mock.calls[0].arguments[0].includes(CLAUDE));
  ctl.files.set(CLAUDE, "");
  await ctl.advance(spoon.pollInterval);
  assert.deepEqual(shown(), ["✻ 1", null]);
});

test("goes when Claude is uninstalled, even after a failed listing", async (t) => {
  const { ctl, claude, spoon, start, shown } = setup(t, [session(1, "idle")]);
  t.mock.method(console, "warn", () => {});
  await start();
  claude.result = FAILURE;
  await ctl.advance(spoon.pollInterval);
  assert.deepEqual(shown(), ["✻ ?", GREY]);
  ctl.files.delete(CLAUDE);
  await ctl.advance(spoon.pollInterval);
  assert.equal(shown(), null);
});

test("the menu groups the sessions: waiting, busy, then idle", async (t) => {
  const { start, menu } = setup(t, [
    session(1, "idle"),
    session(2, "busy"),
    waiting(3, "input needed"),
    session(4, "busy"),
  ]);
  await start();
  assert.deepEqual(
    menu().map(({ title, color, disabled }) => [title, color, disabled]),
    [
      ["Waiting for you", undefined, true],
      ["Task 3 — project3 · input needed", ORANGE, undefined],
      ["-", undefined, undefined],
      ["Busy", undefined, true],
      ["Task 2 — project2", undefined, undefined],
      ["Task 4 — project4", undefined, undefined],
      ["-", undefined, undefined],
      ["Idle", undefined, true],
      ["Task 1 — project1", undefined, undefined],
    ],
  );
});

test("the menu has no heading for a state no session is in", async (t) => {
  const { start, menu } = setup(t, [session(1, "busy")]);
  await start();
  assert.deepEqual(
    menu().map(({ title }) => title),
    ["Busy", "Task 1 — project1"],
  );
});

test("a session idle for a while is grey, and can still be chosen", async (t) => {
  const { ctl, spoon, start, change, rows } = setup(t, [session(1, "busy")]);
  await start();
  await ctl.advance(spoon.dormantAfter);
  assert.equal(rows()[0].color, undefined);
  await change(session(1, "idle"));
  await ctl.advance(spoon.dormantAfter - 1);
  assert.equal(rows()[0].color, undefined);
  await ctl.advance(1);
  assert.equal(rows()[0].color, GREY);
  assert.equal(typeof rows()[0].fn, "function");
  await change(session(1, "busy"));
  assert.equal(rows()[0].color, undefined);
});

test("a session found idle at the start goes grey too, counting from then", async (t) => {
  const { ctl, spoon, start, rows } = setup(t, [session(1, "idle")]);
  spoon.dormantAfter = 120;
  await start();
  await ctl.advance(119);
  assert.equal(rows()[0].color, undefined);
  await ctl.advance(1);
  assert.equal(rows()[0].color, GREY);
});

test("the menu says how long a session has been in its state", async (t) => {
  const { ctl, start, change, rows } = setup(t, [session(1, "busy")]);
  await start();
  await change(session(1, "idle"));
  assert.equal(rows()[0].title, "Task 1 — project1 · <1m");
  await ctl.advance(300);
  assert.equal(rows()[0].title, "Task 1 — project1 · 5m");
  await ctl.advance(3600 * 2);
  assert.equal(rows()[0].title, "Task 1 — project1 · 2h 5m");
});

test("the time is a minimum for a session already in its state at the start", async (t) => {
  const { ctl, start, rows } = setup(t, [session(1, "idle")]);
  await start();
  assert.equal(rows()[0].title, "Task 1 — project1");
  await ctl.advance(300);
  assert.equal(rows()[0].title, "Task 1 — project1 · 5m+");
});

test("a session without a name goes by its folder", async (t) => {
  const { start, rows } = setup(t, [session(1, "idle", { name: undefined })]);
  await start();
  assert.equal(rows()[0].title, "project1");
});

test("choosing a session brings its terminal forward", async (t) => {
  const { ctl, claude, start, rows } = setup(t, [session(300, "idle")]);
  ctl.addApp({ bundleID: GHOSTTY, pid: 100 });
  claude.processes = "    1     0\n  100     1\n  200   100\n  300   200\n";
  await start();
  rows()[0].fn();
  await ctl.advance(0);
  assert.deepEqual(ctl.activations, [{ bundleID: GHOSTTY, allWindows: false }]);
});

test("says so when a session's terminal cannot be found", async (t) => {
  const { ctl, claude, start, rows } = setup(t, [session(300, "idle")]);
  claude.processes = "  200     1\n  300   200\n";
  await start();
  rows()[0].fn();
  await ctl.advance(0);
  assert.deepEqual(ctl.activations, []);
  assert.match(ctl.alerts[0], /Task 300/);
});

test("a background session without a process cannot be chosen", async (t) => {
  const { start, rows } = setup(t, [
    { id: "a", kind: "background", cwd: "/a", state: "blocked" },
  ]);
  await start();
  assert.equal(rows()[0].disabled, true);
  assert.equal(rows()[0].title, "a");
});

test("does not notify unless asked to", async (t) => {
  const { ctl, start, change } = setup(t, [session(1, "busy")]);
  await start();
  await change(waiting(1));
  assert.deepEqual(ctl.notifications, []);
});

test("notifies once when a session starts waiting, not for those found waiting", async (t) => {
  const { ctl, claude, spoon, start, change } = setup(t, [
    session(1, "busy"),
    waiting(2),
  ]);
  spoon.notifyOnWaiting = true;
  ctl.addApp({ bundleID: GHOSTTY, pid: 100 });
  claude.processes = "1 100\n100 0\n";
  await start();
  await change(waiting(1), waiting(2));
  await change(waiting(1), waiting(2));
  assert.deepEqual(
    ctl.notifications.map(({ title, body }) => [title, body]),
    [["Task 1", "project1 · permission prompt"]],
  );
  ctl.notifications[0].click();
  await ctl.advance(0);
  assert.equal(ctl.activations.length, 1);
});

test("runs the configured claude and watches the configured directory", async (t) => {
  const { ctl, spoon, start } = setup(t);
  spoon.claudePath = "~/bin/claude";
  ctl.files.set("/Users/mock/bin/claude", "");
  spoon.sessionsDir = "/elsewhere";
  await start();
  assert.equal(ctl.tasks[0].launchPath, "/Users/mock/bin/claude");
  assert.deepEqual(ctl.tasks[0].args, ["agents", "--json"]);
  assert.equal(ctl.pathWatchers[0].path, "/elsewhere");
});

test("stop() removes everything, even during a listing", async (t) => {
  const { ctl, spoon, start, shown, listings } = setup(t, [session(1, "idle")]);
  await start();
  ctl.respondToTasks(() => undefined);
  ctl.changePath("/Users/mock/.claude/sessions/1");
  assert.equal(spoon.stop(), spoon);
  ctl.tasks.at(-1).finish({ stdout: JSON.stringify([session(1, "idle")]) });
  await ctl.advance(spoon.pollInterval * 2);
  assert.equal(shown(), null);
  assert.equal(listings(), 2);
  assert.ok(ctl.pathWatchers.every((w) => !w.running));
});

test("starting twice leaks nothing", async (t) => {
  const { ctl, spoon, start, shown } = setup(t, [session(1, "idle")]);
  assert.equal(spoon.start(), spoon);
  await start();
  assert.deepEqual(shown(), ["✻ 1", null]);
  assert.equal(ctl.menubarItems.filter((r) => !r.destroyed).length, 1);
  assert.equal(ctl.pathWatchers.filter((w) => w.running).length, 1);
});

test("names its menu bar item, so that macOS keeps its position", (t) => {
  const { ctl, spoon } = setup(t);
  spoon.start();
  assert.equal(ctl.menubarItems.at(-1).autosaveName, "ClaudeWatcher");
});
