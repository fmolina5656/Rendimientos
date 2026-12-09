# Publicar en Azure App Service

La app corre como **Web App Linux con Node 22**, sin contenedor: no hace falta un registry. El `Dockerfile` sigue sirviendo si algún día se prefiere contenedor.
Cada push a `main` corre los tests y publica sola con GitHub Actions (`.github/workflows/deploy-azure.yml`).

## 1. Crear la Web App (una sola vez)

### Opción A: Portal de Azure

1. **Crear un recurso → Web App**.
2. Suscripción y grupo de recursos (por ejemplo `rg-rendimientos`).
3. Nombre: por ejemplo `rendimientos-readymind` (queda `https://<nombre>.azurewebsites.net`).
4. Publicar: **Código**. Pila: **Node 22 LTS**. Sistema operativo: **Linux**. Región: la más cercana (por ejemplo East US 2 o Brazil South).
5. Plan: **Basic B1** alcanza (el plan Free apaga la app y tiene poca memoria).
6. Pestaña **Implementación**: dejar la implementación continua **deshabilitada** (el workflow del repo ya la hace). Revisar y crear.

### Opción B: az CLI

```bash
az login
az group create -n rg-rendimientos -l eastus2
az appservice plan create -g rg-rendimientos -n plan-rendimientos --is-linux --sku B1
az webapp create -g rg-rendimientos -p plan-rendimientos -n <nombre-app> --runtime "NODE:22-lts"
```

## 2. Configuración de la app

En **Configuración → Variables de entorno** (Application settings), o con el CLI:

| Variable | Valor |
|---|---|
| `ADO_PAT` | Token de Azure DevOps **de solo lectura** (Work Items: Read). Mejor uno de una cuenta de servicio, con vencimiento largo. |
| `APP_USER` / `APP_PASSWORD` | Usuario y contraseña para entrar. **Obligatorios** si la app es pública: muestra rendimiento y facturación. |
| `AREA_PATHS` | `Iniciativas\Cloud` (es el valor por defecto; la app solo lee y muestra el área Cloud). |
| `CACHE_FILE` | `/home/data/model.json` (`/home` es persistente; así la app arranca con datos tras un reinicio). |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `false` (el paquete ya trae `node_modules`). |

```bash
az webapp config appsettings set -g rg-rendimientos -n <nombre-app> --settings \
  ADO_PAT='<token>' APP_USER='<usuario>' APP_PASSWORD='<contraseña>' \
  CACHE_FILE=/home/data/model.json SCM_DO_BUILD_DURING_DEPLOYMENT=false
az webapp config set -g rg-rendimientos -n <nombre-app> --startup-file "npm start" --always-on true
```

En el Portal: **Configuración → General**: Comando de inicio `npm start`, **Siempre activo: Sí**, y **Credenciales de publicación básica de SCM: Activado** (lo necesita el paso 3).

Opcional, sin exponer credenciales: guardar `ADO_PAT` en un Key Vault y referenciarlo como `@Microsoft.KeyVault(SecretUri=...)`.

## 3. Conectar GitHub (una sola vez)

1. En la Web App: **Información general → Descargar perfil de publicación**. (Si sale deshabilitado, activar "Credenciales de publicación básica de SCM" en Configuración → General.)
   CLI: `az webapp deployment list-publishing-profiles -g rg-rendimientos -n <nombre-app> --xml`
2. En GitHub, repo → **Settings → Secrets and variables → Actions**:
   - **Secrets** → New: `AZURE_WEBAPP_PUBLISH_PROFILE` = el contenido completo del archivo descargado.
   - **Variables** → New: `AZURE_WEBAPP_NAME` = `<nombre-app>`.
3. **Actions → Tests y deploy a Azure → Run workflow** (o cualquier push a `main`).

## 4. Verificar

- Abrir `https://<nombre-app>.azurewebsites.net`: pide usuario y contraseña.
- La primera carga trae ~6 meses de Azure DevOps (unos segundos). Después se actualiza con el botón **Actualizar datos**.
- Logs: **Supervisión → Secuencia de registro**, o `az webapp log tail -g rg-rendimientos -n <nombre-app>`.

## Seguridad

- El token vive solo en la configuración de la Web App (nunca en el repo).
- Para restringir aún más: **Redes → Restricciones de acceso** (solo IPs de la oficina/VPN) o **Autenticación → Microsoft** (login con la cuenta de la empresa en vez de usuario/contraseña).
