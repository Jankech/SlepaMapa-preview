(()=> {
  const $ = id => document.getElementById(id);
  const makeTile = item => {
    const link = document.createElement("a");
    link.className = "highlight-tile";
    link.href = item.url;
    const label = document.createElement("span");
    label.textContent = item.region ? item.title + " · " + item.region : item.title;
    link.append(label);
    return link;
  };
  function addBadge(card, label, type) {
    let group = card.querySelector(".exercise-card-badges");
    if (!group) {
      group = document.createElement("span");
      group.className = "exercise-card-badges";
      card.classList.add("has-badge");
      card.append(group);
    }
    if (group.querySelector(".is-" + type)) return;
    const badge = document.createElement("span");
    badge.className = "exercise-card-badge is-" + type;
    badge.textContent = type === "hot" ? "🔥" : "✨";
    badge.title = label;
    badge.setAttribute("aria-label", type === "hot" ? "Oblíbené cvičení" : "Nové cvičení");
    group.append(badge);
  }
  async function load() {
    const popularList = $("popularExercisesList"), newestList = $("newestExercisesList");
    if (!popularList || !newestList) return;
    try {
      const catalogResponse = await fetch("/SlepaMapa-preview/exercises/index.json", {cache:"no-cache"});
      if (!catalogResponse.ok) throw new Error("Catalog unavailable");
      const catalog = await catalogResponse.json();
      const items = catalog.exercises || [];
      const byFile = new Map(items.map(item => [item.file, item]));
      const newest = items.filter(item => item.createdAt && item.url)
        .sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,6);
      newestList.replaceChildren(...newest.map(makeTile));
      newestList.closest("section").hidden = !newest.length;
      const summary = window.SlepaMapaApi?.isConfigured()
        ? await window.SlepaMapaApi.get("/summary")
        : null;
      const counts = new Map();
      for (const day of summary?.daily || []) for (const exercise of day.exercises || []) {
        counts.set(exercise.exercise_id, (counts.get(exercise.exercise_id) || 0) + (Number(exercise.sessions) || 0));
      }
      const hot = [...counts.entries()].map(([id,sessions]) => ({item:byFile.get(id),sessions}))
        .filter(row => row.item && row.sessions > 0)
        .sort((a,b) => b.sessions-a.sessions || a.item.title.localeCompare(b.item.title,"cs")).slice(0,6);
      popularList.replaceChildren(...hot.map(row => makeTile(row.item)));
      popularList.closest("section").hidden = !hot.length;
      const hotIds = new Set(hot.map(row => row.item.file));
      const newIds = new Set(newest.map(item => item.file));
      document.querySelectorAll("#exerciseCatalog .exercise-card").forEach(card => {
        const path = new URL(card.href, window.location.origin).pathname;
        const item = items.find(entry => entry.url === path);
        if (!item) return;
        if (hotIds.has(item.file)) addBadge(card,"HOT","hot");
        if (newIds.has(item.file)) addBadge(card,"NEW","new");
      });
    } catch (error) {
      popularList.replaceChildren();
      popularList.closest("section").hidden = true;
      console.warn("Homepage highlights unavailable:", error);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",load,{once:true});
  else load();
})();