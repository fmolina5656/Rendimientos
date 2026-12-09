# Rendimientos

Plataforma web para ver y medir la velocity de cada persona del team, agrupada por persona, cliente, programa y equipo, y para comparar el valor hora vendido con el real de cada programa. Todo sale de Azure DevOps (org `Iniciativas-Proyectos`, proyecto `Iniciativas`), solo con lecturas.

## Qué muestra

La navegación va de lo general a lo particular:

- **Resumen**: KPIs de todo el proyecto, horas por semana y una tarjeta por equipo con su velocity por persona, variación contra el período anterior y tendencia.
- **Equipo**: KPIs del equipo, horas por semana, una tarjeta por persona (h/semana, variación, semanas con carga, real vs. estimado) y en qué clientes y programas se va el tiempo.
- **Persona**: su velocity contra el promedio por persona de su equipo, clientes, programas y la lista de Tasks cerradas con link a Azure DevOps.
- **Valor hora por programa**: por Epic, revenue, horas vendidas y reales, valor hora vendido vs. real y desvío, avance, hitos logrados y horas recientes. Con búsqueda y filtros por cliente y tipo.

### Análisis (con drill-down: clic en barras y filas)

- **Valor hora por programa**: tabla por Epic con búsqueda y filtros.
- **Rentabilidad por cliente**: desvío del valor hora por cliente (programas en USD) → detalle del cliente con programas, hitos pendientes y quién trabaja para él.
- **Hitos y revenue en riesgo**: monto de hitos por mes (logrado, vencido, pendiente) → tabla filtrable por mes, cliente y estado.
- **Predictibilidad del sprint**: comprometido vs. completado por equipo → por sprint → Tasks del sprint.
- **Capacidad vs. carga**: sprint actual, capacidad cargada en Azure DevOps vs. horas cerradas + trabajo restante → por persona.
- **Calidad de la carga**: Tasks sin programa, sin cliente, sin horas, sin estimación o fuera de sprint → por equipo → por persona → Tasks a corregir.

**Clientes y programas usan toda su historia.** El detalle de un cliente (`#/rentabilidad/<cliente>`) y de un programa (`#/programa/<id>`) trae bajo demanda todas las Tasks cerradas de ese cliente o Epic, sin ventana de semanas, para no sesgar el trabajo ni el valor hora. Los valores hora salen de los totales del Epic. El selector de período se oculta en esas vistas.

Arriba se elige el período (4, 8, 12 semanas o 6 meses; siempre semanas completas) y si se cuentan todas las horas o solo las facturables. Las variaciones comparan con el período anterior del mismo largo.

## Cómo se calculan los datos

| Dato | De dónde sale |
|---|---|
| Horas | `Completed Work` de Tasks (y Bugs) en estado Done. Si falta, `Original Estimate`. |
| Semana / sprint | Fechas de la iteración del Task cuando es un sprint; si no, la fecha de cierre. Las semanas empiezan el lunes. |
| Persona | `Assigned To` del Task. |
| Cliente | Campo `Client` del Task, normalizado (mayúsculas, acentos y espacios) para unir variantes como "COMFAMA" y "Comfama". |
| Programa | El Epic al que llega el Task subiendo por la jerarquía (Task → PBI → Feature → Epic). |
| Valor hora vendido | `Hourly rate` del Epic, o `Revenue ÷ Effort Total`. |
| Valor hora real | `Hourly rate real` del Epic, o `Revenue ÷ Effort Real Total`. |
| Hitos | Work items `Milestone` hijos del Epic (monto, moneda, fecha lograda). |

## Correr localmente

Requiere Node.js 20 o superior.

```bash
cp .env.example .env      # completar ADO_PAT (y APP_USER / APP_PASSWORD)
npm install
npm run dev               # http://localhost:3000
```

El token (`ADO_PAT`) tiene que ser de **solo lectura** con el permiso *Work Items: Read*. Va únicamente en variables de entorno: nunca en el código ni en el repo (`.env` está en `.gitignore`).

La primera carga trae unos 6 meses de Tasks cerradas y tarda alrededor de 15 segundos. Después se refresca sola cada `REFRESH_MINUTES` y con el botón "Actualizar desde Azure DevOps". La última foto se guarda en `cache/model.json` para arrancar rápido.

## Configuración

| Variable | Por defecto | Para qué |
|---|---|---|
| `ADO_ORG` | `Iniciativas-Proyectos` | Organización de Azure DevOps |
| `ADO_PROJECT` | `Iniciativas` | Proyecto |
| `ADO_PAT` | (obligatoria) | Token de solo lectura |
| `LOOKBACK_DAYS` | `182` | Días hacia atrás de Tasks cerradas |
| `REFRESH_MINUTES` | `60` | Frecuencia de actualización |
| `APP_USER` / `APP_PASSWORD` | vacías | Login básico. Muy recomendado si la app se publica. |
| `PORT` | `3000` | Puerto HTTP |

## Publicarla

Hay un `Dockerfile` listo. En Azure App Service (o cualquier servicio de contenedores): crear la app desde este repo o la imagen, cargar las variables de arriba como *Application settings* y listo. Si se publica en internet, definir `APP_USER` y `APP_PASSWORD`, porque la app muestra datos de rendimiento y facturación.

## Tests

```bash
npm test
```
