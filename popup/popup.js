// CF Infinity Quick Popup: mixed chronological contests timeline across all selected platforms.
(() => {
  const ZC = globalThis.ZenithContests;
  const SETTINGS_KEY = "zenith-settings";
  const PENDING_PERM_KEY = "zenith-pending-perm";
  const RINGING_KEY = "zenith-ringing-contest";
  const DEFAULTS = { ...(globalThis.ZenithSettingsDefaults || {}) };

  const $ = (id) => document.getElementById(id);
  const storageGet = (keys) => new Promise((resolve) => {
    try { chrome.storage.local.get(keys, (res) => resolve(res || {})); } catch { resolve({}); }
  });
  const storageSet = (obj) => new Promise((resolve) => {
    try { chrome.storage.local.set(obj, resolve); } catch { resolve(); }
  });
  const storageRemove = (keys) => new Promise((resolve) => {
    try { chrome.storage.local.remove(keys, resolve); } catch { resolve(); }
  });
  const sendRuntimeMessage = (msg) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) resolve(null);
        else resolve(res || null);
      });
    } catch { resolve(null); }
  });
  const permissionsContains = (query) => new Promise((resolve) => {
    try {
      if (!chrome.permissions?.contains) { resolve(true); return; }
      chrome.permissions.contains(query, (ok) => resolve(!!ok));
    } catch { resolve(false); }
  });
  const permissionsRequest = (query) => new Promise((resolve) => {
    try {
      if (!chrome.permissions?.request) { resolve(true); return; }
      chrome.permissions.request(query, (ok) => resolve(!!ok));
    } catch { resolve(false); }
  });
  // Firefox requires permissions.request() directly inside the user gesture, so write PENDING_PERM_KEY without awaiting it.
  function requestPermissionNow(pendingMeta, query) {
    storageSet({ [PENDING_PERM_KEY]: { ...pendingMeta, at: Date.now() } });
    return permissionsRequest(query).finally(() => { storageRemove(PENDING_PERM_KEY); });
  }

  let settings = { ...DEFAULTS };
  let prefs = ZC.mergePrefs(null);
  let contestCache = { updatedAt: 0, contests: [], errors: {} };
  let ringingContest = null;
  const grantedOrigins = new Set();
  let hasNotifPermission = false;
  let countdownTimer = 0;

  function renderAlarmBanner() {
    const banner = $("alarm-banner");
    if (!ringingContest) {
      banner.hidden = true;
      return;
    }
    $("alarm-title").textContent = ringingContest.name || "Contest started";
    banner.hidden = false;
  }

  function openContestsSettings() {
    sendRuntimeMessage({ type: "zenith-open-settings", tab: "contests" });
    window.close();
  }

  function detectTimezoneLabel() {
    try {
      const parts = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(Date.now());
      const abbr = parts.find((p) => p.type === "timeZoneName")?.value || "";
      $("page-subtitle").textContent = abbr ? `Upcoming contests · ${abbr}` : "Upcoming contests";
    } catch {
      $("page-subtitle").textContent = "Upcoming contests";
    }
  }

  async function saveSetting(key, val) {
    const stored = await storageGet([SETTINGS_KEY]);
    settings = { ...DEFAULTS, ...(stored[SETTINGS_KEY] || {}), [key]: val };
    await storageSet({ [SETTINGS_KEY]: settings });
  }

  async function savePrefs(nextPrefs) {
    prefs = ZC.mergePrefs(nextPrefs);
    await storageSet({ [ZC.CONTESTS_PREFS_KEY]: prefs });
    sendRuntimeMessage({ type: "zenith-contests-sync-alarms" });
  }

  function alertsActive() {
    return settings.contestReminders === true && hasNotifPermission;
  }

  function isContestAlerted(c) {
    if (!alertsActive() || !prefs.notifyTimings.length) return false;
    if (prefs.mutedContests[c.id]) return false;
    return !!(prefs.notifyPlatforms[c.platform] || prefs.customReminders[c.id]);
  }

  async function toggleContestRemind(contest, enabled) {
    if (enabled && !alertsActive()) {
      if (!hasNotifPermission) {
        const ok = await requestPermissionNow({ type: "notifications" }, { permissions: ["notifications"] });
        if (!ok) {
          renderContests();
          return;
        }
        hasNotifPermission = true;
      }
      await saveSetting("contestReminders", true);
    }
    const next = {
      ...prefs,
      mutedContests: { ...prefs.mutedContests },
      customReminders: { ...prefs.customReminders }
    };
    if (!next.notifyTimings.length) next.notifyTimings = [30];
    if (enabled) {
      delete next.mutedContests[contest.id];
      if (!next.notifyPlatforms[contest.platform]) next.customReminders[contest.id] = contest;
    } else {
      if (next.notifyPlatforms[contest.platform]) next.mutedContests[contest.id] = contest.endTimeMs;
      delete next.customReminders[contest.id];
    }
    await savePrefs(next);
    renderContests();
  }

  function localDayKey(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function formatDayHeader(ms, nowMs) {
    const key = localDayKey(ms);
    if (key === localDayKey(nowMs)) return "Today";
    if (key === localDayKey(nowMs + 86400_000)) return "Tomorrow";
    return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(ms);
  }

  function formatTime(ms) {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      hour12: prefs.timeFormat !== "24h"
    }).format(ms);
  }

  function formatShortCountdown(targetMs, nowMs) {
    const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
    const d = Math.floor(diffSec / 86400);
    const h = Math.floor((diffSec % 86400) / 3600);
    const m = Math.floor((diffSec % 3600) / 60);
    const pad = (n) => String(n).padStart(2, "0");
    if (d > 0) return `in ${d}d ${pad(h)}h`;
    if (h > 0) return `in ${h}h ${pad(m)}m`;
    return `in ${Math.max(1, m)}m`;
  }

  function updateCountdownSpan(el, nowMs) {
    const startMs = Number(el.dataset.cdStart);
    const endMs = Number(el.dataset.cdEnd);
    if (startMs <= nowMs && endMs > nowMs) {
      el.className = "cd-live";
      el.textContent = `LIVE · ends ${ZC.formatCountdown(endMs, nowMs)}`;
      return "live";
    }
    const diff = startMs - nowMs;
    el.className = diff <= 3600_000 ? "cd-soon" : "";
    el.textContent = formatShortCountdown(startMs, nowMs);
    return diff > 0 ? "upcoming" : "ended";
  }

  function createContestRow(c, nowMs) {
    const plat = ZC.PLATFORM_MAP[c.platform] || { name: c.platform, short: c.platform, color: "#6b7280" };
    const isLive = c.startTimeMs <= nowMs && c.endTimeMs > nowMs;

    const row = document.createElement("div");
    row.className = "list-row";

    const text = document.createElement("div");
    text.className = "row-text";

    const title = document.createElement("a");
    title.className = "row-title";
    title.href = c.url;
    title.target = "_blank";
    title.rel = "noopener";
    title.textContent = c.name;

    const sub = document.createElement("div");
    sub.className = "row-sub";

    const badge = document.createElement("span");
    badge.className = "plat-badge";
    const dot = document.createElement("span");
    dot.className = "plat-dot";
    dot.style.background = plat.color;
    badge.append(dot, plat.short || plat.name);

    const sep1 = document.createTextNode("·");
    const cd = document.createElement("span");
    cd.dataset.cdStart = String(c.startTimeMs);
    cd.dataset.cdEnd = String(c.endTimeMs);
    updateCountdownSpan(cd, nowMs);

    if (isLive) {
      sub.append(badge, sep1, cd);
    } else {
      const sep2 = document.createTextNode(`· ${formatTime(c.startTimeMs)}`);
      sub.append(badge, sep1, cd, sep2);
    }

    text.append(title, sub);
    row.append(text);

    if (!isLive) {
      const sw = document.createElement("input");
      sw.type = "checkbox";
      sw.className = "switch";
      sw.checked = isContestAlerted(c);
      sw.title = sw.checked ? "Mute reminder" : "Remind before contest";
      sw.addEventListener("change", () => toggleContestRemind(c, sw.checked));
      row.append(sw);
    }

    return row;
  }

  function renderContests() {
    const root = $("contests-view");
    root.replaceChildren();

    const nowMs = Date.now();
    const enabledPlats = ZC.PLATFORMS.filter((p) => prefs.platforms[p.id] && grantedOrigins.has(p.id));
    const visible = (contestCache.contests || [])
      .filter((c) => c.endTimeMs > nowMs && prefs.platforms[c.platform] && grantedOrigins.has(c.platform))
      .sort((a, b) => a.startTimeMs - b.startTimeMs || a.durationSec - b.durationSec || a.name.localeCompare(b.name));

    if (!visible.length) {
      const card = document.createElement("div");
      card.className = "card empty-card";
      card.textContent = contestCache.updatedAt ? "No upcoming contests right now." : "Loading contests…";
      root.append(card);
    } else {
      const groups = [];
      const live = visible.filter((c) => c.startTimeMs <= nowMs);
      if (live.length) {
        groups.push({ label: `Live now · ${live.length}`, live: true, items: live });
      }
      const upcoming = visible.filter((c) => c.startTimeMs > nowMs);
      const byDay = new Map();
      for (const c of upcoming) {
        const key = localDayKey(c.startTimeMs);
        if (!byDay.has(key)) byDay.set(key, { label: formatDayHeader(c.startTimeMs, nowMs), live: false, items: [] });
        byDay.get(key).items.push(c);
      }
      groups.push(...byDay.values());

      groups.forEach((g, idx) => {
        const wrap = document.createElement("div");
        wrap.className = "sec-wrap";

        const head = document.createElement("div");
        head.className = "sec-head";
        const st = document.createElement("span");
        st.className = `sec-title${g.live ? " live" : ""}`;
        st.textContent = g.label;
        head.append(st);

        if (idx === 0 && !g.live) {
          const right = document.createElement("span");
          right.className = "sec-right-muted";
          right.textContent = "Remind";
          head.append(right);
        }

        const card = document.createElement("div");
        card.className = "card";
        card.append(...g.items.map((c) => createContestRow(c, nowMs)));
        wrap.append(head, card);
        root.append(wrap);
      });
    }

    const otherEnabled = enabledPlats.filter((p) => p.id !== "codeforces");
    const subcard = document.createElement("div");
    subcard.className = "subcard";
    const subText = document.createElement("div");
    subText.className = "row-text";
    const subTitle = document.createElement("div");
    subTitle.className = "row-title";
    subTitle.style.fontSize = "12px";
    subTitle.textContent = otherEnabled.length
      ? `${otherEnabled.length} other platform${otherEnabled.length === 1 ? "" : "s"} active`
      : "Other platforms are off";
    const subDesc = document.createElement("div");
    subDesc.className = "row-sub";
    subDesc.textContent = otherEnabled.length
      ? otherEnabled.map((p) => p.name).join(", ")
      : "CodeChef, AtCoder, LeetCode";
    subText.append(subTitle, subDesc);

    const choose = document.createElement("a");
    choose.className = "action-link";
    choose.href = "#";
    choose.textContent = otherEnabled.length ? "Manage ↗" : "Choose ↗";
    choose.addEventListener("click", (e) => { e.preventDefault(); openContestsSettings(); });
    subcard.append(subText, choose);
    root.append(subcard);
  }

  async function syncPermissions() {
    hasNotifPermission = await permissionsContains({ permissions: ["notifications"] });
    grantedOrigins.clear();
    for (const p of ZC.PLATFORMS) {
      if (!p.permissionOrigin || await permissionsContains({ origins: [p.permissionOrigin] })) {
        grantedOrigins.add(p.id);
      }
    }
  }

  function startCountdowns() {
    if (countdownTimer) return;
    countdownTimer = setInterval(() => {
      const nowMs = Date.now();
      let needsRerender = false;
      for (const el of document.querySelectorAll("[data-cd-start]")) {
        const wasLive = el.classList.contains("cd-live");
        const state = updateCountdownSpan(el, nowMs);
        if ((state === "live" && !wasLive) || state === "ended") needsRerender = true;
      }
      if (needsRerender) renderContests();
    }, 1000);
  }

  $("btn-full-page").addEventListener("click", openContestsSettings);
  $("footer-primary").addEventListener("click", (e) => {
    e.preventDefault();
    openContestsSettings();
  });
  $("alarm-stop").addEventListener("click", () => {
    sendRuntimeMessage({ type: "zenith-alarm-stop" });
    ringingContest = null;
    renderAlarmBanner();
  });
  $("alarm-open").addEventListener("click", () => {
    const url = ringingContest?.url || "https://codeforces.com/contests";
    sendRuntimeMessage({ type: "zenith-alarm-stop" });
    chrome.tabs.create({ url });
    window.close();
  });

  async function init() {
    detectTimezoneLabel();
    const stored = await storageGet([SETTINGS_KEY, ZC.CONTESTS_CACHE_KEY, ZC.CONTESTS_PREFS_KEY, RINGING_KEY]);
    settings = { ...DEFAULTS, ...(stored[SETTINGS_KEY] || {}) };
    if (stored[ZC.CONTESTS_CACHE_KEY]) contestCache = stored[ZC.CONTESTS_CACHE_KEY];
    prefs = ZC.mergePrefs(stored[ZC.CONTESTS_PREFS_KEY]);
    ringingContest = stored[RINGING_KEY] || null;
    renderAlarmBanner();

    await syncPermissions();
    renderContests();
    startCountdowns();

    // Refresh contest cache in background if stale or missing an enabled platform
    const enabledPermitted = ZC.PLATFORMS.filter((p) => prefs.platforms[p.id] && grantedOrigins.has(p.id));
    const cachedPlatforms = new Set((contestCache.contests || []).map((c) => c.platform));
    const missingEnabled = enabledPermitted.some((p) => !cachedPlatforms.has(p.id));
    if (!contestCache.updatedAt || Date.now() - contestCache.updatedAt > ZC.CACHE_TTL_MS || missingEnabled) {
      const res = await sendRuntimeMessage({ type: "zenith-contests-refresh" });
      if (res?.ok && res.cache) {
        contestCache = res.cache;
        renderContests();
      }
    }

    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[SETTINGS_KEY]?.newValue) settings = { ...DEFAULTS, ...changes[SETTINGS_KEY].newValue };
      if (changes[ZC.CONTESTS_CACHE_KEY]?.newValue) contestCache = changes[ZC.CONTESTS_CACHE_KEY].newValue;
      if (changes[ZC.CONTESTS_PREFS_KEY]?.newValue) prefs = ZC.mergePrefs(changes[ZC.CONTESTS_PREFS_KEY].newValue);
      if (RINGING_KEY in changes) {
        ringingContest = changes[RINGING_KEY].newValue || null;
        renderAlarmBanner();
      }
      renderContests();
    });
  }

  init();
})();
