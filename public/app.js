/* global Chart */
'use strict';

// ---------- utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const nf0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v) => (v == null || !Number.isFinite(v) ? '–' : `${nf0.format(v * 100)}%`);
const rowData = (o) => `data-row="${esc(JSON.stringify(o))}"`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cssVar = (v) => getComputedStyle(document.body).getPropertyValue(v).trim();
const enc = encodeURIComponent;
const DAY = 86400000;

const state = { weeks: 8, billing: '', teamSort: 'hours', teamSearch: '', fin: { sort: 'rateDeviation', dir: 1, q: '', client: '', type: '', complete: true } };
let M = null;
let epicById = new Map();
let charts = [];

// ---------- carga ----------
async function load() {
  const res = await fetch('api/model');
  if (res.status === 503) {
    const d = await res.json();
    $('#status').textContent = d.error || 'Cargando datos desde Azure DevOps…';
    setTimeout(load, 8000);
    return;
  }
  M = await res.json();
  epicById = new Map(M.epics.map((e) => [e.id, e]));
  // Las fechas elegibles van desde la primera semana con datos hasta hoy.
  const counts = new Map();
  for (const t of M.tasks) counts.set(t.week, (counts.get(t.week) || 0) + 1);
  // Primera semana con carga real (se ignoran semanas sueltas de sprints viejos).
  const first = [...counts].filter(([, n]) => n >= 20).map(([w]) => w).sort()[0];
  for (const el of [$('#range-from'), $('#range-to')]) {
    if (first) el.min = first;
    el.max = new Date().toISOString().slice(0, 10);
  }
  const gen = new Date(M.generated);
  const scope = (M.scope || []).map((p) => p.split('\\').pop()).join(', ');
  $('#status').textContent = `${scope ? `Área: ${scope} · ` : ''}Actualizado ${gen.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' })}`;
  route();
}

// ---------- período ----------
function mondayOf(d) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x;
}
function weekList(endMonday, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(new Date(endMonday.getTime() - i * 7 * DAY).toISOString().slice(0, 10));
  return out;
}
function period() {
  // Semanas completas. Por defecto termina en la semana pasada; en "Personalizado", entre las semanas de las dos fechas.
  let last = new Date(mondayOf(new Date()).getTime() - 7 * DAY);
  let n = state.weeks;
  let label = `las últimas ${n} semanas`;
  if (state.custom) {
    const a = mondayOf(new Date(state.custom.from + 'T00:00:00Z'));
    last = mondayOf(new Date(state.custom.to + 'T00:00:00Z'));
    n = Math.round((last - a) / (7 * DAY)) + 1;
    label = `${n} ${n === 1 ? 'semana' : 'semanas'}, del ${fmtDay(a)} al ${fmtDay(new Date(last.getTime() + 6 * DAY))}`;
  }
  const weeks = weekList(last, n);
  const prev = weekList(new Date(last.getTime() - n * 7 * DAY), n);
  return { weeks, prev, set: new Set(weeks), prevSet: new Set(prev), label, custom: !!state.custom };
}
const fmtDay = (d) => d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
// Texto del período para encabezados y exportaciones.
function periodLabel() {
  const p = period();
  return p.custom ? `${p.label[0].toUpperCase()}${p.label.slice(1)}` : `Últimas ${p.weeks.length} semanas completas`;
}
const billingOk = (t) => {
  if (!state.billing) return true;
  const bill = /^bil/i.test(t.billing || '');
  return state.billing === 'bill' ? bill : !bill;
};

// ---------- métricas ----------
function summarize(tasks, nWeeks) {
  const people = new Set();
  const byWeek = new Map();
  let hours = 0, billable = 0, est = 0, estReal = 0;
  for (const t of tasks) {
    hours += t.hours;
    people.add(t.person);
    byWeek.set(t.week, (byWeek.get(t.week) || 0) + t.hours);
    if (/^bil/i.test(t.billing || '')) billable += t.hours;
    if (t.hoursSource === 'real' && t.estimate) { est += t.estimate; estReal += t.hours; }
  }
  return {
    hours,
    tasks: tasks.length,
    people,
    byWeek,
    weeksActive: byWeek.size,
    perWeek: hours / (nWeeks || 1),
    perPersonWeek: hours / (people.size || 1) / (nWeeks || 1),
    billablePct: hours ? billable / hours : null,
    accuracy: est ? estReal / est : null,
  };
}
function sumBy(tasks, keyFn) {
  const m = new Map();
  for (const t of tasks) {
    const k = keyFn(t);
    m.set(k, (m.get(k) || 0) + t.hours);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
function delta(cur, prev) {
  if (!prev || !cur) return '';
  const d = cur / prev - 1;
  if (Math.abs(d) < 0.05) return `<span class="delta flat" title="vs. período anterior">● ${d > 0 ? '+' : ''}${nf0.format(d * 100)}%</span>`;
  return d > 0
    ? `<span class="delta up" title="vs. período anterior">▲ +${nf0.format(d * 100)}%</span>`
    : `<span class="delta down" title="vs. período anterior">▼ ${nf0.format(d * 100)}%</span>`;
}

// ---------- piezas de UI ----------
const personName = (k) => M.people[k] || k;
const clientName = (k) => (k ? M.clients[k] || k : 'Sin cliente');
const epicName = (id) => (id ? epicById.get(id)?.title || `Epic ${id}` : 'Sin programa');
const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
function hueVar(key) {
  let h = 0;
  for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `var(--series-${(h % 8) + 1})`;
}
const avatar = (key, cls = '') => `<span class="avatar ${cls}" style="background:${hueVar(key)}" aria-hidden="true">${esc(initials(personName(key)))}</span>`;

function sparkline(byWeek, weeks, w = 120, h = 30) {
  const vals = weeks.map((x) => byWeek.get(x) || 0);
  const max = Math.max(...vals, 1);
  const bw = w / vals.length;
  const bars = vals
    .map((v, i) => {
      const bh = v ? Math.max(2, (v / max) * (h - 2)) : 0;
      return `<rect x="${(i * bw + 0.5).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5"><title>Semana del ${weeks[i]}: ${nf1.format(v)} h</title></rect>`;
    })
    .join('');
  return `<svg width="${w}" height="${h}" fill="var(--accent)" role="img" aria-label="Horas por semana">${`<line x1="0" x2="${w}" y1="${h - 0.5}" y2="${h - 0.5}" stroke="var(--grid)"/>`}${bars}</svg>`;
}

function kpis(items) {
  return `<section class="kpis">${items
    .map(([label, value, hint = '']) => `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="hint">${hint}</div></div>`)
    .join('')}</section>`;
}

function barList(entries, { total, href, limit = 8, name = (k) => k } = {}) {
  if (!entries.length) return '<p class="muted">Sin horas en el período.</p>';
  const top = entries.slice(0, limit);
  const rest = entries.slice(limit);
  if (rest.length) top.push(['__otros__', rest.reduce((s, e) => s + e[1], 0)]);
  const max = Math.max(...top.map((e) => e[1]), 1);
  const tot = total || entries.reduce((s, e) => s + e[1], 0);
  return `<div class="barlist">${top
    .map(([k, v]) => {
      const label = k === '__otros__' ? `Otros (${rest.length})` : name(k);
      const link = href && k !== '__otros__' ? href(k) : '';
      const tag = link ? 'a' : 'div';
      const attr = link ? ` href="${link}"` : '';
      return `<${tag} class="barrow"${attr}><span class="name" title="${esc(label)}">${esc(label)}</span><span class="val">${nf0.format(v)} h · ${pct(v / tot)}</span><span class="bar"><span style="width:${((v / max) * 100).toFixed(1)}%;${k === '__otros__' ? 'background:var(--other)' : ''}"></span></span></${tag}>`;
    })
    .join('')}</div>`;
}

function weeklyChart(canvas, weeks, series) {
  const text = cssVar('--text-secondary');
  const datasets = series.map((s) =>
    s.type === 'line'
      ? { type: 'line', label: s.label, data: s.data, borderColor: cssVar(s.color), backgroundColor: cssVar(s.color), borderWidth: 2, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 4, tension: 0.25, order: 0 }
      : { type: 'bar', label: s.label, data: s.data, backgroundColor: cssVar(s.color), borderRadius: 4, borderSkipped: 'bottom', maxBarThickness: 42, order: 1 }
  );
  charts.push(
    new Chart(canvas, {
      data: { labels: weeks.map((w) => w.slice(8, 10) + '/' + w.slice(5, 7)), datasets },
      options: {
        maintainAspectRatio: false,
        animation: false,
        locale: 'es-AR',
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { grid: { display: false }, ticks: { color: text } },
          y: { beginAtZero: true, grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { color: text, callback: (v) => `${nf0.format(v)} h` } },
        },
        plugins: {
          legend: { display: series.length > 1, position: 'bottom', labels: { color: cssVar('--text-primary'), boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 3 } },
          tooltip: { callbacks: { title: (i) => `Semana del ${weeks[i[0].dataIndex]}`, label: (i) => ` ${i.dataset.label}: ${nf1.format(i.raw)} h` } },
        },
      },
    })
  );
}

function setHeader(title, subtitle, crumbs = []) {
  $('#title').textContent = title;
  $('#subtitle').innerHTML = subtitle || '';
  $('#crumbs').innerHTML = crumbs.map(([l, h]) => (h ? `<a href="${h}">${esc(l)}</a>` : esc(l))).join(' / ');
  document.title = `${title} · Rendimientos`;
}

// ---------- navegación lateral ----------
function teamsIndex() {
  const p = period();
  const teams = new Map();
  for (const t of M.tasks) {
    if (!t.team) continue;
    let x = teams.get(t.team);
    if (!x) teams.set(t.team, (x = { name: t.team, units: new Map(), people: new Set() }));
    x.units.set(t.unit, (x.units.get(t.unit) || 0) + 1);
    if (p.set.has(t.week)) x.people.add(t.person);
  }
  for (const x of teams.values()) x.unit = [...x.units.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return [...teams.values()].sort((a, b) => a.unit.localeCompare(b.unit, 'es') || a.name.localeCompare(b.name, 'es'));
}
const navOpen = JSON.parse(localStorage.getItem('navOpen') || '{}');
const DEMO_UNITS = new Set(['DEMO']);
let renderNav = function (active) {
  const teams = teamsIndex();
  const activeTeam = active?.startsWith('team:') ? active.slice(5) : null;
  const q = ($('#team-filter')?.value || '').trim().toLowerCase();
  const leaf = (t, nested) =>
    `<a class="nav-item team${nested ? ' nested' : ''}${t.name === activeTeam ? ' active' : ''}${t.people.size ? '' : ' idle'}" href="#/equipo/${enc(t.name)}" title="${esc(t.name)}">` +
    `${nested ? '' : '<span class="dot" aria-hidden="true"></span>'}<span class="label">${esc(t.name)}</span><span class="count" title="Personas con horas en el período">${t.people.size || '–'}</span></a>`;
  // Unidad → equipos. Una unidad con un solo equipo del mismo nombre se muestra como equipo suelto.
  const units = new Map();
  for (const t of teams) {
    if (q && !t.name.toLowerCase().includes(q) && !t.unit.toLowerCase().includes(q)) continue;
    if (!units.has(t.unit)) units.set(t.unit, []);
    units.get(t.unit).push(t);
  }
  const entries = [...units.entries()].map(([unit, list]) => ({ unit, list, demo: DEMO_UNITS.has(unit) }));
  const sortKey = (e) => (e.list.length === 1 && e.list[0].name === e.unit ? e.unit : e.unit);
  const render = (e) => {
    if (e.list.length === 1 && e.list[0].name === e.unit) return leaf(e.list[0], false);
    const people = new Set(e.list.flatMap((t) => [...t.people])).size;
    const open = q || e.list.some((t) => t.name === activeTeam) || navOpen[e.unit];
    return `<details class="nav-group" data-unit="${esc(e.unit)}"${open ? ' open' : ''}>
      <summary class="nav-item"><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg><span class="label">${esc(e.demo ? 'Demo' : e.unit)}</span><span class="count">${people || '–'}</span></summary>
      ${e.list.sort((a, b) => a.name.localeCompare(b.name, 'es')).map((t) => leaf(t, true)).join('')}
    </details>`;
  };
  const main = entries.filter((e) => !e.demo).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'es'));
  const demo = entries.filter((e) => e.demo);
  $('#team-nav').innerHTML =
    main.map(render).join('') +
    (demo.length ? `<div class="nav-divider"></div>${demo.map(render).join('')}` : '') +
    (!main.length && !demo.length ? '<p class="muted small nav-empty">Ningún equipo coincide.</p>' : '');
  document.querySelectorAll('#team-nav details').forEach((d) =>
    d.addEventListener('toggle', () => {
      if ($('#team-filter').value) return;
      navOpen[d.dataset.unit] = d.open;
      localStorage.setItem('navOpen', JSON.stringify(navOpen));
    })
  );
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === active));
  const act = $('#team-nav .active');
  if (act) act.scrollIntoView({ block: 'nearest' });
};
let navActive = 'home';
const _renderNav = renderNav;
renderNav = (active) => { navActive = active; _renderNav(active); };
document.addEventListener('input', (e) => { if (e.target.id === 'team-filter') _renderNav(navActive); });

// ---------- vistas ----------
function viewHome() {
  const p = period();
  const cur = M.tasks.filter((t) => p.set.has(t.week) && billingOk(t));
  const prev = M.tasks.filter((t) => p.prevSet.has(t.week) && billingOk(t));
  const s = summarize(cur, p.weeks.length);
  const sp = summarize(prev, p.prev.length);
  setHeader('Resumen', p.custom ? `${p.label[0].toUpperCase()}${p.label.slice(1)}` : `Últimas ${p.weeks.length} semanas completas · del ${fmtDay(new Date(p.weeks[0] + 'T00:00:00Z'))} al ${fmtDay(new Date(Date.parse(p.weeks[p.weeks.length - 1]) + 6 * DAY))}`);
  renderNav('home');

  const teams = teamsIndex()
    .map((tm) => {
      const tc = cur.filter((t) => t.team === tm.name);
      const tp = prev.filter((t) => t.team === tm.name);
      return { ...tm, s: summarize(tc, p.weeks.length), sp: summarize(tp, p.prev.length) };
    })
    .filter((x) => x.s.hours > 0)
    .sort((a, b) => b.s.hours - a.s.hours);

  $('#view').innerHTML = `
    ${kpis([
      ['Horas cerradas', `${nf0.format(s.hours)} ${delta(s.hours, sp.hours)}`, `${nf0.format(s.perWeek)} h por semana`],
      ['Personas con horas', nf0.format(s.people.size), `en ${teams.length} equipos`],
      ['Velocity promedio', `${nf1.format(s.perPersonWeek)} h ${delta(s.perPersonWeek, sp.perPersonWeek)}`, 'por persona y semana'],
      ['Horas facturables', pct(s.billablePct), 'del total cerrado'],
      ['Real vs. estimado', pct(s.accuracy), 'más de 100% = llevó más de lo estimado'],
    ])}
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h2>Horas cerradas por semana</h2><span class="muted small">Todo el proyecto</span></div>
      <div class="chart-wrap"><canvas id="c-home"></canvas></div>
    </div>
    <div class="card-head"><h2>Equipos</h2><span class="muted small">Elegí un equipo para ver a su gente</span></div>
    <section class="tiles" style="margin-bottom:16px">
      ${teams
        .map(
          (tm) => `<a class="tile" href="#/equipo/${enc(tm.name)}" ${rowData({ Equipo: tm.name, Unidad: tm.unit, Personas: tm.s.people.size, 'Horas cerradas': Math.round(tm.s.hours), 'h/sem por persona': +tm.s.perPersonWeek.toFixed(1), Facturable: tm.s.billablePct })}>
            <div class="tile-head"><div style="min-width:0"><div class="tile-name">${esc(tm.name)}</div><div class="tile-sub">${esc(tm.unit !== tm.name ? tm.unit : 'Equipo')} · ${tm.s.people.size} personas</div></div></div>
            <div class="tile-stats">
              <div><div class="big">${nf1.format(tm.s.perPersonWeek)} <small>h/sem</small></div><div class="small muted">por persona ${delta(tm.s.perPersonWeek, tm.sp.perPersonWeek)}</div></div>
              ${sparkline(tm.s.byWeek, p.weeks, 96, 30)}
            </div>
            <div class="muted small">${nf0.format(tm.s.hours)} h cerradas · ${pct(tm.s.billablePct)} facturable</div>
          </a>`
        )
        .join('')}
    </section>
    <div class="grid cols-2">
      <div class="card"><div class="card-head"><h2>Clientes con más horas</h2><span class="muted small">en el período</span></div>${barList(sumBy(cur, (t) => t.client), { name: clientName, limit: 10, href: (k) => (k ? `#/rentabilidad/${enc(k)}` : '') })}</div>
      <div class="card"><div class="card-head"><h2>Programas con más horas</h2><span class="muted small">en el período</span></div>${barList(sumBy(cur, (t) => t.epic || 0), { name: epicName, limit: 10, href: (k) => (k ? `#/programa/${k}` : '') })}</div>
    </div>`;
  weeklyChart($('#c-home'), p.weeks, [{ label: 'Horas', data: p.weeks.map((w) => s.byWeek.get(w) || 0), color: '--series-1' }]);
}

function viewTeam(team) {
  const p = period();
  const all = M.tasks.filter((t) => t.team === team && billingOk(t));
  const cur = all.filter((t) => p.set.has(t.week));
  const prev = all.filter((t) => p.prevSet.has(t.week));
  const s = summarize(cur, p.weeks.length);
  const sp = summarize(prev, p.prev.length);
  const unit = cur[0]?.unit || all[0]?.unit || '';
  setHeader(team, `${unit && unit !== team ? esc(unit) + ' · ' : ''}${s.people.size} personas con horas en ${p.custom ? 'el período' : p.label}`, [['Resumen', '#/'], ['Equipos'], [team]]);
  renderNav(`team:${team}`);

  const people = [...s.people].map((k) => {
    const pc = cur.filter((t) => t.person === k);
    const pp = prev.filter((t) => t.person === k);
    const ps = summarize(pc, p.weeks.length);
    const topClient = sumBy(pc, (t) => t.client)[0];
    return { key: k, name: personName(k), s: ps, sp: summarize(pp, p.prev.length), topClient };
  });
  const sorters = {
    hours: (a, b) => b.s.hours - a.s.hours,
    name: (a, b) => a.name.localeCompare(b.name, 'es'),
    delta: (a, b) => (b.s.hours / (b.sp.hours || 1)) - (a.s.hours / (a.sp.hours || 1)),
    accuracy: (a, b) => (b.s.accuracy ?? 0) - (a.s.accuracy ?? 0),
  };
  const q = state.teamSearch.toLowerCase();
  const shown = people.filter((x) => !q || x.name.toLowerCase().includes(q)).sort(sorters[state.teamSort]);
  const maxH = Math.max(...people.map((x) => x.s.hours), 1);

  $('#view').innerHTML = `
    ${kpis([
      ['Velocity del equipo', `${nf1.format(s.perPersonWeek)} h ${delta(s.perPersonWeek, sp.perPersonWeek)}`, 'por persona y semana'],
      ['Horas cerradas', `${nf0.format(s.hours)} ${delta(s.hours, sp.hours)}`, `${nf0.format(s.perWeek)} h por semana`],
      ['Tasks cerradas', nf0.format(s.tasks), ''],
      ['Horas facturables', pct(s.billablePct), ''],
      ['Real vs. estimado', pct(s.accuracy), 'más de 100% = llevó más de lo estimado'],
    ])}
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h2>Horas del equipo por semana</h2></div>
      <div class="chart-wrap"><canvas id="c-team"></canvas></div>
    </div>
    <div class="card-head"><h2>Personas</h2></div>
    <div class="toolbar">
      <input type="search" id="team-search" placeholder="Buscar persona…" value="${esc(state.teamSearch)}" />
      <label class="small muted">Ordenar por
        <select id="team-sort">
          <option value="hours">Más horas</option>
          <option value="delta">Mayor crecimiento</option>
          <option value="accuracy">Real vs. estimado</option>
          <option value="name">Nombre</option>
        </select>
      </label>
    </div>
    <section class="tiles" style="margin-bottom:16px">
      ${shown
        .map(
          (x) => `<a class="tile" href="#/equipo/${enc(team)}/persona/${enc(x.key)}" ${rowData({ Persona: x.name, 'Horas cerradas': Math.round(x.s.hours), 'h/sem': +x.s.perWeek.toFixed(1), 'Semanas con carga': x.s.weeksActive, Semanas: p.weeks.length, 'Real vs. estimado': x.s.accuracy ?? null, 'Cliente principal': x.topClient ? clientName(x.topClient[0]) : '' })}>
            <div class="tile-head">${avatar(x.key)}<div style="min-width:0"><div class="tile-name">${esc(x.name)}</div><div class="tile-sub">${x.topClient ? 'Más horas en ' + esc(clientName(x.topClient[0])) : ''}</div></div></div>
            <div class="tile-stats">
              <div><div class="big">${nf1.format(x.s.perWeek)} <small>h/sem</small></div><div class="small">${delta(x.s.hours, x.sp.hours) || '&nbsp;'}</div></div>
              ${sparkline(x.s.byWeek, p.weeks, 96, 30)}
            </div>
            <div class="meter" title="${pct(x.s.hours / s.hours)} de las horas del equipo"><span style="width:${((x.s.hours / maxH) * 100).toFixed(1)}%"></span></div>
            <div class="muted small">${nf0.format(x.s.hours)} h · ${x.s.weeksActive}/${p.weeks.length} semanas con carga · real vs. est. ${pct(x.s.accuracy)}</div>
          </a>`
        )
        .join('') || '<div class="empty">Nadie con horas en este período.</div>'}
    </section>
    <div class="grid cols-2">
      <div class="card"><div class="card-head"><h2>Dónde va el tiempo: clientes</h2></div>${barList(sumBy(cur, (t) => t.client), { name: clientName, href: (k) => (k ? `#/rentabilidad/${enc(k)}` : '') })}</div>
      <div class="card"><div class="card-head"><h2>Dónde va el tiempo: programas</h2></div>${barList(sumBy(cur, (t) => t.epic || 0), { name: epicName, href: (k) => (k ? `#/programa/${k}` : '') })}</div>
    </div>`;
  $('#team-sort').value = state.teamSort;
  $('#team-sort').addEventListener('change', (e) => { state.teamSort = e.target.value; route(); });
  $('#team-search').addEventListener('input', (e) => {
    state.teamSearch = e.target.value;
    const pos = e.target.selectionStart;
    route();
    const el = $('#team-search');
    el.focus();
    el.setSelectionRange(pos, pos);
  });
  weeklyChart($('#c-team'), p.weeks, [{ label: 'Horas', data: p.weeks.map((w) => s.byWeek.get(w) || 0), color: '--series-1' }]);
}

function viewPerson(team, key) {
  const p = period();
  const mine = M.tasks.filter((t) => t.person === key && billingOk(t));
  const cur = mine.filter((t) => p.set.has(t.week));
  const prev = mine.filter((t) => p.prevSet.has(t.week));
  const s = summarize(cur, p.weeks.length);
  const sp = summarize(prev, p.prev.length);
  const name = personName(key);
  const teamTasks = M.tasks.filter((t) => t.team === team && p.set.has(t.week) && billingOk(t));
  // promedio del equipo por persona activa en cada semana
  const avg = p.weeks.map((w) => {
    const wk = teamTasks.filter((t) => t.week === w);
    const ppl = new Set(wk.map((t) => t.person)).size;
    return ppl ? wk.reduce((x, t) => x + t.hours, 0) / ppl : 0;
  });
  const teams = sumBy(cur, (t) => t.team);
  setHeader(name, `${esc(key)} · ${teams.map(([t, h]) => `${esc(t)} ${nf0.format(h)} h`).join(' · ') || 'sin horas en el período'}`, [['Resumen', '#/'], [team, `#/equipo/${enc(team)}`], [name]]);
  $('#title').insertAdjacentHTML('afterbegin', avatar(key, 'title-avatar'));
  renderNav(`team:${team}`);
  const recent = [...cur].sort((a, b) => (b.closed || '').localeCompare(a.closed || '')).slice(0, 60);
  const ado = M.ado ? `https://dev.azure.com/${enc(M.ado.org)}/${enc(M.ado.project)}/_workitems/edit/` : null;

  $('#view').innerHTML = `
    ${kpis([
      ['Velocity', `${nf1.format(s.perWeek)} h ${delta(s.hours, sp.hours)}`, `por semana · equipo: ${nf1.format(avg.reduce((a, b) => a + b, 0) / (avg.filter(Boolean).length || 1))} h`],
      ['Horas cerradas', nf0.format(s.hours), `${s.weeksActive} de ${p.weeks.length} semanas con carga`],
      ['Tasks cerradas', nf0.format(s.tasks), s.tasks ? `${nf1.format(s.hours / s.tasks)} h por task` : ''],
      ['Real vs. estimado', pct(s.accuracy), 'más de 100% = llevó más de lo estimado'],
      ['Horas facturables', pct(s.billablePct), ''],
    ])}
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h2>Horas por semana</h2><span class="muted small">Comparado con el promedio por persona de ${esc(team)}</span></div>
      <div class="chart-wrap"><canvas id="c-person"></canvas></div>
    </div>
    <div class="grid cols-2" style="margin-bottom:16px">
      <div class="card"><div class="card-head"><h2>Clientes</h2></div>${barList(sumBy(cur, (t) => t.client), { name: clientName, href: (k) => (k ? `#/rentabilidad/${enc(k)}` : '') })}</div>
      <div class="card"><div class="card-head"><h2>Programas</h2></div>${barList(sumBy(cur, (t) => t.epic || 0), { name: epicName, href: (k) => (k ? `#/programa/${k}` : '') })}</div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Tasks cerradas</h2><span class="muted small">${recent.length < cur.length ? `Últimas ${recent.length} de ${cur.length}` : `${cur.length} en el período`}</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th class="text">Cerrada</th><th class="text">Task</th><th class="text">Sprint</th><th class="text">Cliente</th><th class="text">Programa</th><th>Horas</th><th>Estimado</th></tr></thead>
        <tbody>${recent
          .map(
            (t) => `<tr><td class="text">${esc(t.closed)}</td><td class="text wrap">${ado ? `<a class="ext" href="${ado}${t.id}" target="_blank" rel="noopener">${esc(t.title || t.id)}</a>` : esc(t.title)}</td><td class="text">${esc(t.sprint || '–')}</td><td class="text">${esc(clientName(t.client))}</td><td class="text wrap">${esc(t.epic ? epicName(t.epic) : '–')}</td><td>${nf1.format(t.hours)}${t.hoursSource === 'real' ? '' : ' <span class="pill" title="Sin horas completadas: se usa la estimación">est.</span>'}</td><td>${t.estimate ? nf1.format(t.estimate) : '–'}</td></tr>`
          )
          .join('')}</tbody>
      </table></div>
    </div>`;
  weeklyChart($('#c-person'), p.weeks, [
    { label: name, data: p.weeks.map((w) => s.byWeek.get(w) || 0), color: '--series-1' },
    { label: `Promedio por persona en ${team}`, data: avg, color: '--avg', type: 'line' },
  ]);
}

function viewFinance() {
  const p = period();
  setHeader('Valor hora por programa', 'Totales de cada Epic (toda su historia): Revenue ÷ horas vendidas (Effort Total) vs. ÷ horas reales (Effort Real Total)');
  renderNav('finance');
  const f = state.fin;
  const hoursPeriod = new Map();
  for (const t of M.tasks) if (t.epic && p.set.has(t.week)) hoursPeriod.set(t.epic, (hoursPeriod.get(t.epic) || 0) + t.hours);
  const base = M.epics
    .filter((e) => !f.complete || (e.revenue > 0 && e.soldHours > 0 && e.realHours > 0))
    .map((e) => ({ ...e, clientName: clientName(e.client), type: e.programType || e.serviceType || '', period: hoursPeriod.get(e.id) || 0 }));
  const clients = [...new Set(base.map((e) => e.client))].sort((a, b) => clientName(a).localeCompare(clientName(b), 'es'));
  const types = [...new Set(base.map((e) => e.type).filter(Boolean))].sort();
  const q = f.q.toLowerCase();
  const rows = base
    .filter((e) => (!f.client || e.client === f.client) && (!f.type || e.type === f.type) && (!q || `${e.title} ${e.clientName} ${e.program}`.toLowerCase().includes(q)))
    .sort((a, b) => {
      const va = a[f.sort];
      const vb = b[f.sort];
      if (typeof va === 'string') return f.dir * va.localeCompare(vb, 'es');
      return f.dir * ((va ?? Infinity) - (vb ?? Infinity));
    });
  // Los totales solo suman programas en USD para no mezclar monedas.
  const tot = rows.filter((r) => r.currency === 'USD').reduce((a, r) => ({ rev: a.rev + r.revenue, sold: a.sold + r.soldHours, real: a.real + r.realHours }), { rev: 0, sold: 0, real: 0 });
  const rs = tot.sold ? tot.rev / tot.sold : null;
  const rr = tot.real ? tot.rev / tot.real : null;
  const under = rows.filter((r) => r.rateDeviation != null && r.rateDeviation <= -0.1).length;
  const dev = (v) => {
    if (v == null) return '–';
    const cls = v <= -0.1 ? 'bad' : v >= 0.1 ? 'good' : 'warn';
    const icon = v <= -0.1 ? '▼' : v >= 0.1 ? '▲' : '●';
    return `<span class="${cls}">${icon} ${v > 0 ? '+' : ''}${nf0.format(v * 100)}%</span>`;
  };
  const cols = [
    ['title', 'Programa', 'text'], ['clientName', 'Cliente', 'text'],
    ['revenue', 'Revenue'], ['soldHours', 'Horas vend.'], ['realHours', 'Horas reales'],
    ['rateSold', 'Valor hora vend.'], ['rateReal', 'Valor hora real'], ['rateDeviation', 'Desvío'],
    ['progress', 'Avance'], ['milestones', 'Hitos'],
  ];
  $('#view').innerHTML = `
    ${kpis([
      ['Programas', nf0.format(rows.length), `${under} rinden 10% o más por debajo de lo vendido`],
      ['Revenue', `${nf0.format(tot.rev)} <small class="muted">USD</small>`, 'programas en USD (otras monedas no se suman)'],
      ['Valor hora vendido', rs ? nf2.format(rs) : '–', 'ponderado por horas'],
      ['Valor hora real', rr ? nf2.format(rr) : '–', 'ponderado por horas'],
      ['Desvío', rs && rr ? dev(rr / rs - 1) : '–', 'real vs. vendido'],
    ])}
    <div class="card">
      <div class="toolbar">
        <input type="search" id="fin-q" placeholder="Buscar programa o cliente…" value="${esc(f.q)}" />
        <select id="fin-client"><option value="">Todos los clientes</option>${clients.map((c) => `<option value="${esc(c)}">${esc(clientName(c))}</option>`).join('')}</select>
        <select id="fin-type"><option value="">Todos los tipos</option>${types.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
        <label class="small muted"><input type="checkbox" id="fin-complete" ${f.complete ? 'checked' : ''} /> Solo con revenue y horas cargadas</label>
      </div>
      <div class="table-wrap"><table id="fin-table">
        <thead><tr>${cols.map(([k, l, c]) => `<th class="sortable ${c || ''}" data-key="${k}" ${f.sort === k ? `aria-sort="${f.dir > 0 ? 'ascending' : 'descending'}"` : ''}>${l}</th>`).join('')}</tr></thead>
        <tbody>${rows
          .map(
            (r) => `<tr>
              <td class="text wrap"><a class="ext" href="#/programa/${r.id}">${esc(r.title)}</a>${r.type ? ` <span class="pill">${esc(r.type)}</span>` : ''}</td>
              <td class="text wrap" style="min-width:120px;max-width:180px">${esc(r.clientName)}</td>
              <td>${nf0.format(r.revenue)} <span class="muted small">${esc(r.currency)}</span></td>
              <td>${nf0.format(r.soldHours)}</td><td>${nf0.format(r.realHours)}</td>
              <td>${r.rateSold ? nf2.format(r.rateSold) : '–'}</td><td>${r.rateReal ? nf2.format(r.rateReal) : '–'}</td>
              <td>${dev(r.rateDeviation)}</td>
              <td>${r.progress ? r.progress + '%' : '–'}</td>
              <td>${r.milestones ? `${r.milestonesAchieved}/${r.milestones}` : '–'}</td>
            </tr>`
          )
          .join('') || '<tr><td class="text" colspan="10">Sin programas para estos filtros</td></tr>'}</tbody>
      </table></div>
    </div>`;
  $('#fin-client').value = f.client;
  $('#fin-type').value = f.type;
  $('#fin-client').addEventListener('change', (e) => { f.client = e.target.value; route(); });
  $('#fin-type').addEventListener('change', (e) => { f.type = e.target.value; route(); });
  $('#fin-complete').addEventListener('change', (e) => { f.complete = e.target.checked; route(); });
  $('#fin-q').addEventListener('input', (e) => {
    f.q = e.target.value;
    const pos = e.target.selectionStart;
    route();
    $('#fin-q').focus();
    $('#fin-q').setSelectionRange(pos, pos);
  });
  $('#fin-table thead').addEventListener('click', (e) => {
    const th = e.target.closest('th');
    if (!th) return;
    f.dir = f.sort === th.dataset.key ? -f.dir : 1;
    f.sort = th.dataset.key;
    route();
  });
}

// ---------- router ----------
function route() {
  if (!M) return;
  charts.forEach((c) => c.destroy());
  charts = [];
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  // El período solo aplica a vistas de personas y velocity; clientes y programas usan toda su historia.
  const timeless = ['valor-hora', 'rentabilidad', 'programa', 'hitos', 'capacidad', 'proyeccion'].includes(parts[0]);
  $('.controls').hidden = timeless;
  if (parts[0] === 'equipo' && parts[1] && parts[2] === 'persona' && parts[3]) viewPerson(parts[1], parts[3]);
  else if (parts[0] === 'equipo' && parts[1]) viewTeam(parts[1]);
  else if (parts[0] === 'valor-hora') viewFinance();
  else if (parts[0] === 'predictibilidad') viewPredict(parts[1], parts[2]);
  else if (parts[0] === 'capacidad') viewCapacity(parts[1]);
  else if (parts[0] === 'hitos') viewMilestones();
  else if (parts[0] === 'rentabilidad') viewClients(parts[1]);
  else if (parts[0] === 'programa' && parts[1]) viewProgram(parts[1]);
  else if (parts[0] === 'proyeccion') viewProjection();
  else if (parts[0] === 'precision') viewPrecision(parts[1], parts[2]);
  else if (parts[0] === 'rapidez') viewSpeed(parts[1], parts[2]);
  else if (parts[0] === 'experimental') viewExperimental(parts[1], parts[2]);
  else if (parts[0] === 'calidad') viewQuality(parts[1], parts[2]);
  else viewHome();
}
let lastHash = location.hash;
window.addEventListener('hashchange', () => {
  // Al cambiar de equipo se limpia la búsqueda de personas.
  if (location.hash.split('/persona')[0] !== lastHash.split('/persona')[0]) state.teamSearch = '';
  if (location.hash !== lastHash) state.histMonth = null;
  lastHash = location.hash;
  route();
  window.scrollTo(0, 0);
});

// ---------- controles globales ----------
const iso = (d) => d.toISOString().slice(0, 10);
document.querySelectorAll('#period button').forEach((b) => {
  b.setAttribute('aria-pressed', String(Number(b.dataset.weeks) === state.weeks));
  b.addEventListener('click', () => {
    document.querySelectorAll('#period button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const custom = b.dataset.weeks === 'custom';
    $('#custom-range').hidden = !custom;
    if (custom) {
      // Arranca con el período que se estaba mirando.
      const p = period();
      state.custom = { from: p.weeks[0], to: iso(new Date(Date.parse(p.weeks[p.weeks.length - 1]) + 6 * DAY)) };
      $('#range-from').value = state.custom.from;
      $('#range-to').value = state.custom.to;
    } else {
      state.custom = null;
      state.weeks = Number(b.dataset.weeks);
    }
    route();
  });
});
function onRange() {
  let from = $('#range-from').value, to = $('#range-to').value;
  if (!from || !to) return;
  if (from > to) [from, to] = [to, from];
  state.custom = { from, to };
  route();
}
$('#range-from').addEventListener('change', onRange);
$('#range-to').addEventListener('change', onRange);
$('#billing').addEventListener('change', (e) => { state.billing = e.target.value; route(); });
$('#refresh').addEventListener('click', async () => {
  await fetch('api/refresh', { method: 'POST' });
  $('#status').textContent = 'Actualizando desde Azure DevOps…';
  const poll = async () => {
    const s = await (await fetch('api/status')).json();
    if (s.refreshing) return setTimeout(poll, 4000);
    if (s.error) $('#status').textContent = `Error: ${s.error}`;
    else load();
  };
  setTimeout(poll, 3000);
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', route);

load();
