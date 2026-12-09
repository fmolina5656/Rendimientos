// Cliente de solo lectura para la API REST de Azure DevOps.
// Solo hace consultas: WIQL (POST de lectura) y lectura de work items.

const API = '7.1';

export function createAdoClient({ org, project, pat }) {
  if (!org || !project || !pat) {
    throw new Error('Faltan ADO_ORG, ADO_PROJECT o ADO_PAT');
  }
  const base = `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(project)}`;
  const auth = 'Basic ' + Buffer.from(':' + pat).toString('base64');

  async function call(url, body, attempt = 0) {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: auth,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 1000 * 2 ** attempt;
      await new Promise((r) => setTimeout(r, wait));
      return call(url, body, attempt + 1);
    }
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Azure DevOps ${res.status}: ${text.slice(0, 300)}`);
    }
    return res.json();
  }

  async function wiql(query) {
    const d = await call(`${base}/_apis/wit/wiql?$top=19999&api-version=${API}`, { query });
    return (d.workItems || []).map((w) => w.id);
  }

  // Descendientes (recursivo) de un work item, vía consulta de links.
  async function descendants(id) {
    const d = await call(`${base}/_apis/wit/wiql?api-version=${API}`, {
      query:
        `SELECT [System.Id] FROM WorkItemLinks WHERE ([Source].[System.Id] = ${Number(id)}) ` +
        `AND ([System.Links.LinkType] = 'System.LinkTypes.Hierarchy-Forward') MODE (Recursive)`,
    });
    return [...new Set((d.workItemRelations || []).filter((r) => r.rel).map((r) => r.target.id))];
  }

  async function getItems(ids, fields, concurrency = 4) {
    const chunks = [];
    for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));
    const out = [];
    let next = 0;
    async function worker() {
      while (next < chunks.length) {
        const chunk = chunks[next++];
        const d = await call(`${base}/_apis/wit/workitemsbatch?api-version=${API}`, {
          ids: chunk,
          fields,
          errorPolicy: 'Omit',
        });
        for (const w of d.value || []) if (w) out.push(w.fields);
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    return out;
  }

  async function iterations() {
    return call(`${base}/_apis/wit/classificationnodes/Iterations?$depth=10&api-version=${API}`);
  }

  async function areas() {
    return call(`${base}/_apis/wit/classificationnodes/Areas?$depth=10&api-version=${API}`);
  }

  async function teams() {
    const org = base.slice(0, base.lastIndexOf('/'));
    const d = await call(`${org}/_apis/projects/${encodeURIComponent(project)}/teams?$top=300&api-version=${API}`);
    return (d.value || []).map((t) => t.name);
  }

  // Sprint actual de un equipo con su capacidad cargada en Azure DevOps.
  async function teamCapacity(team) {
    const t = `${base}/${encodeURIComponent(team)}/_apis/work/teamsettings`;
    const cur = await call(`${t}/iterations?$timeframe=current&api-version=${API}`);
    const it = (cur.value || [])[0];
    if (!it) return null;
    const [cap, off, settings] = await Promise.all([
      call(`${t}/iterations/${it.id}/capacities?api-version=${API}`),
      call(`${t}/iterations/${it.id}/teamdaysoff?api-version=${API}`),
      call(`${t}?api-version=${API}`),
    ]);
    const members = (cap.teamMembers || cap.value || []).map((m) => ({
      key: String(m.teamMember?.uniqueName || '').toLowerCase(),
      name: m.teamMember?.displayName || '',
      perDay: (m.activities || []).reduce((s, a) => s + (a.capacityPerDay || 0), 0),
      daysOff: (m.daysOff || []).map((d) => ({ start: d.start.slice(0, 10), end: d.end.slice(0, 10) })),
    }));
    return {
      team,
      iteration: { path: it.path, name: it.name, start: it.attributes?.startDate?.slice(0, 10), finish: it.attributes?.finishDate?.slice(0, 10) },
      workingDays: settings.workingDays || ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
      teamDaysOff: (off.daysOff || []).map((d) => ({ start: d.start.slice(0, 10), end: d.end.slice(0, 10) })),
      members,
    };
  }

  return { wiql, descendants, getItems, iterations, areas, teams, teamCapacity };
}

const TASK_FIELDS = [
  'System.Id',
  'System.WorkItemType',
  'System.Title',
  'System.AssignedTo',
  'System.IterationPath',
  'System.AreaPath',
  'Microsoft.VSTS.Common.ClosedDate',
  'Microsoft.VSTS.Scheduling.CompletedWork',
  'Microsoft.VSTS.Scheduling.OriginalEstimate',
  'Custom.Client',
  'Custom.Tipodehora',
  'Microsoft.VSTS.Common.Activity',
  'Microsoft.VSTS.Common.ActivatedDate',
  'Microsoft.VSTS.Scheduling.StartDate',
  'System.Parent',
];

const OPEN_FIELDS = [...TASK_FIELDS.filter((f) => f !== 'Microsoft.VSTS.Common.ClosedDate'), 'System.State', 'Microsoft.VSTS.Scheduling.RemainingWork'];

const PARENT_FIELDS = ['System.Id', 'System.WorkItemType', 'System.Title', 'System.Parent', 'System.AreaPath'];

const EPIC_FIELDS = [
  'System.Id',
  'System.Title',
  'System.State',
  'System.AreaPath',
  'Custom.Client',
  'Custom.Program',
  'Custom.ProgramType',
  'Custom.Service_Type',
  'Custom.ProjectType',
  'Custom.Revenue',
  'Custom.EffortTotal',
  'Custom.EffortRealTotal',
  'Custom.Hourlyrate',
  'Custom.Hourlyratereal',
  'Custom.Completed',
  'Custom.Remaining',
  'Custom.PorcentajedeAvance',
  'Custom.Project_Manager',
  'Custom.Country',
  'System.CreatedDate',
  'Microsoft.VSTS.Common.ActivatedDate',
  'Microsoft.VSTS.Common.ClosedDate',
  'Microsoft.VSTS.Scheduling.StartDate',
  'Microsoft.VSTS.Scheduling.TargetDate',
];

const MILESTONE_FIELDS = [
  'System.Id',
  'System.Title',
  'System.Parent',
  'System.State',
  'System.AreaPath',
  'Custom.Amount',
  'Custom.Currency',
  'Custom.CommittedDate',
  'Custom.AchievedDate',
  'Custom.Client',
];

const isoDate = (d) => d.toISOString().slice(0, 10);
const wiqlString = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Alcance por área: solo se leen y muestran work items bajo estas rutas de área (p. ej. "Iniciativas\\Cloud").
// Sin rutas = todo el proyecto.
export function makeScope(paths = []) {
  const list = paths.map((p) => String(p).trim().replace(/^\\+|\\+$/g, '')).filter(Boolean);
  const low = list.map((p) => p.toLowerCase());
  return {
    paths: list,
    all: !list.length,
    // Cláusula WIQL para agregar con AND.
    wiql: list.length ? ` AND (${list.map((p) => `[System.AreaPath] UNDER ${wiqlString(p)}`).join(' OR ')})` : '',
    has(area) {
      if (!list.length) return true;
      const a = String(area || '').toLowerCase();
      return low.some((p) => a === p || a.startsWith(p + '\\'));
    },
  };
}
const ALL = makeScope();

// Deja solo lo que está dentro del alcance. Los padres fuera del área se conservan sin título,
// solo para poder enlazar un Task con su Epic; los Epics fuera del área se descartan.
function scopeParents(parents, scope) {
  if (scope.all) return [...parents.values()];
  const out = [];
  for (const p of parents.values()) {
    if (scope.has(p['System.AreaPath'])) out.push(p);
    else if (p['System.WorkItemType'] !== 'Epic') out.push({ 'System.Id': p['System.Id'], 'System.WorkItemType': p['System.WorkItemType'], 'System.Parent': p['System.Parent'] });
  }
  return out;
}

// Recorta el árbol de iteraciones a las unidades dentro del alcance (primer nivel = unidad).
function scopeIterations(root, scope) {
  if (scope.all || !root) return root;
  const units = new Set(scope.paths.map((p) => (p.split('\\')[1] || '').toLowerCase()));
  if (units.has('')) return root;
  return { ...root, children: (root.children || []).filter((c) => units.has(String(c.name).toLowerCase())) };
}

// Nombres de los nodos de área dentro del alcance (en este proyecto, los equipos llevan el nombre de su área).
function areaNamesInScope(root, scope) {
  const names = new Set();
  const walk = (n, path) => {
    const full = path ? `${path}\\${n.name}` : n.name;
    if (scope.has(full)) names.add(n.name.toLowerCase());
    for (const c of n.children || []) walk(c, full);
  };
  if (root) walk(root, '');
  return names;
}

// Cadena de padres de un conjunto de work items, hasta llegar al Epic.
async function parentChain(client, items, parents = new Map()) {
  let todo = new Set(items.map((t) => t['System.Parent']).filter((p) => p && !parents.has(p)));
  while (todo.size) {
    const got = await client.getItems([...todo], PARENT_FIELDS);
    for (const g of got) parents.set(g['System.Id'], g);
    todo = new Set(
      got
        .filter((g) => g['System.WorkItemType'] !== 'Epic')
        .map((g) => g['System.Parent'])
        .filter((p) => p && !parents.has(p))
    );
  }
  return parents;
}

// WIQL que se parte por años si el resultado supera el límite de 20.000 ids.
async function wiqlByYears(client, where, dateField = 'Microsoft.VSTS.Common.ClosedDate') {
  try {
    return await client.wiql(`SELECT [System.Id] FROM WorkItems WHERE ${where}`);
  } catch (err) {
    if (!/VS402337/.test(err.message)) throw err;
  }
  const ids = [];
  for (let y = 2015; y <= new Date().getUTCFullYear(); y++) {
    ids.push(...(await client.wiql(`SELECT [System.Id] FROM WorkItems WHERE ${where} AND [${dateField}] >= '${y}-01-01' AND [${dateField}] < '${y + 1}-01-01'`)));
  }
  return ids;
}

// Historia completa (todas las Tasks cerradas, sin límite de fechas) de un cliente o de un Epic.
export async function history(client, { clientNames, epicId, scope = ALL }) {
  let ids;
  if (epicId) {
    const [epic] = await client.getItems([epicId], ['System.Id', 'System.AreaPath']);
    if (!epic || !scope.has(epic['System.AreaPath'])) return { tasks: [], parents: [] };
    const desc = await client.descendants(epicId);
    const items = await client.getItems(desc, ['System.Id', 'System.WorkItemType', 'System.State', 'System.AreaPath']);
    ids = items
      .filter((i) => ['Task', 'Bug'].includes(i['System.WorkItemType']) && i['System.State'] === 'Done' && scope.has(i['System.AreaPath']))
      .map((i) => i['System.Id']);
  } else {
    ids = await wiqlByYears(
      client,
      `[System.TeamProject] = @project AND [System.WorkItemType] IN ('Task','Bug') AND [System.State] = 'Done' ` +
        `AND [Custom.Client] IN (${clientNames.map(wiqlString).join(',')})${scope.wiql}`
    );
  }
  const tasks = (await client.getItems(ids, TASK_FIELDS)).filter((t) => scope.has(t['System.AreaPath']));
  const parents = await parentChain(client, tasks);
  return { tasks, parents: scopeParents(parents, scope) };
}

// Trae todo lo necesario para las métricas.
export async function extract(client, { lookbackDays = 182, scope = ALL, log = () => {} } = {}) {
  const today = new Date();
  const start = new Date(today.getTime() - lookbackDays * 86400000);

  // Tasks y Bugs cerrados, en ventanas de 30 días (WIQL corta en 20.000 ids).
  const tasks = [];
  for (let d = start; d < today; ) {
    const e = new Date(Math.min(d.getTime() + 30 * 86400000, today.getTime() + 86400000));
    const ids = await client.wiql(
      `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ` +
        `AND [System.WorkItemType] IN ('Task','Bug') AND [System.State] = 'Done' ` +
        `AND [Microsoft.VSTS.Common.ClosedDate] >= '${isoDate(d)}' AND [Microsoft.VSTS.Common.ClosedDate] < '${isoDate(e)}'${scope.wiql}`
    );
    tasks.push(...(await client.getItems(ids, TASK_FIELDS)));
    log(`tasks ${isoDate(d)}: ${ids.length}`);
    d = e;
  }

  // Tasks abiertas (para predictibilidad, capacidad y calidad de carga).
  const openIds = await client.wiql(
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ` +
      `AND [System.WorkItemType] = 'Task' AND [System.State] NOT IN ('Done','Removed') ` +
      `AND [System.ChangedDate] >= @today - ${lookbackDays}${scope.wiql}`
  );
  const open = await client.getItems(openIds, OPEN_FIELDS);
  log(`tasks abiertas: ${open.length}`);

  const parents = await parentChain(client, [...tasks, ...open]);

  const epicIds = [...parents.values()]
    .filter((p) => p['System.WorkItemType'] === 'Epic' && scope.has(p['System.AreaPath']))
    .map((p) => p['System.Id']);
  const recentEpicIds = await client.wiql(
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ` +
      `AND [System.WorkItemType] = 'Epic' AND [System.ChangedDate] >= @today - ${lookbackDays}${scope.wiql}`
  );
  const epics = (await client.getItems([...new Set([...epicIds, ...recentEpicIds])], EPIC_FIELDS)).filter((e) => scope.has(e['System.AreaPath']));
  const epicSet = new Set(epics.map((e) => e['System.Id']));

  // Hitos: los de los Epics dentro del alcance (un hito puede tener otra área que su Epic).
  const milestoneIds = await client.wiql(
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] = 'Milestone'`
  );
  const milestones = (await client.getItems(milestoneIds, MILESTONE_FIELDS))
    .filter((m) => epicSet.has(m['System.Parent']) || (!scope.all && scope.has(m['System.AreaPath'])))
    .map(({ 'System.AreaPath': _a, ...m }) => m);
  const iterations = scopeIterations(await client.iterations(), scope);
  const teamNames = scope.all ? null : areaNamesInScope(await client.areas(), scope);

  const capacity = [];
  for (const team of await client.teams()) {
    if (teamNames && !teamNames.has(team.toLowerCase())) continue;
    try {
      const c = await client.teamCapacity(team);
      if (c) capacity.push(c);
    } catch (err) {
      // 404 = el equipo no tiene un sprint actual (no usa sprints): es esperable y se omite.
      if (!/ 404:/.test(err.message)) log(`sin capacidad para ${team}: ${err.message.slice(0, 80)}`);
    }
  }

  log(`tasks ${tasks.length}, abiertas ${open.length}, epics ${epics.length}, hitos ${milestones.length}, equipos con capacidad ${capacity.length}`);
  return { tasks, open, parents: scopeParents(parents, scope), epics, milestones, iterations, capacity };
}
