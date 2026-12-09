# Rendimientos

Plataforma web para ver y medir la velocity de cada persona del team, agrupada por persona, cliente, programa y equipo, y para comparar el valor hora vendido con el real de cada programa. Todo sale de Azure DevOps (org `Iniciativas-Proyectos`, proyecto `Iniciativas`), solo con lecturas.

## Qué muestra

- **Personas, Clientes, Programas, Equipos**: horas de Tasks cerradas, velocity (horas por semana con actividad), semanas activas, cantidad de Tasks, real vs. estimado, % de horas facturables y tendencia semanal. Clic en una fila para filtrar.
- **Valor hora por programa**: por cada Epic, revenue, horas vendidas y reales, valor hora vendido vs. real, desvío, avance, hitos logrados y horas cargadas en el período.
- Filtros por rango de semanas, unidad, equipo, cliente, programa, persona y tipo de hora.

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
