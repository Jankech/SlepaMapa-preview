(() => {
  const data = window.HOME_MAP;
  const root = document.getElementById('quiz');
  if (!data || !root) return;
  const NS = 'http://www.w3.org/2000/svg';
  const COLORS = ['#ffd23f', '#ff9f80', '#8fd694', '#c3b1f2', '#7fd4d0', '#f7b3d2'];
  const svg = root.querySelector('.quiz-map');
  const question = root.querySelector('.quiz-question');
  const message = root.querySelector('.quiz-message');
  const score = root.querySelector('.quiz-score');
  const hint = root.querySelector('.quiz-hint');
  const again = root.querySelector('.quiz-again');
  const tabs = [...root.querySelectorAll('[data-set]')];
  const ASKED = 12;
  let regions = [], queue = [], total = 0, done = 0, clean = 0, missed = false, locked = false, timer = 0;

  const shuffle = list => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };

  function ask() {
    locked = false;
    missed = false;
    const current = queue[0];
    hint.hidden = !current;
    again.hidden = !!current;
    if (!current) {
      question.textContent = 'Celá mapa je tvoje!';
      message.textContent = `Napoprvé správně: ${clean} z ${total}.`;
      return;
    }
    question.textContent = `Kde je ${current.name}?`;
  }

  function pick(region) {
    const current = queue[0];
    if (locked || !current || region.found) return;
    if (region !== current) {
      missed = true;
      region.path.classList.remove('is-wrong');
      void region.path.getBoundingClientRect();
      region.path.classList.add('is-wrong');
      message.textContent = region.name ? `Tohle je ${region.name}. Zkus to znovu.` : 'Tady to není. Zkus to znovu.';
      return;
    }
    locked = true;
    region.found = true;
    region.path.classList.remove('is-hint', 'is-wrong');
    region.path.classList.add('is-found');
    region.path.setAttribute('aria-label', region.name);
    queue.shift();
    done++;
    if (!missed) clean++;
    message.textContent = `Správně, ${region.name}.`;
    score.textContent = `${done} / ${total}`;
    timer = setTimeout(ask, 700);
  }

  function start(key) {
    clearTimeout(timer);
    const set = data.quiz[key];
    svg.setAttribute('viewBox', `-6 -6 1012 ${set.height + 12}`);
    svg.replaceChildren();
    // Draw the largest shapes first, so enclaves such as Praha stay on top.
    regions = [...set.regions].sort((a, b) => b.d.length - a.d.length).map((entry, i) => {
      const shape = document.createElementNS(NS, 'path');
      shape.setAttribute('d', entry.d);
      const path = document.createElementNS(NS, 'g');
      path.setAttribute('class', 'region');
      // A continent is many countries: outline them underneath so only the coast shows.
      if (set.merged) {
        const edge = shape.cloneNode();
        edge.setAttribute('class', 'edge');
        path.appendChild(edge);
        shape.setAttribute('class', 'fill merged');
      } else {
        shape.setAttribute('class', 'fill');
      }
      path.appendChild(shape);
      const region = { name: entry.name, path, found: false };
      path.setAttribute('role', 'button');
      path.setAttribute('tabindex', '0');
      path.setAttribute('aria-label', `Oblast ${i + 1}`);
      path.style.setProperty('--found', COLORS[i % COLORS.length]);
      path.addEventListener('click', () => pick(region));
      path.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(region); }
      });
      svg.appendChild(path);
      return region;
    });
    // Praha is enclosed by Středočeský kraj and must be painted after it.
    const praha = regions.find(r => r.name.includes('Praha'));
    if (praha) svg.appendChild(praha.path);
    queue = shuffle(regions.filter(r => r.name));
    if (key === 'eu') queue = queue.slice(0, ASKED);
    total = queue.length;
    done = clean = 0;
    score.textContent = `0 / ${total}`;
    message.textContent = 'Klepni do mapy.';
    tabs.forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.set === key)));
    root.dataset.current = key;
    ask();
  }

  hint.addEventListener('click', () => {
    if (!queue[0]) return;
    missed = true;
    queue[0].path.classList.add('is-hint');
    message.textContent = 'Svítí žlutě. Klepni na ni.';
  });
  again.addEventListener('click', () => start(root.dataset.current));
  tabs.forEach(tab => tab.addEventListener('click', () => start(tab.dataset.set)));
  start('cz');
  root.hidden = false;

  // A small map outline beside each area of the catalog.
  document.querySelectorAll('#exerciseCatalog .catalog-heading').forEach(heading => {
    const shape = data.shapes[heading.childNodes[0]?.textContent.trim()];
    const icon = document.createElementNS(NS, 'svg');
    icon.setAttribute('class', 'area-shape');
    icon.setAttribute('aria-hidden', 'true');
    if (shape) {
      icon.setAttribute('viewBox', `0 0 100 ${shape.height}`);
      icon.innerHTML = `<path d="${shape.d}"/>`;
    } else {
      icon.setAttribute('viewBox', '0 0 100 100');
      icon.innerHTML = '<circle cx="50" cy="50" r="46"/><path class="grid" d="M4 50H96M50 4C20 30 20 70 50 96C80 70 80 30 50 4"/>';
    }
    heading.appendChild(icon);
  });
})();
