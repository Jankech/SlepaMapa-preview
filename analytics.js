(() => {
  const api = window.SlepaMapaApi;
  if (!api?.isConfigured()) return;
  const $ = id => document.getElementById(id);
  let session = null;
  let sending = false;
  const n = id => Number($(id)?.textContent || 0);
  const post = (path, data) => api.post(path, data, { keepalive: true }).catch(() => {});

  function begin() {
    const select = $("exerciseSelect");
    if (!select?.value || session) return;
    const exercise = window.__slepaExerciseContext?.() || {};
    session = {
      id: crypto.randomUUID(),
      exerciseId: select.value,
      title: exercise.title || select.options[select.selectedIndex]?.textContent || select.value,
      mode: $("modeSelect")?.value || "find",
      startedAt: new Date().toISOString()
    };
    post("/session", {
      session_id: session.id,
      exercise_id: session.exerciseId,
      exercise_title: session.title,
      mode: session.mode,
      started_at: session.startedAt,
      updated_at: session.startedAt,
      status: "in_progress",
      answered: 0, attempts: 0, correct: 0, errors: 0, duration_seconds: 0
    });
  }

  function close(status = "abandoned") {
    if (!session || sending) return;
    sending = true;
    const endedAt = new Date().toISOString();
    post("/session", {
      session_id: session.id,
      exercise_id: session.exerciseId,
      exercise_title: session.title,
      mode: session.mode,
      started_at: session.startedAt,
      updated_at: endedAt,
      status,
      answered: n("attempts"),
      attempts: n("attempts"),
      correct: n("score"),
      errors: n("errors"),
      duration_seconds: Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(session.startedAt)) / 1000))
    });
    session = null;
    sending = false;
  }

  const panel = $("exercisePanel");
  if (panel) new MutationObserver(() => {
    if (!panel.hidden) begin();
  }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });

  const feedback = $("feedback");
  if (feedback) new MutationObserver(() => {
    if (/Výborně! Všechny položky/.test(feedback.textContent || "")) close("completed");
  }).observe(feedback, { childList: true, characterData: true, subtree: true });

  const completedCount = $("completedCount");
  if (completedCount) new MutationObserver(() => {
    const match = (completedCount.textContent || "").match(/(\d+)\s*\/\s*(\d+)/);
    if (match && Number(match[1]) > 0 && match[1] === match[2]) close("completed");
  }).observe(completedCount, { childList: true, characterData: true, subtree: true });

  $("reset")?.addEventListener("click", () => { if (!session) setTimeout(begin, 0); });
  $("modeSelect")?.addEventListener("change", () => { if (!session) setTimeout(begin, 0); });
  $("backToSetup")?.addEventListener("click", () => close("abandoned"));
  window.addEventListener("pagehide", () => close("abandoned"));
  window.addEventListener("beforeunload", () => close("abandoned"));

  function sendReport(path, text) {
    const exercise = window.__slepaExerciseContext?.() || {};
    const map = window.__slepaMapContext?.() || {};
    const data = {
      message: text,
      exercise_id: exercise.id || $("exerciseSelect")?.value || "",
      exercise_title: exercise.title || $("exerciseSelect")?.selectedOptions?.[0]?.textContent || "",
      mode: $("modeSelect")?.value || "find",
      version: $("appVersion")?.textContent || "",
      map_center: map.center || null,
      map_zoom: map.zoom ?? null,
      created_at: new Date().toISOString()
    };
    post(path, data).then(() => {});
  }

  $("requestExerciseButton")?.addEventListener("click", () => {
    const message = window.prompt("Jaké nové cvičení bys chtěl(a) přidat? Napiš oblast a konkrétní typ (např. řeky Asie, pohoří Evropy):");
    if (message?.trim()) post("/request", {
      message: message.trim().slice(0, 2000),
      created_at: new Date().toISOString(),
      version: $("setupVersion")?.textContent || ""
    });
  });

  $("feedbackButton")?.addEventListener("click", () => {
    const message = window.prompt("Co bys chtěl(a) zlepšit? Zpětná vazba (max. 2000 znaků):");
    if (message?.trim()) sendReport("/feedback", message.trim().slice(0, 2000));
  });

  document.addEventListener("click", event => {
    if (event.target?.id !== "reportIssueButton") return;
    const message = window.prompt("Popiš problém na mapě (max. 2000 znaků):");
    if (message?.trim()) sendReport("/issue", message.trim().slice(0, 2000));
  });
})();