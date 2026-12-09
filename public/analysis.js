/* global Chart, M, state, period, billingOk, summarize, sumBy, kpis, barList, sparkline, setHeader, renderNav,
   personName, clientName, epicName, epicById, charts, cssVar, nf0, nf1, nf2, pct, esc, enc, delta, avatar */
'use strict';

// Vistas de análisis con drill-down: predictibilidad, capacidad, hitos, rentabilidad y calidad de carga.

const today = () => new Date().toISOString().slice(0, 10);
const adoLink = (id, text) =>
  M.ado ? `<a class="ext" href="https://dev.azure.com/${enc(M.ado.org)}/${enc(M.ado.project)}/_workitems/edit/${id}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text);

// Tabla simple: cols = [[label, cls, (row) => html]]; href(row) hace la fila navegable.
function table(cols, rows, { href, foot, empty = 'Sin datos para mostrar.' } = {}) {
  const head = cols.map(([l, c]) => `<th class="${c || ''}">${l}</th>`).join('');
  const body = rows
    .map((r) => `<tr${href ? ` class="link" data-href="${esc(href(r))}"` : ''}>${cols.map(([, c, f]) => `<td class="${c || ''}">${f(r)}</td>`).join('')}</tr>`)
    .join('');
  return `<div class="table-wrap"><table class="drill"><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td class="text" colspan="${cols.length}">${empty}</td></tr>`}</tbody>${foot ? `<tfoot><tr>${foot.map((f, i) => `<th class="${cols[i][1] || ''}">${f}</th>`).join('')}</tr></tfoot>` : ''}</table></div>`;
}
document.addEventListener('click', (e) => {
  const tr = e.target.closest('table.drill tr[data-href]');
  if (tr && !e.target.closest('a')) location.hash = tr.dataset.href;
});

function barChart(canvas, labels, datasets, { horizontal = false, unit = 'h', onClick, stacked = false, max } = {}) {
  const text = cssVar('--text-secondary');
  const fmtV = (v) => (unit === '%' ? `${nf0.format(v)}%` : `${nf0.format(v)} ${unit}`);
  const valueAxis = { beginAtZero: true, stacked, max, grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { color: text, callback: fmtV } };
  const catAxis = { stacked, grid: { display: false }, ticks: { color: text, autoSkip: !horizontal, callback(v) { const l = this.getLabelForValue(v); return l.length > 28 ? l.slice(0, 27) + '…' : l; } } };
  charts.push(
    new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: datasets.map((d) => ({
          borderRadius: 4,
          borderSkipped: horizontal ? 'left' : 'bottom',
          maxBarThickness: 36,
          ...d,
          backgroundColor: Array.isArray(d.color) ? d.color.map(cssVar) : cssVar(d.color),
        })),
      },
      options: {
        indexAxis: horizontal ? 'y' : 'x',
        maintainAspectRatio: false,
        animation: false,
        // En barras horizontales el índice se busca sobre el eje Y; con el eje X por defecto
        // el clic abría la categoría equivocada.
        interaction: { mode: 'index', intersect: false, axis: horizontal ? 'y' : 'x' },
        // Se navega después del evento: si el gráfico se destruye dentro de su propio handler, Chart.js falla.
        onClick: onClick ? (_, els) => { if (els.length) { const i = els[0].index; setTimeout(() => onClick(i)); } } : undefined,
        onHover: onClick ? (e, els) => (e.native.target.style.cursor = els.length ? 'pointer' : 'default') : undefined,
        scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
        plugins: {
          legend: { display: datasets.length > 1, position: 'bottom', labels: { color: cssVar('--text-primary'), boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 3 } },
          tooltip: { callbacks: { label: (i) => ` ${i.dataset.label}: ${unit === '%' ? nf0.format(i.raw) + '%' : nf1.format(i.raw) + ' ' + unit}` } },
        },
      },
    })
  );
}
const chartCard = (id, title, hint = '', h = 280) =>
  `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>${title}</h2><span class="muted small">${hint}</span></div><div class="chart-wrap" style="height:${h}px"><canvas id="${id}"></canvas></div></div>`;
const status = (kind, label) => `<span class="status ${kind}">${{ good: '✓', bad: '▲', warn: '●', crit: '!' }[kind] || ''} ${label}</span>`;

// ---------- 1. Predictibilidad del sprint ----------
function sprintStats() {
  const p = period();
  const t0 = today();
  const by = new Map();
  const get = (path) => {
    if (!by.has(path)) by.set(path, { path, ...M.sprints[path], planned: 0, completed: 0, hours: 0, pendingTasks: 0, doneTasks: 0 });
    return by.get(path);
  };
  for (const t of M.tasks) if (t.iter) { const s = get(t.iter); s.planned += t.estimate; s.completed += t.estimate; s.hours += t.hours; s.doneTasks++; }
  for (const t of M.open) if (t.iter) { const s = get(t.iter); s.planned += t.estimate; s.pendingTasks++; }
  const weekOf = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  return [...by.values()]
    .filter((s) => s.finish < t0 && p.set.has(weekOf(s.start)) && s.planned > 0)
    .map((s) => ({ ...s, rate: s.completed / s.planned, carry: s.planned - s.completed }))
    .sort((a, b) => a.start.localeCompare(b.start));
}
function rateStatus(r) {
  if (r >= 0.9) return status('good', pct(r));
  if (r >= 0.7) return status('warn', pct(r));
  return status('crit', pct(r));
}
function viewPredict(team, path) {
  renderNav('predict');
  const all = sprintStats();
  const note = 'Comprometido = estimación de las Tasks que quedaron en el sprint (cerradas y abiertas). Completado = estimación de las cerradas.';
  if (path) return viewSprint(team, path);
  if (team) {
    const rows = all.filter((s) => s.team === team);
    const pl = rows.reduce((a, s) => a + s.planned, 0);
    const co = rows.reduce((a, s) => a + s.completed, 0);
    setHeader(`Predictibilidad: ${team}`, note, [['Predictibilidad', '#/predictibilidad'], [team]]);
    $('#view').innerHTML = `
      ${kpis([
        ['Cumplimiento', pct(pl ? co / pl : null), 'completado ÷ comprometido'],
        ['Sprints', nf0.format(rows.length), 'cerrados en el período'],
        ['Comprometido', `${nf0.format(pl)} h`, ''],
        ['No completado', `${nf0.format(pl - co)} h`, 'quedó abierto en el sprint'],
      ])}
      ${chartCard('c-pred', 'Comprometido vs. completado por sprint', 'Clic en un sprint para ver sus Tasks')}
      <div class="card">${table(
        [
          ['Sprint', 'text', (s) => esc(s.name)], ['Fechas', 'text', (s) => `${s.start} al ${s.finish}`],
          ['Comprometido', '', (s) => `${nf0.format(s.planned)} h`], ['Completado', '', (s) => `${nf0.format(s.completed)} h`],
          ['Cumplimiento', '', (s) => rateStatus(s.rate)], ['Tasks cerradas', '', (s) => s.doneTasks], ['Tasks abiertas', '', (s) => s.pendingTasks],
        ],
        [...rows].reverse(),
        { href: (s) => `#/predictibilidad/${enc(team)}/${enc(s.path)}` }
      )}</div>`;
    barChart($('#c-pred'), rows.map((s) => s.name), [
      { label: 'Comprometido', data: rows.map((s) => s.planned), color: '--other' },
      { label: 'Completado', data: rows.map((s) => s.completed), color: '--series-1' },
    ], { onClick: (i) => (location.hash = `#/predictibilidad/${enc(team)}/${enc(rows[i].path)}`) });
    return;
  }
  const teams = new Map();
  for (const s of all) {
    if (!teams.has(s.team)) teams.set(s.team, { team: s.team, planned: 0, completed: 0, sprints: [] });
    const t = teams.get(s.team);
    t.planned += s.planned; t.completed += s.completed; t.sprints.push(s);
  }
  const rows = [...teams.values()].map((t) => ({ ...t, rate: t.planned ? t.completed / t.planned : 0 })).sort((a, b) => b.rate - a.rate);
  const pl = rows.reduce((a, s) => a + s.planned, 0);
  const co = rows.reduce((a, s) => a + s.completed, 0);
  setHeader('Predictibilidad del sprint', note);
  $('#view').innerHTML = `
    ${kpis([
      ['Cumplimiento general', pct(pl ? co / pl : null), 'completado ÷ comprometido'],
      ['Sprints analizados', nf0.format(all.length), `${rows.length} equipos`],
      ['Equipos con 90% o más', nf0.format(rows.filter((r) => r.rate >= 0.9).length), ''],
      ['No completado', `${nf0.format(pl - co)} h`, 'quedó abierto en sprints cerrados'],
    ])}
    ${chartCard('c-pred', 'Cumplimiento por equipo', 'Clic en un equipo para ver sus sprints', Math.max(220, rows.length * 30))}
    <div class="card">${table(
      [
        ['Equipo', 'text', (r) => esc(r.team)], ['Sprints', '', (r) => r.sprints.length],
        ['Comprometido', '', (r) => `${nf0.format(r.planned)} h`], ['Completado', '', (r) => `${nf0.format(r.completed)} h`],
        ['Cumplimiento', '', (r) => rateStatus(r.rate)],
        ['Por sprint', '', (r) => sparkline(new Map(r.sprints.map((s) => [s.path, s.rate * 100])), r.sprints.map((s) => s.path), 110, 26)],
      ],
      rows,
      { href: (r) => `#/predictibilidad/${enc(r.team)}` }
    )}</div>`;
  barChart($('#c-pred'), rows.map((r) => r.team), [{ label: 'Cumplimiento', data: rows.map((r) => Math.round(r.rate * 100)), color: '--series-1' }], {
    horizontal: true, unit: '%', max: 100,
    onClick: (i) => (location.hash = `#/predictibilidad/${enc(rows[i].team)}`),
  });
}
function viewSprint(team, path) {
  const s = M.sprints[path] || { name: path };
  const done = M.tasks.filter((t) => t.iter === path).map((t) => ({ ...t, st: 'Done' }));
  const open = M.open.filter((t) => t.iter === path).map((t) => ({ ...t, st: t.state, hours: 0 }));
  const rows = [...open, ...done];
  const pl = rows.reduce((a, t) => a + t.estimate, 0);
  const co = done.reduce((a, t) => a + t.estimate, 0);
  setHeader(`Sprint ${s.name}`, `${esc(team)} · ${s.start || ''} al ${s.finish || ''}`, [['Predictibilidad', '#/predictibilidad'], [team, `#/predictibilidad/${enc(team)}`], [s.name]]);
  const byPerson = sumBy(open, (t) => t.person);
  $('#view').innerHTML = `
    ${kpis([
      ['Cumplimiento', pct(pl ? co / pl : null), ''],
      ['Comprometido', `${nf0.format(pl)} h`, `${rows.length} Tasks`],
      ['Completado', `${nf0.format(co)} h`, `${done.length} Tasks · ${nf0.format(done.reduce((a, t) => a + t.hours, 0))} h reales`],
      ['Quedó abierto', `${nf0.format(pl - co)} h`, `${open.length} Tasks`],
    ])}
    <div class="grid cols-2" style="margin-bottom:16px">
      <div class="card"><div class="card-head"><h2>Lo que quedó abierto, por persona</h2><span class="muted small">horas estimadas</span></div>${barList(
        open.length ? [...open.reduce((m, t) => m.set(t.person, (m.get(t.person) || 0) + t.estimate), new Map())].sort((a, b) => b[1] - a[1]) : [],
        { name: (k) => (k ? personName(k) : 'Sin asignar') }
      )}</div>
      <div class="card"><div class="card-head"><h2>Completado por persona</h2><span class="muted small">horas reales</span></div>${barList(sumBy(done, (t) => t.person), { name: personName })}</div>
    </div>
    <div class="card">${table(
      [
        ['Estado', 'text', (t) => (t.st === 'Done' ? status('good', 'Cerrada') : status('warn', esc(t.st)))],
        ['Task', 'text wrap', (t) => adoLink(t.id, t.title || t.id)], ['Persona', 'text', (t) => esc(t.person ? personName(t.person) : 'Sin asignar')],
        ['Cliente', 'text', (t) => esc(clientName(t.client))], ['Estimado', '', (t) => (t.estimate ? nf1.format(t.estimate) : '–')],
        ['Horas reales', '', (t) => (t.hours ? nf1.format(t.hours) : '–')],
      ],
      rows
    )}</div>`;
  void byPerson;
}

// ---------- 2. Capacidad vs. carga ----------
function capacityRows() {
  const t0 = today();
  return M.capacity
    .filter((c) => c.iteration.finish >= new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10))
    .map((c) => {
      const path = c.iteration.path;
      const done = M.tasks.filter((t) => t.iter === path);
      const open = M.open.filter((t) => t.iter === path);
      const people = new Map(c.members.map((m) => [m.key, { ...m, done: 0, remaining: 0, tasks: 0 }]));
      for (const t of done) {
        if (!people.has(t.person)) people.set(t.person, { key: t.person, name: personName(t.person), capacity: 0, capacityLeft: 0, perDay: 0, days: 0, done: 0, remaining: 0, tasks: 0, extra: true });
        const p = people.get(t.person); p.done += t.hours; p.tasks++;
      }
      for (const t of open) {
        const k = t.person || '';
        if (!people.has(k)) people.set(k, { key: k, name: k ? personName(k) : 'Sin asignar', capacity: 0, capacityLeft: 0, perDay: 0, days: 0, done: 0, remaining: 0, tasks: 0, extra: true });
        const p = people.get(k); p.remaining += t.remaining || t.estimate; p.tasks++;
      }
      const members = [...people.values()].map((p) => ({ ...p, load: p.done + p.remaining, util: p.capacity ? (p.done + p.remaining) / p.capacity : null }));
      // El uso del equipo compara solo a quienes tienen capacidad cargada en este equipo.
      const withCap = members.filter((m) => m.capacity > 0);
      const cap = withCap.reduce((a, m) => a + m.capacity, 0);
      const load = withCap.reduce((a, m) => a + m.load, 0);
      const outside = members.filter((m) => !m.capacity).reduce((a, m) => a + m.load, 0);
      return { team: c.team, iteration: c.iteration, current: c.iteration.finish >= t0, members, cap, load, outside, done: withCap.reduce((a, m) => a + m.done, 0), remaining: withCap.reduce((a, m) => a + m.remaining, 0), util: cap ? load / cap : null };
    });
}
function utilStatus(u) {
  if (u == null) return status('warn', 'Sin capacidad cargada');
  if (u > 1.1) return status('crit', `${pct(u)} sobrecargado`);
  if (u < 0.7) return status('warn', `${pct(u)} con poca carga`);
  return status('good', pct(u));
}
function viewCapacity(team) {
  renderNav('capacity');
  const rows = capacityRows();
  const note = 'Capacidad = horas por día × días hábiles del sprint actual, según la capacidad cargada en Azure DevOps (descuenta días libres). Carga = horas cerradas en el sprint + trabajo restante de las Tasks abiertas.';
  if (team) {
    const r = rows.find((x) => x.team === team);
    if (!r) { $('#view').innerHTML = '<div class="empty">Este equipo no tiene sprint actual con capacidad cargada.</div>'; return; }
    const ms = r.members.sort((a, b) => (b.util ?? 9) - (a.util ?? 9));
    setHeader(`Capacidad: ${team}`, `Sprint ${esc(r.iteration.name)} · ${r.iteration.start} al ${r.iteration.finish}`, [['Capacidad', '#/capacidad'], [team]]);
    $('#view').innerHTML = `
      ${kpis([
        ['Uso de la capacidad', pct(r.util), 'carga ÷ capacidad'],
        ['Capacidad', `${nf0.format(r.cap)} h`, `${r.members.filter((m) => m.capacity).length} personas`],
        ['Cerrado', `${nf0.format(r.done)} h`, 'en este sprint'],
        ['Pendiente', `${nf0.format(r.remaining)} h`, 'trabajo restante'],
        ['Sobrecargados', nf0.format(ms.filter((m) => m.util > 1.1).length), 'más de 110%'],
        ['Carga sin capacidad', `${nf0.format(r.outside)} h`, 'de personas sin capacidad en este equipo'],
      ])}
      ${chartCard('c-cap', 'Capacidad vs. carga por persona', 'Clic en una persona para ver su detalle', Math.max(220, ms.length * 30))}
      <div class="card">${table(
        [
          ['Persona', 'text', (m) => `${m.key ? avatar(m.key, 'sm') : ''} ${esc(m.name)}`], ['h/día', '', (m) => (m.perDay ? nf1.format(m.perDay) : '–')],
          ['Capacidad', '', (m) => `${nf0.format(m.capacity)} h`], ['Cerrado', '', (m) => `${nf1.format(m.done)} h`],
          ['Pendiente', '', (m) => `${nf1.format(m.remaining)} h`], ['Uso', 'text', (m) => utilStatus(m.util)],
        ],
        ms,
        { href: (m) => (m.key ? `#/equipo/${enc(team)}/persona/${enc(m.key)}` : '') }
      )}</div>`;
    barChart($('#c-cap'), ms.map((m) => m.name), [
      { label: 'Capacidad', data: ms.map((m) => m.capacity), color: '--other', stack: 'cap' },
      { label: 'Cerrado', data: ms.map((m) => m.done), color: '--series-1', stack: 'carga' },
      { label: 'Pendiente', data: ms.map((m) => m.remaining), color: '--series-4', stack: 'carga' },
    ], { horizontal: true, stacked: true, onClick: (i) => ms[i].key && (location.hash = `#/equipo/${enc(team)}/persona/${enc(ms[i].key)}`) });
    return;
  }
  const sorted = [...rows].sort((a, b) => (b.util ?? 0) - (a.util ?? 0));
  const cap = rows.reduce((a, r) => a + r.cap, 0);
  const load = rows.reduce((a, r) => a + r.load, 0);
  setHeader('Capacidad vs. carga', note);
  $('#view').innerHTML = `
    ${kpis([
      ['Uso de la capacidad', pct(cap ? load / cap : null), 'sprint actual, todos los equipos'],
      ['Capacidad', `${nf0.format(cap)} h`, ''],
      ['Carga', `${nf0.format(load)} h`, 'cerrado + pendiente'],
      ['Personas sobrecargadas', nf0.format(rows.reduce((a, r) => a + r.members.filter((m) => m.util > 1.1).length, 0)), 'más de 110%'],
      ['Con poca carga', nf0.format(rows.reduce((a, r) => a + r.members.filter((m) => m.util != null && m.util < 0.7).length, 0)), 'menos de 70%'],
    ])}
    ${chartCard('c-cap', 'Uso de la capacidad por equipo', 'Clic en un equipo para ver a su gente', Math.max(220, rows.length * 30))}
    <div class="card">${table(
      [
        ['Equipo', 'text', (r) => esc(r.team)], ['Sprint', 'text', (r) => `${esc(r.iteration.name)}${r.current ? '' : ' <span class="pill">anterior</span>'}`],
        ['Capacidad', '', (r) => `${nf0.format(r.cap)} h`], ['Cerrado', '', (r) => `${nf0.format(r.done)} h`],
        ['Pendiente', '', (r) => `${nf0.format(r.remaining)} h`], ['Uso', 'text', (r) => utilStatus(r.util)],
      ],
      sorted,
      { href: (r) => `#/capacidad/${enc(r.team)}` }
    )}</div>`;
  barChart($('#c-cap'), sorted.map((r) => r.team), [
    { label: 'Capacidad', data: sorted.map((r) => r.cap), color: '--other', stack: 'cap' },
    { label: 'Cerrado', data: sorted.map((r) => r.done), color: '--series-1', stack: 'carga' },
    { label: 'Pendiente', data: sorted.map((r) => r.remaining), color: '--series-4', stack: 'carga' },
  ], { horizontal: true, stacked: true, onClick: (i) => (location.hash = `#/capacidad/${enc(sorted[i].team)}`) });
}

// ---------- 3. Hitos por vencer y revenue en riesgo ----------
function milestoneRows() {
  const t0 = today();
  const in30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  return M.milestones
    .filter((m) => !['Removed', 'Rejected'].includes(m.state))
    .map((m) => {
      const epic = epicById.get(m.epic);
      const client = m.client || epic?.client || '';
      const done = m.achieved || ['Done', 'Achieved'].includes(m.state);
      let st = 'futuro';
      if (done) st = 'logrado';
      else if (!m.committed) st = 'sinfecha';
      else if (m.committed < t0) st = 'vencido';
      else if (m.committed <= in30) st = 'porvencer';
      const late = st === 'vencido' ? Math.round((Date.parse(t0) - Date.parse(m.committed)) / 86400000) : null;
      return { ...m, client, epicTitle: epic?.title || '', st, late, month: (m.committed || '').slice(0, 7) };
    });
}
const MS_LABEL = { logrado: ['good', 'Logrado'], vencido: ['crit', 'Vencido'], porvencer: ['warn', 'Vence en 30 días'], futuro: ['', 'Comprometido'], sinfecha: ['', 'Sin fecha'] };
function viewMilestones() {
  renderNav('milestones');
  const f = (state.ms ||= { client: '', month: '', status: 'riesgo' });
  const all = milestoneRows();
  const t0 = today();
  // Meses: 6 hacia atrás y 6 hacia adelante.
  const months = [];
  for (let i = -6; i <= 6; i++) { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + i); months.push(d.toISOString().slice(0, 7)); }
  const scoped = all.filter((m) => !f.client || m.client === f.client);
  const sum = (arr) => arr.reduce((a, m) => a + m.amount, 0);
  const cur = [...new Set(all.map((m) => m.currency).filter(Boolean))];
  const money = (v) => `${nf0.format(v)}${cur.length === 1 ? ` <small class="muted">${esc(cur[0])}</small>` : ''}`;
  const late = scoped.filter((m) => m.st === 'vencido');
  const soon = scoped.filter((m) => m.st === 'porvencer');
  const statusFilter = { riesgo: (m) => m.st === 'vencido' || m.st === 'porvencer', pendientes: (m) => m.st !== 'logrado', todos: () => true }[f.status];
  const rows = scoped
    .filter((m) => (!f.month || m.month === f.month) && statusFilter(m))
    .sort((a, b) => (b.late ?? -1) - (a.late ?? -1) || (a.committed || '9').localeCompare(b.committed || '9'));
  const clients = [...new Set(all.map((m) => m.client).filter(Boolean))].sort((a, b) => clientName(a).localeCompare(clientName(b), 'es'));
  setHeader('Hitos por vencer y revenue en riesgo', 'Hitos (Milestone) de cada programa, por fecha comprometida. Vencido = fecha pasada sin lograr.');
  $('#view').innerHTML = `
    ${kpis([
      ['Revenue vencido', money(sum(late)), `${late.length} hitos sin lograr`],
      ['Vence en 30 días', money(sum(soon)), `${soon.length} hitos`],
      ['Pendiente total', money(sum(scoped.filter((m) => m.st !== 'logrado'))), `${scoped.filter((m) => m.st !== 'logrado').length} hitos`],
      ['Logrado (6 meses)', money(sum(scoped.filter((m) => m.st === 'logrado' && m.month >= months[0]))), ''],
    ])}
    ${chartCard('c-ms', 'Monto de hitos por mes comprometido', 'Clic en un mes para filtrar la tabla')}
    <div class="card">
      <div class="toolbar">
        <select id="ms-client"><option value="">Todos los clientes</option>${clients.map((c) => `<option value="${esc(c)}">${esc(clientName(c))}</option>`).join('')}</select>
        <div class="seg" id="ms-status">
          <button data-v="riesgo">En riesgo</button><button data-v="pendientes">Pendientes</button><button data-v="todos">Todos</button>
        </div>
        ${f.month ? `<button id="ms-month" class="ghost">Mes ${esc(f.month)} ✕</button>` : ''}
      </div>
      ${table(
        [
          ['Estado', 'text', (m) => { const [k, l] = MS_LABEL[m.st]; return k ? status(k, l) : `<span class="pill">${l}</span>`; }],
          ['Hito', 'text wrap', (m) => adoLink(m.id, m.title)], ['Cliente', 'text', (m) => esc(clientName(m.client))],
          ['Programa', 'text wrap', (m) => (m.epic ? adoLink(m.epic, m.epicTitle) : '–')],
          ['Monto', '', (m) => `${nf0.format(m.amount)} <small class="muted">${esc(m.currency)}</small>`],
          ['Comprometido', '', (m) => esc(m.committed || '–')], ['Atraso', '', (m) => (m.late != null ? `${m.late} días` : '–')],
        ],
        rows,
        { empty: 'No hay hitos con estos filtros.', foot: ['', `${rows.length} hitos`, '', '', money(sum(rows)), '', ''] }
      )}
    </div>`;
  $('#ms-client').value = f.client;
  $('#ms-client').addEventListener('change', (e) => { f.client = e.target.value; route(); });
  document.querySelectorAll('#ms-status button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.v === f.status));
    b.addEventListener('click', () => { f.status = b.dataset.v; route(); });
  });
  $('#ms-month')?.addEventListener('click', () => { f.month = ''; route(); });
  const byMonth = (st) => months.map((mo) => sum(scoped.filter((m) => m.month === mo && st(m))));
  barChart($('#c-ms'), months.map((m) => `${m.slice(5)}/${m.slice(2, 4)}`), [
    { label: 'Logrado', data: byMonth((m) => m.st === 'logrado'), color: '--good', stack: 's' },
    { label: 'Vencido', data: byMonth((m) => m.st === 'vencido'), color: '--critical', stack: 's' },
    { label: 'Pendiente', data: byMonth((m) => m.st === 'porvencer' || m.st === 'futuro'), color: '--series-1', stack: 's' },
  ], { unit: cur.length === 1 ? cur[0] : '', stacked: true, onClick: (i) => { f.month = months[i]; f.status = 'todos'; route(); } });
  void t0;
}

// ---------- 4. Rentabilidad por cliente ----------
function clientRows() {
  const by = new Map();
  for (const e of M.epics) {
    if (!(e.revenue > 0 && e.soldHours > 0 && e.realHours > 0) || e.currency !== 'USD') continue;
    if (!by.has(e.client)) by.set(e.client, { client: e.client, revenue: 0, sold: 0, real: 0, programs: [] });
    const c = by.get(e.client);
    c.revenue += e.revenue; c.sold += e.soldHours; c.real += e.realHours; c.programs.push(e);
  }
  return [...by.values()].map((c) => ({
    ...c, name: clientName(c.client), rateSold: c.revenue / c.sold, rateReal: c.revenue / c.real, dev: c.sold / c.real - 1,
  }));
}
const devHtml = (v) => {
  if (v == null || !Number.isFinite(v)) return '–';
  const cls = v <= -0.1 ? 'bad' : v >= 0.1 ? 'good' : 'warn';
  return `<span class="${cls}">${v <= -0.1 ? '▼' : v >= 0.1 ? '▲' : '●'} ${v > 0 ? '+' : ''}${nf0.format(v * 100)}%</span>`;
};
function viewClients(client) {
  renderNav('clients');
  const rows = clientRows();
  if (client) return viewClient(client, rows.find((r) => r.client === client));
  const top = [...rows].sort((a, b) => b.revenue - a.revenue).slice(0, 15).sort((a, b) => a.dev - b.dev);
  const rev = rows.reduce((a, r) => a + r.revenue, 0);
  const sold = rows.reduce((a, r) => a + r.sold, 0);
  const real = rows.reduce((a, r) => a + r.real, 0);
  setHeader('Rentabilidad por cliente', 'Suma de los programas (Epics) en USD con revenue y horas cargadas. Desvío = valor hora real vs. vendido.');
  $('#view').innerHTML = `
    ${kpis([
      ['Clientes', nf0.format(rows.length), ''],
      ['Valor hora vendido', `${nf2.format(rev / sold)} <small class="muted">USD</small>`, 'ponderado'],
      ['Valor hora real', `${nf2.format(rev / real)} <small class="muted">USD</small>`, 'ponderado'],
      ['Desvío', devHtml(sold / real - 1), 'real vs. vendido'],
      ['Clientes bajo lo vendido', nf0.format(rows.filter((r) => r.dev <= -0.1).length), '10% o más por debajo'],
    ])}
    ${chartCard('c-cli', 'Desvío del valor hora, 15 clientes con más revenue', 'Clic en un cliente para ver sus programas', 420)}
    <div class="card">${table(
      [
        ['Cliente', 'text', (r) => esc(r.name)], ['Programas', '', (r) => r.programs.length], ['Revenue', '', (r) => nf0.format(r.revenue)],
        ['Horas vend.', '', (r) => nf0.format(r.sold)], ['Horas reales', '', (r) => nf0.format(r.real)],
        ['Valor hora vend.', '', (r) => nf2.format(r.rateSold)], ['Valor hora real', '', (r) => nf2.format(r.rateReal)],
        ['Desvío', '', (r) => devHtml(r.dev)],
      ],
      [...rows].sort((a, b) => b.revenue - a.revenue),
      { href: (r) => `#/rentabilidad/${enc(r.client)}` }
    )}</div>`;
  barChart($('#c-cli'), top.map((r) => r.name), [{
    label: 'Desvío', data: top.map((r) => Math.round(r.dev * 100)),
    color: top.map((r) => (r.dev < 0 ? '--series-8' : '--series-1')),
  }], { horizontal: true, unit: '%', onClick: (i) => (location.hash = `#/rentabilidad/${enc(top[i].client)}`) });
}
// ---------- Historia completa (cliente / programa) ----------
const histCache = new Map();
async function loadHistory(kind, key) {
  const k = `${kind}:${key}`;
  if (!histCache.has(k)) {
    histCache.set(k, fetch(`api/history/${kind}/${enc(key)}`).then(async (r) => {
      const d = await r.json();
      if (!r.ok) { histCache.delete(k); throw new Error(d.error || r.statusText); }
      return d;
    }));
  }
  return histCache.get(k);
}
// Pinta una vista que depende de la historia: muestra "cargando" y descarta la respuesta si el usuario ya navegó a otra parte.
async function withHistory(kind, key, paint) {
  const hash = location.hash;
  $('#view').innerHTML = '<div class="empty">Trayendo la historia completa desde Azure DevOps…</div>';
  try {
    const h = await loadHistory(kind, key);
    if (location.hash !== hash) return;
    paint(h);
  } catch (err) {
    if (location.hash === hash) $('#view').innerHTML = `<div class="empty">No se pudo traer la historia: ${esc(err.message)}</div>`;
  }
}
function monthsOf(tasks) {
  const ms = [...new Set(tasks.map((t) => t.month).filter(Boolean))].sort();
  if (!ms.length) return [];
  const out = [];
  for (let d = new Date(ms[0] + '-01T00:00:00Z'); d.toISOString().slice(0, 7) <= ms[ms.length - 1]; d.setUTCMonth(d.getUTCMonth() + 1)) out.push(d.toISOString().slice(0, 7));
  return out;
}
const hName = (h, k) => h.people[k] || personName(k) || k || 'Sin asignar';
function historyBlocks(h, tasks, { chartId, extraTitle = '' }) {
  const months = monthsOf(tasks);
  const sel = state.histMonth && months.includes(state.histMonth) ? state.histMonth : null;
  const shown = (sel ? tasks.filter((t) => t.month === sel) : tasks).sort((a, b) => b.closed.localeCompare(a.closed));
  const html = `
    ${chartCard(chartId, `Horas cargadas por mes${extraTitle}`, 'Toda la historia · clic en un mes para ver sus Tasks')}
    <div class="grid cols-2" style="margin-bottom:16px">
      <div class="card"><div class="card-head"><h2>Personas</h2><span class="muted small">${sel ? 'en ' + sel : 'toda la historia'}</span></div>${barList(sumBy(shown, (t) => t.person), { name: (k) => hName(h, k), limit: 10 })}</div>
      <div class="card"><div class="card-head"><h2>Equipos</h2><span class="muted small">${sel ? 'en ' + sel : 'toda la historia'}</span></div>${barList(sumBy(shown, (t) => t.team), { href: (k) => `#/equipo/${enc(k)}` })}</div>
    </div>
    <div class="card"><div class="card-head"><h2>Tasks cerradas ${sel ? `en ${sel} <button class="ghost small" id="hist-clear">Ver todas ✕</button>` : ''}</h2><span class="muted small">${shown.length > 200 ? `200 más recientes de ${nf0.format(shown.length)}` : `${nf0.format(shown.length)} Tasks`}</span></div>${table(
      [
        ['Cerrada', 'text', (t) => esc(t.closed)], ['Task', 'text wrap', (t) => adoLink(t.id, t.title || t.id)],
        ['Persona', 'text', (t) => esc(hName(h, t.person))], ['Equipo', 'text', (t) => esc(t.team)],
        ['Programa', 'text wrap', (t) => (t.epic ? `<a class="ext" href="#/programa/${t.epic}">${esc(h.epics[t.epic] || epicName(t.epic))}</a>` : '–')],
        ['Horas', '', (t) => nf1.format(t.hours)],
      ],
      shown.slice(0, 200)
    )}</div>`;
  const after = () => {
    const byM = new Map();
    for (const t of tasks) byM.set(t.month, (byM.get(t.month) || 0) + t.hours);
    barChart($(`#${chartId}`), months.map((m) => `${m.slice(5)}/${m.slice(2, 4)}`), [{
      label: 'Horas', data: months.map((m) => byM.get(m) || 0),
      color: months.map((m) => (sel && m !== sel ? '--other' : '--series-1')),
    }], { onClick: (i) => { state.histMonth = months[i] === sel ? null : months[i]; route(); } });
    $('#hist-clear')?.addEventListener('click', () => { state.histMonth = null; route(); });
  };
  return { html, after };
}
const sumH = (tasks) => tasks.reduce((a, t) => a + t.hours, 0);
const span = (tasks) => {
  const d = tasks.map((t) => t.closed).filter(Boolean).sort();
  return d.length ? `${d[0]} al ${d[d.length - 1]}` : 'sin Tasks cerradas';
};

function viewClient(client, r) {
  const name = clientName(client);
  setHeader(name, 'Toda la historia del cliente: no depende del período elegido', [['Rentabilidad', '#/rentabilidad'], [name]]);
  withHistory('client', client, (h) => {
    const progs = M.epics.filter((e) => e.client === client).sort((a, b) => b.revenue - a.revenue);
    const byEpic = new Map();
    for (const t of h.tasks) if (t.epic) byEpic.set(t.epic, (byEpic.get(t.epic) || 0) + t.hours);
    const ms = milestoneRows().filter((m) => m.client === client && m.st !== 'logrado');
    const blocks = historyBlocks(h, h.tasks, { chartId: 'c-hist' });
    $('#view').innerHTML = `
      ${kpis([
        ['Revenue', r ? `${nf0.format(r.revenue)} <small class="muted">USD</small>` : '–', `${progs.length} programas`],
        ['Valor hora vendido', r ? nf2.format(r.rateSold) : '–', 'Revenue ÷ horas vendidas'],
        ['Valor hora real', r ? nf2.format(r.rateReal) : '–', 'Revenue ÷ horas reales'],
        ['Desvío', r ? devHtml(r.dev) : '–', 'real vs. vendido'],
        ['Horas cargadas', nf0.format(sumH(h.tasks)), `${nf0.format(h.tasks.length)} Tasks · ${span(h.tasks)}`],
      ])}
      <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Programas</h2><span class="muted small">Clic para ver el detalle del programa</span></div>${table(
        [
          ['Programa', 'text wrap', (e) => esc(e.title)], ['Estado', 'text', (e) => esc(e.state)],
          ['Revenue', '', (e) => (e.revenue ? `${nf0.format(e.revenue)} <small class="muted">${esc(e.currency)}</small>` : '–')],
          ['Horas vend.', '', (e) => nf0.format(e.soldHours)], ['Horas reales', '', (e) => nf0.format(e.realHours)],
          ['Valor hora vend.', '', (e) => (e.rateSold ? nf2.format(e.rateSold) : '–')], ['Valor hora real', '', (e) => (e.rateReal ? nf2.format(e.rateReal) : '–')],
          ['Desvío', '', (e) => devHtml(e.rateDeviation)], ['Horas en Tasks', '', (e) => (byEpic.get(e.id) ? nf0.format(byEpic.get(e.id)) : '–')],
          ['Avance', '', (e) => (e.progress ? e.progress + '%' : '–')],
        ],
        progs,
        { href: (e) => `#/programa/${e.id}` }
      )}</div>
      ${blocks.html}
      <div class="card" style="margin-top:16px"><div class="card-head"><h2>Hitos pendientes</h2></div>${table(
        [
          ['Estado', 'text', (m) => { const [k, l] = MS_LABEL[m.st]; return k ? status(k, l) : `<span class="pill">${l}</span>`; }],
          ['Hito', 'text wrap', (m) => adoLink(m.id, m.title)], ['Monto', '', (m) => `${nf0.format(m.amount)} <small class="muted">${esc(m.currency)}</small>`],
          ['Comprometido', '', (m) => esc(m.committed || '–')],
        ],
        ms.sort((a, b) => (a.committed || '9').localeCompare(b.committed || '9')),
        { empty: 'No hay hitos pendientes.' }
      )}</div>`;
    blocks.after();
  });
}

function viewProgram(id) {
  renderNav('finance');
  const e = epicById.get(Number(id));
  const title = e?.title || `Programa ${id}`;
  setHeader(title, `${e ? esc(clientName(e.client)) + ' · ' : ''}Toda la historia del programa: no depende del período elegido`,
    [['Valor hora por programa', '#/valor-hora'], ...(e?.client ? [[clientName(e.client), `#/rentabilidad/${enc(e.client)}`]] : []), [title]]);
  withHistory('epic', id, (h) => {
    const ms = milestoneRows().filter((m) => m.epic === Number(id)).sort((a, b) => (a.committed || '9').localeCompare(b.committed || '9'));
    const blocks = historyBlocks(h, h.tasks, { chartId: 'c-hist' });
    const msAmount = ms.reduce((a, m) => a + m.amount, 0);
    $('#view').innerHTML = `
      ${kpis([
        ['Revenue', e?.revenue ? `${nf0.format(e.revenue)} <small class="muted">${esc(e.currency)}</small>` : '–', e?.programType || e?.serviceType || ''],
        ['Valor hora vendido', e?.rateSold ? nf2.format(e.rateSold) : '–', `${nf0.format(e?.soldHours || 0)} h vendidas`],
        ['Valor hora real', e?.rateReal ? nf2.format(e.rateReal) : '–', `${nf0.format(e?.realHours || 0)} h reales (Epic)`],
        ['Desvío', devHtml(e?.rateDeviation), 'real vs. vendido'],
        ['Horas en Tasks cerradas', nf0.format(sumH(h.tasks)), `${nf0.format(h.tasks.length)} Tasks · ${span(h.tasks)}`],
        ['Avance', e?.progress ? `${e.progress}%` : '–', e ? esc(e.state) : ''],
      ])}
      <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Hitos</h2><span class="muted small">${ms.length} hitos · ${nf0.format(msAmount)} en total</span></div>${table(
        [
          ['Estado', 'text', (m) => { const [k, l] = MS_LABEL[m.st]; return k ? status(k, l) : `<span class="pill">${l}</span>`; }],
          ['Hito', 'text wrap', (m) => adoLink(m.id, m.title)], ['Monto', '', (m) => `${nf0.format(m.amount)} <small class="muted">${esc(m.currency)}</small>`],
          ['Comprometido', '', (m) => esc(m.committed || '–')], ['Logrado', '', (m) => esc(m.achieved || '–')],
        ],
        ms,
        { empty: 'Este programa no tiene hitos.' }
      )}</div>
      ${blocks.html}
      ${e ? `<p class="muted small" style="margin-top:12px">${adoLink(e.id, 'Abrir el Epic en Azure DevOps')}</p>` : ''}`;
    blocks.after();
  });
}

// ---------- 5. Calidad de la carga ----------
const ISSUES = [
  ['noProgram', 'Sin programa', (t) => !t.epic],
  ['noClient', 'Sin cliente', (t) => !t.client],
  ['noReal', 'Sin horas completadas', (t) => t.hoursSource !== 'real'],
  ['noEstimate', 'Sin estimación', (t) => !t.estimate],
  ['noSprint', 'Fuera de sprint', (t) => !t.iter],
];
function qualityOf(tasks) {
  const hours = tasks.reduce((a, t) => a + t.hours, 0);
  const out = { tasks: tasks.length, hours };
  for (const [k, , fn] of ISSUES) {
    const bad = tasks.filter(fn);
    out[k] = { n: bad.length, hours: bad.reduce((a, t) => a + t.hours, 0), pct: tasks.length ? bad.length / tasks.length : 0 };
  }
  out.score = tasks.length ? tasks.filter((t) => ISSUES.every(([, , fn]) => !fn(t))).length / tasks.length : null;
  return out;
}
const qPct = (q) => (q.pct >= 0.25 ? `<span class="bad">${pct(q.pct)}</span>` : q.pct >= 0.1 ? `<span class="warn">${pct(q.pct)}</span>` : pct(q.pct));
const qCols = (label) => [
  [label, 'text', (r) => r.label],
  ['Tasks', '', (r) => nf0.format(r.q.tasks)],
  ['Completas', '', (r) => pct(r.q.score)],
  ...ISSUES.map(([k, l]) => [l, '', (r) => qPct(r.q[k])]),
];
function viewQuality(team, person) {
  renderNav('quality');
  const p = period();
  const base = M.tasks.filter((t) => p.set.has(t.week) && billingOk(t));
  const note = `Tasks cerradas en las últimas ${p.weeks.length} semanas. "Completas" = sin ninguno de los problemas de la tabla.`;
  if (team && person) {
    const ts = base.filter((t) => t.team === team && t.person === person);
    const name = personName(person);
    setHeader(`Calidad de carga: ${name}`, note, [['Calidad de carga', '#/calidad'], [team, `#/calidad/${enc(team)}`], [name]]);
    const bad = ts.filter((t) => ISSUES.some(([, , fn]) => fn(t)));
    $('#view').innerHTML = `
      ${kpis([['Tasks completas', pct(qualityOf(ts).score), `${ts.length - bad.length} de ${ts.length}`], ...ISSUES.slice(0, 4).map(([k, l]) => [l, nf0.format(qualityOf(ts)[k].n), 'Tasks'])])}
      <div class="card"><div class="card-head"><h2>Tasks para corregir</h2><span class="muted small">${bad.length} Tasks</span></div>${table(
        [
          ['Cerrada', 'text', (t) => esc(t.closed)], ['Task', 'text wrap', (t) => adoLink(t.id, t.title || t.id)],
          ['Problemas', 'text wrap', (t) => ISSUES.filter(([, , fn]) => fn(t)).map(([, l]) => `<span class="pill">${l}</span>`).join(' ')],
          ['Horas', '', (t) => nf1.format(t.hours)],
        ],
        bad.sort((a, b) => b.closed.localeCompare(a.closed)),
        { empty: 'Todo en orden.' }
      )}</div>`;
    return;
  }
  if (team) {
    const ts = base.filter((t) => t.team === team);
    const people = [...new Set(ts.map((t) => t.person))].map((k) => ({ key: k, label: `${avatar(k, 'sm')} ${esc(personName(k))}`, q: qualityOf(ts.filter((t) => t.person === k)) }))
      .sort((a, b) => (a.q.score ?? 1) - (b.q.score ?? 1));
    const q = qualityOf(ts);
    setHeader(`Calidad de carga: ${team}`, note, [['Calidad de carga', '#/calidad'], [team]]);
    $('#view').innerHTML = `
      ${kpis([['Tasks completas', pct(q.score), `${nf0.format(q.tasks)} Tasks`], ...ISSUES.slice(0, 4).map(([k, l]) => [l, pct(q[k].pct), `${nf0.format(q[k].hours)} h`])])}
      <div class="card"><div class="card-head"><h2>Por persona</h2><span class="muted small">Clic para ver qué corregir</span></div>${table(qCols('Persona'), people, { href: (r) => `#/calidad/${enc(team)}/${enc(r.key)}` })}</div>`;
    return;
  }
  const teams = [...new Set(base.map((t) => t.team))].map((k) => ({ key: k, label: esc(k), q: qualityOf(base.filter((t) => t.team === k)) }))
    .sort((a, b) => (a.q.score ?? 1) - (b.q.score ?? 1));
  const q = qualityOf(base);
  const unassigned = Object.values(M.unassigned || {}).reduce((a, b) => a + b, 0);
  setHeader('Calidad de la carga', note);
  $('#view').innerHTML = `
    ${kpis([
      ['Tasks completas', pct(q.score), `${nf0.format(q.tasks)} Tasks cerradas`],
      ['Horas sin programa', pct(q.hours ? q.noProgram.hours / q.hours : null), `${nf0.format(q.noProgram.hours)} h no llegan a un Epic`],
      ['Sin cliente', pct(q.noClient.pct), `${nf0.format(q.noClient.n)} Tasks`],
      ['Sin horas completadas', pct(q.noReal.pct), 'se usa la estimación'],
      ['Cerradas sin asignar', nf0.format(unassigned), 'no se pueden atribuir'],
    ])}
    ${chartCard('c-q', 'Tasks completas por equipo', 'Clic en un equipo para ver por persona', Math.max(240, teams.length * 30))}
    <div class="card">${table(qCols('Equipo'), teams, { href: (r) => `#/calidad/${enc(r.key)}` })}</div>`;
  barChart($('#c-q'), teams.map((t) => t.key), [{ label: 'Tasks completas', data: teams.map((t) => Math.round((t.q.score ?? 0) * 100)), color: '--series-1' }], {
    horizontal: true, unit: '%', max: 100, onClick: (i) => (location.hash = `#/calidad/${enc(teams[i].key)}`),
  });
}
