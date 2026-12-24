// Zenith "Send to editor" for external platforms: GeeksforGeeks, CodeChef, and CSES.
// Parses problem name, limits, and sample tests into Competitive Companion's format and
// sends them to your local editor (cph / CP Editor) through background.js.
(() => {
  const SETTINGS_KEY = "zenith-settings";
  const HOST_ID = "zenith-ext-editor-host";
  const STYLE_ID = "zenith-ext-editor-style";

  const ensureTrailingNewline = (text) => {
    const clean = String(text || "").replace(/\r/g, "").replace(/^\n+/, "").replace(/[ \t]+\n/g, "\n");
    if (!clean) return "";
    return clean.endsWith("\n") ? clean : `${clean}\n`;
  };

  const getPreText = (node) => {
    if (!node) return "";
    const copy = node.cloneNode(true);
    copy.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    return ensureTrailingNewline(copy.textContent);
  };

  const parseTimeMs = (text, fallback = 1000) => {
    const m = /([\d.]+)\s*(?:milli)?s(?:ec(?:ond)?s?)?\b/i.exec(text || "");
    if (!m) return fallback;
    const val = parseFloat(m[1]);
    if (!Number.isFinite(val)) return fallback;
    return /millis/i.test(m[0]) ? Math.round(val) : Math.round(val * 1000);
  };

  const parseMemoryMb = (text, fallback = 256) => {
    const m = /([\d.]+)\s*(gb|gigabytes?|mb|megabytes?|kb|kilobytes?)\b/i.exec(text || "");
    if (!m) return fallback;
    const val = parseFloat(m[1]);
    if (!Number.isFinite(val)) return fallback;
    const unit = m[2].toLowerCase();
    if (unit.startsWith("g")) return Math.round(val * 1024);
    if (unit.startsWith("k")) return Math.max(1, Math.round(val / 1024));
    return Math.round(val);
  };

  const makeTaskClass = (name) => name.replace(/[^A-Za-z0-9]/g, "") || "Task";

  const makeTask = ({ name, group, url, timeLimit = 1000, memoryLimit = 256, tests = [], interactive = false }) => {
    const cleanName = (name || "Problem").trim().replace(/\s+/g, " ");
    return {
      name: cleanName,
      group,
      url,
      interactive: !!interactive,
      memoryLimit,
      timeLimit,
      tests: tests.map((t) => ({
        input: ensureTrailingNewline(t.input),
        output: ensureTrailingNewline(t.output)
      })),
      testType: "single",
      input: { type: "stdin" },
      output: { type: "stdout" },
      languages: { java: { mainClass: "Main", taskClass: makeTaskClass(cleanName) } },
      batch: { id: "", size: 1 }
    };
  };

  const detectPlatform = (hostname, pathname) => {
    const host = (hostname || "").toLowerCase();
    const path = pathname || "";
    if (/(^|\.)cses\.fi$/i.test(host) && /\/task\/\d+\/?/.test(path)) return "cses";
    if (/(^|\.)codechef\.com$/i.test(host) && (/\/problems\/[^/]+/.test(path) || /\/submit\/[^/]+/.test(path))) return "codechef";
    if (/(^|\.)geeksforgeeks\.org$/i.test(host) && /\/problems\/[^/]+/.test(path)) return "gfg";
    return null;
  };

  // ---- CSES ----
  function parseCses(doc, url) {
    const title = doc.querySelector(".title-block h1")?.textContent?.trim() || doc.title.replace(/\s*[-–|].*$/, "").trim() || "CSES Problem";
    const constraintsText = doc.querySelector(".task-constraints")?.textContent || "";
    const timeMatch = /time\s*limit\s*:\s*([^\n]+?)(?=memory\s*limit|$)/i.exec(constraintsText);
    const memMatch = /memory\s*limit\s*:\s*([^\n]+)/i.exec(constraintsText);

    const content = doc.querySelector(".md") || doc.querySelector(".content") || doc.body;
    const category = doc.querySelector(".nav.sidebar h4")?.textContent?.trim() || "";
    const tests = [];

    const nodes = [...content.querySelectorAll("p, h2, h3, h4, pre")];
    let pendingInput = null;
    let expecting = null;
    for (const node of nodes) {
      const tag = node.tagName.toLowerCase();
      if (tag === "pre") {
        const text = getPreText(node);
        if (expecting === "input") {
          pendingInput = text;
          expecting = null;
        } else if (expecting === "output" && pendingInput !== null) {
          tests.push({ input: pendingInput, output: text });
          pendingInput = null;
          expecting = null;
        }
        continue;
      }
      const label = node.textContent.trim();
      if (/^(?:sample\s+)?input\s*\d*\s*:?$/i.test(label)) expecting = "input";
      else if (/^(?:sample\s+)?output\s*\d*\s*:?$/i.test(label)) expecting = "output";
    }

    const interactive = /\binteractive\b/i.test(content.textContent.slice(0, 3000));
    return makeTask({
      name: title,
      group: category ? `CSES - ${category}` : "CSES",
      url,
      timeLimit: parseTimeMs(timeMatch ? timeMatch[1] : constraintsText, 1000),
      memoryLimit: parseMemoryMb(memMatch ? memMatch[1] : constraintsText, 512),
      tests,
      interactive
    });
  }

  // ---- CodeChef ----
  function parseCodeChef(doc, url) {
    let contest = "";
    let code = "";
    try {
      const u = new URL(url);
      const m = u.pathname.match(/^(?:\/([^/]+))?\/(?:problems|submit)\/([^/?#]+)/i);
      if (m) {
        contest = m[1] || "";
        code = m[2] || "";
      }
    } catch { /* ignore */ }

    const statement = doc.querySelector("#problem-statement") || doc.querySelector('[class*="problem-statement"]') || doc.body;
    const titleEl = statement.querySelector("h1, h2, h3[class*='title'], [class*='problem-title']") || doc.querySelector("h1");
    let rawTitle = titleEl?.textContent?.trim() || "";
    if (!rawTitle || /^problem\s*statement$/i.test(rawTitle)) {
      rawTitle = doc.title.replace(/\s*[-–|]\s*CodeChef.*$/i, "").trim() || code || "CodeChef Problem";
    }
    const name = code && !rawTitle.toLowerCase().includes(code.toLowerCase()) ? `${code} - ${rawTitle}` : rawTitle;

    const fullText = (statement.textContent || "") + "\n" + (doc.body?.textContent || "").slice(0, 4000);
    const timeMatch = /time\s*limit\s*:\s*([^\n|]+)/i.exec(fullText);
    const memMatch = /memory\s*limit\s*:\s*([^\n|]+)/i.exec(fullText);

    const tests = [];
    // Strategy 1: modern CodeChef sample pairs inside input/output containers
    const pairContainers = [...statement.querySelectorAll('[class*="input_output"], [class*="sample-test"], [class*="example"]')];
    for (const box of pairContainers) {
      const pres = [...box.querySelectorAll("pre")];
      if (pres.length >= 2) {
        for (let i = 0; i + 1 < pres.length; i += 2) {
          tests.push({ input: getPreText(pres[i]), output: getPreText(pres[i + 1]) });
        }
      }
    }

    // Strategy 2: walk headings/labels + <pre> blocks in document order
    if (!tests.length) {
      const walker = [...statement.querySelectorAll("h1, h2, h3, h4, h5, p, strong, b, div, pre")];
      let pendingInput = null;
      let expecting = null;
      const seenPre = new Set();
      for (const node of walker) {
        const tag = node.tagName.toLowerCase();
        if (tag === "pre") {
          if (seenPre.has(node)) continue;
          seenPre.add(node);
          const text = getPreText(node);
          if (expecting === "input") {
            pendingInput = text;
            expecting = null;
          } else if (expecting === "output" && pendingInput !== null) {
            tests.push({ input: pendingInput, output: text });
            pendingInput = null;
            expecting = null;
          }
          continue;
        }
        if (node.querySelector("pre")) continue;
        const label = node.textContent.trim();
        if (label.length > 40) continue;
        if (/^(?:sample\s+)?input\s*\d*\s*:?$/i.test(label)) expecting = "input";
        else if (/^(?:sample\s+)?output\s*\d*\s*:?$/i.test(label)) expecting = "output";
      }
    }

    // Strategy 3: CodeChef classic <table> with Sample Input / Sample Output columns
    if (!tests.length) {
      for (const table of statement.querySelectorAll("table")) {
        const headers = [...table.querySelectorAll("th")].map((th) => th.textContent.trim().toLowerCase());
        const inIdx = headers.findIndex((h) => h.includes("input"));
        const outIdx = headers.findIndex((h) => h.includes("output"));
        if (inIdx === -1 || outIdx === -1) continue;
        for (const row of table.querySelectorAll("tbody tr, tr")) {
          const cells = row.querySelectorAll("td");
          if (cells.length <= Math.max(inIdx, outIdx)) continue;
          const inNode = cells[inIdx].querySelector("pre") || cells[inIdx];
          const outNode = cells[outIdx].querySelector("pre") || cells[outIdx];
          tests.push({ input: getPreText(inNode), output: getPreText(outNode) });
        }
      }
    }

    const group = contest && contest.toUpperCase() !== "PRACTICE" ? `CodeChef - ${contest.toUpperCase()}` : "CodeChef";
    const interactive = /\binteractive\b/i.test(statement.textContent.slice(0, 3000));
    return makeTask({
      name,
      group,
      url,
      timeLimit: parseTimeMs(timeMatch ? timeMatch[1] : "", 1000),
      memoryLimit: parseMemoryMb(memMatch ? memMatch[1] : "", 256),
      tests,
      interactive
    });
  }

  // ---- GeeksforGeeks ----
  function parseGfgExampleBlock(rawText) {
    // Normalize missing newlines around labels (common when GFG puts an <img> between Input: and Output:).
    const text = String(rawText || "")
      .replace(/\r/g, "")
      .replace(/([^\n])\s*(Output\s*:)/gi, "$1\n$2")
      .replace(/([^\n])\s*((?:Explanation|Your Task|Constraints|Note)\s*:)/gi, "$1\n$2");
    const inMatch = /(?:^|\n)\s*Input\s*:\s*([\s\S]*?)(?=\n\s*Output\s*:|$)/i.exec(text);
    const outMatch = /(?:^|\n)\s*Output\s*:\s*([\s\S]*?)(?=\n\s*(?:Explanation|Your Task|Constraints|Note)\s*:|$)/i.exec(text);
    if (!inMatch && !outMatch) return null;
    return {
      input: ensureTrailingNewline((inMatch ? inMatch[1] : "").trim()),
      output: ensureTrailingNewline((outMatch ? outMatch[1] : "").trim())
    };
  }

  const getGfgPreText = (node) => {
    if (!node) return "";
    const copy = node.cloneNode(true);
    copy.querySelectorAll("br, img, p, div").forEach((el) => {
      if (el.tagName === "IMG" || el.tagName === "BR") el.replaceWith("\n");
      else el.prepend("\n");
    });
    return copy.textContent || "";
  };

  function parseGfg(doc, url) {
    const titleEl =
      doc.querySelector('[class*="problems_header_content__title"] h3') ||
      doc.querySelector('[class*="problems_header_content__title"] h1') ||
      doc.querySelector("h1, h3");
    const name = titleEl?.textContent?.trim() || doc.title.replace(/\s*\|\s*GeeksforGeeks.*$/i, "").replace(/\s*\|\s*Practice.*$/i, "").trim() || "GFG Problem";

    const statement =
      doc.querySelector('[class*="problems_problem_content"]') ||
      doc.querySelector('[class*="problem-statement"]') ||
      doc.querySelector("main") ||
      doc.body;

    const fullText = (statement.textContent || "") + "\n" + (doc.body?.textContent || "").slice(0, 3000);
    const timeMatch = /time\s*limit\s*:\s*([^\n|]+)/i.exec(fullText);
    const memMatch = /memory\s*limit\s*:\s*([^\n|]+)/i.exec(fullText);

    const tests = [];
    let pending = null;
    for (const pre of statement.querySelectorAll("pre")) {
      const parsed = parseGfgExampleBlock(getGfgPreText(pre));
      if (!parsed) continue;
      if (parsed.input && parsed.output) {
        tests.push(parsed);
        pending = null;
      } else if (parsed.input && !parsed.output) {
        pending = parsed;
      } else if (!parsed.input && parsed.output && pending) {
        tests.push({ input: pending.input, output: parsed.output });
        pending = null;
      }
    }

    // Fallback: separate Input / Output <pre> pairs if a page doesn't put both in one <pre>
    if (!tests.length) {
      const nodes = [...statement.querySelectorAll("p, h2, h3, h4, strong, b, pre")];
      let pendingInput = null;
      let expecting = null;
      for (const node of nodes) {
        const tag = node.tagName.toLowerCase();
        if (tag === "pre") {
          const text = getPreText(node);
          if (expecting === "input") {
            pendingInput = text;
            expecting = null;
          } else if (expecting === "output" && pendingInput !== null) {
            tests.push({ input: pendingInput, output: text });
            pendingInput = null;
            expecting = null;
          }
          continue;
        }
        const label = node.textContent.trim();
        if (/^(?:sample\s+)?input\s*\d*\s*:?$/i.test(label)) expecting = "input";
        else if (/^(?:sample\s+)?output\s*\d*\s*:?$/i.test(label)) expecting = "output";
      }
    }

    return makeTask({
      name,
      group: "GeeksforGeeks",
      url,
      timeLimit: parseTimeMs(timeMatch ? timeMatch[1] : "", 1000),
      memoryLimit: parseMemoryMb(memMatch ? memMatch[1] : "", 256),
      tests,
      interactive: false
    });
  }

  function parseByPlatform(platform, doc, url) {
    if (platform === "cses") return parseCses(doc, url);
    if (platform === "codechef") return parseCodeChef(doc, url);
    if (platform === "gfg") return parseGfg(doc, url);
    return null;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { detectPlatform, parseCses, parseCodeChef, parseGfg, parseGfgExampleBlock, parseByPlatform, parseTimeMs, parseMemoryMb };
  }

  if (typeof window === "undefined" || typeof document === "undefined") return;

  // ---- UI ----
  const injectStyles = () => {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${HOST_ID} {
        position: fixed;
        left: 18px;
        bottom: 18px;
        z-index: 2147483000;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 6px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        pointer-events: none;
      }
      #${HOST_ID} * { box-sizing: border-box; }
      #${HOST_ID} .zenith-ext-btn {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 8px 14px;
        font-size: 13px;
        font-weight: 600;
        line-height: 1.2;
        color: #1f1f1f;
        background: #ffffff;
        border: 1.5px solid #e6a800;
        border-radius: 999px;
        box-shadow: 0 3px 12px rgba(0, 0, 0, 0.16);
        cursor: pointer;
        transition: background 0.15s ease, transform 0.1s ease;
      }
      #${HOST_ID} .zenith-ext-btn:hover:not(:disabled) {
        background: #fff3cd;
        transform: translateY(-1px);
      }
      #${HOST_ID} .zenith-ext-btn:disabled {
        opacity: 0.65;
        cursor: default;
      }
      #${HOST_ID} .zenith-ext-status {
        pointer-events: auto;
        max-width: 280px;
        padding: 6px 10px;
        font-size: 12px;
        line-height: 1.3;
        border-radius: 8px;
        background: #1f2937;
        color: #f9fafb;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.22);
      }
      #${HOST_ID} .zenith-ext-status:empty { display: none; }
      #${HOST_ID} .zenith-ext-status.zenith-ok { background: #14532d; color: #dcfce7; }
      #${HOST_ID} .zenith-ext-status.zenith-warn { background: #7c2d12; color: #ffedd5; }
    `;
    (document.head || document.documentElement).appendChild(style);
  };

  let enabled = true;
  let lastUrl = location.href;
  let statusTimer = null;

  const isEnabled = () => new Promise((resolve) => {
    try {
      const defaults = globalThis.ZenithSettingsDefaults || { sendToEditor: true };
      chrome.storage.local.get([SETTINGS_KEY], (data) => {
        const saved = data?.[SETTINGS_KEY] || {};
        resolve(saved.sendToEditor !== undefined ? !!saved.sendToEditor : !!defaults.sendToEditor);
      });
    } catch {
      resolve(true);
    }
  });

  const bridgeGetCode = (timeoutMs = 700) => new Promise((resolve) => {
    const requestId = `zenith-import-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(res);
    };
    const onMessage = (event) => {
      if (event.source !== window) return;
      const msg = event.data;
      if (msg?.source === "zenith-cph-bridge" && msg.requestId === requestId) {
        finish(msg);
      }
    };
    const timer = setTimeout(() => finish({ ok: false, code: "" }), timeoutMs);
    window.addEventListener("message", onMessage);
    window.postMessage({ source: "zenith-cph-submit", type: "get-code", requestId }, "*");
  });

  const collectTasks = async () => {
    const platform = detectPlatform(location.hostname, location.pathname);
    if (!platform) return [];
    const task = parseByPlatform(platform, document, location.href);
    if (!task) return [];
    if (platform === "gfg") {
      const res = await bridgeGetCode(800);
      if (res?.ok && typeof res.code === "string" && res.code.trim()) {
        task.codeTemplate = res.code;
      }
    }
    const id = (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    task.batch = { id, size: 1 };
    return [task];
  };

  const showStatus = (el, text, kind) => {
    el.textContent = text;
    el.className = `zenith-ext-status ${kind || ""}`;
    clearTimeout(statusTimer);
    if (text) {
      statusTimer = setTimeout(() => {
        el.textContent = "";
        el.className = "zenith-ext-status";
      }, 4500);
    }
  };

  const removeWidget = () => {
    document.getElementById(HOST_ID)?.remove();
  };

  const mountWidget = () => {
    const platform = detectPlatform(location.hostname, location.pathname);
    if (!enabled || !platform) {
      removeWidget();
      return;
    }
    if (document.getElementById(HOST_ID)) return;
    injectStyles();

    const host = document.createElement("div");
    host.id = HOST_ID;

    const status = document.createElement("div");
    status.className = "zenith-ext-status";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "zenith-ext-btn";
    btn.textContent = "Send to editor";
    btn.title = "Send sample tests to your editor (Competitive Companion format)";

    btn.addEventListener("click", async () => {
      const tasks = await collectTasks();
      if (!tasks.length) {
        showStatus(status, "Could not parse problem on this page.", "zenith-warn");
        return;
      }
      const sampleCount = tasks[0].tests.length;
      btn.disabled = true;
      btn.textContent = "Sending…";
      const done = (result) => {
        btn.disabled = false;
        btn.textContent = "Send to editor";
        const ok = result?.ports?.length;
        if (ok) {
          showStatus(
            status,
            `Sent${sampleCount ? ` (${sampleCount} sample${sampleCount === 1 ? "" : "s"})` : " (0 samples)"} to port ${result.ports.join(", ")}`,
            "zenith-ok"
          );
        } else {
          showStatus(status, "No editor is listening. Start your editor's Competitive Companion receiver, then try again.", "zenith-warn");
        }
      };
      try {
        chrome.runtime.sendMessage({ type: "zenith-send-to-editor", tasks }, done);
      } catch {
        done({ ports: [] });
      }
    });

    host.append(status, btn);
    document.body.appendChild(host);
  };

  try {
    chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
      if (msg?.type !== "zenith-popup-send-cph") return false;
      collectTasks().then((tasks) => {
        if (!tasks.length) {
          reply({ ports: [] });
          return;
        }
        chrome.runtime.sendMessage({ type: "zenith-send-to-editor", tasks }, (res) => reply(res || { ports: [] }));
      }, () => reply({ ports: [] }));
      return true;
    });
    chrome.storage.onChanged.addListener((changes) => {
      if (!changes[SETTINGS_KEY]) return;
      const saved = changes[SETTINGS_KEY].newValue || {};
      const defaults = globalThis.ZenithSettingsDefaults || { sendToEditor: true };
      enabled = saved.sendToEditor !== undefined ? !!saved.sendToEditor : !!defaults.sendToEditor;
      mountWidget();
    });
  } catch { /* ignore */ }

  isEnabled().then((value) => {
    enabled = value;
    mountWidget();
  });

  // Handle SPA route changes on CodeChef / GeeksforGeeks
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      mountWidget();
    } else if (enabled && detectPlatform(location.hostname, location.pathname) && !document.getElementById(HOST_ID) && document.body) {
      mountWidget();
    }
  }, 1000);
})();
