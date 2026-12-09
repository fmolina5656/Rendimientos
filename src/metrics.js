// Convierte los datos crudos de Azure DevOps en un modelo listo para el tablero.

const DAY = 86400000;

// Clave para agrupar clientes escritos de distintas formas ("COMFAMA", "Comfama ", "Comfama.").
export function clientKey(name) {
  if (!name) return '';
  return String(name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Lunes de la semana (UTC) de una fecha, como YYYY-MM-DD.
export function weekStart(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const person = (v) => (v && typeof v === 'object' ? { key: (v.uniqueName || v.displayName || '').toLowerCase(), name: v.displayName || v.uniqueName } : null);

// Mapa "Proyecto\Equipo\Sprint" -> { name, start, finish } a partir del árbol de iteraciones.
export function iterationIndex(root) {
  const map = new Map();
  (function walk(node) {
    if (!node) return;
    const path = String(node.path || '')
      .replace(/^\\/, '')
      .replace(/\\Iteration(\\|$)/, '$1');
    const a = node.attributes || {};
    if (a.startDate && a.finishDate) {
      map.set(path.toLowerCase(), { name: node.name, start: a.startDate.slice(0, 10), finish: a.finishDate.slice(0, 10) });
    }
    (node.children || []).forEach(walk);
  })(root);
  return map;
}

export function buildModel(raw, { now = new Date() } = {}) {
  const iters = iterationIndex(raw.iterations);
  const parents = new Map(raw.parents.map((p) => [p['System.Id'], p]));

  const epicOf = (id) => {
    let cur = id;
    for (let i = 0; cur && i < 8; i++) {
      const p = parents.get(cur);
      if (!p) return null;
      if (p['System.WorkItemType'] === 'Epic') return cur;
      cur = p['System.Parent'];
    }
    return null;
  };

  // Clientes: nombre a mostrar = variante más usada.
  const clientVariants = new Map();
  const seeClient = (name) => {
    const k = clientKey(name);
    if (!k) return '';
    const m = clientVariants.get(k) || new Map();
    const clean = String(name).trim();
    m.set(clean, (m.get(clean) || 0) + 1);
    clientVariants.set(k, m);
    return k;
  };

  // Milestones por Epic.
  const msByEpic = new Map();
  const milestones = raw.milestones.map((m) => {
    const row = {
      id: m['System.Id'],
      title: m['System.Title'],
      epic: m['System.Parent'] || null,
      state: m['System.State'],
      amount: num(m['Custom.Amount']),
      currency: m['Custom.Currency'] || '',
      committed: (m['Custom.CommittedDate'] || '').slice(0, 10) || null,
      achieved: (m['Custom.AchievedDate'] || '').slice(0, 10) || null,
      client: seeClient(m['Custom.Client']),
    };
    if (row.epic) {
      if (!msByEpic.has(row.epic)) msByEpic.set(row.epic, []);
      msByEpic.get(row.epic).push(row);
    }
    return row;
  });

  const people = new Map();
  const sprints = {};
  const unassigned = {};
  // Campos comunes a Tasks cerradas y abiertas.
  const base = (t) => {
    const p = person(t['System.AssignedTo']);
    if (p?.key && !people.has(p.key)) people.set(p.key, p.name);
    const iterPath = String(t['System.IterationPath'] || '');
    const it = iters.get(iterPath.toLowerCase());
    const isSprint = it && (Date.parse(it.finish) - Date.parse(it.start)) / DAY <= 31;
    if (isSprint && !sprints[iterPath]) {
      const segs = iterPath.split('\\');
      sprints[iterPath] = { name: it.name, start: it.start, finish: it.finish, team: segs[segs.length - 2] || '' };
    }
    const area = String(t['System.AreaPath'] || '').split('\\');
    return {
      id: t['System.Id'],
      title: t['System.Title'],
      person: p?.key || '',
      team: area[area.length - 1] || '',
      unit: area[1] || '',
      iter: isSprint ? iterPath : null,
      sprint: isSprint ? it.name : null,
      sprintStart: isSprint ? it.start : null,
      estimate: num(t['Microsoft.VSTS.Scheduling.OriginalEstimate']),
      billing: t['Custom.Tipodehora'] || '',
      activity: t['Microsoft.VSTS.Common.Activity'] || '',
      client: seeClient(t['Custom.Client']),
      epic: epicOf(t['System.Parent']),
    };
  };

  const tasks = [];
  for (const t of raw.tasks) {
    const b = base(t);
    if (!b.person) {
      unassigned[b.team] = (unassigned[b.team] || 0) + 1;
      continue;
    }
    const closed = (t['Microsoft.VSTS.Common.ClosedDate'] || '').slice(0, 10);
    const cyc = cycleTime(t);
    const done = num(t['Microsoft.VSTS.Scheduling.CompletedWork']);
    const { sprintStart, ...rest } = b;
    tasks.push({
      ...rest,
      type: t['System.WorkItemType'],
      week: weekStart(sprintStart || closed),
      closed,
      hours: done || b.estimate,
      hoursSource: done ? 'real' : 'estimada',
      days: cyc.days,
      daysSource: cyc.source,
    });
  }

  const open = (raw.open || []).map((t) => {
    const { sprintStart, ...rest } = base(t);
    return { ...rest, state: t['System.State'], remaining: num(t['Microsoft.VSTS.Scheduling.RemainingWork']) };
  });

  const capacity = (raw.capacity || []).map((c) => capacityOf(c, now));

  const hoursByEpic = new Map();
  for (const t of tasks) if (t.epic) hoursByEpic.set(t.epic, (hoursByEpic.get(t.epic) || 0) + t.hours);

  const epics = raw.epics.map((e) => {
    const id = e['System.Id'];
    const revenue = num(e['Custom.Revenue']);
    const sold = num(e['Custom.EffortTotal']);
    const real = num(e['Custom.EffortRealTotal']);
    const ms = msByEpic.get(id) || [];
    const rateSold = num(e['Custom.Hourlyrate']) || (revenue && sold ? revenue / sold : 0);
    const rateReal = num(e['Custom.Hourlyratereal']) || (revenue && real ? revenue / real : 0);
    return {
      id,
      title: e['System.Title'],
      state: e['System.State'],
      unit: String(e['System.AreaPath'] || '').split('\\')[1] || '',
      client: seeClient(e['Custom.Client']),
      program: e['Custom.Program'] || '',
      programType: e['Custom.ProgramType'] || '',
      serviceType: e['Custom.Service_Type'] || '',
      projectType: e['Custom.ProjectType'] || '',
      pm: person(e['Custom.Project_Manager'])?.name || '',
      country: e['Custom.Country'] || '',
      revenue,
      currency: [...new Set(ms.map((m) => m.currency).filter(Boolean))].join('/') || '',
      soldHours: sold,
      realHours: real,
      rateSold,
      rateReal,
      rateDeviation: rateSold && rateReal ? rateReal / rateSold - 1 : null,
      progress: num(e['Custom.PorcentajedeAvance']),
      completed: num(e['Custom.Completed']),
      remaining: num(e['Custom.Remaining']),
      milestones: ms.length,
      milestoneAmount: ms.reduce((s, m) => s + m.amount, 0),
      milestonesAchieved: ms.filter((m) => m.achieved || m.state === 'Done').length,
      periodHours: hoursByEpic.get(id) || 0,
      ...epicDates(e, now),
    };
  });

  const clients = {};
  for (const [k, variants] of clientVariants) {
    clients[k] = [...variants.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }

  const clientNames = {};
  for (const [k, variants] of clientVariants) clientNames[k] = [...variants.keys()];

  return {
    generated: now.toISOString(),
    people: Object.fromEntries(people),
    clients,
    clientNames,
    tasks,
    open,
    sprints,
    unassigned,
    capacity,
    epics,
    milestones,
  };
}

const round1 = (x) => Math.round(x * 10) / 10;
const isoDay = (s) => (s ? String(s).slice(0, 10) : null);

// Días corridos que llevó un Task: desde que pasó a "In Progress" (Activated Date) hasta que se cerró.
// Si no hay fecha de activación se usa la fecha de inicio del Task (Start Date), que suele ser el inicio del sprint.
export function cycleTime(t) {
  const end = Date.parse(t['Microsoft.VSTS.Common.ClosedDate'] || '');
  const act = Date.parse(t['Microsoft.VSTS.Common.ActivatedDate'] || '');
  const start = Date.parse(t['Microsoft.VSTS.Scheduling.StartDate'] || '');
  const [from, source] = Number.isFinite(act) ? [act, 'activado'] : Number.isFinite(start) ? [start, 'inicio'] : [NaN, null];
  if (!Number.isFinite(end) || !Number.isFinite(from) || end < from) return { days: null, source: null };
  return { days: round1((end - from) / DAY), source };
}

// Plazos de un programa (Epic): inicio, fin objetivo, fin real, días que llevó y demora contra el objetivo.
export function epicDates(e, now = new Date()) {
  const start = isoDay(e['Microsoft.VSTS.Scheduling.StartDate'] || e['Microsoft.VSTS.Common.ActivatedDate'] || e['System.CreatedDate']);
  const target = isoDay(e['Microsoft.VSTS.Scheduling.TargetDate']);
  const doneStates = ['Done', 'Closed'];
  const end = doneStates.includes(e['System.State']) ? isoDay(e['Microsoft.VSTS.Common.ClosedDate']) : null;
  const d = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / DAY) : null);
  const todayIso = now.toISOString().slice(0, 10);
  return {
    startDate: start,
    targetDate: target,
    endDate: end,
    durationDays: d(start, end || todayIso),
    plannedDays: d(start, target),
    delayDays: target ? d(target, end || todayIso) : null,
  };
}

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Días hábiles entre dos fechas (inclusive), descontando días libres.
export function workingDays(start, finish, { workingDays = DAY_NAMES.slice(1, 6), off = [] } = {}) {
  if (!start || !finish) return 0;
  let n = 0;
  for (let d = new Date(start + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= finish; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    if (!workingDays.includes(DAY_NAMES[d.getUTCDay()])) continue;
    if (off.some((o) => iso >= o.start && iso <= o.end)) continue;
    n++;
  }
  return n;
}

function capacityOf(c, now) {
  const today = now.toISOString().slice(0, 10);
  const { start, finish } = c.iteration;
  const members = c.members
    .filter((m) => m.key && m.perDay > 0)
    .map((m) => {
      const opts = { workingDays: c.workingDays, off: [...c.teamDaysOff, ...m.daysOff] };
      const days = workingDays(start, finish, opts);
      const daysLeft = today > finish ? 0 : workingDays(today > start ? today : start, finish, opts);
      return { key: m.key, name: m.name, perDay: m.perDay, days, capacity: m.perDay * days, capacityLeft: m.perDay * daysLeft };
    });
  return { team: c.team, iteration: c.iteration, members };
}

// Historia completa de un cliente o programa: Tasks cerradas de toda la vida, sin ventana de semanas.
export function historyFacts(raw) {
  const parents = new Map(raw.parents.map((p) => [p['System.Id'], p]));
  const epicOf = (id) => {
    let cur = id;
    for (let i = 0; cur && i < 8; i++) {
      const p = parents.get(cur);
      if (!p) return null;
      if (p['System.WorkItemType'] === 'Epic') return cur;
      cur = p['System.Parent'];
    }
    return null;
  };
  const people = {};
  const epics = {};
  for (const p of parents.values()) if (p['System.WorkItemType'] === 'Epic') epics[p['System.Id']] = p['System.Title'];
  const tasks = raw.tasks.map((t) => {
    const p = person(t['System.AssignedTo']);
    if (p?.key) people[p.key] = p.name;
    const area = String(t['System.AreaPath'] || '').split('\\');
    const done = num(t['Microsoft.VSTS.Scheduling.CompletedWork']);
    const est = num(t['Microsoft.VSTS.Scheduling.OriginalEstimate']);
    const closed = (t['Microsoft.VSTS.Common.ClosedDate'] || '').slice(0, 10);
    return {
      id: t['System.Id'],
      title: t['System.Title'],
      person: p?.key || '',
      team: area[area.length - 1] || '',
      closed,
      month: closed.slice(0, 7),
      hours: done || est,
      estimate: est,
      billing: t['Custom.Tipodehora'] || '',
      client: clientKey(t['Custom.Client']),
      epic: epicOf(t['System.Parent']),
    };
  });
  return { tasks, people, epics };
}
