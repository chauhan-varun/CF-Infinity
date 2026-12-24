// MAIN-world bridge for CF Infinity CPH Submit on CodeChef and GeeksforGeeks.
// Lets the isolated content script (src/cph-submit.js) populate Monaco, Ace, or CodeMirror editors.
(() => {
  if (globalThis.__zenithCphBridgeInstalled) return;
  globalThis.__zenithCphBridgeInstalled = true;

  const findVisibleAce = () => {
    const editors = [...document.querySelectorAll(".ace_editor")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 80 && r.height > 80 && el.offsetParent !== null;
    });
    if (!editors.length) return document.querySelector(".ace_editor");
    editors.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    return editors[0];
  };

  const getEditorCode = () => {
    try {
      const models = globalThis.monaco?.editor?.getModels?.();
      if (Array.isArray(models) && models.length && typeof models[0].getValue === "function") {
        const code = models[0].getValue();
        if (code) return { ok: true, editor: "monaco", code };
      }
    } catch { /* try next */ }
    try {
      const aceEl = findVisibleAce();
      if (aceEl && typeof globalThis.ace?.edit === "function") {
        const ed = globalThis.ace.edit(aceEl);
        if (ed && typeof ed.getValue === "function") {
          return { ok: true, editor: "ace", code: ed.getValue() };
        }
      }
    } catch { /* try next */ }
    try {
      const aceEl = findVisibleAce();
      if (aceEl) {
        const lines = [...aceEl.querySelectorAll(".ace_line")].map((l) => l.textContent || "");
        if (lines.length) {
          return { ok: true, editor: "ace-dom", code: lines.join("\n") };
        }
      }
    } catch { /* try next */ }
    try {
      const cmEl = document.querySelector(".CodeMirror");
      if (cmEl?.CodeMirror && typeof cmEl.CodeMirror.getValue === "function") {
        return { ok: true, editor: "codemirror5", code: cmEl.CodeMirror.getValue() };
      }
    } catch { /* try next */ }
    try {
      const cm6Content = document.querySelector(".cm-editor .cm-content");
      const view = cm6Content?.cmView?.view || document.querySelector(".cm-editor")?.cmView?.view;
      if (view?.state?.doc) {
        return { ok: true, editor: "codemirror6", code: view.state.doc.toString() };
      }
    } catch { /* try next */ }
    return { ok: false, editor: null, code: "" };
  };

  const setEditorCode = (code) => {
    // 1. Monaco Editor (modern CodeChef IDE)
    try {
      const models = globalThis.monaco?.editor?.getModels?.();
      if (Array.isArray(models) && models.length) {
        const model = models[0];
        if (typeof model.setValue === "function") {
          model.setValue(code);
          return { ok: true, editor: "monaco" };
        }
      }
    } catch { /* try next */ }

    // 2. Ace Editor (CodeChef / GeeksforGeeks)
    try {
      const aceEl = findVisibleAce();
      if (aceEl && typeof globalThis.ace?.edit === "function") {
        const ed = globalThis.ace.edit(aceEl);
        if (ed && typeof ed.setValue === "function") {
          ed.setValue(code, -1);
          ed.clearSelection?.();
          ed.session?.getUndoManager?.()?.markClean?.();
          const ta = aceEl.querySelector("textarea.ace_text-input");
          if (ta) {
            ta.dispatchEvent(new Event("input", { bubbles: true }));
            ta.dispatchEvent(new Event("change", { bubbles: true }));
          }
          return { ok: true, editor: "ace" };
        }
      }
    } catch { /* try next */ }

    // 3. CodeMirror 5
    try {
      const cmEl = document.querySelector(".CodeMirror");
      if (cmEl?.CodeMirror && typeof cmEl.CodeMirror.setValue === "function") {
        cmEl.CodeMirror.setValue(code);
        cmEl.CodeMirror.save?.();
        return { ok: true, editor: "codemirror5" };
      }
    } catch { /* try next */ }

    // 4. CodeMirror 6
    try {
      const cm6Content = document.querySelector(".cm-editor .cm-content");
      const view = cm6Content?.cmView?.view || document.querySelector(".cm-editor")?.cmView?.view;
      if (view?.state?.doc && typeof view.dispatch === "function") {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: code }
        });
        return { ok: true, editor: "codemirror6" };
      }
    } catch { /* try next */ }

    // 5. Plain textarea fallback (ignore hidden Ace/CodeMirror textareas)
    try {
      const textareas = [...document.querySelectorAll("textarea")].filter(
        (ta) => !ta.classList.contains("ace_text-input") && !ta.classList.contains("inputarea") && ta.offsetParent !== null
      );
      const ta = textareas[0];
      if (ta) {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        if (setter) setter.call(ta, code);
        else ta.value = code;
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        ta.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, editor: "textarea" };
      }
    } catch { /* ignore */ }

    return { ok: false, editor: null };
  };

  const hasEditor = () => !!(
    globalThis.monaco?.editor?.getModels?.()?.length ||
    document.querySelector(".monaco-editor, .ace_editor, .CodeMirror, .cm-editor") ||
    [...document.querySelectorAll("textarea")].some(
      (ta) => !ta.classList.contains("ace_text-input") && !ta.classList.contains("inputarea") && ta.offsetParent !== null
    )
  );

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== "zenith-cph-submit") return;

    if (msg.type === "ping-editor") {
      window.postMessage(
        { source: "zenith-cph-bridge", requestId: msg.requestId, ok: hasEditor() },
        "*"
      );
      return;
    }

    if (msg.type === "get-code") {
      const res = getEditorCode();
      window.postMessage(
        { source: "zenith-cph-bridge", requestId: msg.requestId, ok: res.ok, editor: res.editor, code: res.code },
        "*"
      );
      return;
    }

    if (msg.type === "set-code" && typeof msg.code === "string") {
      const res = setEditorCode(msg.code);
      window.postMessage(
        { source: "zenith-cph-bridge", requestId: msg.requestId, ok: res.ok, editor: res.editor },
        "*"
      );
    }
  });
})();
