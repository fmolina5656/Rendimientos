import express from 'express';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createAdoClient, extract, history, makeScope } from './src/ado.js';
import { buildModel, historyFacts } from './src/metrics.js';

const cfg = {
  org: process.env.ADO_ORG || 'Iniciativas-Proyectos',
  project: process.env.ADO_PROJECT || 'Iniciativas',
  pat: process.env.ADO_PAT,
  lookbackDays: Number(process.env.LOOKBACK_DAYS) || 365,
  refreshMinutes: Number(process.env.REFRESH_MINUTES) || 60,
  port: Number(process.env.PORT) || 3000,
  user: process.env.APP_USER,
  password: process.env.APP_PASSWORD,
  cacheFile: process.env.CACHE_FILE || 'cache/model.json',
  // Áreas visibles, separadas por coma. Por defecto solo Cloud; "*" = todo el proyecto.
  scope: makeScope(process.env.AREA_PATHS === '*' ? [] : (process.env.AREA_PATHS || 'Iniciativas\\Cloud').split(',')),
};

const log = (...a) => console.log(new Date().toISOString(), ...a);

let model = null;
let modelGz = null;
let refreshing = null;
let lastError = null;

function setModel(m) {
  model = m;
  modelGz = gzipSync(JSON.stringify(m));
}

async function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const started = Date.now();
    try {
      const client = createAdoClient(cfg);
      const raw = await extract(client, { lookbackDays: cfg.lookbackDays, scope: cfg.scope, log });
      setModel({ ...buildModel(raw), ado: { org: cfg.org, project: cfg.project }, scope: cfg.scope.paths });
      histCache.clear();
      lastError = null;
      await mkdir(cfg.cacheFile.replace(/[^/]+$/, '') || '.', { recursive: true });
      await writeFile(cfg.cacheFile, JSON.stringify(model));
      log(`datos actualizados en ${Math.round((Date.now() - started) / 1000)}s`);
    } catch (err) {
      lastError = err.message;
      log('error al actualizar:', err.message);
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

const app = express();

// Login básico opcional (APP_USER / APP_PASSWORD).
const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
if (cfg.user && cfg.password) {
  app.use((req, res, next) => {
    const [type, value] = (req.headers.authorization || '').split(' ');
    if (type === 'Basic' && value) {
      const [u, ...p] = Buffer.from(value, 'base64').toString().split(':');
      if (same(u, cfg.user) && same(p.join(':'), cfg.password)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Rendimientos"').status(401).send('Login requerido');
  });
}

app.get('/api/status', (req, res) => {
  res.json({
    generated: model?.generated || null,
    refreshing: Boolean(refreshing),
    error: lastError,
    lookbackDays: cfg.lookbackDays,
    org: cfg.org,
    project: cfg.project,
  });
});

app.get('/api/model', (req, res) => {
  if (!model) return res.status(503).json({ error: lastError || 'Cargando datos desde Azure DevOps, probá en un minuto.' });
  res.set('Content-Type', 'application/json');
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    res.set('Content-Encoding', 'gzip').send(modelGz);
  } else {
    res.send(JSON.stringify(model));
  }
});

// Historia completa de un cliente o de un programa (Epic), bajo demanda y con cache.
const histCache = new Map();
async function cachedHistory(key, args) {
  const hit = histCache.get(key);
  if (hit && Date.now() - hit.at < cfg.refreshMinutes * 60000) return hit.data;
  const data = historyFacts(await history(createAdoClient(cfg), { ...args, scope: cfg.scope }));
  histCache.set(key, { at: Date.now(), data });
  if (histCache.size > 200) histCache.delete(histCache.keys().next().value);
  return data;
}
app.get('/api/history/client/:key', async (req, res) => {
  const names = model?.clientNames?.[req.params.key];
  if (!names?.length) return res.status(404).json({ error: 'Cliente desconocido' });
  try {
    res.json(await cachedHistory(`c:${req.params.key}`, { clientNames: names }));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});
app.get('/api/history/epic/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Id inválido' });
  try {
    res.json(await cachedHistory(`e:${id}`, { epicId: id }));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.post('/api/refresh', (req, res) => {
  refresh();
  res.status(202).json({ refreshing: true });
});

// fileURLToPath da rutas válidas también en Windows (URL.pathname deja "/C:/...").
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
app.get('/vendor/exceljs.min.js', (req, res) => res.sendFile(here('./node_modules/exceljs/dist/exceljs.min.js')));
app.get('/vendor/chart.umd.js', (req, res) => res.sendFile(here('./node_modules/chart.js/dist/chart.umd.js')));
app.use(express.static(here('./public')));

async function main() {
  try {
    const cached = JSON.parse(await readFile(cfg.cacheFile, 'utf8'));
    // Una cache armada con otro alcance de áreas no se usa: podría mostrar datos de otras áreas.
    if (JSON.stringify(cached.scope || []) === JSON.stringify(cfg.scope.paths)) {
      setModel(cached);
      log(`cache cargada (${model.generated})`);
    } else log('cache descartada: es de otro alcance de áreas');
  } catch {
    /* sin cache todavía */
  }
  if (!cfg.pat) {
    log('ADO_PAT no está configurado: la app solo muestra la cache, si existe.');
  } else {
    refresh();
    setInterval(refresh, cfg.refreshMinutes * 60000).unref();
  }
  app.listen(cfg.port, () => log(`Rendimientos escuchando en http://localhost:${cfg.port}`));
}

main();
