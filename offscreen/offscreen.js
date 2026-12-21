// Offscreen document for Chrome MV3:
//  1. Polls CPH's local server (http://localhost:27121/getSubmit) when "Submit from editor" is enabled.
//  2. Loops Dexter.mp3 when a contest starts until the user stops the alarm.
const CPH_SUBMIT_ENDPOINT = "http://localhost:27121/getSubmit";
const POLL_MS = 3000;

let pollTimer = null;
let inFlight = false;
let alarmAudio = null;

async function poll() {
  if (inFlight) return;
  inFlight = true;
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
    if (!data || data.empty) return;
    chrome.runtime.sendMessage({ type: "zenith-cph-submit", payload: data });
  } catch {
    // CPH is not running or timed out; ignore quietly.
  } finally {
    clearTimeout(timer);
    inFlight = false;
  }
}

function setCphPolling(enabled) {
  if (enabled && !pollTimer) {
    poll();
    pollTimer = setInterval(poll, POLL_MS);
  } else if (!enabled && pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function setAlarmPlaying(playing) {
  if (playing) {
    if (!alarmAudio) {
      alarmAudio = new Audio(chrome.runtime.getURL("Dexter.mp3"));
      alarmAudio.loop = true;
      alarmAudio.volume = 1.0;
    }
    if (alarmAudio.paused) {
      alarmAudio.currentTime = 0;
      alarmAudio.play().catch(() => {});
    }
  } else if (alarmAudio) {
    alarmAudio.pause();
    alarmAudio.currentTime = 0;
  }
}

function applyState(state) {
  if (!state) return;
  if (typeof state.cphEnabled === "boolean") setCphPolling(state.cphEnabled);
  if ("ringing" in state) setAlarmPlaying(!!state.ringing);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "zenith-offscreen-state") {
    applyState(msg);
  }
});

// Pull current state on startup so fresh offscreen creation never races the first message.
chrome.runtime.sendMessage({ type: "zenith-offscreen-ready" }, (res) => {
  if (chrome.runtime.lastError) return;
  applyState(res);
});
