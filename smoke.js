// Run in the Hammerspoon 2 console:
//   require("~/Code/hugoh/ClaudeWatcher.spoon2/smoke.js")
// Then start a Claude session, let it finish, and have it ask a question.
hs.spoons.use("ClaudeWatcher", {
  path: __dirname,
  config: { notifyOnWaiting: true },
  start: true,
});
console.log("ClaudeWatcher started; hs.reload() removes it");
