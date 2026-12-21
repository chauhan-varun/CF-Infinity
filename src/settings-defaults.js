// Shared feature flag defaults for CF Infinity content scripts, settings page, and popup.
((root) => {
  const DEFAULTS = {
    toolbarIcon: "full", // "full" opens the full Settings page, "popup" opens the quick popup
    contestReminders: false, // send browser notifications for scheduled contest reminders (off until enabled)
    contestAlarmSound: true, // loop Dexter.mp3 when a contest starts until stopped
    liveGraph: true, // live rating graph on the contest page
    standingsPerf: true, // Π column
    standingsDelta: true, // Δ column
    standingsRank: true, // rank-up / rank change column
    collegeStandings: true, // College standings tab in the contest menu
    profileAnalytics: false, // charts on profile pages
    ratingCompare: true, // compare other users on the official rating graph
    solveStreak: true, // solve streak with a fire on profile pages
    problemHelper: true, // timer and solved status on problem pages
    problemRating: true, // problem difficulty rating on problem pages and lists, like CF GetRating
    hideTags: true, // hide problem tags and rating until you ask for them
    customRun: true, // code box under problems that runs through Codeforces' Custom Invocation
    friendsSubmissions: true, // friends who solved the problem, on problem pages
    showTimer: false, // problem timer in the Your progress box (hidden until you ask for it)
    timerAutoStart: true, // start the problem timer by itself on problems you haven't solved
    darkMode: false, // dark theme for Codeforces
    problemFilter: true, // division and problem-letter filters on the problemset
    sendToEditor: true, // "Send to editor" buttons on problem pages
    cphSubmit: false, // submit solutions directly from cph (VS Code), off until you turn it on
    friendsOnline: true, // Friends online box in the right column
    hackStandings: false, // Hack standings tab in the contest menu (off until you turn it on)
    sharingan: false, // problemset box that lists only what one chosen user solved (off until you turn it on)
    friendsColumn: false, // Friends column in the problemset table
    editorFocus: true, // hide Codeforces' right column while the editor is at the side
    hideListTag: true // hide the "CF Infinity college" tag Codeforces pins on list standings
  };

  root.ZenithSettingsDefaults = DEFAULTS;
  if (typeof module !== "undefined" && module.exports) module.exports = DEFAULTS;
})(typeof globalThis !== "undefined" ? globalThis : this);
