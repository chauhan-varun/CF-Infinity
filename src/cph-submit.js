// CPH Submit content script: runs on Codeforces, CSES, CodeChef, and GeeksforGeeks submit pages.
// Retrieves any pending submission triggered from a local editor (CPH / cph-zed) via background.js,
// fills problem/language/code, and submits (or falls back with a clear notice if manual action is needed).
(() => {
  const CF_LANG_MAP = {
    "89": "cpp",
    "91": "cpp",
    "54": "cpp",
    "73": "cpp",
    "50": "cpp",
    "42": "cpp",
    "31": "python",
    "70": "python",
    "7": "python",
    "75": "rust",
    "49": "rust",
    "87": "java",
    "60": "java",
    "36": "java",
    "43": "c"
  };

  const LANG_EXT = {
    cpp: "cpp",
    c: "c",
    python: "py",
    rust: "rs",
    java: "java"
  };

  const LANG_MATCHERS = {
    cpp: [/c\+\+\s*20/i, /c\+\+\s*17/i, /c\+\+\s*23/i, /g\+\+/i, /(?:^|[\s(])c\+\+(?:$|[\s),])/i, /\bcpp\b/i],
    c: [/\bc\s*\(gcc/i, /\bgcc\b/i, /^\s*c\s*$/i, /\bc11\b|\bc99\b|\bc17\b/i],
    python: [/python\s*3/i, /pypy\s*3/i, /\bpython\b/i, /\bpypy\b/i],
    rust: [/\brust\b/i],
    java: [/\bjava\s*21/i, /\bjava\s*17/i, /\bjava\b/i]
  };

  const inferLanguage = (submit) => {
    const raw = String(submit?.language || "").trim().toLowerCase();
    if (raw === "py" || raw === "python3") return "python";
    if (raw === "c++" || raw === "cc" || raw === "cxx") return "cpp";
    if (raw === "rs") return "rust";
    if (raw && LANG_MATCHERS[raw]) return raw;
    return CF_LANG_MAP[String(submit?.languageId ?? "")] || "";
  };

  const detectPagePlatform = () => {
    const host = (typeof location !== "undefined" ? location.hostname : "").toLowerCase();
    if (/(^|\.)codeforces\.com$/i.test(host)) return "codeforces";
    if (/(^|\.)cses\.fi$/i.test(host)) return "cses";
    if (/(^|\.)codechef\.com$/i.test(host)) return "codechef";
    if (/(^|\.)geeksforgeeks\.org$/i.test(host)) return "gfg";
    return null;
  };

  const showNotice = (anchor, text, isFloating = false) => {
    if (!text) return;
    const box = document.createElement("div");
    box.id = "zenith-cph-submit-notice";
    if (isFloating || !anchor?.parentNode) {
      box.style.cssText =
        "position:fixed;top:14px;right:14px;z-index:2147483600;max-width:360px;padding:10px 14px;" +
        "border:1px solid #d97706;border-radius:8px;background:#fffbeb;color:#92400e;font-size:13px;" +
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,0.16);";
      box.textContent = text;
      (document.body || document.documentElement)?.appendChild(box);
      return;
    }
    box.style.cssText =
      "margin:8px 0;padding:8px 12px;border:1px solid #d97706;border-radius:4px;" +
      "background:#fffbeb;color:#92400e;font-size:13px;";
    box.textContent = text;
    anchor.parentNode.insertBefore(box, anchor);
  };

  const matchSelectOption = (selectEl, langKey) => {
    if (!selectEl || !langKey) return null;
    const patterns = LANG_MATCHERS[langKey] || [];
    const options = [...selectEl.options];
    for (const re of patterns) {
      const opt = options.find((o) => re.test((o.textContent || "").trim()) || re.test((o.value || "").trim()));
      if (opt) return opt;
    }
    return null;
  };

  const bridgeRequest = (type, extra = {}, timeoutMs = 1200) => new Promise((resolve) => {
    const requestId = `zenith-${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
    const timer = setTimeout(() => finish({ ok: false, timeout: true }), timeoutMs);
    window.addEventListener("message", onMessage);
    window.postMessage({ source: "zenith-cph-submit", type, requestId, ...extra }, "*");
  });

  const waitForEditor = async (maxWaitMs = 15000) => {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const res = await bridgeRequest("ping-editor", {}, 600);
      if (res?.ok) return true;
      await new Promise((r) => setTimeout(r, 350));
    }
    return false;
  };

  const findSubmitButton = (re = /^submit(\s+code|\s+solution)?$/i) => {
    const buttons = [...document.querySelectorAll('button, input[type="submit"], [role="button"]')];
    const visible = buttons.filter((el) => {
      if (el.disabled) return false;
      if (el.offsetParent === null && getComputedStyle(el).position !== "fixed") return false;
      return true;
    });
    const exact = visible.find((el) => {
      const label = (el.tagName === "INPUT" ? el.value : el.textContent || "").trim().replace(/\s+/g, " ");
      return !!label && re.test(label);
    });
    if (exact) return exact;
    return visible.find((el) => {
      const label = (el.tagName === "INPUT" ? el.value : el.textContent || "").trim().replace(/\s+/g, " ");
      return label && /\bsubmit\b/i.test(label) && !/\b(compile|run|reset|clear)\b/i.test(label) && label.length <= 24;
    }) || null;
  };

  // Strips local C++/Python test harnesses (#include, using namespace std, int main() / if __name__)
  // when a GFG solution contains `class Solution`, leaving helpers + `class Solution` intact.
  const stripForGfgSubmit = (code, langKey) => {
    const text = String(code || "").replace(/\r\n/g, "\n");
    if (!/\bclass\s+Solution\b/.test(text)) return text;

    if (langKey === "python") {
      const m = text.match(/^\s*if\s+__name__\s*==\s*['"]__main__['"]\s*:/m);
      return (m ? text.slice(0, m.index) : text).trim();
    }

    // Remove top-level local header/main wrapper while preserving helper functions/structs and class Solution.
    let out = text;
    // Strip leading metadata comments, #include lines, and `using namespace std;`
    out = out
      .replace(/^\s*\/\/\s*(?:Problem|Group|URL|Time|Memory):.*\n?/gm, "")
      .replace(/^\s*#include\s*[<"][^>"]+[>"]\s*\n?/gm, "")
      .replace(/^\s*using\s+namespace\s+std\s*;\s*\n?/gm, "");

    // Strip `int main(...) { ... }` (or `int32_t main(...) { ... }`) using brace matching.
    const mainMatch = /(?:^|\n)\s*(?:int32_t|int)\s+main\s*\([^)]*\)\s*\{/.exec(out);
    if (mainMatch) {
      const openIdx = out.indexOf("{", mainMatch.index);
      if (openIdx !== -1) {
        let depth = 0;
        let endIdx = -1;
        for (let i = openIdx; i < out.length; i++) {
          if (out[i] === "{") depth++;
          else if (out[i] === "}") {
            depth--;
            if (depth === 0) {
              endIdx = i + 1;
              break;
            }
          }
        }
        if (endIdx !== -1) {
          out = out.slice(0, mainMatch.index) + "\n" + out.slice(endIdx);
        }
      }
    }

    return out.trim() + "\n";
  };

  const copyFallback = async (code) => {
    try {
      await navigator.clipboard?.writeText?.(code);
      return true;
    } catch {
      return false;
    }
  };

  // ---- Codeforces ----
  const applyCodeforcesSubmit = (submit) => {
    const form = document.querySelector("form.submit-form") || document.querySelector('form[action*="submit"]');
    const languageEl = document.querySelector('select[name="programTypeId"]');
    const sourceCodeEl = document.getElementById("sourceCodeTextarea") || document.querySelector('textarea[name="source"]');
    const submitBtn = form?.querySelector(".submit") || document.querySelector(".submit");
    if (!languageEl || !sourceCodeEl || !submitBtn) return;

    // If Codeforces' Ace editor is active, switch to the plain textarea so Codeforces' submit
    // handler does not overwrite sourceCodeTextarea with an empty Ace buffer.
    const toggleEditor = document.getElementById("toggleEditorCheckbox");
    if (toggleEditor && !toggleEditor.checked && document.getElementById("editor")) {
      toggleEditor.click();
    }

    sourceCodeEl.value = submit.sourceCode;
    sourceCodeEl.dispatchEvent(new Event("input", { bubbles: true }));
    sourceCodeEl.dispatchEvent(new Event("change", { bubbles: true }));

    const wantedLang = String(submit.languageId ?? "");
    const langOption = [...languageEl.options].find((o) => o.value === wantedLang);
    let langOk = false;
    if (langOption) {
      languageEl.value = langOption.value;
      languageEl.dispatchEvent(new Event("change", { bubbles: true }));
      langOk = true;
    }

    let problemOk = !submit.unresolved;
    if (submit.unresolved) {
      // Unresolved problem URL: never guess submittedProblemCode or auto-submit.
    } else if (submit.submitByIndex) {
      const problemIndexEl = document.querySelector('select[name="submittedProblemIndex"]');
      if (problemIndexEl) {
        const wantedIdx = String(submit.problemIndex || "").trim();
        const opt = wantedIdx
          ? [...problemIndexEl.options].find((o) => o.value === wantedIdx) ||
            [...problemIndexEl.options].find((o) => o.value.toLowerCase() === wantedIdx.toLowerCase())
          : null;
        if (opt) {
          problemIndexEl.value = opt.value;
          problemIndexEl.dispatchEvent(new Event("change", { bubbles: true }));
        } else {
          problemOk = false;
        }
      }
    } else {
      const problemCodeEl = document.querySelector('input[name="submittedProblemCode"]');
      if (problemCodeEl && !problemCodeEl.value.trim()) {
        if (submit.problemName) {
          problemCodeEl.value = submit.problemName;
          problemCodeEl.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          problemOk = false;
        }
      }
    }

    if (!langOk) {
      showNotice(form, `CF Infinity: Compiler ID ${wantedLang} is not available here. Choose a language and click Submit.`);
      languageEl.focus();
      return;
    }
    if (!problemOk) {
      showNotice(form, "CF Infinity: Could not match the problem automatically. Choose the problem and click Submit.");
      return;
    }

    submitBtn.disabled = false;
    submitBtn.click();
  };

  // ---- CSES ----
  const CSES_OPTION_MATCHERS = {
    cpp: [/g\+\+20/i, /c\+\+20/i, /g\+\+17/i, /c\+\+17/i, /g\+\+11/i, /c\+\+11/i, /c\+\+/i],
    python: [/cpython\s*3/i, /python\s*3/i, /pypy\s*3/i],
    java: [/java/i],
    rust: [/rust/i],
    c: [/gcc/i, /\bc\b/i]
  };

  const applyCsesSubmit = async (submit) => {
    const form =
      document.querySelector('form[action*="/submit/"]') ||
      document.querySelector('form[enctype="multipart/form-data"]') ||
      document.querySelector("form");
    const fileInput = form?.querySelector('input[type="file"][name="file"]') || document.querySelector('input[type="file"]');
    const langSelect = form?.querySelector('select[name="lang"]') || document.querySelector('select[name="lang"]');
    const submitBtn = form?.querySelector('input[type="submit"], button[type="submit"]');
    if (!form || !fileInput || !submitBtn) {
      showNotice(null, "CF Infinity: Could not find CSES submit form. Are you logged in?", true);
      return;
    }

    const langKey = inferLanguage(submit);
    const ext = LANG_EXT[langKey] || "txt";
    const fileName = `solution.${ext}`;

    // 1. Attach file first (CSES may auto-select Language from file extension).
    const dt = new DataTransfer();
    dt.items.add(new File([submit.sourceCode], fileName, { type: "text/plain" }));
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("input", { bubbles: true }));
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));

    // 2. Select Language explicitly so we don't depend solely on auto-detection.
    let langOk = true;
    if (langSelect && langKey) {
      const opt = matchSelectOption(langSelect, langKey);
      if (opt) {
        langSelect.value = opt.value;
        langSelect.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        langOk = false;
      }
    }

    // 3. Give CSES a moment to reveal the optional compiler/standard dropdown (e.g. C++17/C++20, CPython3/PyPy3).
    await new Promise((r) => setTimeout(r, 150));
    const optionSelect = form.querySelector('select[name="option"]') || document.querySelector('select[name="option"]');
    if (optionSelect && optionSelect.offsetParent !== null && langKey) {
      const patterns = CSES_OPTION_MATCHERS[langKey] || [];
      const options = [...optionSelect.options];
      for (const re of patterns) {
        const match = options.find((o) => re.test(`${o.textContent} ${o.value}`));
        if (match) {
          optionSelect.value = match.value;
          optionSelect.dispatchEvent(new Event("change", { bubbles: true }));
          break;
        }
      }
    }

    if (!langOk) {
      showNotice(form, `CF Infinity: Attached ${fileName}, but could not match language "${langKey}". Choose a language and click Submit.`);
      langSelect?.focus();
      return;
    }

    submitBtn.disabled = false;
    submitBtn.click();
  };

  const matchesLangLabel = (text, langKey) => {
    const clean = String(text || "").trim();
    if (!clean || clean.length > 40 || !langKey) return false;
    const patterns = LANG_MATCHERS[langKey] || [];
    return patterns.some((re) => re.test(clean));
  };

  // Detects custom React/Semantic-UI language dropdowns (e.g. CodeChef "C++", GFG "C++ (17)", "Java (21)", "Python3")
  // that already display the matching language.
  const isCustomLangAlreadySelected = (langKey) => {
    if (!langKey) return true;
    const candidates = document.querySelectorAll(
      'button, [role="button"], [role="combobox"], [aria-haspopup], [class*="select"], [class*="dropdown"], [class*="lang"], [class*="picker"], [class*="active"], [class*="text"]'
    );
    for (const el of candidates) {
      if (el.offsetParent === null && getComputedStyle(el).position !== "fixed") continue;
      if (el.children.length > 4) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 32) continue;
      if (matchesLangLabel(text, langKey)) return true;
    }
    return false;
  };

  const normalizeCodeForCheck = (s) => String(s || "").replace(/\r\n/g, "\n").trim();

  // ---- CodeChef & GeeksforGeeks (SPA editors) ----
  const applySpaEditorSubmit = async (submit, platformLabel) => {
    const ready = await waitForEditor(15000);
    if (!ready) {
      const copied = await copyFallback(submit.sourceCode);
      showNotice(
        null,
        `CF Infinity: ${platformLabel} editor did not load in time.${copied ? " Code copied to clipboard." : ""}`,
        true
      );
      return;
    }

    const langKey = inferLanguage(submit);
    const codeToSubmit = platformLabel === "GeeksforGeeks"
      ? stripForGfgSubmit(submit.sourceCode, langKey)
      : submit.sourceCode;
    let langMatched = !langKey;
    const selects = [...document.querySelectorAll("select")];
    for (const sel of selects) {
      const opt = matchSelectOption(sel, langKey);
      if (opt) {
        sel.value = opt.value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        langMatched = true;
        break;
      }
    }

    // If no native <select> matched, check custom dropdown triggers (e.g. CodeChef shows "C++").
    if (!langMatched && isCustomLangAlreadySelected(langKey)) {
      langMatched = true;
    }

    // Give React/editor a brief beat so async template hydration finishes before we inject code.
    await new Promise((r) => setTimeout(r, langMatched && selects.length ? 350 : 600));

    let setRes = await bridgeRequest("set-code", { code: codeToSubmit }, 2000);
    if (!setRes?.ok) {
      const copied = await copyFallback(codeToSubmit);
      showNotice(
        null,
        `CF Infinity: Could not fill the ${platformLabel} editor automatically.${copied ? " Code copied to clipboard — paste and click Submit." : ""}`,
        true
      );
      return;
    }

    // Verify the SPA did not overwrite our injected code with its default template after hydration.
    const want = normalizeCodeForCheck(codeToSubmit);
    for (let attempt = 0; attempt < 3; attempt++) {
      await new Promise((r) => setTimeout(r, 450));
      const check = await bridgeRequest("get-code", {}, 1000);
      if (check?.ok && normalizeCodeForCheck(check.code) === want) break;
      setRes = await bridgeRequest("set-code", { code: codeToSubmit }, 2000);
    }

    // Re-check custom language indicator after hydration too.
    if (!langMatched && isCustomLangAlreadySelected(langKey)) {
      langMatched = true;
    }

    if (!langMatched) {
      showNotice(
        null,
        `CF Infinity: Filled ${platformLabel} editor (${setRes.editor}). Verify the language (${langKey}) and click Submit.`,
        true
      );
      return;
    }

    // Wait briefly for React state to sync editor value and Submit button to become ready.
    let submitBtn = null;
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 250));
      submitBtn = findSubmitButton(/^submit(\s+code|\s+solution)?$/i);
      if (submitBtn) break;
    }
    if (!submitBtn) {
      showNotice(
        null,
        `CF Infinity: Filled ${platformLabel} editor (${setRes.editor}). Click Submit when ready.`,
        true
      );
      return;
    }
    submitBtn.click();
  };

  const applySubmit = (submit) => {
    if (!submit || typeof submit.sourceCode !== "string") return;
    const platform = submit.platform || detectPagePlatform();
    if (platform === "codeforces") return applyCodeforcesSubmit(submit);
    if (platform === "cses") return applyCsesSubmit(submit);
    if (platform === "codechef") return applySpaEditorSubmit(submit, "CodeChef");
    if (platform === "gfg") return applySpaEditorSubmit(submit, "GeeksforGeeks");
  };

  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      chrome.runtime.sendMessage({ type: "zenith-cph-take-submit" }, (response) => {
        if (chrome.runtime.lastError) return;
        if (response?.submit) applySubmit(response.submit);
      });
    } catch { /* ignore */ }
  }

  if (typeof module !== "undefined") {
    module.exports = { applySubmit, applyCodeforcesSubmit, applyCsesSubmit, inferLanguage, matchSelectOption, stripForGfgSubmit };
  }
})();
