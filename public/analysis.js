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
      ${plazosCard(e)}
      ${projectionCard(e)}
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
  const note = `Tasks cerradas en ${p.label}. "Completas" = sin ninguno de los problemas de la tabla.`;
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

// ---------- 6. Proyección por programa ----------
const CLOSED_STATES = new Set(['Done', 'Removed', 'Closed', 'Cancelled', 'Rejected']);
function projectionOf(e, pace) {
  const byRemaining = e.completed + e.remaining;
  const byProgress = e.progress > 0 && e.progress < 100 ? e.completed / (e.progress / 100) : null;
  // Se toma el escenario más exigente de los dos (peor caso).
  const projected = Math.max(byRemaining, byProgress || 0) || null;
  const rateFinal = projected && e.revenue ? e.revenue / projected : null;
  const rateSold = e.rateSold || (e.soldHours ? e.revenue / e.soldHours : null);
  const toBurn = projected ? Math.max(0, projected - e.completed) : null;
  const weeks = pace > 0 && toBurn != null ? toBurn / pace : null;
  return {
    byRemaining, byProgress, projected, rateFinal, rateSold, toBurn, pace, weeks,
    end: weeks != null ? new Date(Date.now() + weeks * 7 * 86400000).toISOString().slice(0, 10) : null,
    dev: rateFinal && rateSold ? rateFinal / rateSold - 1 : null,
    overrun: projected && e.soldHours ? projected / e.soldHours - 1 : null,
  };
}
function paceByEpic(weeks = 8) {
  const last = new Date(Date.now() - (((new Date().getUTCDay() + 6) % 7) + 7) * 86400000).toISOString().slice(0, 10);
  const first = new Date(Date.parse(last) - (weeks - 1) * 7 * 86400000).toISOString().slice(0, 10);
  const m = new Map();
  for (const t of M.tasks) if (t.epic && t.week >= first && t.week <= last) m.set(t.epic, (m.get(t.epic) || 0) + t.hours);
  return new Map([...m].map(([k, v]) => [k, v / weeks]));
}
function projectionRows() {
  const pace = paceByEpic();
  return M.epics
    .filter((e) => !CLOSED_STATES.has(e.state) && e.revenue > 0 && e.soldHours > 0 && e.completed > 0)
    .map((e) => ({ ...e, clientName: clientName(e.client), pj: projectionOf(e, pace.get(e.id) || 0) }));
}
function viewProjection() {
  renderNav('projection');
  const rows = projectionRows().sort((a, b) => (a.pj.dev ?? 0) - (b.pj.dev ?? 0));
  const usd = rows.filter((r) => r.currency === 'USD');
  const risk = usd.filter((r) => r.pj.dev != null && r.pj.dev <= -0.1);
  const extra = usd.reduce((a, r) => a + Math.max(0, (r.pj.projected || 0) - r.soldHours), 0);
  setHeader('Proyección por programa', 'Programas activos. Total proyectado = el peor escenario entre (consumido + restante) y (consumido ÷ % de avance). Ritmo = horas cargadas por semana en las últimas 8 semanas.');
  const top = rows.filter((r) => r.pj.dev != null).slice(0, 15);
  $('#view').innerHTML = `
    ${kpis([
      ['Programas activos', nf0.format(rows.length), 'con revenue y horas consumidas'],
      ['Terminarían bajo lo vendido', nf0.format(risk.length), 'valor hora final 10% o más abajo'],
      ['Revenue de esos programas', `${nf0.format(risk.reduce((a, r) => a + r.revenue, 0))} <small class="muted">USD</small>`, ''],
      ['Horas por encima de lo vendido', `${nf0.format(extra)} h`, 'proyectadas, programas en USD'],
    ])}
    ${chartCard('c-proj', 'Valor hora final proyectado vs. vendido: los 15 más desviados', 'Clic en un programa para ver su detalle', 460)}
    <div class="card"><div class="card-head"><h2>Programas activos</h2><span class="muted small">Clic para ver el detalle del programa</span></div>${table(
      [
        ['Programa', 'text wrap', (r) => esc(r.title)], ['Cliente', 'text', (r) => esc(r.clientName)],
        ['Revenue', '', (r) => `${nf0.format(r.revenue)} <small class="muted">${esc(r.currency)}</small>`],
        ['Horas vend.', '', (r) => nf0.format(r.soldHours)], ['Consumidas', '', (r) => nf0.format(r.completed)],
        ['Avance', '', (r) => (r.progress ? r.progress + '%' : '–')], ['Total proyectado', '', (r) => (r.pj.projected ? nf0.format(r.pj.projected) : '–')],
        ['Valor hora vend.', '', (r) => (r.pj.rateSold ? nf2.format(r.pj.rateSold) : '–')], ['Valor hora final', '', (r) => (r.pj.rateFinal ? nf2.format(r.pj.rateFinal) : '–')],
        ['Desvío', '', (r) => devHtml(r.pj.dev)], ['Ritmo', '', (r) => (r.pj.pace ? `${nf1.format(r.pj.pace)} h/sem` : '–')],
        ['Fin estimado', '', (r) => (r.pj.end ? esc(r.pj.end) : r.pj.toBurn ? 'sin ritmo' : '–')],
      ],
      rows,
      { href: (r) => `#/programa/${r.id}` }
    )}</div>`;
  barChart($('#c-proj'), top.map((r) => r.title), [{
    label: 'Desvío del valor hora final', data: top.map((r) => Math.round(r.pj.dev * 100)),
    color: top.map((r) => (r.pj.dev < 0 ? '--series-8' : '--series-1')),
  }], { horizontal: true, unit: '%', onClick: (i) => (location.hash = `#/programa/${top[i].id}`) });
}
function projectionCard(e) {
  if (!e || CLOSED_STATES.has(e.state) || !e.completed) return '';
  const pj = projectionOf(e, paceByEpic().get(e.id) || 0);
  return `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Proyección al ritmo actual</h2><span class="muted small">peor escenario entre restante y % de avance</span></div>
    <section class="kpis" style="margin:0">
      ${[
        ['Total proyectado', pj.projected ? `${nf0.format(pj.projected)} h` : '–', `vendidas: ${nf0.format(e.soldHours)} h`],
        ['Valor hora final', pj.rateFinal ? nf2.format(pj.rateFinal) : '–', `vendido: ${pj.rateSold ? nf2.format(pj.rateSold) : '–'}`],
        ['Desvío final', devHtml(pj.dev), 'vs. valor hora vendido'],
        ['Ritmo', pj.pace ? `${nf1.format(pj.pace)} h/sem` : '–', 'últimas 8 semanas'],
        ['Fin estimado', pj.end || '–', pj.toBurn ? `faltan ${nf0.format(pj.toBurn)} h` : ''],
      ].map(([l, v, h]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="hint">${h}</div></div>`).join('')}
    </section></div>`;
}

// ---------- 7. Precisión de estimación ----------
function precisionOf(tasks) {
  const est = tasks.reduce((a, t) => a + t.estimate, 0);
  const real = tasks.reduce((a, t) => a + t.hours, 0);
  const within = tasks.filter((t) => Math.abs(t.hours / t.estimate - 1) <= 0.2).length;
  const under = tasks.filter((t) => t.hours / t.estimate - 1 > 0.2).length;
  return { n: tasks.length, est, real, ratio: est ? real / est : null, within: tasks.length ? within / tasks.length : null, under: tasks.length ? under / tasks.length : null, over: tasks.length ? (tasks.length - within - under) / tasks.length : null };
}
const ratioHtml = (r) => {
  if (r == null) return '–';
  const d = r - 1;
  const cls = Math.abs(d) <= 0.1 ? 'good' : Math.abs(d) <= 0.25 ? 'warn' : 'bad';
  return `<span class="${cls}">${pct(r)}</span>`;
};
function viewPrecision(kind, key) {
  renderNav('precision');
  const p = period();
  state.precTeam ??= '';
  const base = M.tasks.filter((t) => p.set.has(t.week) && billingOk(t) && t.hoursSource === 'real' && t.estimate > 0 && (!state.precTeam || t.team === state.precTeam));
  const note = `Tasks cerradas en ${p.label} que tienen estimación y horas completadas. 100% = se cumplió la estimación; más = llevó más horas.`;
  const dims = { persona: { label: 'Persona', key: (t) => t.person, name: personName }, tipo: { label: 'Tipo de Task', key: (t) => t.activity || '', name: (k) => k || 'Sin tipo' } };
  const teams = [...new Set(M.tasks.map((t) => t.team).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const teamSel = `<select id="prec-team"><option value="">Todos los equipos</option>${teams.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select>`;
  const bindTeam = () => { $('#prec-team').value = state.precTeam; $('#prec-team').addEventListener('change', (e) => { state.precTeam = e.target.value; route(); }); };
  if (kind && key != null) {
    const d = dims[kind];
    const other = dims[kind === 'persona' ? 'tipo' : 'persona'];
    const ts = base.filter((t) => d.key(t) === key);
    const q = precisionOf(ts);
    const name = d.name(key);
    setHeader(`Precisión: ${name}`, note, [['Precisión de estimación', '#/precision'], [name]]);
    const byOther = [...new Set(ts.map(other.key))].map((k) => ({ k, label: esc(other.name(k)), q: precisionOf(ts.filter((t) => other.key(t) === k)) })).sort((a, b) => b.q.n - a.q.n);
    const worst = [...ts].sort((a, b) => Math.abs(b.hours - b.estimate) - Math.abs(a.hours - a.estimate)).slice(0, 100);
    $('#view').innerHTML = `
      <div class="toolbar">${teamSel}</div>
      ${kpis([
        ['Real vs. estimado', ratioHtml(q.ratio), `${nf0.format(q.real)} h reales / ${nf0.format(q.est)} h estimadas`],
        ['Dentro de ±20%', pct(q.within), `${nf0.format(q.n)} Tasks`],
        ['Llevaron más', pct(q.under), 'más de 20% sobre lo estimado'],
        ['Llevaron menos', pct(q.over), 'más de 20% bajo lo estimado'],
      ])}
      <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Por ${other.label.toLowerCase()}</h2></div>${table(
        [[other.label, 'text', (r) => r.label], ['Tasks', '', (r) => nf0.format(r.q.n)], ['Estimado', '', (r) => `${nf0.format(r.q.est)} h`], ['Real', '', (r) => `${nf0.format(r.q.real)} h`], ['Real vs. est.', '', (r) => ratioHtml(r.q.ratio)], ['Dentro de ±20%', '', (r) => pct(r.q.within)]],
        byOther,
        { href: (r) => `#/precision/${kind === 'persona' ? 'tipo' : 'persona'}/${enc(r.k)}` }
      )}</div>
      <div class="card"><div class="card-head"><h2>Tasks con más diferencia</h2><span class="muted small">${worst.length} de ${ts.length}</span></div>${table(
        [
          ['Cerrada', 'text', (t) => esc(t.closed)], ['Task', 'text wrap', (t) => adoLink(t.id, t.title || t.id)],
          [other.label, 'text', (t) => esc(other.name(other.key(t)))], ['Estimado', '', (t) => nf1.format(t.estimate)], ['Real', '', (t) => nf1.format(t.hours)],
          ['Diferencia', '', (t) => { const df = t.hours - t.estimate; return `<span class="${df > 0 ? 'bad' : 'good'}">${df > 0 ? '+' : ''}${nf1.format(df)} h</span>`; }],
        ],
        worst
      )}</div>`;
    bindTeam();
    return;
  }
  state.precDim ??= 'persona';
  const d = dims[state.precDim];
  const q = precisionOf(base);
  const rows = [...new Set(base.map(d.key))].map((k) => ({ k, label: esc(d.name(k)), q: precisionOf(base.filter((t) => d.key(t) === k)) }))
    .filter((r) => r.q.n >= 3).sort((a, b) => Math.abs(b.q.ratio - 1) - Math.abs(a.q.ratio - 1));
  const top = rows.slice(0, 20);
  setHeader('Precisión de estimación', note);
  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="seg" id="prec-dim"><button data-v="persona">Por persona</button><button data-v="tipo">Por tipo de Task</button></div>
      ${teamSel}
    </div>
    ${kpis([
      ['Real vs. estimado', ratioHtml(q.ratio), `${nf0.format(q.real)} h reales / ${nf0.format(q.est)} h estimadas`],
      ['Dentro de ±20%', pct(q.within), `${nf0.format(q.n)} Tasks`],
      ['Llevaron más', pct(q.under), 'más de 20% sobre lo estimado'],
      ['Llevaron menos', pct(q.over), 'más de 20% bajo lo estimado'],
    ])}
    ${chartCard('c-prec', `Desvío real vs. estimado: los ${top.length} más desviados`, 'Positivo = llevó más de lo estimado · clic para ver el detalle', Math.max(240, top.length * 26))}
    <div class="card">${table(
      [[d.label, 'text', (r) => r.label], ['Tasks', '', (r) => nf0.format(r.q.n)], ['Estimado', '', (r) => `${nf0.format(r.q.est)} h`], ['Real', '', (r) => `${nf0.format(r.q.real)} h`], ['Real vs. est.', '', (r) => ratioHtml(r.q.ratio)], ['Dentro de ±20%', '', (r) => pct(r.q.within)], ['Llevaron más', '', (r) => pct(r.q.under)], ['Llevaron menos', '', (r) => pct(r.q.over)]],
      rows,
      { href: (r) => `#/precision/${state.precDim}/${enc(r.k)}`, empty: 'Sin Tasks con estimación y horas en este período.' }
    )}<p class="muted small">Se muestran grupos con al menos 3 Tasks.</p></div>`;
  document.querySelectorAll('#prec-dim button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.v === state.precDim));
    b.addEventListener('click', () => { state.precDim = b.dataset.v; route(); });
  });
  bindTeam();
  barChart($('#c-prec'), top.map((r) => d.name(r.k)), [{
    label: 'Desvío', data: top.map((r) => Math.round((r.q.ratio - 1) * 100)),
    color: top.map((r) => (r.q.ratio > 1 ? '--series-8' : '--series-1')),
  }], { horizontal: true, unit: '%', onClick: (i) => (location.hash = `#/precision/${state.precDim}/${enc(top[i].k)}`) });
}

// ---------- Rapidez: días que lleva un Task y un programa ----------
function quantile(xs, q) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}
function speedOf(tasks) {
  const ts = tasks.filter((t) => t.days != null);
  const d = ts.map((t) => t.days);
  return {
    n: ts.length,
    median: quantile(d, 0.5),
    p75: quantile(d, 0.75),
    inWeek: ts.length ? ts.filter((t) => t.days <= 7).length / ts.length : null,
    slow: ts.length ? ts.filter((t) => t.days > 14).length / ts.length : null,
    real: ts.length ? ts.filter((t) => t.daysSource === 'activado').length / ts.length : null,
  };
}
const daysHtml = (v) => (v == null ? '–' : `${nf1.format(v)} d`);
const daysCls = (v, good = 3, bad = 7) => (v == null ? '–' : `<span class="${v <= good ? 'good' : v > bad ? 'bad' : 'warn'}">${nf1.format(v)} d</span>`);
function epicPlazo(e) {
  if (!e.targetDate) return e.endDate ? status('warn', 'Sin fecha objetivo') : status('warn', 'En curso, sin objetivo');
  if (e.endDate) return e.delayDays <= 0 ? status('good', 'A tiempo') : status('bad', `${nf0.format(e.delayDays)} d tarde`);
  return e.delayDays > 0 ? status('crit', `Vencido hace ${nf0.format(e.delayDays)} d`) : status('good', `En curso, faltan ${nf0.format(-e.delayDays)} d`);
}
function plazosCard(e) {
  if (!e.startDate) return '';
  return `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Plazos</h2><span class="muted small">${epicPlazo(e)}</span></div>
    ${kpis([
      ['Inicio', esc(e.startDate), 'fecha de inicio del Epic'],
      ['Fin objetivo', esc(e.targetDate || '–'), e.plannedDays != null ? `${nf0.format(e.plannedDays)} días planificados` : ''],
      ['Fin real', esc(e.endDate || 'en curso'), e.endDate ? '' : 'todavía abierto'],
      [e.endDate ? 'Días que llevó' : 'Días transcurridos', nf0.format(e.durationDays ?? 0), e.plannedDays ? `${pct(e.durationDays / e.plannedDays)} de lo planificado` : ''],
    ])}</div>`;
}
// Personas que trabajaron en cada Epic (Tasks cerradas cargadas en la app).
function peopleByEpic() {
  const m = new Map();
  for (const t of M.tasks) {
    if (!t.epic) continue;
    if (!m.has(t.epic)) m.set(t.epic, new Map());
    const pm = m.get(t.epic);
    pm.set(t.person, (pm.get(t.person) || 0) + t.hours);
  }
  return m;
}

function viewSpeed(kind, key) {
  renderNav('speed');
  const p = period();
  state.speedTeam ??= '';
  state.speedDim ??= 'persona';
  const inTeam = (t) => !state.speedTeam || t.team === state.speedTeam;
  const base = M.tasks.filter((t) => p.set.has(t.week) && billingOk(t) && inTeam(t) && t.days != null);
  const teams = [...new Set(M.tasks.map((t) => t.team).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const teamSel = `<select id="speed-team"><option value="">Todos los equipos</option>${teams.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select>`;
  const bindTeam = () => { $('#speed-team').value = state.speedTeam; $('#speed-team').addEventListener('change', (e) => { state.speedTeam = e.target.value; route(); }); };
  const note = `Días corridos desde que el Task pasó a In Progress hasta que se cerró (si no tiene esa fecha, desde su fecha de inicio). Tasks cerradas en ${p.label}.`;
  const pbe = peopleByEpic();

  if (kind === 'persona' && key != null) {
    const ts = base.filter((t) => t.person === key);
    const s = speedOf(ts);
    const all = speedOf(base);
    const name = personName(key);
    setHeader(`Rapidez: ${name}`, note, [['Rapidez', '#/rapidez'], [name]]);
    const buckets = [['≤ 1 día', 0, 1], ['1–3 días', 1, 3], ['3–7 días', 3, 7], ['1–2 semanas', 7, 14], ['más de 2 semanas', 14, Infinity]];
    const byAct = [...new Set(ts.map((t) => t.activity || ''))].map((a) => ({ a, s: speedOf(ts.filter((t) => (t.activity || '') === a)) })).sort((x, y) => y.s.n - x.s.n);
    const slowest = [...ts].sort((a, b) => b.days - a.days).slice(0, 50);
    const projects = [...pbe].filter(([, pm]) => pm.has(key)).map(([id, pm]) => ({ e: epicById.get(id), h: pm.get(key) })).filter((r) => r.e && r.e.startDate).sort((a, b) => b.h - a.h);
    $('#view').innerHTML = `
      <div class="toolbar">${teamSel}</div>
      ${kpis([
        ['Mediana por Task', daysCls(s.median), `general: ${daysHtml(all.median)}`],
        ['Cerradas en una semana o menos', pct(s.inWeek), `${nf0.format(s.n)} Tasks`],
        ['Más de 2 semanas', pct(s.slow), `general: ${pct(all.slow)}`],
        ['Con fecha real de In Progress', pct(s.real), 'el resto usa la fecha de inicio'],
      ])}
      <div class="grid cols-2" style="margin-bottom:16px">
        ${chartCard('c-speed-hist', 'Cuántos días llevaron sus Tasks', 'cantidad de Tasks', 260)}
        <div class="card"><div class="card-head"><h2>Por tipo de Task</h2></div>${table(
          [['Tipo', 'text', (r) => esc(r.a || 'Sin tipo')], ['Tasks', '', (r) => nf0.format(r.s.n)], ['Mediana', '', (r) => daysCls(r.s.median)], ['≤ 1 semana', '', (r) => pct(r.s.inWeek)]],
          byAct
        )}</div>
      </div>
      <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Programas en los que trabajó</h2><span class="muted small">Clic para ver el programa · horas de todo el año cargado</span></div>${table(
        [['Programa', 'text wrap', (r) => esc(r.e.title)], ['Sus horas', '', (r) => `${nf0.format(r.h)} h`], ['Inicio', 'text', (r) => esc(r.e.startDate)], ['Fin objetivo', 'text', (r) => esc(r.e.targetDate || '–')], ['Fin real', 'text', (r) => esc(r.e.endDate || 'en curso')], ['Plazo', 'text', (r) => epicPlazo(r.e)]],
        projects,
        { href: (r) => `#/programa/${r.e.id}`, empty: 'Sin programas asociados.' }
      )}</div>
      <div class="card"><div class="card-head"><h2>Tasks que más tardaron</h2><span class="muted small">${slowest.length} de ${ts.length}</span></div>${table(
        [['Cerrada', 'text', (t) => esc(t.closed)], ['Task', 'text wrap', (t) => adoLink(t.id, t.title || t.id)], ['Programa', 'text wrap', (t) => esc(t.epic ? epicName(t.epic) : '–')], ['Días', '', (t) => daysCls(t.days)], ['Desde', 'text', (t) => (t.daysSource === 'activado' ? 'In Progress' : 'fecha de inicio')], ['Horas', '', (t) => nf1.format(t.hours)]],
        slowest
      )}</div>`;
    bindTeam();
    const counts = buckets.map(([, lo, hi]) => ts.filter((t) => t.days > lo - (lo === 0 ? 1 : 0) && t.days <= hi).length);
    barChart($('#c-speed-hist'), buckets.map((b) => b[0]), [{ label: 'Tasks', data: counts, color: '--series-1' }], { unit: '' });
    return;
  }

  setHeader('Rapidez', state.speedDim === 'persona' ? note : `Días que llevó cada programa: de su fecha de inicio a su cierre (o a hoy si sigue abierto), contra la fecha objetivo. Programas cerrados en ${p.label} y programas abiertos.`);
  const s = speedOf(base);
  const toolbar = `<div class="toolbar"><div class="seg" id="speed-dim"><button data-v="persona">Tasks por persona</button><button data-v="programa">Programas</button></div>${teamSel}</div>`;
  const bindDim = () => document.querySelectorAll('#speed-dim button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.v === state.speedDim));
    b.addEventListener('click', () => { state.speedDim = b.dataset.v; route(); });
  });

  if (state.speedDim === 'programa') {
    const first = p.weeks[0];
    const last = new Date(Date.parse(p.weeks[p.weeks.length - 1]) + 6 * 86400000).toISOString().slice(0, 10);
    const teamEpics = state.speedTeam ? new Set(M.tasks.filter((t) => t.team === state.speedTeam && t.epic).map((t) => t.epic)) : null;
    const rows = M.epics
      .filter((e) => e.startDate && e.state !== 'Removed' && (!teamEpics || teamEpics.has(e.id)))
      .filter((e) => (e.endDate ? e.endDate >= first && e.endDate <= last : true))
      .map((e) => ({ e, people: [...(pbe.get(e.id) || new Map())].sort((a, b) => b[1] - a[1]) }))
      .sort((a, b) => (b.e.delayDays ?? -1e9) - (a.e.delayDays ?? -1e9));
    const closed = rows.filter((r) => r.e.endDate);
    const withTarget = closed.filter((r) => r.e.targetDate);
    const onTime = withTarget.filter((r) => r.e.delayDays <= 0).length;
    const overdue = rows.filter((r) => !r.e.endDate && r.e.delayDays > 0);
    const late = withTarget.filter((r) => r.e.delayDays > 0).map((r) => r.e.delayDays);
    const top = rows.filter((r) => r.e.delayDays > 0).slice(0, 15);
    $('#view').innerHTML = `${toolbar}
      ${kpis([
        ['Cerrados a tiempo', pct(withTarget.length ? onTime / withTarget.length : null), `${onTime} de ${withTarget.length} programas cerrados con fecha objetivo`],
        ['Demora mediana de los tardíos', late.length ? `${nf0.format(quantile(late, 0.5))} d` : '–', `${late.length} programas cerrados tarde`],
        ['Duración mediana', closed.length ? `${nf0.format(quantile(closed.map((r) => r.e.durationDays), 0.5))} d` : '–', 'programas cerrados'],
        ['Abiertos y vencidos', nf0.format(overdue.length), 'pasaron su fecha objetivo'],
      ])}
      ${top.length ? chartCard('c-speed', `Días de demora: los ${top.length} más atrasados`, 'Clic en un programa para ver el detalle', Math.max(240, top.length * 26)) : ''}
      <div class="card"><div class="card-head"><h2>Programas</h2><span class="muted small">Clic para ver el detalle del programa</span></div>${table(
        [
          ['Programa', 'text wrap', (r) => esc(r.e.title)],
          ['Inicio', 'text', (r) => esc(r.e.startDate)], ['Fin objetivo', 'text', (r) => esc(r.e.targetDate || '–')], ['Fin real', 'text', (r) => esc(r.e.endDate || 'en curso')],
          ['Días', '', (r) => nf0.format(r.e.durationDays ?? 0)], ['Planificados', '', (r) => (r.e.plannedDays != null ? nf0.format(r.e.plannedDays) : '–')],
          ['Plazo', 'text', (r) => epicPlazo(r.e)],
          ['Quién trabajó', 'text wrap', (r) => esc(r.people.slice(0, 3).map(([k]) => personName(k)).join(', ') + (r.people.length > 3 ? ` y ${r.people.length - 3} más` : ''))],
        ],
        rows,
        { href: (r) => `#/programa/${r.e.id}`, empty: 'Sin programas en este período.' }
      )}</div>`;
    bindDim();
    bindTeam();
    if (top.length) {
      barChart($('#c-speed'), top.map((r) => r.e.title), [{ label: 'Días de demora', data: top.map((r) => r.e.delayDays), color: '--series-8' }], {
        horizontal: true, unit: 'd', onClick: (i) => (location.hash = `#/programa/${top[i].e.id}`),
      });
    }
    return;
  }

  const rows = [...new Set(base.map((t) => t.person))]
    .map((k) => ({ k, team: [...new Set(base.filter((t) => t.person === k).map((t) => t.team))].join(', '), s: speedOf(base.filter((t) => t.person === k)) }))
    .filter((r) => r.s.n >= 3)
    .sort((a, b) => b.s.median - a.s.median);
  const top = rows.slice(0, 20);
  $('#view').innerHTML = `${toolbar}
    ${kpis([
      ['Mediana por Task', daysCls(s.median), `${nf0.format(s.n)} Tasks cerradas`],
      ['Cerradas en una semana o menos', pct(s.inWeek), ''],
      ['Más de 2 semanas', pct(s.slow), 'Tasks que se arrastraron'],
      ['Con fecha real de In Progress', pct(s.real), 'el resto usa la fecha de inicio del Task'],
    ])}
    ${chartCard('c-speed', `Días por Task (mediana): las ${top.length} personas más lentas`, 'Clic en una persona para ver su detalle', Math.max(240, top.length * 26))}
    <div class="card">${table(
      [
        ['Persona', 'text', (r) => esc(personName(r.k))], ['Equipo', 'text', (r) => esc(r.team)], ['Tasks', '', (r) => nf0.format(r.s.n)],
        ['Mediana', '', (r) => daysCls(r.s.median)], ['El 75% en', '', (r) => daysHtml(r.s.p75)], ['≤ 1 semana', '', (r) => pct(r.s.inWeek)], ['> 2 semanas', '', (r) => pct(r.s.slow)],
        ['Fecha real', '', (r) => pct(r.s.real)],
      ],
      rows,
      { href: (r) => `#/rapidez/persona/${enc(r.k)}`, empty: 'Sin Tasks cerradas en este período.' }
    )}<p class="muted small">Se muestran personas con al menos 3 Tasks. "Fecha real" = % de sus Tasks con fecha de paso a In Progress; si es baja, los días reflejan sobre todo el largo del sprint.</p></div>`;
  bindDim();
  bindTeam();
  barChart($('#c-speed'), top.map((r) => personName(r.k)), [{ label: 'Mediana de días', data: top.map((r) => quantile([...base.filter((t) => t.person === r.k).map((t) => t.days)], 0.5)), color: '--series-1' }], {
    horizontal: true, unit: 'd', onClick: (i) => (location.hash = `#/rapidez/persona/${enc(top[i].k)}`),
  });
}
