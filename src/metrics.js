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
  const tasks = [];
  for (const t of raw.tasks) {
    const p = person(t['System.AssignedTo']);
    if (!p || !p.key) continue;
    if (!people.has(p.key)) people.set(p.key, p.name);
    const closed = (t['Microsoft.VSTS.Common.ClosedDate'] || '').slice(0, 10);
    const it = iters.get(String(t['System.IterationPath'] || '').toLowerCase());
    const isSprint = it && (Date.parse(it.finish) - Date.parse(it.start)) / DAY <= 31;
    const done = num(t['Microsoft.VSTS.Scheduling.CompletedWork']);
    const est = num(t['Microsoft.VSTS.Scheduling.OriginalEstimate']);
    const area = String(t['System.AreaPath'] || '').split('\\');
    tasks.push({
      id: t['System.Id'],
      title: t['System.Title'],
      type: t['System.WorkItemType'],
      person: p.key,
      team: area[area.length - 1] || '',
      unit: area[1] || '',
      sprint: isSprint ? it.name : null,
      week: weekStart(isSprint ? it.start : closed),
      closed,
      hours: done || est,
      hoursSource: done ? 'real' : 'estimada',
      estimate: est,
      billing: t['Custom.Tipodehora'] || '',
      client: seeClient(t['Custom.Client']),
      epic: epicOf(t['System.Parent']),
    });
  }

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
      remaining: num(e['Custom.Remaining']),
      milestones: ms.length,
      milestoneAmount: ms.reduce((s, m) => s + m.amount, 0),
      milestonesAchieved: ms.filter((m) => m.achieved || m.state === 'Done').length,
      periodHours: hoursByEpic.get(id) || 0,
    };
  });

  const clients = {};
  for (const [k, variants] of clientVariants) {
    clients[k] = [...variants.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }

  return {
    generated: now.toISOString(),
    people: Object.fromEntries(people),
    clients,
    tasks,
    epics,
    milestones,
  };
}
