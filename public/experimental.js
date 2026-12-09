/* global M, state, period, billingOk, kpis, setHeader, renderNav, personName, clientName, epicById, nf0, nf1, pct, esc, enc,
   table, barChart, chartCard, status, milestoneRows, today, $ */
'use strict';

// Pestaña Experimental: 6 vistas para dirección. Montos solo en USD (hay programas en COP/CLP).

const EXP_TABS = [
  ['tablero', 'Tablero'],
  ['utilizacion', 'Utilización'],
  ['concentracion', 'Concentración'],
  ['erosion', 'Erosión de margen'],
  ['cumplimiento', 'Cumplimiento'],
  ['pronostico', 'Pronóstico 90 días'],
];
const DAYMS = 86400000;
const isoOf = (t) => new Date(t).toISOString().slice(0, 10);
const usd = (v) => `${nf0.format(v)} <small class="muted">USD</small>`;
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
// Los últimos n meses completos (sin el mes en curso).
function lastMonths(n) {
  const out = [];
  const d = new Date();
  for (let i = n; i >= 1; i--) out.push(isoOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).slice(0, 7));
  return out;
}
// Semáforo: verde si cumple "good", amarillo si cumple "warn", rojo si no. higher = más es mejor.
function light(v, good, warn, higher = true) {
  if (v == null || !Number.isFinite(v)) return ['warn', 'Sin datos'];
  const ok = (x) => (higher ? v >= x : v <= x);
  return ok(good) ? ['good', 'Bien'] : ok(warn) ? ['warn', 'Atención'] : ['crit', 'Crítico'];
}
const lightKpi = (label, value, hint, l, href) =>
  `<a class="kpi kpi-link" href="${href}"><div class="label">${label} <span class="status ${l[0]}">● ${l[1]}</span></div><div class="value">${value}</div><div class="hint">${hint}</div></a>`;

// ---------- cálculos ----------
// Horas disponibles por persona y semana: capacidad cargada en Azure DevOps (h/día × 5) o 40 h.
function weeklyCapacity() {
  const m = new Map();
  for (const c of M.capacity || []) for (const p of c.members || []) if (p.perDay) m.set(p.key, (m.get(p.key) || 0) + p.perDay * 5);
  return (k) => m.get(k) || 40;
}
function utilizationOf(tasks, nWeeks) {
  const cap = weeklyCapacity();
  const people = new Set(tasks.map((t) => t.person));
  let hours = 0, bill = 0;
  for (const t of tasks) { hours += t.hours; if (/^bil/i.test(t.billing || '')) bill += t.hours; }
  const available = [...people].reduce((a, k) => a + cap(k) * nWeeks, 0);
  return { people: people.size, hours, bill, available, util: available ? bill / available : null, load: available ? hours / available : null };
}
function marginOf(epics) {
  const es = epics.filter((e) => e.currency === 'USD' && e.revenue > 0 && e.soldHours > 0 && e.realHours > 0);
  const rev = es.reduce((a, e) => a + e.revenue, 0);
  const sold = es.reduce((a, e) => a + e.soldHours, 0);
  const real = es.reduce((a, e) => a + e.realHours, 0);
  return { n: es.length, rateSold: sold ? rev / sold : null, rateReal: real ? rev / real : null, dev: sold && real ? sold / real - 1 : null };
}
function erosionRows() {
  return M.epics
    .filter((e) => e.currency === 'USD' && e.revenue > 0 && e.soldHours > 0 && e.realHours > 0 && e.state !== 'Removed')
    .map((e) => {
      const rate = e.rateSold || e.revenue / e.soldHours;
      const extra = e.realHours - e.soldHours;
      return { e, rate, extra, lost: Math.max(0, extra) * rate, erosion: e.realHours ? e.soldHours / e.realHours - 1 : null };
    })
    .sort((a, b) => b.lost - a.lost);
}
// Hitos con fecha comprometida, por mes: a tiempo, tarde, vencidos sin lograr.
function complianceRows() {
  const t0 = today();
  return milestoneRows()
    .filter((m) => m.committed && m.committed <= t0)
    .map((m) => {
      const done = m.st === 'logrado';
      const delay = done && m.achieved ? Math.round((Date.parse(m.achieved) - Date.parse(m.committed)) / DAYMS) : !done ? Math.round((Date.parse(t0) - Date.parse(m.committed)) / DAYMS) : null;
      return { ...m, onTime: done && (!m.achieved || m.achieved <= m.committed), delay };
    });
}
function complianceByMonth(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.month)) by.set(r.month, []);
    by.get(r.month).push(r);
  }
  return (month) => {
    const rs = by.get(month) || [];
    const late = rs.filter((r) => !r.onTime);
    return { n: rs.length, onTime: rs.filter((r) => r.onTime).length, pct: rs.length ? rs.filter((r) => r.onTime).length / rs.length : null, avgDelay: late.length ? late.reduce((a, r) => a + (r.delay || 0), 0) / late.length : null, open: rs.filter((r) => r.st !== 'logrado').length, rows: rs };
  };
}
// Probabilidad de cobrar un hito según el avance del programa contra el tiempo transcurrido.
function likelihood(m) {
  const e = epicById.get(m.epic);
  if (m.st === 'vencido') return { p: 0.3, label: 'Baja', why: `vencido hace ${m.late} d` };
  if (!e || !e.startDate || !e.progress) return { p: 0.6, label: 'Media', why: 'sin avance cargado en el programa' };
  const span = Date.parse(m.committed) - Date.parse(e.startDate);
  const elapsed = Date.now() - Date.parse(e.startDate);
  const expected = span > 0 ? Math.min(1, Math.max(0, elapsed / span)) : 1;
  const ratio = expected ? e.progress / 100 / expected : 1;
  const why = `avance ${nf0.format(e.progress)}% vs. ${nf0.format(expected * 100)}% esperado`;
  if (e.progress >= 90 || ratio >= 0.9) return { p: 0.9, label: 'Alta', why };
  if (ratio >= 0.6) return { p: 0.6, label: 'Media', why };
  return { p: 0.3, label: 'Baja', why };
}
function forecastRows() {
  const in90 = isoOf(Date.now() + 90 * DAYMS);
  return milestoneRows()
    .filter((m) => m.st !== 'logrado' && m.committed && m.committed <= in90 && m.amount > 0)
    .map((m) => ({ ...m, lk: likelihood(m) }))
    .sort((a, b) => a.committed.localeCompare(b.committed));
}

// ---------- vistas ----------
function expShell(sub) {
  return `<div class="toolbar"><div class="seg" id="exp-tabs">${EXP_TABS.map(([k, l]) => `<button data-v="${k}" aria-pressed="${k === sub}">${l}</button>`).join('')}</div>
    <span class="status warn">● Experimental: definiciones en revisión</span></div>`;
}
function bindExpTabs() {
  document.querySelectorAll('#exp-tabs button').forEach((b) => b.addEventListener('click', () => (location.hash = `#/experimental/${b.dataset.v}`)));
}
function hideControls(hide) { $('.controls').hidden = hide; }

function viewExperimental(sub = 'tablero', key) {
  renderNav('experimental');
  if (!EXP_TABS.some(([k]) => k === sub)) sub = 'tablero';
  hideControls(!['utilizacion', 'concentracion'].includes(sub));
  ({ tablero: expBoard, utilizacion: expUtil, concentracion: expConc, erosion: expErosion, cumplimiento: expCompliance, pronostico: expForecast })[sub](key);
  bindExpTabs();
}

function expBoard() {
  setHeader('Tablero ejecutivo', 'Una página para dirección: revenue en riesgo, margen, cumplimiento y utilización. Semáforos y tendencia de los últimos 12 meses completos. Montos en USD.');
  const ms = milestoneRows().filter((m) => m.currency === 'USD');
  const in90 = isoOf(Date.now() + 90 * DAYMS);
  const overdue = ms.filter((m) => m.st === 'vencido');
  const next = ms.filter((m) => (m.st === 'porvencer' || m.st === 'futuro') && m.committed <= in90);
  const atRisk = overdue.reduce((a, m) => a + m.amount, 0);
  const pipeline = atRisk + next.reduce((a, m) => a + m.amount, 0);
  const riskPct = pipeline ? atRisk / pipeline : null;
  // Solo programas cerrados: en los abiertos las horas reales todavía no están completas.
  const mg = marginOf(M.epics.filter((e) => e.endDate));
  const comp = complianceRows();
  const cm = complianceByMonth(comp);
  const months = lastMonths(12);
  const last3 = months.slice(-3).map(cm); // últimos 3 meses completos
  const n3 = last3.reduce((a, x) => a + x.n, 0);
  const onTime3 = n3 ? last3.reduce((a, x) => a + x.onTime, 0) / n3 : null;
  // Utilización de las últimas 12 semanas completas.
  const lastMon = Date.parse(today()) - (((new Date().getUTCDay() + 6) % 7) + 7) * DAYMS;
  const w12 = new Set(Array.from({ length: 12 }, (_, i) => isoOf(lastMon - i * 7 * DAYMS)));
  const u = utilizationOf(M.tasks.filter((t) => w12.has(t.week)), 12);
  // Tendencia mensual: utilización facturable y hitos a tiempo.
  const weeksIn = (m) => M.tasks.filter((t) => t.week && t.week.slice(0, 7) === m);
  const utilByMonth = months.map((m) => {
    const ts = weeksIn(m);
    const nw = new Set(ts.map((t) => t.week)).size || 1;
    const x = utilizationOf(ts, nw);
    return x.util == null ? null : Math.round(x.util * 100);
  });
  const onTimeByMonth = months.map((m) => { const x = cm(m); return x.pct == null ? null : Math.round(x.pct * 100); });
  $('#view').innerHTML = `${expShell('tablero')}
    <section class="kpis">
      ${lightKpi('Revenue en riesgo', usd(atRisk), `${pct(riskPct)} de lo que vence en 90 días · ${overdue.length} hitos vencidos`, light(riskPct, 0.05, 0.15, false), '#/experimental/pronostico')}
      ${lightKpi('Valor hora real vs. vendido', mg.dev == null ? '–' : `${mg.dev > 0 ? '+' : ''}${pct(mg.dev)}`, mg.rateReal ? `real ${nf0.format(mg.rateReal)} vs. vendido ${nf0.format(mg.rateSold)} USD/h · ${mg.n} programas cerrados` : '', light(mg.dev, -0.05, -0.15), '#/experimental/erosion')}
      ${lightKpi('Hitos a tiempo', pct(onTime3), `últimos 3 meses · ${n3} hitos comprometidos`, light(onTime3, 0.8, 0.6), '#/experimental/cumplimiento')}
      ${lightKpi('Utilización facturable', pct(u.util), `últimas 12 semanas · ${nf0.format(u.bill)} h facturables / ${nf0.format(u.available)} h disponibles`, light(u.util, 0.75, 0.6), '#/experimental/utilizacion')}
    </section>
    <div class="grid cols-2">
      ${chartCard('c-exp-util', 'Utilización facturable por mes', 'meta 75%', 240)}
      ${chartCard('c-exp-ontime', 'Hitos entregados a tiempo por mes', 'meta 80% · según fecha comprometida', 240)}
    </div>
    <p class="muted small">Semáforos: revenue en riesgo ≤5% verde, ≤15% amarillo · valor hora real ≥ −5% verde, ≥ −15% amarillo · hitos a tiempo ≥80% verde, ≥60% amarillo · utilización ≥75% verde, ≥60% amarillo. Clic en un indicador para ver el detalle.</p>`;
  const labels = months.map(monthLabel);
  barChart($('#c-exp-util'), labels, [{ label: 'Utilización facturable', data: utilByMonth, color: utilByMonth.map((v) => (v == null ? '--series-1' : v >= 75 ? '--series-1' : v >= 60 ? '--series-4' : '--series-8')) }], { unit: '%' });
  barChart($('#c-exp-ontime'), labels, [{ label: 'Hitos a tiempo', data: onTimeByMonth, color: onTimeByMonth.map((v) => (v == null ? '--series-1' : v >= 80 ? '--series-1' : v >= 60 ? '--series-4' : '--series-8')) }], { unit: '%', max: 100, onClick: (i) => (location.hash = `#/experimental/cumplimiento/${months[i]}`) });
}

function expUtil(team) {
  const p = period();
  const base = M.tasks.filter((t) => p.set.has(t.week));
  const n = p.weeks.length;
  const note = `Horas facturables ÷ horas disponibles en ${p.label}. Disponibles = capacidad cargada en Azure DevOps (h/día × 5) o 40 h por semana. Carga total = todas las horas ÷ disponibles.`;
  const utilCell = (v) => { if (v == null) return '–'; const l = light(v, 0.75, 0.6); return `<span class="status ${l[0]}">${pct(v)}</span>`; };
  if (team) {
    const ts = base.filter((t) => t.team === team);
    const u = utilizationOf(ts, n);
    const rows = [...new Set(ts.map((t) => t.person))].map((k) => ({ k, u: utilizationOf(ts.filter((t) => t.person === k), n) })).sort((a, b) => a.u.util - b.u.util);
    setHeader(`Utilización: ${team}`, note, [['Experimental', '#/experimental'], ['Utilización', '#/experimental/utilizacion'], [team]]);
    $('#view').innerHTML = `${expShell('utilizacion')}
      ${kpis([['Utilización facturable', utilCell(u.util), `${nf0.format(u.bill)} h / ${nf0.format(u.available)} h`], ['Carga total', pct(u.load), `${nf0.format(u.hours)} h cargadas`], ['Personas', nf0.format(u.people), ''], ['Horas no facturables', `${nf0.format(u.hours - u.bill)} h`, pct(u.hours ? 1 - u.bill / u.hours : null) + ' del total']])}
      ${chartCard('c-exp', 'Utilización facturable por persona', 'Clic para ver a la persona', Math.max(220, rows.length * 26))}
      <div class="card">${table(
        [['Persona', 'text', (r) => esc(personName(r.k))], ['Facturables', '', (r) => `${nf0.format(r.u.bill)} h`], ['Total', '', (r) => `${nf0.format(r.u.hours)} h`], ['Disponibles', '', (r) => `${nf0.format(r.u.available)} h`], ['Utilización', '', (r) => utilCell(r.u.util)], ['Carga total', '', (r) => pct(r.u.load)]],
        rows,
        { href: (r) => `#/equipo/${enc(team)}/persona/${enc(r.k)}` }
      )}</div>`;
    barChart($('#c-exp'), rows.map((r) => personName(r.k)), [{ label: 'Utilización facturable', data: rows.map((r) => Math.round((r.u.util || 0) * 100)), color: rows.map((r) => (r.u.util >= 0.75 ? '--series-1' : r.u.util >= 0.6 ? '--series-4' : '--series-8')) }], { horizontal: true, unit: '%', onClick: (i) => (location.hash = `#/equipo/${enc(team)}/persona/${enc(rows[i].k)}`) });
    return;
  }
  const u = utilizationOf(base, n);
  const rows = [...new Set(base.map((t) => t.team))].filter(Boolean).map((tm) => ({ tm, u: utilizationOf(base.filter((t) => t.team === tm), n) })).sort((a, b) => a.u.util - b.u.util);
  setHeader('Utilización facturable', note);
  $('#view').innerHTML = `${expShell('utilizacion')}
    ${kpis([['Utilización facturable', utilCell(u.util), `${nf0.format(u.bill)} h / ${nf0.format(u.available)} h`], ['Carga total', pct(u.load), `${nf0.format(u.hours)} h cargadas`], ['Personas', nf0.format(u.people), `${n} semanas`], ['Horas no facturables', `${nf0.format(u.hours - u.bill)} h`, pct(u.hours ? 1 - u.bill / u.hours : null) + ' del total']])}
    ${chartCard('c-exp', 'Utilización facturable por equipo', 'Clic para ver por persona · meta 75%', Math.max(200, rows.length * 40))}
    <div class="card"><div class="card-head"><h2>Equipos</h2></div>${table(
      [['Equipo', 'text', (r) => esc(r.tm)], ['Personas', '', (r) => nf0.format(r.u.people)], ['Facturables', '', (r) => `${nf0.format(r.u.bill)} h`], ['Total', '', (r) => `${nf0.format(r.u.hours)} h`], ['Disponibles', '', (r) => `${nf0.format(r.u.available)} h`], ['Utilización', '', (r) => utilCell(r.u.util)], ['Carga total', '', (r) => pct(r.u.load)]],
      rows,
      { href: (r) => `#/experimental/utilizacion/${enc(r.tm)}` }
    )}</div>`;
  barChart($('#c-exp'), rows.map((r) => r.tm), [{ label: 'Utilización facturable', data: rows.map((r) => Math.round((r.u.util || 0) * 100)), color: rows.map((r) => (r.u.util >= 0.75 ? '--series-1' : r.u.util >= 0.6 ? '--series-4' : '--series-8')) }], { horizontal: true, unit: '%', onClick: (i) => (location.hash = `#/experimental/utilizacion/${enc(rows[i].tm)}`) });
}

function expConc() {
  const p = period();
  const from12 = isoOf(Date.now() - 365 * DAYMS);
  // Revenue: hitos en USD logrados o comprometidos en los últimos 12 meses.
  const ms = milestoneRows().filter((m) => m.currency === 'USD' && m.amount > 0 && (m.achieved || m.committed || '') >= from12 && (m.achieved || m.committed) <= today());
  const rev = new Map();
  for (const m of ms) rev.set(m.client || '', (rev.get(m.client || '') || 0) + m.amount);
  const hrs = new Map();
  for (const t of M.tasks) if (p.set.has(t.week) && billingOk(t)) hrs.set(t.client || '', (hrs.get(t.client || '') || 0) + t.hours);
  const totRev = [...rev.values()].reduce((a, b) => a + b, 0);
  const totH = [...hrs.values()].reduce((a, b) => a + b, 0);
  const keys = [...new Set([...rev.keys(), ...hrs.keys()])].filter((k) => k);
  const rows = keys.map((k) => ({ k, rev: rev.get(k) || 0, h: hrs.get(k) || 0 })).sort((a, b) => b.rev - a.rev || b.h - a.h);
  const share = (arr, n, f, tot) => (tot ? arr.slice(0, n).reduce((a, r) => a + f(r), 0) / tot : null);
  const byH = [...rows].sort((a, b) => b.h - a.h);
  let acc = 0, n80 = 0;
  for (const r of rows) { if (acc >= 0.8 * totRev) break; acc += r.rev; n80++; }
  const top3 = share(rows, 3, (r) => r.rev, totRev);
  setHeader('Concentración de clientes', `Revenue = hitos en USD logrados o vencidos en los últimos 12 meses. Horas = Tasks cerradas en ${p.label}. Mucha concentración = más riesgo si un cliente se va.`);
  const top = rows.slice(0, 12);
  $('#view').innerHTML = `${expShell('concentracion')}
    <section class="kpis">
      ${lightKpi('Top 3 clientes: revenue', pct(top3), `top 5: ${pct(share(rows, 5, (r) => r.rev, totRev))} · ${usd(totRev)} en total`, light(top3, 0.4, 0.6, false), '#/experimental/concentracion')}
      ${kpis([['Top 3 clientes: horas', pct(share(byH, 3, (r) => r.h, totH)), `top 5: ${pct(share(byH, 5, (r) => r.h, totH))}`], ['Clientes que hacen el 80% del revenue', nf0.format(n80), `de ${rows.filter((r) => r.rev > 0).length} con revenue`], ['Cliente principal', esc(rows[0] ? clientName(rows[0].k) : '–'), rows[0] ? `${pct(rows[0].rev / totRev)} del revenue` : '']]).replace(/^<section class="kpis">|<\/section>$/g, '')}
    </section>
    ${chartCard('c-exp', 'Revenue y horas: los 12 clientes principales', 'Clic para ver el cliente', 420)}
    <div class="card"><div class="card-head"><h2>Clientes</h2></div>${table(
      [['Cliente', 'text', (r) => esc(clientName(r.k))], ['Revenue 12 meses', '', (r) => usd(r.rev)], ['% revenue', '', (r) => pct(totRev ? r.rev / totRev : null)], ['Horas', '', (r) => `${nf0.format(r.h)} h`], ['% horas', '', (r) => pct(totH ? r.h / totH : null)]],
      rows,
      { href: (r) => `#/rentabilidad/${enc(r.k)}` }
    )}</div>`;
  barChart($('#c-exp'), top.map((r) => clientName(r.k)), [
    { label: '% del revenue', data: top.map((r) => Math.round((r.rev / (totRev || 1)) * 1000) / 10), color: '--series-1' },
    { label: '% de las horas', data: top.map((r) => Math.round((r.h / (totH || 1)) * 1000) / 10), color: '--series-2' },
  ], { horizontal: true, unit: '%', onClick: (i) => (location.hash = `#/rentabilidad/${enc(top[i].k)}`) });
}

function expErosion() {
  const rows = erosionRows();
  const lost = rows.reduce((a, r) => a + r.lost, 0);
  const eroded = rows.filter((r) => r.lost > 0);
  const top5 = eroded.slice(0, 5).reduce((a, r) => a + r.lost, 0);
  const mg = marginOf(rows.map((r) => r.e).filter((e) => e.endDate));
  setHeader('Erosión de margen', 'USD que se dejaron de cobrar: (horas reales − horas vendidas) × valor hora vendido, en programas en USD. Horas reales = Effort Real Total del Epic.');
  const top = eroded.slice(0, 15);
  $('#view').innerHTML = `${expShell('erosion')}
    ${kpis([
      ['USD perdidos vs. lo vendido', usd(lost), `${eroded.length} de ${rows.length} programas con más horas que las vendidas`],
      ['Concentrado en los 5 peores', pct(lost ? top5 / lost : null), usd(top5)],
      ['Valor hora real vs. vendido', mg.dev == null ? '–' : `${mg.dev > 0 ? '+' : ''}${pct(mg.dev)}`, `${nf0.format(mg.rateReal || 0)} vs. ${nf0.format(mg.rateSold || 0)} USD/h · programas cerrados`],
      ['Horas por encima de lo vendido', `${nf0.format(eroded.reduce((a, r) => a + r.extra, 0))} h`, ''],
    ])}
    ${top.length ? chartCard('c-exp', `USD perdidos: los ${top.length} programas con más erosión`, 'Clic para ver el programa', Math.max(240, top.length * 26)) : ''}
    <div class="card"><div class="card-head"><h2>Programas</h2><span class="muted small">Clic para ver el detalle</span></div>${table(
      [['Programa', 'text wrap', (r) => esc(r.e.title)], ['Estado', 'text', (r) => esc(r.e.state)], ['Revenue', '', (r) => usd(r.e.revenue)], ['Horas vend.', '', (r) => nf0.format(r.e.soldHours)], ['Horas reales', '', (r) => nf0.format(r.e.realHours)], ['Valor hora vend.', '', (r) => nf0.format(r.rate)], ['Erosión', '', (r) => (r.erosion < 0 ? `<span class="bad">${pct(r.erosion)}</span>` : pct(r.erosion))], ['USD perdidos', '', (r) => (r.lost ? `<span class="bad">${nf0.format(r.lost)}</span>` : '0')]],
      rows,
      { href: (r) => `#/programa/${r.e.id}` }
    )}</div>`;
  if (top.length) barChart($('#c-exp'), top.map((r) => r.e.title), [{ label: 'USD perdidos', data: top.map((r) => Math.round(r.lost)), color: '--series-8' }], { horizontal: true, unit: 'USD', onClick: (i) => (location.hash = `#/programa/${top[i].e.id}`) });
}

function expCompliance(month) {
  const rows = complianceRows();
  const cm = complianceByMonth(rows);
  const months = lastMonths(12);
  if (month) {
    const x = cm(month);
    setHeader(`Cumplimiento: ${monthLabel(month)}`, 'Hitos con fecha comprometida en ese mes.', [['Experimental', '#/experimental'], ['Cumplimiento', '#/experimental/cumplimiento'], [monthLabel(month)]]);
    $('#view').innerHTML = `${expShell('cumplimiento')}
      ${kpis([['A tiempo', pct(x.pct), `${x.onTime} de ${x.n} hitos`], ['Demora promedio de los tardíos', x.avgDelay == null ? '–' : `${nf0.format(x.avgDelay)} d`, ''], ['Todavía sin lograr', nf0.format(x.open), '']])}
      <div class="card">${table(
        [['Hito', 'text wrap', (r) => esc(r.title)], ['Programa', 'text wrap', (r) => esc(r.epicTitle)], ['Comprometido', 'text', (r) => esc(r.committed)], ['Logrado', 'text', (r) => esc(r.achieved || '–')], ['Resultado', 'text', (r) => (r.onTime ? status('good', 'A tiempo') : r.st === 'logrado' ? status('bad', `${r.delay ?? '?'} d tarde`) : status('crit', `Vencido, ${r.delay} d`))], ['Monto', '', (r) => `${nf0.format(r.amount)} <small class="muted">${esc(r.currency)}</small>`]],
        [...x.rows].sort((a, b) => (b.delay || 0) - (a.delay || 0)),
        { href: (r) => (r.epic ? `#/programa/${r.epic}` : '') }
      )}</div>`;
    return;
  }
  const ms = months.map(cm);
  const tot = ms.reduce((a, x) => a + x.n, 0);
  const on = ms.reduce((a, x) => a + x.onTime, 0);
  const lateAll = rows.filter((r) => !r.onTime && months.includes(r.month));
  setHeader('Cumplimiento de compromisos', 'Hitos por mes de su fecha comprometida: % logrados en esa fecha o antes, y demora de los que no. Últimos 12 meses completos.');
  $('#view').innerHTML = `${expShell('cumplimiento')}
    ${kpis([
      ['Hitos a tiempo', pct(tot ? on / tot : null), `${on} de ${tot} en 12 meses`],
      ['Demora promedio de los tardíos', lateAll.length ? `${nf0.format(lateAll.reduce((a, r) => a + (r.delay || 0), 0) / lateAll.length)} d` : '–', `${lateAll.length} hitos`],
      ['Vencidos sin lograr', nf0.format(rows.filter((r) => r.st === 'vencido').length), 'de cualquier mes'],
      ['Último mes', pct(ms[ms.length - 1].pct), `${ms[ms.length - 1].n} hitos en ${monthLabel(months[months.length - 1])}`],
    ])}
    ${chartCard('c-exp', 'Hitos por mes', 'Clic en un mes para ver sus hitos', 280)}
    <div class="card">${table(
      [['Mes', 'text', (r) => monthLabel(r.m)], ['Hitos', '', (r) => nf0.format(r.x.n)], ['A tiempo', '', (r) => nf0.format(r.x.onTime)], ['% a tiempo', '', (r) => { const l = light(r.x.pct, 0.8, 0.6); return r.x.pct == null ? '–' : `<span class="status ${l[0]}">${pct(r.x.pct)}</span>`; }], ['Demora prom. tardíos', '', (r) => (r.x.avgDelay == null ? '–' : `${nf0.format(r.x.avgDelay)} d`)], ['Sin lograr', '', (r) => nf0.format(r.x.open)]],
      months.map((m, i) => ({ m, x: ms[i] })).reverse(),
      { href: (r) => `#/experimental/cumplimiento/${r.m}` }
    )}</div>`;
  barChart($('#c-exp'), months.map(monthLabel), [
    { label: 'A tiempo', data: ms.map((x) => x.onTime), color: '--series-1' },
    { label: 'Tarde o vencidos', data: ms.map((x) => x.n - x.onTime), color: '--series-8' },
  ], { stacked: true, unit: '', onClick: (i) => (location.hash = `#/experimental/cumplimiento/${months[i]}`) });
}

function expForecast() {
  const rows = forecastRows();
  const usdRows = rows.filter((r) => r.currency === 'USD');
  const other = rows.filter((r) => r.currency !== 'USD');
  const total = usdRows.reduce((a, r) => a + r.amount, 0);
  const weighted = usdRows.reduce((a, r) => a + r.amount * r.lk.p, 0);
  const sumBy = (lbl) => usdRows.filter((r) => r.lk.label === lbl).reduce((a, r) => a + r.amount, 0);
  const t0 = today();
  const buckets = [['Vencidos', (r) => r.committed < t0], ...[0, 1, 2].map((i) => {
    const a = isoOf(Date.now() + i * 30 * DAYMS), b = isoOf(Date.now() + (i + 1) * 30 * DAYMS);
    return [`${i * 30 + 1}–${(i + 1) * 30} días`, (r) => r.committed >= a && r.committed < b && r.committed >= t0];
  })];
  setHeader('Pronóstico de facturación a 90 días', 'Hitos sin lograr con fecha comprometida en los próximos 90 días (y los vencidos). Probabilidad según el avance del programa contra el tiempo transcurrido hasta la fecha del hito: Alta 90%, Media 60%, Baja 30%.');
  $('#view').innerHTML = `${expShell('pronostico')}
    ${kpis([
      ['Comprometido a 90 días', usd(total), `${usdRows.length} hitos en USD`],
      ['Pronóstico ponderado', usd(weighted), pct(total ? weighted / total : null) + ' de lo comprometido'],
      ['Probabilidad alta', usd(sumBy('Alta')), ''],
      ['En riesgo (baja)', usd(sumBy('Baja')), `incluye ${usdRows.filter((r) => r.st === 'vencido').length} vencidos`],
    ])}
    ${chartCard('c-exp', 'Facturación esperada por tramo', 'USD por probabilidad', 280)}
    <div class="card"><div class="card-head"><h2>Hitos</h2><span class="muted small">Clic para ver el programa</span></div>${table(
      [['Fecha', 'text', (r) => esc(r.committed)], ['Hito', 'text wrap', (r) => esc(r.title)], ['Programa', 'text wrap', (r) => esc(r.epicTitle)], ['Cliente', 'text', (r) => esc(clientName(r.client))], ['Monto', '', (r) => `${nf0.format(r.amount)} <small class="muted">${esc(r.currency)}</small>`],
        ['Probabilidad', 'text', (r) => status(r.lk.label === 'Alta' ? 'good' : r.lk.label === 'Media' ? 'warn' : 'crit', r.lk.label)], ['Por qué', 'text wrap', (r) => `<span class="muted small">${esc(r.lk.why)}</span>`]],
      rows,
      { href: (r) => (r.epic ? `#/programa/${r.epic}` : ''), empty: 'Sin hitos en los próximos 90 días.' }
    )}${other.length ? `<p class="muted small">${other.length} hitos en otras monedas (${esc([...new Set(other.map((r) => r.currency || 'sin moneda'))].join(', '))}) aparecen en la tabla pero no en los totales.</p>` : ''}</div>`;
  barChart($('#c-exp'), buckets.map((b) => b[0]), ['Alta', 'Media', 'Baja'].map((lbl, i) => ({
    label: `Probabilidad ${lbl.toLowerCase()}`, data: buckets.map(([, f]) => Math.round(usdRows.filter((r) => f(r) && r.lk.label === lbl).reduce((a, r) => a + r.amount, 0))), color: ['--series-1', '--series-4', '--series-8'][i],
  })), { stacked: true, unit: 'USD' });
}
