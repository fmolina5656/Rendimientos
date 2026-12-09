/* global Chart */
const $ = (s) => document.querySelector(s);
const fmt = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const fmt0 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
const fmt2 = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v) => (v == null || !Number.isFinite(v) ? '–' : `${fmt0.format(v * 100)}%`);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const css = (v) => getComputedStyle(document.body).getPropertyValue(v).trim();

const FILTERS = ['from', 'to', 'unit', 'team', 'client', 'epic', 'person', 'billing'];
const state = { group: 'person', sort: { key: 'hours', dir: -1 }, finSort: { key: 'rateDeviation', dir: 1 } };
let M = null;
let epicById = new Map();
let chart = null;
const colorMaps = {}; // color sigue a la entidad, no al ranking

async function load() {
  const res = await fetch('api/model');
  if (res.status === 503) {
    const d = await res.json();
    $('#status').textContent = d.error || 'Cargando datos desde Azure DevOps…';
    setTimeout(load, 10000);
    return;
  }
  M = await res.json();
  epicById = new Map(M.epics.map((e) => [e.id, e]));
  setupFilters();
  render();
}

function epicLabel(id) {
  const e = epicById.get(id);
  return e ? e.title : `Epic ${id}`;
}

const groupers = {
  person: { title: 'Personas', key: (t) => t.person, label: (k) => M.people[k] || k },
  client: { title: 'Clientes', key: (t) => t.client || '', label: (k) => (k ? M.clients[k] || k : '(sin cliente)') },
  epic: { title: 'Programas', key: (t) => t.epic || 0, label: (k) => (Number(k) ? epicLabel(Number(k)) : '(sin programa)') },
  team: { title: 'Equipos', key: (t) => t.team || '', label: (k) => k || '(sin equipo)' },
};

function options(sel, entries, keep) {
  const el = $(sel);
  const first = el.options[0]?.value === '' ? el.options[0].outerHTML : '';
  el.innerHTML = first + entries.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  if (keep != null) el.value = keep;
}

function setupFilters() {
  const today = new Date().toISOString().slice(0, 10);
  const weeks = [...new Set(M.tasks.map((t) => t.week).filter((w) => w && w <= today))].sort();
  options('#f-from', weeks.map((w) => [w, `Semana del ${w}`]));
  options('#f-to', weeks.map((w) => [w, `Semana del ${w}`]));
  $('#f-from').value = weeks[Math.max(0, weeks.length - 12)];
  $('#f-to').value = weeks[weeks.length - 1];

  const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'es'));
  options('#f-unit', uniq(M.tasks.map((t) => t.unit)).map((u) => [u, u]));
  options('#f-team', uniq(M.tasks.map((t) => t.team)).map((u) => [u, u]));
  options('#f-billing', uniq(M.tasks.map((t) => t.billing)).map((u) => [u, u]));
  const usedClients = uniq([...M.tasks.map((t) => t.client), ...M.epics.map((e) => e.client)]);
  options('#f-client', usedClients.map((k) => [k, M.clients[k] || k]).sort((a, b) => a[1].localeCompare(b[1], 'es')));
  options('#f-person', Object.entries(M.people).sort((a, b) => a[1].localeCompare(b[1], 'es')));
  const epicsUsed = new Set(M.tasks.map((t) => t.epic).filter(Boolean));
  options(
    '#f-epic',
    M.epics.filter((e) => epicsUsed.has(e.id) || e.revenue).map((e) => [e.id, e.title]).sort((a, b) => a[1].localeCompare(b[1], 'es'))
  );

  const gen = new Date(M.generated);
  $('#status').textContent = `Datos de Azure DevOps actualizados el ${gen.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' })} · ${fmt0.format(M.tasks.length)} tasks cerradas`;
}

function filters() {
  return Object.fromEntries(FILTERS.map((f) => [f, $(`#f-${f}`).value]));
}

function filteredTasks(f) {
  return M.tasks.filter(
    (t) =>
      t.week >= f.from &&
      t.week <= f.to &&
      (!f.unit || t.unit === f.unit) &&
      (!f.team || t.team === f.team) &&
      (!f.client || t.client === f.client) &&
      (!f.epic || String(t.epic) === f.epic) &&
      (!f.person || t.person === f.person) &&
      (!f.billing || t.billing === f.billing)
  );
}

function weeksInRange(f) {
  const out = [];
  for (let d = new Date(f.from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= f.to; d.setUTCDate(d.getUTCDate() + 7)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

const isBillable = (b) => /^bil/i.test(b || '');

function aggregate(tasks, keyFn) {
  const groups = new Map();
  for (const t of tasks) {
    const k = keyFn(t);
    let g = groups.get(k);
    if (!g) {
      g = { key: k, hours: 0, tasks: 0, weeks: new Set(), people: new Set(), est: 0, estReal: 0, billable: 0, byWeek: new Map() };
      groups.set(k, g);
    }
    g.hours += t.hours;
    g.tasks += 1;
    g.weeks.add(t.week);
    g.people.add(t.person);
    if (t.hoursSource === 'real' && t.estimate) {
      g.est += t.estimate;
      g.estReal += t.hours;
    }
    if (isBillable(t.billing)) g.billable += t.hours;
    g.byWeek.set(t.week, (g.byWeek.get(t.week) || 0) + t.hours);
  }
  for (const g of groups.values()) {
    g.velocity = g.hours / (g.weeks.size || 1);
    g.weeksActive = g.weeks.size;
    g.peopleCount = g.people.size;
    g.accuracy = g.est ? g.estReal / g.est : null;
    g.billablePct = g.hours ? g.billable / g.hours : null;
  }
  return [...groups.values()];
}

function colorFor(group, key) {
  const map = (colorMaps[group] ||= new Map());
  if (!map.has(key)) map.set(key, map.size < 8 ? `--series-${map.size + 1}` : null);
  return map.get(key);
}

function kpis(tasks, f) {
  const weeks = weeksInRange(f).length || 1;
  const people = new Set(tasks.map((t) => t.person));
  const hours = tasks.reduce((s, t) => s + t.hours, 0);
  const billable = tasks.filter((t) => isBillable(t.billing)).reduce((s, t) => s + t.hours, 0);
  const withEst = tasks.filter((t) => t.hoursSource === 'real' && t.estimate);
  const acc = withEst.reduce((s, t) => s + t.hours, 0) / (withEst.reduce((s, t) => s + t.estimate, 0) || 1);
  const items = [
    ['Horas cerradas', fmt0.format(hours), `${weeks} semanas`],
    ['Personas con horas', fmt0.format(people.size), ''],
    ['Velocity promedio', `${fmt.format(hours / (people.size || 1) / weeks)} h`, 'por persona y semana'],
    ['Horas facturables', pct(hours ? billable / hours : null), 'del total cerrado'],
    ['Real vs. estimado', pct(acc), '100% = se cumplió la estimación'],
  ];
  $('#kpis').innerHTML = items
    .map(([l, v, h]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="hint">${h}</div></div>`)
    .join('');
}

function sparkline(byWeek, weeks) {
  const vals = weeks.map((w) => byWeek.get(w) || 0);
  const max = Math.max(...vals, 1);
  const W = 110;
  const H = 24;
  const bw = W / vals.length;
  const bars = vals
    .map((v, i) => {
      const h = Math.max(v ? 2 : 0, (v / max) * (H - 2));
      return `<rect x="${(i * bw + 0.5).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${Math.max(1, bw - 1.5).toFixed(1)}" height="${h.toFixed(1)}" rx="1"><title>${weeks[i]}: ${fmt.format(v)} h</title></rect>`;
    })
    .join('');
  return `<svg class="spark" width="${W}" height="${H}" fill="${css('--accent')}" aria-hidden="true">${bars}</svg>`;
}

function sortRows(rows, sort, labelFn) {
  const { key, dir } = sort;
  return rows.sort((a, b) => {
    const va = key === 'name' ? labelFn(a) : a[key];
    const vb = key === 'name' ? labelFn(b) : b[key];
    if (typeof va === 'string') return dir * va.localeCompare(vb, 'es');
    return dir * ((va ?? -Infinity) - (vb ?? -Infinity));
  });
}

function renderTable(rows, f) {
  const g = groupers[state.group];
  const weeks = weeksInRange(f);
  const label = (r) => g.label(r.key);
  const cols = [
    ['name', g.title.replace(/s$/, ''), 'text'],
    ['hours', 'Horas'],
    ['velocity', 'Velocity (h/sem)'],
    ['weeksActive', 'Semanas activas'],
    ['tasks', 'Tasks'],
    ...(state.group !== 'person' ? [['peopleCount', 'Personas']] : []),
    ['accuracy', 'Real vs. estimado'],
    ['billablePct', '% facturable'],
    ['trend', 'Tendencia'],
  ];
  sortRows(rows, state.sort, label);
  const head = cols
    .map(([k, l, cls]) => `<th data-key="${k}" class="${cls || ''}" ${state.sort.key === k ? `aria-sort="${state.sort.dir > 0 ? 'ascending' : 'descending'}"` : ''}>${l}</th>`)
    .join('');
  const body = rows
    .map((r) => {
      const c = colorFor(state.group, r.key);
      const sw = `<span class="swatch" style="background:${c ? `var(${c})` : 'var(--other)'}"></span>`;
      return `<tr data-key="${esc(r.key)}">
        <td class="text">${sw}${esc(label(r))}</td>
        <td>${fmt0.format(r.hours)}</td>
        <td><strong>${fmt.format(r.velocity)}</strong></td>
        <td>${r.weeksActive}</td>
        <td>${fmt0.format(r.tasks)}</td>
        ${state.group !== 'person' ? `<td>${r.peopleCount}</td>` : ''}
        <td>${pct(r.accuracy)}</td>
        <td>${pct(r.billablePct)}</td>
        <td>${sparkline(r.byWeek, weeks)}</td>
      </tr>`;
    })
    .join('');
  $('#table').innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body || '<tr><td class="text">Sin datos para estos filtros</td></tr>'}</tbody>`;
  $('#table-title').textContent = `Velocity por ${g.title.toLowerCase().replace(/s$/, '')} (${rows.length})`;
}

function renderChart(rows, f) {
  const weeks = weeksInRange(f);
  const top = [...rows].sort((a, b) => b.hours - a.hours);
  // Con muchas entidades el apilado no se lee: se muestra el total y el detalle queda en la tabla.
  const stacked = top.length <= 8;
  const shown = stacked ? top.filter((r) => colorFor(state.group, r.key)) : [];
  const shownKeys = new Set(shown.map((r) => r.key));
  const rest = top.filter((r) => !shownKeys.has(r.key));
  const surface = css('--surface-1');
  const datasets = shown.map((r) => ({
    label: groupers[state.group].label(r.key),
    data: weeks.map((w) => r.byWeek.get(w) || 0),
    backgroundColor: css(colorFor(state.group, r.key)),
    borderColor: surface,
    borderWidth: { top: 2 },
    borderRadius: 4,
    borderSkipped: 'bottom',
  }));
  if (rest.length) {
    datasets.push({
      label: stacked ? `Otros (${rest.length})` : 'Total',
      data: weeks.map((w) => rest.reduce((s, r) => s + (r.byWeek.get(w) || 0), 0)),
      backgroundColor: stacked ? css('--other') : css('--accent'),
      borderColor: surface,
      borderWidth: { top: 2 },
      borderRadius: 4,
      borderSkipped: 'bottom',
    });
  }
  const text = css('--text-secondary');
  const grid = css('--grid');
  const cfg = {
    type: 'bar',
    data: { labels: weeks.map((w) => w.slice(5)), datasets },
    options: {
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { color: text } },
        y: { stacked: true, grid: { color: grid }, border: { display: false }, ticks: { color: text }, title: { display: true, text: 'Horas', color: text } },
      },
      plugins: {
        legend: { display: datasets.length > 1, position: 'bottom', labels: { color: css('--text-primary'), boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 3 } },
        tooltip: {
          filter: (i) => i.raw > 0,
          itemSort: (a, b) => b.raw - a.raw,
          callbacks: {
            title: (i) => `Semana del ${weeks[i[0].dataIndex]}`,
            label: (i) => ` ${i.dataset.label}: ${fmt.format(i.raw)} h`,
            footer: (items) => `Total: ${fmt.format(items.reduce((s, i) => s + i.raw, 0))} h`,
          },
        },
      },
    },
  };
  if (chart) chart.destroy();
  chart = new Chart($('#chart'), cfg);
  $('#chart-title').textContent = stacked
    ? `Horas cerradas por semana, por ${groupers[state.group].title.toLowerCase().replace(/s$/, '')}`
    : `Horas cerradas por semana (total de ${top.length} ${groupers[state.group].title.toLowerCase()}; filtrá para ver el detalle)`;
}

function renderFinance(f, tasks) {
  const hoursInPeriod = new Map();
  for (const t of tasks) if (t.epic) hoursInPeriod.set(t.epic, (hoursInPeriod.get(t.epic) || 0) + t.hours);
  const onlyRev = $('#only-revenue').checked;
  let rows = M.epics.filter(
    (e) =>
      (!f.client || e.client === f.client) &&
      (!f.unit || e.unit === f.unit) &&
      (!f.epic || String(e.id) === f.epic) &&
      (!onlyRev || (e.revenue > 0 && e.soldHours > 0 && e.realHours > 0))
  );
  rows = rows.map((e) => ({ ...e, period: hoursInPeriod.get(e.id) || 0, clientName: M.clients[e.client] || e.client || '', type: e.programType || e.serviceType || '' }));
  const cols = [
    ['title', 'Programa / proyecto', 'text'],
    ['clientName', 'Cliente', 'text'],
    ['type', 'Tipo', 'text'],
    ['state', 'Estado', 'text'],
    ['revenue', 'Revenue'],
    ['soldHours', 'Horas vendidas'],
    ['realHours', 'Horas reales'],
    ['rateSold', 'Valor hora vendido'],
    ['rateReal', 'Valor hora real'],
    ['rateDeviation', 'Desvío'],
    ['progress', 'Avance'],
    ['milestones', 'Hitos (logrados/total)'],
    ['period', 'Horas en el período'],
  ];
  const { key, dir } = state.finSort;
  rows.sort((a, b) => {
    const va = a[key];
    const vb = b[key];
    if (typeof va === 'string') return dir * va.localeCompare(vb, 'es');
    return dir * ((va ?? Infinity) - (vb ?? Infinity));
  });
  const dev = (v) => {
    if (v == null) return '–';
    const cls = v <= -0.1 ? 'bad' : v >= 0.1 ? 'good' : 'warn';
    const icon = v <= -0.1 ? '▼' : v >= 0.1 ? '▲' : '●';
    return `<span class="${cls}">${icon} ${v > 0 ? '+' : ''}${fmt0.format(v * 100)}%</span>`;
  };
  const totRev = rows.reduce((s, r) => s + r.revenue, 0);
  const totSold = rows.reduce((s, r) => s + r.soldHours, 0);
  const totReal = rows.reduce((s, r) => s + r.realHours, 0);
  const tSold = totSold ? totRev / totSold : null;
  const tReal = totReal ? totRev / totReal : null;
  const head = cols
    .map(([k, l, cls]) => `<th data-key="${k}" class="${cls || ''}" ${key === k ? `aria-sort="${dir > 0 ? 'ascending' : 'descending'}"` : ''}>${l}</th>`)
    .join('');
  const body = rows
    .map(
      (r) => `<tr data-epic="${r.id}">
      <td class="text">${esc(r.title)}</td>
      <td class="text">${esc(r.clientName)}</td>
      <td class="text">${esc(r.type)}</td>
      <td class="text">${esc(r.state)}</td>
      <td>${fmt0.format(r.revenue)} ${esc(r.currency)}</td>
      <td>${fmt0.format(r.soldHours)}</td>
      <td>${fmt0.format(r.realHours)}</td>
      <td>${r.rateSold ? fmt2.format(r.rateSold) : '–'}</td>
      <td>${r.rateReal ? fmt2.format(r.rateReal) : '–'}</td>
      <td>${dev(r.rateDeviation)}</td>
      <td>${r.progress ? `${r.progress}%` : '–'}</td>
      <td>${r.milestones ? `${r.milestonesAchieved}/${r.milestones}` : '–'}</td>
      <td>${fmt0.format(r.period)}</td>
    </tr>`
    )
    .join('');
  const foot = `<tfoot><tr><th class="text">Total (${rows.length})</th><th></th><th></th><th></th><th>${fmt0.format(totRev)}</th><th>${fmt0.format(totSold)}</th><th>${fmt0.format(totReal)}</th><th>${tSold ? fmt2.format(tSold) : '–'}</th><th>${tReal ? fmt2.format(tReal) : '–'}</th><th>${dev(tSold && tReal ? tReal / tSold - 1 : null)}</th><th></th><th></th><th></th></tr></tfoot>`;
  $('#finance').innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body || '<tr><td class="text">Sin programas para estos filtros</td></tr>'}</tbody>${foot}`;
}

function render() {
  if (!M) return;
  const f = filters();
  if (f.from > f.to) [f.from, f.to] = [f.to, f.from];
  const tasks = filteredTasks(f);
  kpis(tasks, f);
  const fin = state.group === 'finance';
  $('#velocity-view').hidden = fin;
  $('#finance-view').hidden = !fin;
  if (fin) {
    renderFinance(f, tasks);
  } else {
    const rows = aggregate(tasks, groupers[state.group].key);
    renderTable(rows, f);
    renderChart(rows, f);
  }
}

// Eventos
function selectTab(group) {
  const b = document.querySelector(`.tabs button[data-group="${group}"]`);
  if (!b) return;
  document.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  state.group = group;
  if (location.hash.slice(1) !== group) history.replaceState(null, '', `#${group}`);
  render();
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => selectTab(b.dataset.group)));
if (location.hash) selectTab(location.hash.slice(1));
if (window.Chart) Chart.defaults.locale = 'es-AR';
FILTERS.forEach((f) => $(`#f-${f}`).addEventListener('change', render));
$('#only-revenue').addEventListener('change', render);
$('#clear').addEventListener('click', () => {
  ['unit', 'team', 'client', 'epic', 'person', 'billing'].forEach((f) => ($(`#f-${f}`).value = ''));
  render();
});
$('#table').addEventListener('click', (e) => {
  const th = e.target.closest('th');
  if (th) {
    const k = th.dataset.key;
    if (k === 'trend') return;
    state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : k === 'name' ? 1 : -1 };
    return render();
  }
  const tr = e.target.closest('tr[data-key]');
  if (!tr) return;
  const target = { person: '#f-person', client: '#f-client', epic: '#f-epic', team: '#f-team' }[state.group];
  const sel = $(target);
  if ([...sel.options].some((o) => o.value === tr.dataset.key)) {
    sel.value = tr.dataset.key;
    render();
  }
});
$('#finance').addEventListener('click', (e) => {
  const th = e.target.closest('thead th');
  if (th) {
    const k = th.dataset.key;
    state.finSort = { key: k, dir: state.finSort.key === k ? -state.finSort.dir : 1 };
    render();
  }
});
$('#refresh').addEventListener('click', async () => {
  await fetch('api/refresh', { method: 'POST' });
  $('#status').textContent = 'Actualizando desde Azure DevOps… (tarda unos minutos)';
  const poll = async () => {
    const s = await (await fetch('api/status')).json();
    if (s.refreshing) return setTimeout(poll, 5000);
    if (s.error) $('#status').textContent = `Error al actualizar: ${s.error}`;
    else load();
  };
  setTimeout(poll, 3000);
});
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);

load();
