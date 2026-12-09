import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientKey, weekStart, iterationIndex, buildModel } from '../src/metrics.js';

test('clientKey agrupa variantes del mismo cliente', () => {
  assert.equal(clientKey('COMFAMA'), clientKey(' Comfama '));
  assert.equal(clientKey('Bidfood '), clientKey('Bidfood'));
  assert.equal(clientKey('GRUPO ÉXITO'), clientKey('Grupo Exito'));
  assert.equal(clientKey(''), '');
});

test('weekStart devuelve el lunes', () => {
  assert.equal(weekStart('2026-12-09T10:00:00Z'), '2026-12-07');
  assert.equal(weekStart('2026-12-07'), '2026-12-07');
  assert.equal(weekStart('2026-12-13'), '2026-12-07');
});

const raw = {
  iterations: {
    path: '\\P\\Iteration',
    children: [{ path: '\\P\\Iteration\\Team', children: [{ name: 'S1', path: '\\P\\Iteration\\Team\\S1', attributes: { startDate: '2026-11-30T00:00:00Z', finishDate: '2026-12-04T00:00:00Z' } }] }],
  },
  tasks: [
    { 'System.Id': 1, 'System.WorkItemType': 'Task', 'System.AssignedTo': { displayName: 'Ana', uniqueName: 'Ana@x.com' }, 'System.IterationPath': 'P\\Team\\S1', 'System.AreaPath': 'P\\Unit\\Team', 'Microsoft.VSTS.Common.ClosedDate': '2026-12-08T10:00:00Z', 'Microsoft.VSTS.Scheduling.CompletedWork': 3, 'Microsoft.VSTS.Scheduling.OriginalEstimate': 2, 'Custom.Client': 'Comfama', 'System.Parent': 10 },
    { 'System.Id': 2, 'System.WorkItemType': 'Task', 'System.AssignedTo': { displayName: 'Ana', uniqueName: 'ana@x.com' }, 'System.IterationPath': 'P\\Team', 'System.AreaPath': 'P\\Unit\\Team', 'Microsoft.VSTS.Common.ClosedDate': '2026-12-09T10:00:00Z', 'Microsoft.VSTS.Scheduling.OriginalEstimate': 4, 'Custom.Client': 'COMFAMA ' },
  ],
  parents: [
    { 'System.Id': 10, 'System.WorkItemType': 'Product Backlog Item', 'System.Parent': 20 },
    { 'System.Id': 20, 'System.WorkItemType': 'Feature', 'System.Parent': 30 },
    { 'System.Id': 30, 'System.WorkItemType': 'Epic' },
  ],
  epics: [{ 'System.Id': 30, 'System.Title': 'Programa X', 'Custom.Revenue': 1000, 'Custom.EffortTotal': 10, 'Custom.EffortRealTotal': 20, 'Custom.Client': 'Comfama' }],
  milestones: [{ 'System.Id': 40, 'System.Parent': 30, 'Custom.Amount': 1000, 'Custom.Currency': 'USD', 'Custom.AchievedDate': '2026-12-01T00:00:00Z' }],
};

test('buildModel arma tasks, sprints, epics y valor hora', () => {
  const m = buildModel(raw, { now: new Date('2026-12-09T12:00:00Z') });
  assert.equal(Object.keys(m.people).length, 1, 'misma persona aunque cambie mayúsculas');
  const [t1, t2] = m.tasks;
  assert.equal(t1.sprint, 'S1');
  assert.equal(t1.week, '2026-11-30', 'la semana sale del sprint');
  assert.equal(t1.hours, 3);
  assert.equal(t1.epic, 30, 'sube la jerarquía hasta el Epic');
  assert.equal(t2.sprint, null);
  assert.equal(t2.week, '2026-12-07', 'sin sprint usa la fecha de cierre');
  assert.equal(t2.hours, 4, 'sin horas completadas usa la estimación');
  assert.equal(t2.hoursSource, 'estimada');
  assert.equal(t1.client, t2.client);
  const e = m.epics[0];
  assert.equal(e.rateSold, 100);
  assert.equal(e.rateReal, 50);
  assert.equal(e.rateDeviation, -0.5);
  assert.equal(e.currency, 'USD');
  assert.equal(e.milestonesAchieved, 1);
  assert.equal(e.periodHours, 3);
});

import { workingDays } from '../src/metrics.js';

test('workingDays descuenta fines de semana y días libres', () => {
  assert.equal(workingDays('2026-12-07', '2026-12-11'), 5);
  assert.equal(workingDays('2026-12-07', '2026-12-13'), 5);
  assert.equal(workingDays('2026-12-07', '2026-12-11', { off: [{ start: '2026-12-08', end: '2026-12-09' }] }), 3);
});

test('buildModel calcula capacidad del sprint y tasks abiertas', () => {
  const m = buildModel(
    {
      ...raw,
      open: [{ 'System.Id': 5, 'System.State': 'To Do', 'System.AssignedTo': { displayName: 'Ana', uniqueName: 'ana@x.com' }, 'System.IterationPath': 'P\\Team\\S1', 'System.AreaPath': 'P\\Unit\\Team', 'Microsoft.VSTS.Scheduling.OriginalEstimate': 6, 'Microsoft.VSTS.Scheduling.RemainingWork': 4 }],
      capacity: [{ team: 'Team', iteration: { path: 'P\\Team\\S1', start: '2026-11-30', finish: '2026-12-04' }, workingDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'], teamDaysOff: [], members: [{ key: 'ana@x.com', name: 'Ana', perDay: 6, daysOff: [{ start: '2026-12-01', end: '2026-12-01' }] }, { key: 'x', name: 'Capacity forecast', perDay: 0, daysOff: [] }] }],
    },
    { now: new Date('2026-12-09T12:00:00Z') }
  );
  assert.equal(m.open[0].remaining, 4);
  assert.equal(m.open[0].iter, 'P\\Team\\S1');
  assert.equal(m.sprints['P\\Team\\S1'].team, 'Team');
  assert.equal(m.capacity[0].members.length, 1, 'se ignora el miembro sin capacidad');
  assert.equal(m.capacity[0].members[0].capacity, 24);
});

import { historyFacts } from '../src/metrics.js';

test('historyFacts arma la historia completa con su Epic', () => {
  const h = historyFacts({ tasks: raw.tasks, parents: raw.parents });
  assert.equal(h.tasks.length, 2);
  assert.equal(h.tasks[0].epic, 30);
  assert.equal(h.tasks[0].month, '2026-12');
  assert.equal(h.people['ana@x.com'], 'Ana');
  assert.equal(h.tasks[1].hours, 4);
});

import { makeScope } from '../src/ado.js';
test('makeScope limita por ruta de área', () => {
  const s = makeScope(['Iniciativas\\Cloud']);
  assert.equal(s.has('Iniciativas\\Cloud'), true);
  assert.equal(s.has('Iniciativas\\Cloud\\Azure Platform'), true);
  assert.equal(s.has('iniciativas\\cloud\\data and ai'), true);
  assert.equal(s.has('Iniciativas\\Cloudy'), false);
  assert.equal(s.has('Iniciativas\\Secure'), false);
  assert.equal(s.has(undefined), false);
  assert.match(s.wiql, /\[System\.AreaPath\] UNDER 'Iniciativas\\Cloud'/);
  const all = makeScope([]);
  assert.equal(all.all, true);
  assert.equal(all.has('Iniciativas\\Secure'), true);
  assert.equal(all.wiql, '');
});

import { cycleTime, epicDates } from '../src/metrics.js';
test('cycleTime usa In Progress y si falta la fecha de inicio', () => {
  assert.deepEqual(cycleTime({ 'Microsoft.VSTS.Common.ActivatedDate': '2026-11-02T12:00:00Z', 'Microsoft.VSTS.Scheduling.StartDate': '2026-10-01T00:00:00Z', 'Microsoft.VSTS.Common.ClosedDate': '2026-11-04T00:00:00Z' }), { days: 1.5, source: 'activado' });
  assert.deepEqual(cycleTime({ 'Microsoft.VSTS.Scheduling.StartDate': '2026-11-02T00:00:00Z', 'Microsoft.VSTS.Common.ClosedDate': '2026-11-06T00:00:00Z' }), { days: 4, source: 'inicio' });
  assert.deepEqual(cycleTime({ 'Microsoft.VSTS.Common.ClosedDate': '2026-11-06T00:00:00Z' }), { days: null, source: null });
});
test('epicDates calcula duración y demora contra la fecha objetivo', () => {
  const done = epicDates({ 'System.State': 'Done', 'Microsoft.VSTS.Scheduling.StartDate': '2026-01-01T00:00:00Z', 'Microsoft.VSTS.Scheduling.TargetDate': '2026-03-01T00:00:00Z', 'Microsoft.VSTS.Common.ClosedDate': '2026-03-11T10:00:00Z' });
  assert.equal(done.durationDays, 69);
  assert.equal(done.plannedDays, 59);
  assert.equal(done.delayDays, 10);
  const open = epicDates({ 'System.State': 'In Progress', 'Microsoft.VSTS.Scheduling.StartDate': '2026-11-01T00:00:00Z', 'Microsoft.VSTS.Scheduling.TargetDate': '2026-12-31T00:00:00Z' }, new Date('2026-12-01T00:00:00Z'));
  assert.equal(open.endDate, null);
  assert.equal(open.durationDays, 30);
  assert.equal(open.delayDays, -30);
});
