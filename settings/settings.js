// CF Infinity unified full page: Features, Contests, and Friends tabs.
(() => {
  const ZC = globalThis.ZenithContests;
  const KEY = "zenith-settings";
  const EXTRA_KEY = "zenith-tracker-extra";
  const TRACKER_CACHE_KEY = "zenith-tracker-cache";
  const HANDLE_KEY = "zenith-signed-in-handle";
  const PENDING_PERM_KEY = "zenith-pending-perm";
  const RINGING_KEY = "zenith-ringing-contest";
  const TRACKER_CACHE_MS = 15 * 60_000;
  const WEEK_S = 7 * 24 * 3600;
  const ONLINE_NOW_S = 300;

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

  $("version").textContent = `v${chrome.runtime.getManifest().version}`;

  const toast = $("toast");
  let toastTimer = 0;
  const saved = (text) => {
    toast.textContent = text;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 1300);
  };

  // ---- Tab navigation ----
  const tabButtons = [...document.querySelectorAll(".tab[data-tab]")];
  const tabPanels = {
    features: $("panel-features"),
    contests: $("panel-contests"),
    friends: $("panel-friends")
  };
  let activeTab = "features";
  let contestsTabLoaded = false;
  let friendsTabLoaded = false;

  function switchTab(name, { updateHash = true } = {}) {
    if (!tabPanels[name]) name = "features";
    activeTab = name;
    for (const btn of tabButtons) {
      const on = btn.dataset.tab === name;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", String(on));
    }
    for (const [key, panel] of Object.entries(tabPanels)) {
      panel.hidden = key !== name;
    }
    if (updateHash && location.hash !== `#${name}`) {
      history.replaceState(null, "", `#${name}`);
    }
    if (name === "contests") {
      initContestsTab();
    } else if (name === "friends") {
      initFriendsTab();
    }
  }

  for (const btn of tabButtons) {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  }
  window.addEventListener("hashchange", () => {
    const hash = location.hash.replace(/^#/, "").toLowerCase();
    if (tabPanels[hash]) switchTab(hash, { updateHash: false });
  });

  function wireJumpLinks() {
    const manage = $("manage");
    if (manage && !manage.__wired) {
      manage.__wired = true;
      manage.addEventListener("click", (e) => {
        e.preventDefault();
        switchTab("friends");
      });
    }
    for (const link of document.querySelectorAll("[data-jump-tab]")) {
      if (link.__wired) continue;
      link.__wired = true;
      link.addEventListener("click", (e) => {
        e.preventDefault();
        switchTab(link.dataset.jumpTab);
      });
    }
  }

  // ---- Shared settings state ----
  let settings = { ...DEFAULTS };
  const boxes = [...document.querySelectorAll('#panel-features input[data-key]')];
  const choiceRows = [...document.querySelectorAll('#panel-features .choice-row[data-choice-key]')];

  const titleOf = (box) => box.closest("label").querySelector("b").textContent.replace(/(Beta|New)$/, "").trim();

  const updateAllButtons = () => {
    for (const section of document.querySelectorAll("#panel-features section")) {
      const button = section.querySelector(".all");
      const inside = [...section.querySelectorAll("input[data-key]")];
      if (button) button.textContent = inside.every((b) => b.checked) ? "All off" : "All on";
    }
  };

  function renderFeatureControls() {
    for (const row of choiceRows) {
      const key = row.dataset.choiceKey;
      const val = settings[key] || DEFAULTS[key];
      for (const b of row.querySelectorAll(".choice-option[data-value]")) {
        const active = b.dataset.value === val;
        b.classList.toggle("selected", active);
        b.setAttribute("aria-checked", String(active));
      }
    }
    for (const box of boxes) {
      box.checked = !!settings[box.dataset.key];
    }
    updateAllButtons();
  }

  async function saveSettingsPatch(patch, toastText) {
    const stored = await storageGet([KEY]);
    settings = { ...DEFAULTS, ...(stored[KEY] || {}), ...patch };
    await storageSet({ [KEY]: settings });
    renderFeatureControls();
    if (toastText) saved(toastText);
  }

  for (const row of choiceRows) {
    const key = row.dataset.choiceKey;
    for (const b of row.querySelectorAll(".choice-option[data-value]")) {
      b.addEventListener("click", () => {
        saveSettingsPatch({ [key]: b.dataset.value }, `Toolbar icon: ${b.querySelector("strong").textContent}`);
      });
    }
  }

  for (const box of boxes) {
    box.addEventListener("change", async () => {
      if (box.dataset.key === "contestReminders" && box.checked && !hasNotifPermission) {
        const ok = await requestPermissionNow({ type: "notifications" }, { permissions: ["notifications"] });
        if (!ok) {
          box.checked = false;
          settings.contestReminders = false;
          updateAllButtons();
          saved("Notification permission not granted");
          return;
        }
        hasNotifPermission = true;
      }
      await saveSettingsPatch({ [box.dataset.key]: box.checked }, `${titleOf(box)} ${box.checked ? "on" : "off"}`);
      if (box.dataset.key === "contestReminders") {
        sendRuntimeMessage({ type: "zenith-contests-sync-alarms" });
        if (contestsTabLoaded) renderContestsAll();
      }
    });
  }

  for (const button of document.querySelectorAll("#panel-features .all")) {
    button.addEventListener("click", async () => {
      const section = button.closest("section");
      const inside = [...section.querySelectorAll("input[data-key]")];
      const on = !inside.every((b) => b.checked);
      const patch = {};
      if (on && inside.some((b) => b.dataset.key === "contestReminders")) {
        const ok = hasNotifPermission
          ? true
          : await requestPermissionNow({ type: "notifications" }, { permissions: ["notifications"] });
        hasNotifPermission = ok;
        for (const b of inside) {
          const val = b.dataset.key === "contestReminders" ? ok : on;
          patch[b.dataset.key] = val;
        }
        const label = section.querySelector("h2").childNodes[1]?.textContent?.trim() || "Section";
        await saveSettingsPatch(patch, ok ? `${label} all on` : "Notifications need permission");
        sendRuntimeMessage({ type: "zenith-contests-sync-alarms" });
        if (contestsTabLoaded) renderContestsAll();
        return;
      }
      for (const b of inside) patch[b.dataset.key] = on;
      const label = section.querySelector("h2").childNodes[1]?.textContent?.trim() || "Section";
      await saveSettingsPatch(patch, `${label} all ${on ? "on" : "off"}`);
    });
  }

  // ---- Search (Features tab) ----
  const search = $("search");
  const countEl = $("count");
  const emptyEl = $("empty");
  const totalFeatures = boxes.length + choiceRows.length;
  $("tab-count-features").textContent = String(totalFeatures);

  const originals = new Map([
    ...choiceRows.map((r) => [r, r.querySelector(".choice-prompt").innerHTML]),
    ...boxes.map((b) => [b.closest("label"), b.closest("label").querySelector("span").innerHTML])
  ]);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  function filterFeatures() {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    for (const [row, html] of originals) {
      const target = row.classList.contains("choice-row") ? row.querySelector(".choice-prompt") : row.querySelector("span");
      target.innerHTML = html;
      const match = !q || row.textContent.toLowerCase().includes(q);
      row.hidden = !match;
      if (match) shown++;
      if (match && q) {
        for (const el of target.querySelectorAll("b, small")) {
          for (const node of [...el.childNodes]) {
            if (node.nodeType !== 3 || !node.textContent.toLowerCase().includes(q)) continue;
            const wrap = document.createElement("span");
            wrap.innerHTML = node.textContent
              .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c])
              .replace(new RegExp(escRe(q.replace(/[&<>]/g, "")), "gi"), (m) => `<mark>${m}</mark>`);
            node.replaceWith(...wrap.childNodes);
          }
        }
      }
    }
    for (const section of document.querySelectorAll("#panel-features section")) {
      section.hidden = ![...section.querySelectorAll("label, .choice-row")].some((l) => !l.hidden);
    }
    countEl.textContent = q ? `${shown} of ${totalFeatures} features` : `${totalFeatures} features`;
    emptyEl.hidden = shown > 0;
    wireJumpLinks();
  }
  search.addEventListener("input", filterFeatures);
  filterFeatures();

  // ---- Contests tab ----
  let contestCache = { updatedAt: 0, contests: [], errors: {} };
  let contestPrefs = ZC.mergePrefs(null);
  let ringingContest = null;
  const grantedOrigins = new Set();
  let hasNotifPermission = false;
  let cfRegisteredIds = new Set();
  let cfHandle = "";
  let recentRounds = [];
  let recentStatus = "";
  let contestsRefreshing = false;
  let showAllPlatforms = false;
  let countdownTimer = 0;

  async function syncPermissions() {
    hasNotifPermission = await permissionsContains({ permissions: ["notifications"] });
    grantedOrigins.clear();
    for (const p of ZC.PLATFORMS) {
      if (!p.permissionOrigin || await permissionsContains({ origins: [p.permissionOrigin] })) {
        grantedOrigins.add(p.id);
      }
    }
  }

  function alertsActive() {
    return settings.contestReminders === true && hasNotifPermission;
  }

  function isContestAlerted(contest) {
    if (!alertsActive() || !contestPrefs.notifyTimings.length) return false;
    if (contestPrefs.mutedContests[contest.id]) return false;
    return !!(contestPrefs.notifyPlatforms[contest.platform] || contestPrefs.customReminders[contest.id]);
  }

  async function saveContestPrefs(nextPrefs) {
    contestPrefs = ZC.mergePrefs(nextPrefs);
    await storageSet({ [ZC.CONTESTS_PREFS_KEY]: contestPrefs });
    sendRuntimeMessage({ type: "zenith-contests-sync-alarms" });
  }

  function updateTabCounts() {
    const now = Date.now();
    const upcomingCount = (contestCache.contests || []).filter(
      (c) => c.endTimeMs > now && contestPrefs.platforms[c.platform] && grantedOrigins.has(c.platform)
    ).length;
    $("tab-count-contests").textContent = `${upcomingCount} upcoming`;
  }

  function formatContestWhen(c, now) {
    const hour12 = contestPrefs.timeFormat !== "24h";
    const dayStr = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(c.startTimeMs);
    const timeStr = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12 }).format(c.startTimeMs);
    const durStr = formatDurationSpaced(c.durationSec);
    return `${dayStr} · ${timeStr} · ${durStr}`;
  }

  function formatDurationSpaced(sec) {
    const totalMin = Math.max(1, Math.round(sec / 60));
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (d > 0) return h ? `${d} d ${h} h` : `${d} d`;
    if (h > 0) return m ? `${h} h ${m} m` : `${h} h`;
    return `${m} m`;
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

  async function toggleContestRemind(contest, checked) {
    if (checked && !alertsActive()) {
      if (!hasNotifPermission) {
        const ok = await requestPermissionNow({ type: "notifications" }, { permissions: ["notifications"] });
        if (!ok) {
          saved("Notification permission not granted");
          renderContestsAll();
          return;
        }
        hasNotifPermission = true;
      }
      await saveSettingsPatch({ contestReminders: true });
    }
    const next = {
      ...contestPrefs,
      mutedContests: { ...contestPrefs.mutedContests },
      customReminders: { ...contestPrefs.customReminders }
    };
    if (!next.notifyTimings.length) next.notifyTimings = [30];
    if (checked) {
      delete next.mutedContests[contest.id];
      if (!next.notifyPlatforms[contest.platform]) next.customReminders[contest.id] = contest;
    } else {
      if (next.notifyPlatforms[contest.platform]) next.mutedContests[contest.id] = contest.endTimeMs;
      delete next.customReminders[contest.id];
    }
    await saveContestPrefs(next);
    renderContestsAll();
    saved(checked ? `Reminder on for ${contest.name}` : `Reminder off for ${contest.name}`);
  }

  function createContestSection(icon, headingText, list, now) {
    const sec = document.createElement("section");
    const h2 = document.createElement("h2");
    const ic = document.createElement("span");
    ic.className = "ic";
    ic.textContent = icon;
    h2.append(ic, headingText);
    sec.append(h2);

    if (!list.length) {
      const empty = document.createElement("p");
      empty.className = "empty-inline muted";
      empty.textContent = contestsRefreshing ? "Loading upcoming contests…" : "No upcoming contests right now.";
      sec.append(empty);
      return sec;
    }

    for (const c of list) {
      const row = document.createElement("div");
      row.className = "contest-row";

      const info = document.createElement("div");
      info.className = "contest-info";

      const title = document.createElement("a");
      title.className = "contest-title";
      title.href = c.url;
      title.target = "_blank";
      title.rel = "noopener";
      title.textContent = c.name;

      const meta = document.createElement("div");
      meta.className = "contest-meta";
      const plat = ZC.PLATFORM_MAP[c.platform] || { name: c.platform, short: c.platform, color: "#6b7280" };
      const platBadge = document.createElement("span");
      platBadge.className = "contest-plat-badge";
      const dot = document.createElement("span");
      dot.className = "contest-plat-dot";
      dot.style.background = plat.color;
      platBadge.append(dot, plat.name);
      const isLive = c.startTimeMs <= now && c.endTimeMs > now;
      const prefix = document.createTextNode(`  ·  ${formatContestWhen(c, now)}  ·  `);
      const cd = document.createElement("span");
      cd.className = isLive ? "countdown-live" : "countdown-accent";
      cd.dataset.cdStart = String(c.startTimeMs);
      cd.dataset.cdEnd = String(c.endTimeMs);
      cd.textContent = isLive ? `LIVE · ends ${ZC.formatCountdown(c.endTimeMs, now)}` : formatShortCountdown(c.startTimeMs, now);
      meta.append(platBadge, prefix, cd);
      info.append(title, meta);
      row.append(info);

      if (!isLive && c.platform === "codeforces") {
        const numericId = c.id.replace(/^codeforces:/, "");
        const isReg = cfRegisteredIds.has(numericId);
        const reg = document.createElement("a");
        reg.href = isReg ? c.url : (c.registerUrl || c.url);
        reg.target = "_blank";
        reg.rel = "noopener";
        reg.className = isReg ? "pill-btn" : "btn-primary";
        reg.textContent = isReg ? "Registered ✓" : "Register";
        row.append(reg);
      } else if (!isLive && c.registerUrl && c.registerUrl !== c.url) {
        const reg = document.createElement("a");
        reg.href = c.registerUrl;
        reg.target = "_blank";
        reg.rel = "noopener";
        reg.className = "btn-primary";
        reg.textContent = "Register";
        row.append(reg);
      }

      const cal = document.createElement("a");
      cal.className = "pill-btn";
      cal.href = ZC.googleCalendarUrl(c);
      cal.target = "_blank";
      cal.rel = "noopener";
      cal.textContent = "+ Calendar";
      row.append(cal);

      if (!isLive) {
        const remind = document.createElement("label");
        remind.className = "contest-remind";
        const rText = document.createElement("span");
        rText.textContent = "Remind";
        const rInput = document.createElement("input");
        rInput.type = "checkbox";
        rInput.checked = isContestAlerted(c);
        rInput.addEventListener("change", () => toggleContestRemind(c, rInput.checked));
        remind.append(rText, rInput);
        row.append(remind);
      }

      sec.append(row);
    }
    return sec;
  }

  function localDayKey(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function formatDayHeading(ms, now) {
    const key = localDayKey(ms);
    if (key === localDayKey(now)) return "Today";
    if (key === localDayKey(now + 86400_000)) return "Tomorrow";
    return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(ms);
  }

  function renderContestsMain() {
    const now = Date.now();
    const all = (contestCache.contests || [])
      .filter((c) => c.endTimeMs > now && contestPrefs.platforms[c.platform] && grantedOrigins.has(c.platform))
      .sort((a, b) => a.startTimeMs - b.startTimeMs || a.durationSec - b.durationSec || a.name.localeCompare(b.name));
    const live = all.filter((c) => c.startTimeMs <= now);
    const upcoming = all.filter((c) => c.startTimeMs > now);

    const sections = [];
    if (live.length) {
      sections.push(createContestSection("🔴", "Live now", live, now));
    }

    if (!upcoming.length && !live.length) {
      sections.push(createContestSection("🏁", "Upcoming contests", [], now));
    } else {
      const byDay = new Map();
      for (const c of upcoming) {
        const key = localDayKey(c.startTimeMs);
        if (!byDay.has(key)) byDay.set(key, { label: formatDayHeading(c.startTimeMs, now), items: [] });
        byDay.get(key).items.push(c);
      }
      for (const group of byDay.values()) {
        sections.push(createContestSection("📅", group.label, group.items, now));
      }
    }

    $("contests-sections").replaceChildren(...sections);

    // Footer status
    if (contestsRefreshing) {
      $("contests-footer-status").textContent = "Refreshing contest schedules…";
    } else if (contestCache.updatedAt) {
      const mins = Math.max(0, Math.round((Date.now() - contestCache.updatedAt) / 60_000));
      const agoText = mins < 1 ? "just now" : `${mins}m ago`;
      $("contests-footer-status").textContent = `Contest times come from platform APIs and refresh every hour (updated ${agoText}).`;
    }
  }

  function renderRecentRounds() {
    const box = $("recent-rounds-list");
    const pill = $("recent-handle-pill");
    if (cfHandle) {
      pill.textContent = cfHandle;
      pill.hidden = false;
    } else {
      pill.hidden = true;
    }

    if (!cfHandle) {
      box.innerHTML = '<p class="empty-inline muted">Sign in to Codeforces in this browser to see your recent rounds.</p>';
      return;
    }
    if (recentStatus === "loading") {
      box.innerHTML = '<p class="empty-inline muted">Loading your recent rounds…</p>';
      return;
    }
    if (!recentRounds.length) {
      box.innerHTML = '<p class="empty-inline muted">No rated Codeforces rounds found yet.</p>';
      return;
    }

    const rows = recentRounds.map((r) => {
      const row = document.createElement("div");
      row.className = "recent-row";

      const info = document.createElement("div");
      info.className = "recent-info";

      const title = document.createElement("a");
      title.className = "recent-title";
      title.href = `https://codeforces.com/contest/${r.contestId}`;
      title.target = "_blank";
      title.rel = "noopener";
      title.textContent = r.contestName;

      const meta = document.createElement("div");
      meta.className = "recent-meta";
      meta.textContent = `Rank ${r.rank} · rating ${r.newRating}`;
      info.append(title, meta);

      const deltaVal = r.newRating - r.oldRating;
      const delta = document.createElement("span");
      delta.className = deltaVal >= 0 ? "delta-pos" : "delta-neg";
      delta.textContent = deltaVal >= 0 ? `+${deltaVal}` : `−${Math.abs(deltaVal)}`;

      const standings = document.createElement("a");
      standings.className = "pill-btn";
      standings.href = `https://codeforces.com/contest/${r.contestId}/standings`;
      standings.target = "_blank";
      standings.rel = "noopener";
      standings.textContent = "Standings";

      row.append(info, delta, standings);
      return row;
    });
    box.replaceChildren(...rows);
  }

  function renderContestsSide() {
    $("contests-enable-notifs").checked = alertsActive();
    $("contests-enable-sound").checked = settings.contestAlarmSound !== false;
    const banner = $("settings-alarm-banner");
    if (ringingContest) {
      $("settings-alarm-title").textContent = ringingContest.name || "Contest started";
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
    const testSoundBtn = $("contests-test-sound");
    testSoundBtn.textContent = ringingContest ? "Stop alarm" : "Test alarm";
    const timingSel = $("contests-notify-timing");
    const currentLead = contestPrefs.notifyTimings[0] ?? 30;
    timingSel.value = String(currentLead);
    $("contests-time-format").value = contestPrefs.timeFormat;

    const others = ZC.PLATFORMS.filter((p) => p.id !== "codeforces");
    const primaryIds = new Set(["codechef", "atcoder", "leetcode"]);
    const anyExtraOn = others.some((p) => !primaryIds.has(p.id) && contestPrefs.platforms[p.id] && grantedOrigins.has(p.id));
    if (anyExtraOn) showAllPlatforms = true;

    const activeCount = others.filter((p) => contestPrefs.platforms[p.id] && grantedOrigins.has(p.id)).length;
    $("other-platforms-pill").textContent = activeCount ? `${activeCount} on` : "Off";

    const visiblePlatforms = showAllPlatforms ? others : others.filter((p) => primaryIds.has(p.id));
    const moreBtn = $("toggle-more-platforms");
    moreBtn.hidden = false;
    moreBtn.textContent = showAllPlatforms ? "Fewer sites ▴" : "More sites ▾";

    const listEl = $("other-platforms-list");
    const rows = visiblePlatforms.map((p) => {
      const label = document.createElement("label");
      label.className = "plat-toggle-row";

      const span = document.createElement("span");
      const b = document.createElement("b");
      const dot = document.createElement("span");
      dot.className = "plat-dot";
      dot.style.background = p.color;
      b.append(dot, p.name);
      span.append(b);

      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = !!contestPrefs.platforms[p.id] && grantedOrigins.has(p.id);
      input.addEventListener("change", async () => {
        if (input.checked) {
          if (p.permissionOrigin && !grantedOrigins.has(p.id)) {
            const ok = await requestPermissionNow({ type: "platform", platformId: p.id }, { origins: [p.permissionOrigin] });
            if (!ok) {
              input.checked = false;
              return;
            }
            grantedOrigins.add(p.id);
          }
          await saveContestPrefs({
            ...contestPrefs,
            platforms: { ...contestPrefs.platforms, [p.id]: true },
            notifyPlatforms: { ...contestPrefs.notifyPlatforms, [p.id]: true }
          });
          renderContestsAll();
          refreshContests();
          saved(`${p.name} enabled`);
        } else {
          await saveContestPrefs({
            ...contestPrefs,
            platforms: { ...contestPrefs.platforms, [p.id]: false }
          });
          renderContestsAll();
          saved(`${p.name} disabled`);
        }
      });

      label.append(span, input);
      return label;
    });
    listEl.replaceChildren(...rows);
  }

  function renderContestsAll() {
    updateTabCounts();
    renderContestsMain();
    renderContestsSide();
    renderRecentRounds();
  }

  async function refreshContests() {
    if (contestsRefreshing) return;
    contestsRefreshing = true;
    renderContestsMain();
    try {
      const res = await sendRuntimeMessage({ type: "zenith-contests-refresh" });
      if (res?.ok && res.cache) {
        contestCache = res.cache;
      } else {
        const targetIds = ZC.PLATFORMS
          .filter((p) => contestPrefs.platforms[p.id] && grantedOrigins.has(p.id))
          .map((p) => p.id);
        contestCache = await ZC.fetchAllContests(targetIds);
        await storageSet({ [ZC.CONTESTS_CACHE_KEY]: contestCache });
        sendRuntimeMessage({ type: "zenith-contests-sync-alarms" });
      }
    } finally {
      contestsRefreshing = false;
      renderContestsAll();
    }
  }

  async function loadCodeforcesContext() {
    try {
      const stored = await storageGet([HANDLE_KEY]);
      if (stored[HANDLE_KEY]) cfHandle = stored[HANDLE_KEY];

      const res = await fetch("https://codeforces.com/contests", { credentials: "include" });
      if (res.ok) {
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        const link = doc.querySelector('#header a[href^="/profile/"], .lang-chooser a[href^="/profile/"]');
        const foundHandle = link ? decodeURIComponent(link.getAttribute("href").split("/profile/")[1] || "") : "";
        if (foundHandle && foundHandle !== cfHandle) {
          cfHandle = foundHandle;
          storageSet({ [HANDLE_KEY]: foundHandle });
        }
        const regIds = new Set();
        for (const el of doc.querySelectorAll(".contestList tr[data-contestId]")) {
          const cid = el.getAttribute("data-contestId");
          const hasRegBtn = el.querySelector(`a[href*="/contestRegistration/${cid}"]`);
          const text = el.textContent || "";
          if (cid && !hasRegBtn && /registration completed|registered/i.test(text)) {
            regIds.add(cid);
          }
        }
        cfRegisteredIds = regIds;
        if (contestsTabLoaded) renderContestsMain();
      }
    } catch { /* ignore */ }

    if (cfHandle) {
      recentStatus = "loading";
      if (contestsTabLoaded) renderRecentRounds();
      try {
        const res = await fetch(`https://codeforces.com/api/user.rating?handle=${encodeURIComponent(cfHandle)}`, { credentials: "omit" });
        const payload = await res.json();
        if (payload?.status === "OK" && Array.isArray(payload.result)) {
          recentRounds = payload.result.slice(-5).reverse();
        }
      } catch { /* ignore */ }
      recentStatus = "done";
      if (contestsTabLoaded) renderRecentRounds();
    }
  }

  async function initContestsTab() {
    if (contestsTabLoaded) {
      renderContestsAll();
      return;
    }
    contestsTabLoaded = true;
    await syncPermissions();
    renderContestsAll();
    loadCodeforcesContext();

    if (!contestCache.updatedAt || Date.now() - contestCache.updatedAt > ZC.CACHE_TTL_MS) {
      refreshContests();
    }
    if (!countdownTimer) {
      countdownTimer = setInterval(() => {
        const now = Date.now();
        for (const el of document.querySelectorAll("[data-cd-start]")) {
          const start = Number(el.dataset.cdStart);
          const end = Number(el.dataset.cdEnd);
          if (start <= now && end > now) {
            el.className = "countdown-live";
            el.textContent = `LIVE · ends ${ZC.formatCountdown(end, now)}`;
          } else {
            el.className = "countdown-accent";
            el.textContent = formatShortCountdown(start, now);
          }
        }
      }, 1000);
    }
  }

  $("contests-enable-notifs").addEventListener("change", async (e) => {
    const msgEl = $("contests-perm-msg");
    msgEl.hidden = true;
    if (e.target.checked) {
      if (!hasNotifPermission) {
        const ok = await requestPermissionNow({ type: "notifications" }, { permissions: ["notifications"] });
        if (!ok) {
          e.target.checked = false;
          msgEl.textContent = "Notification permission was not granted.";
          msgEl.hidden = false;
          return;
        }
        hasNotifPermission = true;
      }
      await saveSettingsPatch({ contestReminders: true }, "Contest reminders on");
    } else {
      await saveSettingsPatch({ contestReminders: false }, "Contest reminders off");
    }
    sendRuntimeMessage({ type: "zenith-contests-sync-alarms" });
    renderContestsAll();
  });

  $("contests-notify-timing").addEventListener("change", async (e) => {
    const mins = Number(e.target.value);
    await saveContestPrefs({ ...contestPrefs, notifyTimings: [mins] });
    renderContestsMain();
    saved(`Notify ${ZC.formatLeadLabel(mins)} before`);
  });

  $("contests-time-format").addEventListener("change", async (e) => {
    await saveContestPrefs({ ...contestPrefs, timeFormat: e.target.value });
    renderContestsMain();
    saved(`Clock: ${e.target.value}`);
  });

  $("contests-enable-sound").addEventListener("change", async (e) => {
    await saveSettingsPatch({ contestAlarmSound: e.target.checked }, e.target.checked ? "Start alarm sound on" : "Start alarm sound off");
    sendRuntimeMessage({ type: "zenith-contests-sync-alarms" });
    renderContestsSide();
  });

  $("contests-test-sound").addEventListener("click", () => {
    if (ringingContest) {
      sendRuntimeMessage({ type: "zenith-alarm-stop" });
    } else {
      sendRuntimeMessage({ type: "zenith-alarm-test" });
    }
  });

  $("settings-alarm-stop").addEventListener("click", () => {
    sendRuntimeMessage({ type: "zenith-alarm-stop" });
  });

  $("settings-alarm-open").addEventListener("click", () => {
    const url = ringingContest?.url || "https://codeforces.com/contests";
    sendRuntimeMessage({ type: "zenith-alarm-stop" });
    chrome.tabs.create({ url });
  });

  $("contests-test-notif").addEventListener("click", async () => {
    const btn = $("contests-test-notif");
    const msgEl = $("contests-perm-msg");
    msgEl.hidden = true;
    if (!hasNotifPermission) {
      msgEl.textContent = "Turn on Contest reminders first.";
      msgEl.hidden = false;
      return;
    }
    const res = await sendRuntimeMessage({ type: "zenith-contests-test-notif" });
    btn.textContent = res?.ok ? "Sent" : "Failed";
    setTimeout(() => { btn.textContent = "Test"; }, 1800);
  });

  $("toggle-more-platforms").addEventListener("click", () => {
    showAllPlatforms = !showAllPlatforms;
    renderContestsSide();
  });

  $("contests-refresh-btn").addEventListener("click", refreshContests);

  // ---- Friends tab ----
  const isDarkTheme = () => window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const DARK_BANDS = [
    [3000, "#ff5c5c"], [2400, "#ff5c5c"], [2100, "#ff9e3b"], [1900, "#c77dff"],
    [1600, "#4c8df6"], [1400, "#2ec4b6"], [1200, "#4caf50"], [-Infinity, "#9aa0a6"]
  ];
  const LIGHT_BANDS = [
    [3000, "#ff0000"], [2400, "#ff0000"], [2100, "#ff8c00"], [1900, "#aa00aa"],
    [1600, "#0000ff"], [1400, "#03a89e"], [1200, "#008000"], [-Infinity, "#808080"]
  ];
  const colorOf = (r) => {
    if (r == null) return "inherit";
    const bands = isDarkTheme() ? DARK_BANDS : LIGHT_BANDS;
    return bands.find(([from]) => r >= from)[1];
  };

  let nextCfCall = 0;
  async function cfApi(method, params) {
    const wait = Math.max(0, nextCfCall - Date.now());
    nextCfCall = Math.max(Date.now(), nextCfCall) + 2100;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const res = await fetch(`https://codeforces.com/api/${method}?${new URLSearchParams(params)}`, { credentials: "omit" });
    const body = await res.json().catch(() => null);
    if (!body) throw new Error(`Codeforces API returned ${res.status}`);
    if (body.status !== "OK") throw new Error(body.comment || "Codeforces API request failed");
    return body.result;
  }

  function agoLabel(sec) {
    const d = Math.max(0, Date.now() / 1000 - sec);
    if (d < 300) return "online now";
    if (d < 3600) return `${Math.max(1, Math.round(d / 60))}m ago`;
    if (d < 86400) {
      const h = Math.round(d / 3600);
      return h === 1 ? "1 hour ago" : `${h} hours ago`;
    }
    const days = Math.round(d / 86400);
    return days === 1 ? "yesterday" : `${days} days ago`;
  }

  function parseAgo(text) {
    const t = text.toLowerCase().replace(/\s+/g, " ").trim();
    if (/online now|just now/.test(t)) return 0;
    const m = t.match(/(\d+|an?|one)\s*(second|minute|hour|day|week|month|year)s?/);
    if (!m) return /yesterday/.test(t) ? 86400 : null;
    const n = /^\d+$/.test(m[1]) ? +m[1] : 1;
    return n * { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 }[m[2]];
  }

  async function profileSeen(handle) {
    try {
      const res = await fetch(`https://codeforces.com/profile/${encodeURIComponent(handle)}`, { credentials: "include" });
      if (!res.ok) return null;
      const doc = new DOMParser().parseFromString(await res.text(), "text/html");
      const item = [...doc.querySelectorAll("li")].find((li) => /^\s*Last visit/i.test(li.textContent) && li.textContent.length < 100);
      const ago = item ? parseAgo(item.textContent.replace(/^\s*Last visit:?/i, "")) : null;
      return ago == null ? null : Math.floor(Date.now() / 1000) - ago;
    } catch { return null; }
  }

  async function officialFriends() {
    const response = await fetch("https://codeforces.com/friends", { credentials: "include" });
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    const me = doc.querySelector('#header a[href^="/profile/"], .lang-chooser a[href^="/profile/"]')?.getAttribute("href")?.split("/profile/")[1];
    if (!me) throw new Error("Sign in to Codeforces in this browser first.");
    return [...new Set([...doc.querySelectorAll('.datatable a[href^="/profile/"]')]
      .map((a) => decodeURIComponent(a.getAttribute("href").split("/profile/")[1] || ""))
      .filter((h) => h && h.toLowerCase() !== me.toLowerCase()))];
  }

  function shortenContestName(name) {
    return String(name || "")
      .replace(/^Codeforces\s+/i, "")
      .replace(/^Educational\s+Codeforces\s+Round/i, "Edu Round")
      .replace(/\s*\([^)]*\)\s*$/, "")
      .trim();
  }

  let friendsLoadId = 0;

  async function trackedList() {
    const stored = await storageGet([EXTRA_KEY]);
    const extra = Array.isArray(stored[EXTRA_KEY]) ? stored[EXTRA_KEY] : [];
    const seen = new Map();
    for (const h of extra) {
      if (typeof h === "string" && h.trim() && !seen.has(h.toLowerCase())) {
        seen.set(h.toLowerCase(), h.trim());
      }
    }
    return [...seen.values()];
  }

  function renderFriends(people) {
    const tbody = $("friends-table").tBodies[0];
    tbody.replaceChildren();
    const sorted = [...people].sort((a, b) => (b.info.rating ?? -1) - (a.info.rating ?? -1));
    $("friends-empty").hidden = sorted.length > 0;

    // Online now bar
    const onlineBar = $("friends-online-bar");
    const onlinePills = $("friends-online-pills");
    const onlinePeople = sorted.filter((p) => {
      const seenAt = p.seen ?? p.info.lastOnlineTimeSeconds;
      return seenAt && (Date.now() / 1000 - seenAt < ONLINE_NOW_S);
    });
    onlineBar.hidden = onlinePeople.length === 0;
    onlinePills.replaceChildren(...onlinePeople.map((p) => {
      const a = document.createElement("a");
      a.className = "online-pill";
      a.href = `https://codeforces.com/profile/${encodeURIComponent(p.info.handle)}`;
      a.target = "_blank";
      a.rel = "noopener";
      a.style.color = colorOf(p.info.rating);
      const dot = document.createElement("span");
      dot.className = "online-dot";
      a.append(dot, p.info.handle);
      return a;
    }));

    for (const p of sorted) {
      const tr = document.createElement("tr");

      // Handle
      const tdHandle = document.createElement("td");
      const hLink = document.createElement("a");
      hLink.className = "friend-handle";
      hLink.href = `https://codeforces.com/profile/${encodeURIComponent(p.info.handle)}`;
      hLink.target = "_blank";
      hLink.rel = "noopener";
      hLink.textContent = p.info.handle;
      hLink.style.color = colorOf(p.info.rating);
      tdHandle.append(hLink);

      // Rating
      const tdRating = document.createElement("td");
      tdRating.className = "friend-rating";
      tdRating.textContent = p.info.rating != null ? String(p.info.rating) : "unrated";

      // Last contest
      const tdContest = document.createElement("td");
      if (p.last) {
        const a = document.createElement("a");
        a.className = `friend-contest${p.last.delta < 0 ? " friend-contest-neg" : ""}`;
        a.href = `https://codeforces.com/contest/${p.last.contestId}`;
        a.target = "_blank";
        a.rel = "noopener";
        const sign = p.last.delta >= 0 ? `+${p.last.delta}` : `−${Math.abs(p.last.delta)}`;
        a.textContent = `${shortenContestName(p.last.name)} · ${sign}`;
        tdContest.append(a);
      } else {
        const sp = document.createElement("span");
        sp.className = "muted";
        sp.textContent = p.pending ? "…" : "no contests yet";
        tdContest.append(sp);
      }

      // Solved, 7 days
      const tdSolves = document.createElement("td");
      tdSolves.textContent = p.pending ? "…" : String(p.solves.length);
      if (!p.pending && p.solves.length) {
        tdSolves.title = p.solves.slice(0, 10).map((s) => `${s.p.contestId}${s.p.index} ${s.p.name}`).join("\n");
      }

      // Last online
      const tdOnline = document.createElement("td");
      const seenAt = p.seen ?? p.info.lastOnlineTimeSeconds;
      const onlineStr = p.pending ? "…" : seenAt ? agoLabel(seenAt) : "";
      tdOnline.textContent = onlineStr;
      tdOnline.className = onlineStr === "online now" ? "friend-online-now" : "muted";

      // Remove
      const tdAct = document.createElement("td");
      tdAct.className = "col-act";
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "remove-btn";
      rm.textContent = "×";
      rm.title = `Stop tracking ${p.info.handle}`;
      rm.addEventListener("click", async () => {
        const cur = await trackedList();
        const next = cur.filter((h) => h.toLowerCase() !== p.info.handle.toLowerCase());
        await storageSet({ [EXTRA_KEY]: next });
        $("tab-count-friends").textContent = String(next.length);
        $("friends-tracked-count").textContent = String(next.length);
        loadFriends(false);
        saved(`Removed ${p.info.handle}`);
      });
      tdAct.append(rm);

      tr.append(tdHandle, tdRating, tdContest, tdSolves, tdOnline, tdAct);
      tbody.append(tr);
    }
  }

  async function loadFriends(force = false) {
    const mine = ++friendsLoadId;
    const stale = () => mine !== friendsLoadId;
    const list = await trackedList();
    if (stale()) return;

    $("tab-count-friends").textContent = String(list.length);
    $("friends-tracked-count").textContent = String(list.length);

    const status = $("friends-status");
    if (!list.length) {
      status.textContent = "";
      renderFriends([]);
      return;
    }

    const stored = await storageGet([TRACKER_CACHE_KEY]);
    const cache = force ? {} : { ...(stored[TRACKER_CACHE_KEY] || {}) };
    if (stale()) return;

    const now = Date.now();
    const people = [];
    try {
      status.textContent = "Reading profiles…";
      const infos = await cfApi("user.info", { handles: list.join(";") });
      if (stale()) return;
      const byHandle = new Map(infos.map((u) => [u.handle.toLowerCase(), u]));
      const entries = list.map((h) => byHandle.get(h.toLowerCase())).filter(Boolean);

      for (const info of entries) {
        const c = cache[info.handle.toLowerCase()];
        people.push(c && now - c.at <= TRACKER_CACHE_MS ? { info, ...c } : { info, last: null, solves: [], pending: true });
      }
      renderFriends(people);

      for (const [i, info] of entries.entries()) {
        let c = cache[info.handle.toLowerCase()];
        if (!c || now - c.at > TRACKER_CACHE_MS) {
          status.textContent = `Reading activity: ${i + 1} / ${entries.length}`;
          const [rating, subs] = await Promise.all([
            cfApi("user.rating", { handle: info.handle }).catch(() => []),
            cfApi("user.status", { handle: info.handle, from: 1, count: 100 }).catch(() => [])
          ]);
          if (stale()) return;
          const lastVisit = await profileSeen(info.handle);
          const last = rating[rating.length - 1] || null;
          const weekAgo = Date.now() / 1000 - WEEK_S;
          const solves = [];
          const seen = new Set();
          for (const s of subs) {
            if (s.verdict !== "OK" || s.creationTimeSeconds < weekAgo) continue;
            const k = `${s.problem.contestId}${s.problem.index}`;
            if (seen.has(k)) continue;
            seen.add(k);
            solves.push({ t: s.creationTimeSeconds, p: { contestId: s.problem.contestId, index: s.problem.index, name: s.problem.name } });
          }
          c = {
            at: now,
            seen: lastVisit,
            last: last && { delta: last.newRating - last.oldRating, name: last.contestName, t: last.ratingUpdateTimeSeconds, contestId: last.contestId },
            solves
          };
          cache[info.handle.toLowerCase()] = c;
          storageSet({ [TRACKER_CACHE_KEY]: cache });
        }
        people[i] = { info, ...c };
        renderFriends(people);
      }
      status.textContent = "";
    } catch (err) {
      if (!stale()) status.textContent = `Couldn't read Codeforces: ${err.message}`;
    }
    if (!stale()) renderFriends(people);
  }

  async function initFriendsTab() {
    if (friendsTabLoaded) return;
    friendsTabLoaded = true;
    loadFriends(false);
  }

  $("friends-add-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("add-handle");
    const handle = input.value.trim();
    const status = $("friends-status");
    if (!handle) return;
    status.textContent = "Checking handle…";
    try {
      const [user] = await cfApi("user.info", { handles: handle });
      const list = await trackedList();
      if (!list.some((h) => h.toLowerCase() === user.handle.toLowerCase())) {
        list.push(user.handle);
        await storageSet({ [EXTRA_KEY]: list });
      }
      input.value = "";
      status.textContent = `✓ ${user.handle} added.`;
      await loadFriends(false);
    } catch {
      status.textContent = `No Codeforces user called ${handle}.`;
    }
  });

  $("friends-refresh").addEventListener("click", () => loadFriends(true));

  $("friends-import").addEventListener("click", async () => {
    const ok = confirm("Import your Codeforces friends?\n\nIf you follow many people this list gets messy, and every problem page will take longer to check who solved it (about 2 seconds per handle the first time). You can remove handles one by one afterwards.");
    if (!ok) return;
    const status = $("friends-status");
    status.textContent = "Reading your Codeforces friends…";
    try {
      const friends = await officialFriends();
      const extra = await trackedList();
      const have = new Set(extra.map((h) => h.toLowerCase()));
      const added = friends.filter((h) => !have.has(h.toLowerCase()));
      await storageSet({ [EXTRA_KEY]: [...extra, ...added] });
      status.textContent = `Imported ${added.length} friend${added.length === 1 ? "" : "s"}.`;
      loadFriends(false);
    } catch (error) {
      status.textContent = `Couldn't read your friends: ${error.message}`;
    }
  });

  $("friends-reset").addEventListener("click", async () => {
    const have = await trackedList();
    if (!have.length) { $("friends-status").textContent = "The list is already empty."; return; }
    const ok = confirm(`Reset your friends list?\n\nThis deletes all ${have.length} handle${have.length === 1 ? "" : "s"} you track here. Friends' submissions on problem pages and the badges on the problemset use this same list, so they will be empty too.\n\nThis can't be undone.`);
    if (!ok) return;
    await storageSet({ [EXTRA_KEY]: [] });
    await storageRemove([TRACKER_CACHE_KEY, "zenith-tracked-solves"]);
    $("friends-status").textContent = "Friends list reset.";
    loadFriends(false);
  });

  // ---- Init ----
  async function boot() {
    const stored = await storageGet([KEY, ZC.CONTESTS_CACHE_KEY, ZC.CONTESTS_PREFS_KEY, EXTRA_KEY, RINGING_KEY]);
    settings = { ...DEFAULTS, ...(stored[KEY] || {}) };
    if (stored[ZC.CONTESTS_CACHE_KEY]) contestCache = stored[ZC.CONTESTS_CACHE_KEY];
    contestPrefs = ZC.mergePrefs(stored[ZC.CONTESTS_PREFS_KEY]);
    ringingContest = stored[RINGING_KEY] || null;
    await syncPermissions();

    const extra = Array.isArray(stored[EXTRA_KEY]) ? stored[EXTRA_KEY] : [];
    $("tab-count-friends").textContent = String(extra.length);
    updateTabCounts();
    renderFeatureControls();
    wireJumpLinks();

    const hash = location.hash.replace(/^#/, "").toLowerCase();
    switchTab(tabPanels[hash] ? hash : "features", { updateHash: false });
  }

  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[KEY]?.newValue) {
      settings = { ...DEFAULTS, ...changes[KEY].newValue };
      renderFeatureControls();
      if (contestsTabLoaded) renderContestsAll();
    }
    if (changes[ZC.CONTESTS_CACHE_KEY]?.newValue) {
      contestCache = changes[ZC.CONTESTS_CACHE_KEY].newValue;
      updateTabCounts();
      if (contestsTabLoaded) renderContestsMain();
    }
    if (changes[ZC.CONTESTS_PREFS_KEY]?.newValue) {
      contestPrefs = ZC.mergePrefs(changes[ZC.CONTESTS_PREFS_KEY].newValue);
      updateTabCounts();
      if (contestsTabLoaded) renderContestsAll();
    }
    if (changes[EXTRA_KEY]?.newValue) {
      const list = Array.isArray(changes[EXTRA_KEY].newValue) ? changes[EXTRA_KEY].newValue : [];
      $("tab-count-friends").textContent = String(list.length);
      if (friendsTabLoaded) loadFriends(false);
    }
    if (RINGING_KEY in changes) {
      ringingContest = changes[RINGING_KEY].newValue || null;
      if (contestsTabLoaded) renderContestsSide();
    }
  });

  boot();
})();
