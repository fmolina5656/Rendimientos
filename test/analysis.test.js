import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Las funciones de cálculo puras viven en el front (public/analysis.js); se extraen y evalúan aisladas.
const src = readFileSync(new URL('../public/analysis.js', import.meta.url), 'utf8');
const grab = (name) => src.slice(src.indexOf(`function ${name}(`)).match(/^function[\s\S]*?\n}\n/)[0];
const ctx = vm.createContext({});
vm.runInContext(grab('projectionOf') + grab('precisionOf'), ctx);

test('projectionOf toma el peor escenario y calcula el valor hora final', () => {
  const e = { completed: 50, remaining: 20, progress: 50, revenue: 10000, soldHours: 100, rateSold: 100 };
  const pj = ctx.projectionOf(e, 10);
  assert.equal(pj.byRemaining, 70);
  assert.equal(pj.byProgress, 100);
  assert.equal(pj.projected, 100);
  assert.equal(pj.rateFinal, 100);
  assert.equal(pj.dev, 0);
  assert.equal(pj.weeks, 5);
});

test('projectionOf sin avance usa consumido + restante y sin ritmo no estima fin', () => {
  const pj = ctx.projectionOf({ completed: 80, remaining: 80, progress: 0, revenue: 8000, soldHours: 100 }, 0);
  assert.equal(pj.projected, 160);
  assert.equal(pj.rateFinal, 50);
  assert.equal(pj.rateSold, 80);
  assert.ok(Math.abs(pj.dev + 0.375) < 1e-9);
  assert.equal(pj.end, null);
});

test('precisionOf mide real vs. estimado y la banda de ±20%', () => {
  const r = ctx.precisionOf([
    { estimate: 10, hours: 10 }, // dentro
    { estimate: 10, hours: 15 }, // llevó más
    { estimate: 10, hours: 5 }, // llevó menos
    { estimate: 10, hours: 11 }, // dentro
  ]);
  assert.equal(r.n, 4);
  assert.equal(r.ratio, 41 / 40);
  assert.equal(r.within, 0.5);
  assert.equal(r.under, 0.25);
  assert.equal(r.over, 0.25);
});
