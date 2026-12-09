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
- **Proyección por programa**: para cada programa activo, total de horas proyectado al ritmo actual, valor hora final proyectado vs. vendido, desvío y fecha estimada de fin → detalle del programa (que también muestra su proyección).
- **Precisión de estimación**: horas reales vs. estimadas por persona o por tipo de Task (Activity), con el % de Tasks dentro de ±20%, filtrable por equipo → detalle con sus Tasks más desviadas.
- **Rapidez**: días que lleva cada Task (mediana, % cerradas en una semana, % de más de 2 semanas) por persona → detalle con distribución, por tipo de Task, programas en los que trabajó y Tasks que más tardaron. Pestaña Programas: inicio, fin objetivo, fin real, días y demora de cada Epic, con quién trabajó. El detalle de cada programa muestra sus plazos.

### Experimental: vistas para dirección (`#/experimental`)

Definiciones en revisión; montos solo en USD.

- **Tablero**: revenue en riesgo (hitos vencidos ÷ lo que vence en 90 días), valor hora real vs. vendido (programas cerrados, ponderado), hitos a tiempo (últimos 3 meses) y utilización facturable (últimas 12 semanas), con semáforo y tendencia de 12 meses completos. Cada indicador lleva a su vista.
- **Utilización**: horas facturables ÷ horas disponibles (capacidad de Azure DevOps × 5 días, o 40 h/semana) por equipo → por persona.
- **Concentración**: % del revenue (hitos en USD de los últimos 12 meses) y de las horas en los 3 y 5 clientes principales, y cuántos clientes hacen el 80%.
- **Erosión de margen**: USD dejados de cobrar = (horas reales − vendidas) × valor hora vendido, por programa.
- **Cumplimiento**: % de hitos logrados en su fecha comprometida por mes y demora promedio de los tardíos → hitos del mes.
- **Pronóstico 90 días**: hitos por cobrar con probabilidad según avance del programa vs. tiempo transcurrido (Alta 90%, Media 60%, Baja 30%; vencidos = Baja).

**Exportar.** Los botones Excel y PDF arriba a la derecha exportan la vista actual. El Excel trae una hoja Resumen con los KPIs, una hoja por tabla o grilla de tarjetas (con números reales, no texto) y una hoja con los datos de cada gráfico. El PDF usa la impresión del navegador en A4 apaisado, sin la barra lateral ni los controles.

**Clientes y programas usan toda su historia.** El detalle de un cliente (`#/rentabilidad/<cliente>`) y de un programa (`#/programa/<id>`) trae bajo demanda todas las Tasks cerradas de ese cliente o Epic, sin ventana de semanas, para no sesgar el trabajo ni el valor hora. Los valores hora salen de los totales del Epic. El selector de período se oculta en esas vistas.

Arriba se elige el período (4, 8, 12 semanas, 6 meses o **Personalizado**, con fecha desde y hasta; siempre semanas completas de lunes a domingo, así que las fechas se redondean a la semana que las contiene) y si se cuentan todas las horas o solo las facturables. Las variaciones comparan con el período anterior del mismo largo.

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
| Total proyectado | El peor escenario entre `Completed + Remaining` del Epic y `Completed ÷ % de avance`. Valor hora final = `Revenue ÷ total proyectado`. |
| Ritmo / fin estimado | Horas cerradas del programa por semana en las últimas 8 semanas; fin = horas que faltan ÷ ritmo. |
| Precisión | Tasks cerradas con `Completed Work` y `Original Estimate`: real ÷ estimado; "dentro" = desvío de ±20% o menos. Tipo = `Activity` del Task. |
| Días por Task | De `Activated Date` (paso a In Progress) a `Closed Date`. Si falta (pasa en ~64% de los Tasks), desde `Start Date` del Task, que suele ser el inicio del sprint. Días corridos. |
| Plazos de programa | `Start Date` del Epic (o `Activated Date` / creación) a `Closed Date`, contra `Target Date`. A tiempo = cerrado en la fecha objetivo o antes. |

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
| `AREA_PATHS` | `Iniciativas\Cloud` | Áreas que la app lee y muestra, separadas por coma. `*` = todo el proyecto. |
| `LOOKBACK_DAYS` | `365` | Días hacia atrás de Tasks cerradas (es el rango que se puede elegir en "Personalizado") |
| `REFRESH_MINUTES` | `60` | Frecuencia de actualización |
| `APP_USER` / `APP_PASSWORD` | vacías | Login básico. Muy recomendado si la app se publica. |
| `PORT` | `3000` | Puerto HTTP |

**Alcance por área.** El filtro se aplica en las consultas a Azure DevOps: Tasks, Epics, hitos, sprints, capacidad e historia de clientes y programas solo incluyen work items bajo `AREA_PATHS`, así que los datos de otras áreas no llegan a ninguna vista ni a las exportaciones. Si un Task del área cuelga de un Epic de otra área, queda como "sin programa". Una cache armada con otro alcance se descarta al arrancar.

## Publicarla

Paso a paso para Azure App Service (Linux, Node 22) con deploy automático desde GitHub Actions: [docs/deploy-azure.md](docs/deploy-azure.md). También hay un `Dockerfile` por si se prefiere contenedor. Si se publica en internet, definir `APP_USER` y `APP_PASSWORD`, porque la app muestra datos de rendimiento y facturación.

## Tests

```bash
npm test
```
