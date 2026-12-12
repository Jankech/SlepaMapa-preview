(() => {
  const api = window.SlepaMapaApi;
  if (!api?.isConfigured()) return;
  const $ = id => document.getElementById(id);
  let session = null;
  let sending = false;
  const n = id => Number($(id)?.textContent || 0);
  const post = (path, data) => api.post(path, data, { keepalive: true }).catch(() => {});
  const analyticsSessionId = crypto.randomUUID();
  const tracked = new Set();
  function track(eventName, extra = {}) {
    const exercise = window.__slepaExerciseContext?.() || {};
    post("/event", {
      event_name:eventName,
      session_id:analyticsSessionId,
      page_path:location.pathname.slice(0,181) || "/",
      exercise_id:(extra.exercise_id || exercise.id || $("exerciseSelect")?.value || "").slice(0,160),
      referrer_host:(()=>{try{return document.referrer ? new URL(document.referrer).hostname : "";}catch{return "";}})(),
      utm_source:(new URLSearchParams(location.search).get("utm_source") || "").slice(0,80),
      query_length:Number.isInteger(extra.query_length)?extra.query_length:undefined
    });
  }
  track("page_view");
  document.addEventListener("click", event => {
    const card = event.target?.closest?.(".exercise-card");
    if (card && !tracked.has(card.href)) { tracked.add(card.href); track("exercise_open",{exercise_id:card.getAttribute("href") || ""}); }
  });
  const search = $("exerciseSearch");
  let searchTimer = null;
  search?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => track("catalog_search",{query_length:search.value.trim().length}), 600);
  });
  window.addEventListener("slepa:exercise-started", () => track("exercise_started"));

  function begin() {
    const select = $("exerciseSelect");
    if (!select?.value || session) return;
    const exercise = window.__slepaExerciseContext?.() || {};
    session = {
      id: crypto.randomUUID(),
      exerciseId: exercise.leaderboardId || exercise.id || select.value,
      title: exercise.displayTitle || exercise.title || select.options[select.selectedIndex]?.textContent || select.value,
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
    track(status === "completed" ? "exercise_completed" : "exercise_abandoned", {exercise_id:session.exerciseId});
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

  window.addEventListener("slepa:exercise-started", () => { if (session) close("abandoned"); setTimeout(begin, 0); });

  const panel = $("exercisePanel");
  const statusNode = $("status");
  if (statusNode) new MutationObserver(() => { if (/Chyba map|Chyba mapových dat/.test(statusNode.textContent || "")) track("map_load_error"); }).observe(statusNode,{childList:true,characterData:true,subtree:true});
  document.addEventListener("change", event => {
    if (event.target?.id === "exerciseRegionSelect") track("region_selected");
  });
  document.addEventListener("click", event => {
    const difficulty = event.target?.closest?.(".exercise-card-button");
    if (difficulty && /easy|hard/i.test(difficulty.href || "")) track("difficulty_selected");
  });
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

  function createReportDialog() {
    const dialog = document.createElement("dialog");
    dialog.id = "slepaReportDialog";
    dialog.style.cssText = "width:min(92vw,520px);max-width:520px;border:1px solid #d5dee7;border-radius:16px;padding:0;box-shadow:0 18px 60px rgba(0,0,0,.24);color:#173b57";
    const form = document.createElement("form");
    form.method = "dialog";
    form.style.cssText = "display:grid;gap:14px;padding:22px;font:inherit";
    const title = document.createElement("h2");
    title.style.cssText = "font-size:20px;margin:0";
    const description = document.createElement("p");
    description.style.cssText = "margin:0;color:#526779;font-size:14px";
    const messageLabel = document.createElement("label");
    messageLabel.textContent = "Zpráva *";
    messageLabel.style.cssText = "display:grid;gap:6px;font-weight:650";
    const message = document.createElement("textarea");
    message.name = "message";
    message.required = true;
    message.maxLength = 2000;
    message.rows = 5;
    message.placeholder = "Popiš, co se stalo nebo co bychom mohli zlepšit…";
    message.style.cssText = "box-sizing:border-box;width:100%;padding:11px;border:1px solid #cbd5df;border-radius:9px;font:inherit;resize:vertical";
    messageLabel.appendChild(message);
    const emailLabel = document.createElement("label");
    emailLabel.textContent = "E-mail (nepovinné)";
    emailLabel.style.cssText = "display:grid;gap:6px;font-weight:650";
    const email = document.createElement("input");
    email.name = "email";
    email.type = "email";
    email.maxLength = 120;
    email.autocomplete = "email";
    email.placeholder = "vas@email.cz";
    email.style.cssText = "box-sizing:border-box;width:100%;padding:11px;border:1px solid #cbd5df;border-radius:9px;font:inherit";
    emailLabel.appendChild(email);
    const privacy = document.createElement("small");
    privacy.textContent = "E-mail můžeš vyplnit, pokud chceš odpověď. Bez něj lze zprávu odeslat také.";
    privacy.style.cssText = "margin-top:-8px;color:#607487;line-height:1.45";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.style.cssText = "margin:0;font-size:13px;color:#a33";
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;justify-content:flex-end;gap:9px;flex-wrap:wrap";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Zrušit";
    cancel.style.cssText = "padding:10px 15px;border:1px solid #cbd5df;border-radius:9px;background:#fff;color:#173b57;font:inherit";
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "Odeslat";
    submit.style.cssText = "padding:10px 16px;border:0;border-radius:9px;background:#173b57;color:#fff;font:inherit;font-weight:650";
    actions.append(cancel, submit);
    form.append(title, description, messageLabel, emailLabel, privacy, status, actions);
    dialog.appendChild(form);
    document.body.appendChild(dialog);

    let active = null;
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!form.reportValidity() || !active) return;
      submit.disabled = true;
      status.textContent = "Odesílám…";
      try {
        await active.send(message.value.trim().slice(0, 2000), email.value.trim());
        dialog.close();
        active.onSuccess?.();
      } catch (error) {
        status.textContent = "Zprávu se nepodařilo odeslat: " + (error?.message || "zkus to prosím znovu.");
      } finally {
        submit.disabled = false;
      }
    });
    return (options) => {
      active = options;
      title.textContent = options.title;
      description.textContent = options.description || "Zprávu můžeš odeslat i bez e-mailu.";
      message.value = "";
      email.value = "";
      status.textContent = "";
      submit.disabled = false;
      dialog.showModal();
      message.focus();
    };
  }

  const openReportDialog = createReportDialog();

  async function sendReport(path, text, email = "") {
    const exercise = window.__slepaExerciseContext?.() || {};
    const map = window.__slepaMapContext?.() || {};
    const data = {
      message: text,
      email: email.trim(),
      exercise_id: exercise.id || $("exerciseSelect")?.value || "",
      exercise_title: exercise.title || $("exerciseSelect")?.selectedOptions?.[0]?.textContent || "",
      mode: $("modeSelect")?.value || "find",
      version: $("appVersion")?.textContent || $("setupVersion")?.textContent || "",
      map_center: map.center || null,
      map_zoom: map.zoom ?? null,
      created_at: new Date().toISOString()
    };
    return api.post(path, data);
  }

  $("requestExerciseButton")?.addEventListener("click", () => {
    openReportDialog({
      title: "Navrhnout nové cvičení",
      description: "Napiš, jaké nové cvičení bys chtěl(a) přidat (např. řeky Asie nebo pohoří Evropy).",
      send: (message, email) => sendReport("/request", message, email),
      onSuccess: () => { if ($("setupStatus")) $("setupStatus").textContent = "Děkujeme za návrh nového cvičení."; }
    });
  });

  $("feedbackButton")?.addEventListener("click", () => {
    openReportDialog({
      title: "Zpětná vazba",
      description: "Co bys chtěl(a) zlepšit? E-mail je nepovinný.",
      send: (message, email) => sendReport("/feedback", message, email),
      onSuccess: () => { if ($("feedback")) $("feedback").textContent = "Děkujeme za zpětnou vazbu."; }
    });
  });

  document.addEventListener("click", event => {
    if (event.target?.id !== "reportIssueButton") return;
    openReportDialog({
      title: "Nahlásit problém",
      description: "Popiš problém na mapě. E-mail je nepovinný; můžeš ho uvést, pokud chceš odpověď.",
      send: (message, email) => sendReport("/issue", message, email),
      onSuccess: () => { if ($("feedback")) $("feedback").textContent = "Děkujeme za nahlášení problému."; }
    });
  });
})();
