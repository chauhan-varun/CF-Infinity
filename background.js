// Zenith background worker:
//  1. Sends parsed problems to the code editor on your computer (Competitive Companion format).
//  2. Polls CPH's local server (http://localhost:27121/getSubmit) and opens Codeforces' submit
//     page with the solution filled in, replacing the separate cph-submit extension.
//  3. Refreshes upcoming coding contests and fires customizable reminder notifications.
if (typeof importScripts === "function" && !globalThis.ZenithContests) {
  importScripts("src/contests.js");
}

const DEFAULT_PORTS = [1327, 4244, 6174, 10042, 10043, 10045, 27121];
const SETTINGS_KEY = "zenith-settings";
const CPH_SUBMIT_ENDPOINT = "http://localhost:27121/getSubmit";
const CPH_POLL_MS = 3000;
const PENDING_KEY = "zenith-cph-pending";
const PENDING_TTL_MS = 120_000;
const OFFSCREEN_PATH = "offscreen/offscreen.html";
const CONTEST_REFRESH_ALARM = "zenith-contest-refresh";
const CONTEST_REMIND_PREFIX = "zenith-contest-remind:";
const NOTIF_URLS_KEY = "zenith-notif-urls";
const RINGING_KEY = "zenith-ringing-contest";
const ALARM_SOUND_PATH = "Dexter.mp3";
const ALARM_NOTIF_PREFIX = "zenith-contest-alarm:";

// The ports Competitive Companion's receivers listen on: cph (VS Code) 27121, CP Editor 10045, and the rest.
async function ports() {
  return [...DEFAULT_PORTS];
}

async function post(port, task) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(`http://localhost:${port}/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(task),
      signal: controller.signal
    });
    return response.ok || response.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Sends each problem to every port; one batch at a time so an editor gets them in order.
async function send(tasks) {
  const list = await ports();
  const reached = new Set();
  for (const task of tasks) {
    const results = await Promise.all(list.map(async (port) => [port, await post(port, task)]));
    results.filter(([, ok]) => ok).forEach(([port]) => reached.add(port));
  }
  return { ports: [...reached].sort((a, b) => a - b), tried: list };
}

// ---- CPH Submit (adapted from cph-submit, MIT) ----

function detectSubmitPlatform(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = url.hostname.toLowerCase();
    if (/(^|\.)codeforces\.com$/i.test(host)) return "codeforces";
    if (/(^|\.)codechef\.com$/i.test(host)) return "codechef";
    if (/(^|\.)cses\.fi$/i.test(host)) return "cses";
    if (/(^|\.)geeksforgeeks\.org$/i.test(host)) return "gfg";
    return null;
  } catch {
    return null;
  }
}

function isCodeforcesUrl(rawUrl) {
  return detectSubmitPlatform(rawUrl) === "codeforces";
}

const SUBMIT_RULES = [
  { re: /^\/contest\/(\d+)(?:\/problem\/([^/]+))?\/?$/, to: (m, o) => `${o}/contest/${m[1]}/submit`, submitByIndex: true, indexGroup: 2 },
  { re: /^\/gym\/(\d+)(?:\/problem\/([^/]+))?\/?$/, to: (m, o) => `${o}/gym/${m[1]}/submit`, submitByIndex: true, indexGroup: 2 },
  { re: /^\/problemset\/gymProblem\/(\d+)\/([^/]+)\/?$/, to: (m, o) => `${o}/gym/${m[1]}/submit`, submitByIndex: true, indexGroup: 2 },
  { re: /^\/group\/([^/]+)\/contest\/(\d+)(?:\/problem\/([^/]+))?\/?$/, to: (m, o) => `${o}/group/${m[1]}/contest/${m[2]}/submit`, submitByIndex: true, indexGroup: 3 },
  { re: /^\/edu\/course\/([^/]+)\/lesson\/([^/]+)\/([^/]+)\/practice\/contest\/(\d+)\/problem\/([^/]+)\/?$/, to: (m, o) => `${o}/edu/course/${m[1]}/lesson/${m[2]}/${m[3]}/practice/contest/${m[4]}/submit`, submitByIndex: true, indexGroup: 5 },
  { re: /^\/problemset\/problem\/(\d+)\/([^/]+)\/?$/, to: (m, o) => `${o}/problemset/submit/${m[1]}/${m[2]}`, submitByIndex: false },
  { re: /^\/problemsets\/acmsguru\/problem\/(\d+)\/([^/]+)\/?$/, to: (m, o) => `${o}/problemsets/acmsguru/submit/${m[1]}/${m[2]}`, submitByIndex: false }
];

function resolveSubmitTarget(problemUrl) {
  const fallback = { platform: "codeforces", submitUrl: "https://codeforces.com/problemset/submit", submitByIndex: false, problemIndex: null, unresolved: true };
  try {
    const url = new URL(problemUrl);
    const platform = detectSubmitPlatform(problemUrl);
    if (!platform) return fallback;

    if (platform === "codeforces") {
      const origin = url.hostname.toLowerCase() === "www.codeforces.com" ? "https://www.codeforces.com" : "https://codeforces.com";
      for (const rule of SUBMIT_RULES) {
        const match = url.pathname.match(rule.re);
        if (match) {
          return {
            platform,
            submitUrl: rule.to(match, origin),
            submitByIndex: rule.submitByIndex,
            problemIndex: rule.indexGroup ? match[rule.indexGroup] || null : null,
            unresolved: false
          };
        }
      }
      return { platform, submitUrl: `${origin}/problemset/submit`, submitByIndex: false, problemIndex: null, unresolved: true };
    }

    if (platform === "cses") {
      const origin = "https://cses.fi";
      const m = url.pathname.match(/^\/([^/]+)\/(?:task|submit)\/(\d+)\/?$/i);
      if (m) {
        return {
          platform,
          submitUrl: `${origin}/${m[1]}/submit/${m[2]}/`,
          submitByIndex: false,
          problemIndex: m[2],
          unresolved: false
        };
      }
      return { platform, submitUrl: url.href, submitByIndex: false, problemIndex: null, unresolved: true };
    }

    if (platform === "codechef") {
      const origin = "https://www.codechef.com";
      const m = url.pathname.match(/^(?:\/([^/]+))?\/(?:problems|submit)\/([^/?#]+)\/?$/i);
      if (m) {
        const contest = m[1] ? `/${m[1]}` : "";
        return {
          platform,
          submitUrl: `${origin}${contest}/problems/${m[2]}`,
          submitByIndex: false,
          problemIndex: m[2],
          unresolved: false
        };
      }
      return { platform, submitUrl: url.href, submitByIndex: false, problemIndex: null, unresolved: true };
    }

    if (platform === "gfg") {
      const isProblem = /^\/problems\/[^/]+/i.test(url.pathname);
      return {
        platform,
        submitUrl: url.href,
        submitByIndex: false,
        problemIndex: null,
        unresolved: !isProblem
      };
    }

    return fallback;
  } catch {
    return fallback;
  }
}

const pendingSubmits = new Map();
let pendingChain = Promise.resolve();
const withPendingLock = (fn) => {
  const next = pendingChain.then(fn, fn);
  pendingChain = next.catch(() => {});
  return next;
};

async function isCphSubmitEnabled() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return false;
  const stored = await chrome.storage.local.get([SETTINGS_KEY]);
  return !!stored?.[SETTINGS_KEY]?.cphSubmit;
}

function storePendingSubmit(tabId, entry) {
  return withPendingLock(async () => {
    pendingSubmits.set(tabId, entry);
    const stored = await chrome.storage.local.get([PENDING_KEY]);
    const map = { ...(stored?.[PENDING_KEY] || {}) };
    const now = Date.now();
    for (const [id, item] of Object.entries(map)) {
      if (!item || now - item.createdAt > PENDING_TTL_MS) delete map[id];
    }
    map[String(tabId)] = entry;
    await chrome.storage.local.set({ [PENDING_KEY]: map });
  });
}

function takePendingSubmit(tabId) {
  if (tabId == null) return Promise.resolve(null);
  return withPendingLock(async () => {
    const now = Date.now();
    let entry = pendingSubmits.get(tabId) || null;
    pendingSubmits.delete(tabId);
    const stored = await chrome.storage.local.get([PENDING_KEY]);
    const map = { ...(stored?.[PENDING_KEY] || {}) };
    if (!entry && map[String(tabId)]) entry = map[String(tabId)];
    delete map[String(tabId)];
    for (const [id, item] of Object.entries(map)) {
      if (!item || now - item.createdAt > PENDING_TTL_MS) delete map[id];
    }
    await chrome.storage.local.set({ [PENDING_KEY]: map });
    if (!entry || now - entry.createdAt > PENDING_TTL_MS) return null;
    return entry;
  });
}

async function handleCphSubmit(payload) {
  if (!payload || payload.empty) return;
  if (typeof payload.sourceCode !== "string" || !payload.sourceCode.length) return;
  const platform = payload.url ? detectSubmitPlatform(payload.url) : null;
  if (!platform) return;
  const hasLangId = payload.languageId != null && Number(payload.languageId) !== -1;
  const hasLangName = typeof payload.language === "string" && payload.language.trim().length > 0;
  if (platform === "codeforces" ? !hasLangId : (!hasLangId && !hasLangName)) return;
  if (!(await isCphSubmitEnabled())) return;

  const target = resolveSubmitTarget(payload.url);
  // Create a blank tab, persist the pending submission before navigation, then navigate to submitUrl
  // so fast page loads or service worker restarts cannot race ahead of storage persistence.
  const tab = await chrome.tabs.create({ active: true, url: "about:blank" });
  if (tab?.id == null) return;

  try {
    if (tab.windowId != null) chrome.windows?.update?.(tab.windowId, { focused: true })?.catch?.(() => {});
  } catch { /* ignore */ }

  const entry = {
    tabId: tab.id,
    createdAt: Date.now(),
    platform: target.platform || platform,
    problemName: payload.problemName || "",
    url: payload.url,
    submitUrl: payload.submitUrl || target.submitUrl,
    sourceCode: payload.sourceCode,
    languageId: payload.languageId != null ? String(payload.languageId) : "",
    language: hasLangName ? payload.language.trim().toLowerCase() : "",
    submitByIndex: target.submitByIndex,
    problemIndex: target.problemIndex,
    unresolved: !!target.unresolved
  };
  pendingSubmits.set(tab.id, entry);
  await storePendingSubmit(tab.id, entry);
  await chrome.tabs.update(tab.id, { url: target.submitUrl });
}

// Chrome MV3 keeps CPH polling and contest alarm audio alive via one shared offscreen document;
// Firefox polls and plays audio directly in this background script.
let offscreenSync = Promise.resolve();
let pollTimer = null;
let pollInFlight = false;
let bgAlarmAudio = null;
let activeAlarmNotifId = null;

async function getRingingContest() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return null;
  const stored = await chrome.storage.local.get([RINGING_KEY]);
  return stored?.[RINGING_KEY] || null;
}

function updateRingingBadge(ringing) {
  if (typeof chrome === "undefined" || !chrome.action?.setBadgeText) return;
  try {
    if (ringing) {
      chrome.action.setBadgeText({ text: "!" });
      chrome.action.setBadgeBackgroundColor?.({ color: "#d93025" });
    } else {
      chrome.action.setBadgeText({ text: "" });
    }
  } catch { /* ignore */ }
}

function setFirefoxAlarmPlaying(playing) {
  if (typeof Audio !== "function") return;
  if (playing) {
    if (!bgAlarmAudio) {
      bgAlarmAudio = new Audio(chrome.runtime.getURL(ALARM_SOUND_PATH));
      bgAlarmAudio.loop = true;
      bgAlarmAudio.volume = 1.0;
    }
    if (bgAlarmAudio.paused) {
      bgAlarmAudio.currentTime = 0;
      bgAlarmAudio.play().catch(() => {});
    }
  } else if (bgAlarmAudio) {
    bgAlarmAudio.pause();
    bgAlarmAudio.currentTime = 0;
  }
}

async function pollCphOnce() {
  if (pollInFlight) return;
  pollInFlight = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(CPH_SUBMIT_ENDPOINT, {
      method: "GET",
      headers: { "cph-submit": "true" },
      signal: controller.signal
    });
    if (!response.ok) return;
    const data = await response.json();
    if (data && !data.empty) await handleCphSubmit(data);
  } catch {
    // CPH is not running or timed out; ignore quietly.
  } finally {
    clearTimeout(timer);
    pollInFlight = false;
  }
}

async function hasOffscreenDoc() {
  if (typeof chrome.runtime?.getContexts === "function") {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
    });
    return contexts.length > 0;
  }
  if (typeof chrome.offscreen?.hasDocument === "function") return chrome.offscreen.hasDocument();
  return false;
}

function syncOffscreen() {
  const next = offscreenSync.then(async () => {
    const cphEnabled = await isCphSubmitEnabled();
    const ringing = await getRingingContest();
    const needed = cphEnabled || !!ringing;

    if (typeof chrome !== "undefined" && chrome.offscreen) {
      const exists = await hasOffscreenDoc().catch(() => false);
      if (needed && !exists) {
        try {
          await chrome.offscreen.createDocument({
            url: OFFSCREEN_PATH,
            reasons: ["BLOBS", "AUDIO_PLAYBACK"],
            justification: "Poll local editor (CPH) and play contest start alarm ringtone"
          });
        } catch { /* another call may have just created it */ }
      }
      if (needed) {
        chrome.runtime.sendMessage({ type: "zenith-offscreen-state", cphEnabled, ringing }, () => {
          if (chrome.runtime.lastError) { /* freshly created doc will pull via zenith-offscreen-ready */ }
        });
      } else if (exists) {
        chrome.runtime.sendMessage({ type: "zenith-offscreen-state", cphEnabled: false, ringing: null }, () => {
          if (chrome.runtime.lastError) { /* ignore */ }
        });
        try { await chrome.offscreen.closeDocument(); } catch { /* ignore */ }
      }
    } else {
      if (cphEnabled && !pollTimer) {
        pollCphOnce();
        pollTimer = setInterval(pollCphOnce, CPH_POLL_MS);
      } else if (!cphEnabled && pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      setFirefoxAlarmPlaying(!!ringing);
    }
  });
  offscreenSync = next.catch(() => {});
  return next;
}

async function startAlarmRingtone(entry) {
  if (!entry || typeof chrome === "undefined" || !chrome.storage?.local) return;
  const ringing = {
    id: String(entry.id || "contest"),
    name: String(entry.name || "Contest started"),
    platform: String(entry.platform || "codeforces"),
    url: entry.url || "https://codeforces.com/contests",
    startedAt: Date.now()
  };
  await chrome.storage.local.set({ [RINGING_KEY]: ringing });
  updateRingingBadge(ringing);
  await syncOffscreen();

  if (chrome.notifications && await hasPermission({ permissions: ["notifications"] })) {
    const notifId = `${ALARM_NOTIF_PREFIX}${ringing.id}:${ringing.startedAt}`;
    activeAlarmNotifId = notifId;
    await storeNotificationUrl(notifId, ringing.url);
    const ZC = globalThis.ZenithContests;
    const platformName = ZC?.PLATFORM_MAP?.[ringing.platform]?.name || ringing.platform;
    const baseOpts = {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title: `${ringing.name} has started!`,
      message: `${platformName} · Ringing until stopped.`
    };
    try {
      chrome.notifications.create(notifId, {
        ...baseOpts,
        requireInteraction: true,
        buttons: [{ title: "Open contest" }, { title: "Stop alarm" }]
      });
    } catch {
      try { chrome.notifications.create(notifId, baseOpts); } catch { /* ignore */ }
    }
  }
}

async function stopAlarmRingtone() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  await chrome.storage.local.remove(RINGING_KEY);
  updateRingingBadge(null);
  if (activeAlarmNotifId && chrome.notifications) {
    try { chrome.notifications.clear(activeAlarmNotifId); } catch { /* ignore */ }
    activeAlarmNotifId = null;
  }
  await syncOffscreen();
}

// ---- Upcoming Contests & Reminder Notifications ----

function parseReminderAlarmName(name) {
  if (!name || !name.startsWith(CONTEST_REMIND_PREFIX)) return null;
  const rest = name.slice(CONTEST_REMIND_PREFIX.length);
  const lastColon = rest.lastIndexOf(":");
  if (lastColon <= 0) return null;
  const minutesBefore = Number(rest.slice(lastColon + 1));
  if (!Number.isFinite(minutesBefore) || minutesBefore < 0) return null;
  return { contestId: rest.slice(0, lastColon), minutesBefore };
}

const ALARM_META_KEY = "zenith-contest-alarm-meta";
const PENDING_PERM_KEY = "zenith-pending-perm";
const MAX_CONTEST_ALARMS = 250;

function hasPermission(query) {
  return new Promise((resolve) => {
    try {
      if (!chrome.permissions?.contains) { resolve(false); return; }
      chrome.permissions.contains(query, (ok) => resolve(!!ok));
    } catch {
      resolve(false);
    }
  });
}

async function getContestSettings() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return { toolbarIcon: "full", contestReminders: false, contestAlarmSound: true };
  }
  const stored = await chrome.storage.local.get([SETTINGS_KEY]);
  const s = stored?.[SETTINGS_KEY] || {};
  return {
    toolbarIcon: s.toolbarIcon === "popup" ? "popup" : "full",
    contestReminders: s.contestReminders === true,
    contestAlarmSound: s.contestAlarmSound !== false
  };
}

async function syncActionPopup() {
  if (typeof chrome === "undefined" || !chrome.action?.setPopup) return;
  const { toolbarIcon } = await getContestSettings();
  try {
    await chrome.action.setPopup({ popup: toolbarIcon === "popup" ? "popup/popup.html" : "" });
  } catch { /* ignore */ }
}

let alarmSyncChain = Promise.resolve();
function syncContestAlarms() {
  const next = alarmSyncChain.then(async () => {
    if (typeof chrome === "undefined" || !chrome.alarms || !chrome.storage?.local || !globalThis.ZenithContests) return;
    const ZC = globalThis.ZenithContests;
    const { contestReminders, contestAlarmSound } = await getContestSettings();
    const canNotify = contestReminders && await hasPermission({ permissions: ["notifications"] });
    const stored = await chrome.storage.local.get([ZC.CONTESTS_PREFS_KEY, ZC.CONTESTS_CACHE_KEY]);
    const prefs = ZC.mergePrefs(stored?.[ZC.CONTESTS_PREFS_KEY]);
    const cache = stored?.[ZC.CONTESTS_CACHE_KEY];
    const cachedList = Array.isArray(cache?.contests) ? cache.contests : [];
    const byId = new Map(cachedList.map((c) => [c.id, c]));
    const now = Date.now();
    let prefsDirty = false;

    // Prune finished muted/custom reminder entries and refresh start times from cache.
    for (const [id, endMs] of Object.entries(prefs.mutedContests)) {
      if (!Number.isFinite(Number(endMs)) || Number(endMs) <= now) {
        delete prefs.mutedContests[id];
        prefsDirty = true;
      }
    }
    for (const [id, entry] of Object.entries(prefs.customReminders)) {
      if (!entry || !Number.isFinite(entry.startTimeMs) || (entry.endTimeMs || entry.startTimeMs) <= now) {
        delete prefs.customReminders[id];
        prefsDirty = true;
        continue;
      }
      const fresh = byId.get(id);
      if (fresh && (fresh.startTimeMs !== entry.startTimeMs || fresh.endTimeMs !== entry.endTimeMs || fresh.name !== entry.name || fresh.url !== entry.url)) {
        prefs.customReminders[id] = fresh;
        prefsDirty = true;
      }
    }

    if (prefsDirty) {
      await chrome.storage.local.set({ [ZC.CONTESTS_PREFS_KEY]: prefs });
    }

    const existing = await chrome.alarms.getAll();
    const existingRemind = new Map();
    for (const a of existing) {
      if (a.name.startsWith(CONTEST_REMIND_PREFIX)) existingRemind.set(a.name, a);
    }

    const desired = new Map();
    const alarmMeta = {};
    const shouldScheduleNotifs = canNotify && prefs.notifyTimings.length > 0;
    const shouldSchedule = shouldScheduleNotifs || contestAlarmSound;

    if (shouldSchedule) {
      const scheduled = new Map();
      for (const c of cachedList) {
        if (c.startTimeMs <= now) continue;
        if (prefs.platforms[c.platform] && prefs.notifyPlatforms[c.platform] && !prefs.mutedContests[c.id]) {
          scheduled.set(c.id, c);
        }
      }
      for (const c of Object.values(prefs.customReminders)) {
        if (c && c.startTimeMs > now && !prefs.mutedContests[c.id]) {
          scheduled.set(c.id, c);
        }
      }

      const ordered = [...scheduled.values()].sort((a, b) => a.startTimeMs - b.startTimeMs);
      let count = 0;

      for (const c of ordered) {
        if (count >= MAX_CONTEST_ALARMS) break;
        const leadSet = new Set();
        if (shouldScheduleNotifs) {
          for (const leadMin of prefs.notifyTimings) leadSet.add(leadMin);
        }
        if (contestAlarmSound) leadSet.add(0);

        let scheduledAny = false;
        for (const leadMin of leadSet) {
          if (count >= MAX_CONTEST_ALARMS) break;
          const when = c.startTimeMs - leadMin * 60_000;
          const name = `${CONTEST_REMIND_PREFIX}${c.id}:${leadMin}`;
          if (when > now + 2000 || existingRemind.has(name)) {
            if (when > now - 15_000) {
              desired.set(name, when);
              scheduledAny = true;
              count++;
            }
          }
        }
        if (scheduledAny) alarmMeta[c.id] = c;
      }

      const storedMeta = await chrome.storage.local.get([ALARM_META_KEY]);
      const prevMeta = storedMeta?.[ALARM_META_KEY] || {};
      if (JSON.stringify(prevMeta) !== JSON.stringify(alarmMeta)) {
        await chrome.storage.local.set({ [ALARM_META_KEY]: alarmMeta });
      }
    }

    // Clear only alarms that are no longer wanted (never drop an imminent alarm due within 5s).
    const toClear = [];
    for (const [name, alarm] of existingRemind) {
      if (desired.has(name)) continue;
      const parsed = parseReminderAlarmName(name);
      const isMuted = parsed && !!prefs.mutedContests[parsed.contestId];
      const keepImminent = parsed && (parsed.minutesBefore === 0 ? contestAlarmSound : canNotify);
      const imminent = keepImminent && !isMuted && alarm.scheduledTime >= now - 15_000 && alarm.scheduledTime <= now + 5_000;
      if (!imminent) toClear.push(name);
    }
    if (toClear.length) {
      await Promise.all(toClear.map((name) => chrome.alarms.clear(name).catch(() => {})));
    }

    // Create only missing alarms or alarms whose scheduled time shifted by >5s.
    for (const [name, when] of desired) {
      const prev = existingRemind.get(name);
      if (prev && Math.abs(prev.scheduledTime - when) <= 5_000) continue;
      if (when > now + 2000) {
        chrome.alarms.create(name, { when });
      }
    }

    const hasRefresh = existing.some((a) => a.name === CONTEST_REFRESH_ALARM);
    if (shouldSchedule) {
      if (!hasRefresh) chrome.alarms.create(CONTEST_REFRESH_ALARM, { periodInMinutes: 60 });
    } else if (hasRefresh) {
      chrome.alarms.clear(CONTEST_REFRESH_ALARM).catch(() => {});
    }
  });
  alarmSyncChain = next.catch(() => {});
  return next;
}

async function permittedEnabledPlatforms() {
  const ZC = globalThis.ZenithContests;
  const stored = await chrome.storage.local.get([ZC.CONTESTS_PREFS_KEY]);
  const prefs = ZC.mergePrefs(stored?.[ZC.CONTESTS_PREFS_KEY]);
  const out = [];
  for (const p of ZC.PLATFORMS) {
    if (!prefs.platforms[p.id]) continue;
    if (!p.permissionOrigin || await hasPermission({ origins: [p.permissionOrigin] })) {
      out.push(p.id);
    }
  }
  return out.length ? out : ["codeforces"];
}

async function ensureContestsFresh() {
  if (typeof chrome === "undefined" || !chrome.storage?.local || !globalThis.ZenithContests) return;
  const ZC = globalThis.ZenithContests;
  const { contestReminders, contestAlarmSound } = await getContestSettings();
  if (!contestReminders && !contestAlarmSound) return;
  const stored = await chrome.storage.local.get([ZC.CONTESTS_CACHE_KEY]);
  const cache = stored?.[ZC.CONTESTS_CACHE_KEY];
  if (!cache?.updatedAt || Date.now() - cache.updatedAt > ZC.CACHE_TTL_MS) {
    await refreshContestsInBackground().catch(() => {});
  } else {
    await syncContestAlarms();
  }
}

let refreshInFlight = null;
async function refreshContestsInBackground() {
  if (!globalThis.ZenithContests) return null;
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const ZC = globalThis.ZenithContests;
      const targetIds = await permittedEnabledPlatforms();
      const result = await ZC.fetchAllContests(targetIds);
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        await chrome.storage.local.set({ [ZC.CONTESTS_CACHE_KEY]: result });
      }
      await syncContestAlarms();
      return result;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function storeNotificationUrl(notifId, url) {
  if (!notifId || !url || !chrome.storage?.local) return;
  const stored = await chrome.storage.local.get([NOTIF_URLS_KEY]);
  const map = { ...(stored?.[NOTIF_URLS_KEY] || {}) };
  const now = Date.now();
  for (const [k, v] of Object.entries(map)) {
    if (!v || now - v.at > 24 * 3600_000) delete map[k];
  }
  map[notifId] = { url, at: now };
  await chrome.storage.local.set({ [NOTIF_URLS_KEY]: map });
}

async function handleContestAlarm(alarm) {
  if (!alarm?.name) return;
  if (alarm.name === CONTEST_REFRESH_ALARM) {
    await refreshContestsInBackground().catch(() => {});
    return;
  }
  const parsed = parseReminderAlarmName(alarm.name);
  if (!parsed || !globalThis.ZenithContests) return;
  const ZC = globalThis.ZenithContests;
  const { contestReminders, contestAlarmSound } = await getContestSettings();
  if (!contestReminders && !contestAlarmSound) return;

  const stored = await chrome.storage.local.get([ZC.CONTESTS_PREFS_KEY, ZC.CONTESTS_CACHE_KEY, ALARM_META_KEY]);
  const prefs = ZC.mergePrefs(stored?.[ZC.CONTESTS_PREFS_KEY]);
  if (prefs.mutedContests[parsed.contestId]) return;

  let entry = stored?.[ALARM_META_KEY]?.[parsed.contestId] || prefs.customReminders[parsed.contestId];
  if (!entry) {
    const cached = stored?.[ZC.CONTESTS_CACHE_KEY]?.contests || [];
    entry = cached.find((c) => c.id === parsed.contestId);
  }
  if (!entry) return;

  const now = Date.now();
  if (now - entry.startTimeMs > 15 * 60_000) return; // stale wake-up long after start

  // Play looping Dexter.mp3 ringtone whenever a contest starts (even if notifications are off).
  if (parsed.minutesBefore === 0 && contestAlarmSound) {
    await startAlarmRingtone(entry);
    await syncContestAlarms();
    return;
  }

  if (!contestReminders || !chrome.notifications) return;
  if (!(await hasPermission({ permissions: ["notifications"] }))) return;

  const platformName = ZC.PLATFORM_MAP[entry.platform]?.name || entry.platform;
  const minsLeft = Math.max(0, Math.round((entry.startTimeMs - now) / 60_000));
  const title = parsed.minutesBefore === 0 || minsLeft <= 1
    ? `${entry.name} is starting now!`
    : `${entry.name} starts in ${ZC.formatLeadLabel(minsLeft)}`;
  const startStr = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    hour12: prefs.timeFormat !== "24h"
  }).format(entry.startTimeMs);
  const durStr = ZC.formatDuration(Math.round(((entry.endTimeMs || entry.startTimeMs + 7200_000) - entry.startTimeMs) / 1000));
  const message = `${platformName} · ${startStr} (${durStr}). Click to open contest.`;
  const notifId = `zenith-contest:${entry.id}:${parsed.minutesBefore}:${now}`;

  try {
    await storeNotificationUrl(notifId, entry.url);
    chrome.notifications.create(notifId, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title,
      message
    });
  } catch { /* ignore notification errors */ }
  await syncContestAlarms();
}

async function handlePermissionsAdded(added) {
  if (!added || !globalThis.ZenithContests || !chrome.storage?.local) return;
  const ZC = globalThis.ZenithContests;
  const stored = await chrome.storage.local.get([PENDING_PERM_KEY, ZC.CONTESTS_PREFS_KEY, SETTINGS_KEY]);
  const pending = stored?.[PENDING_PERM_KEY];
  const freshPending = pending && Date.now() - Number(pending.at || 0) < 120_000 ? pending : null;

  if (Array.isArray(added.origins) && added.origins.length) {
    const prefs = ZC.mergePrefs(stored?.[ZC.CONTESTS_PREFS_KEY]);
    let changed = false;
    for (const p of ZC.PLATFORMS) {
      if (p.permissionOrigin && added.origins.includes(p.permissionOrigin)) {
        prefs.platforms[p.id] = true;
        prefs.notifyPlatforms[p.id] = true;
        changed = true;
      }
    }
    if (changed) {
      await chrome.storage.local.set({ [ZC.CONTESTS_PREFS_KEY]: prefs });
      await chrome.storage.local.remove(PENDING_PERM_KEY);
      await refreshContestsInBackground().catch(() => {});
    }
  }

  if (Array.isArray(added.permissions) && added.permissions.includes("notifications") && freshPending?.type === "notifications") {
    const nextSettings = { ...(stored?.[SETTINGS_KEY] || {}), contestReminders: true };
    await chrome.storage.local.set({ [SETTINGS_KEY]: nextSettings });
    await chrome.storage.local.remove(PENDING_PERM_KEY);
    await ensureContestsFresh();
  }
}

async function openSettingsPage(tab) {
  const hash = tab && ["features", "contests", "friends"].includes(tab) ? `#${tab}` : "";
  const baseUrl = chrome.runtime.getURL("settings/settings.html");
  const targetUrl = `${baseUrl}${hash}`;
  try {
    const existing = await chrome.tabs.query({ url: `${baseUrl}*` });
    if (existing?.length && existing[0].id != null) {
      await chrome.tabs.update(existing[0].id, { url: targetUrl, active: true });
      if (existing[0].windowId != null) chrome.windows?.update?.(existing[0].windowId, { focused: true })?.catch?.(() => {});
      return;
    }
  } catch { /* fall back to creating a new tab */ }
  await chrome.tabs.create({ url: targetUrl });
}

if (typeof chrome !== "undefined") {
  // Clicking the Zenith icon opens the popup (or Settings if the contest popup is disabled).
  chrome.action?.onClicked.addListener(() => openSettingsPage());
  chrome.runtime?.onStartup?.addListener(() => { syncOffscreen(); syncActionPopup(); ensureContestsFresh(); });
  chrome.runtime?.onInstalled?.addListener(() => { syncOffscreen(); syncActionPopup(); ensureContestsFresh(); });
  chrome.permissions?.onAdded?.addListener((added) => { handlePermissionsAdded(added); });
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes[SETTINGS_KEY]) {
      syncOffscreen();
      syncActionPopup();
      syncContestAlarms();
    }
    if (area === "local" && globalThis.ZenithContests && changes[globalThis.ZenithContests.CONTESTS_PREFS_KEY]) {
      syncContestAlarms();
    }
  });
  chrome.alarms?.onAlarm?.addListener((alarm) => { handleContestAlarm(alarm); });
  chrome.notifications?.onButtonClicked?.addListener(async (notifId, buttonIndex) => {
    if (!notifId.startsWith(ALARM_NOTIF_PREFIX)) return;
    if (buttonIndex === 0) {
      try {
        const stored = await chrome.storage.local.get([NOTIF_URLS_KEY]);
        const entry = stored?.[NOTIF_URLS_KEY]?.[notifId];
        if (entry?.url) chrome.tabs.create({ url: entry.url });
      } catch { /* ignore */ }
    }
    await stopAlarmRingtone();
  });
  chrome.notifications?.onClosed?.addListener((notifId) => {
    if (notifId.startsWith(ALARM_NOTIF_PREFIX)) stopAlarmRingtone();
  });
  chrome.notifications?.onClicked?.addListener(async (notifId) => {
    try {
      const stored = await chrome.storage.local.get([NOTIF_URLS_KEY]);
      const entry = stored?.[NOTIF_URLS_KEY]?.[notifId];
      if (entry?.url) chrome.tabs.create({ url: entry.url });
      if (notifId.startsWith(ALARM_NOTIF_PREFIX)) await stopAlarmRingtone();
      else chrome.notifications.clear(notifId);
    } catch { /* ignore */ }
  });
  if (chrome.storage?.local) {
    syncOffscreen();
    syncActionPopup();
    getRingingContest().then(updateRingingBadge).catch(() => {});
  }

  chrome.runtime?.onMessage?.addListener((message, sender, reply) => {
    if (message?.type === "zenith-offscreen-ready") {
      Promise.all([isCphSubmitEnabled(), getRingingContest()]).then(([cphEnabled, ringing]) => {
        reply({ cphEnabled, ringing });
      }, () => reply({ cphEnabled: false, ringing: null }));
      return true;
    }
    if (message?.type === "zenith-alarm-stop") {
      stopAlarmRingtone().then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }
    if (message?.type === "zenith-alarm-test") {
      startAlarmRingtone({
        id: "test",
        name: "Alarm test (Dexter.mp3)",
        platform: "codeforces",
        url: "https://codeforces.com/contests"
      }).then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }
    // Dark mode needs the text of Codeforces' stylesheets, which are served from another address.
    if (message?.type === "zenith-fetch-css") {
      let url = null;
      try { url = new URL(message.url); } catch { url = null; }
      const allowed = url && url.protocol === "https:" && /(^|\.)codeforces\.(com|org)$/.test(url.hostname);
      if (!allowed) { reply({ text: "" }); return false; }
      fetch(url.href, { credentials: "omit" }).then((r) => (r.ok ? r.text() : "")).then((text) => reply({ text }), () => reply({ text: "" }));
      return true;
    }
    if (message?.type === "zenith-open-tracker") { openSettingsPage("friends"); return false; }
    if (message?.type === "zenith-open-settings") { openSettingsPage(message.tab); return false; }
    if (message?.type === "zenith-contests-refresh") {
      refreshContestsInBackground()
        .then((cache) => reply({ ok: true, cache }))
        .catch((error) => reply({ ok: false, error: String(error) }));
      return true;
    }
    if (message?.type === "zenith-contests-sync-alarms") {
      syncContestAlarms().then(() => reply({ ok: true }), () => reply({ ok: false }));
      return true;
    }
    if (message?.type === "zenith-contests-test-notif") {
      hasPermission({ permissions: ["notifications"] }).then((granted) => {
        if (!granted || !chrome.notifications) {
          reply({ ok: false, error: "Notifications permission not granted" });
          return;
        }
        const notifId = `zenith-contest-test:${Date.now()}`;
        try {
          chrome.notifications.create(notifId, {
            type: "basic",
            iconUrl: chrome.runtime.getURL("icons/icon128.png"),
            title: "CF Infinity contest alert test",
            message: "Browser notifications are enabled for your selected contests."
          });
          reply({ ok: true });
        } catch (error) {
          reply({ ok: false, error: String(error) });
        }
      });
      return true;
    }
    if (message?.type === "zenith-cph-submit") { handleCphSubmit(message.payload); return false; }
    if (message?.type === "zenith-cph-take-submit") {
      takePendingSubmit(sender?.tab?.id).then((submit) => reply({ submit }), () => reply({ submit: null }));
      return true;
    }
    if (message?.type !== "zenith-send-to-editor" || !Array.isArray(message.tasks)) return false;
    send(message.tasks).then(reply, (error) => reply({ ports: [], error: String(error) }));
    return true; // reply asynchronously
  });
}

if (typeof module !== "undefined") module.exports = { send, ports, DEFAULT_PORTS, resolveSubmitTarget, detectSubmitPlatform, isCodeforcesUrl, parseReminderAlarmName };
