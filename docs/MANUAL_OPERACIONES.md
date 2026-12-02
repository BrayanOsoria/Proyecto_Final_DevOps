# Manual de Operaciones — Gestor de Tareas DevOps (ITLA)

Este documento reúne los procedimientos operativos estándar para monitorear, diagnosticar, reiniciar de forma segura y revertir despliegues del servicio **Gestor de Tareas DevOps** (`itla-devops-app`) en entornos Windows (PowerShell) y Docker.

---

## 1. Consulta de logs

La aplicación utiliza **Winston** (`src/logger.js`) junto con **Morgan** (`src/app.js`) para generar logs estructurados en formato JSON con `timestamp`.

- En ejecución local, los archivos se guardan en `logs/combined.log` (nivel `info` y superior, incluyendo peticiones HTTP) y `logs/error.log` (solo errores y alertas críticas).
- En Docker (`docker-compose.yml`), `LOG_DIR` apunta a `/app/logs`, montado en el volumen nombrado `app_logs`, y los mismos eventos salen por `stdout` para ser capturados por el motor de Docker.

### 1.1 Logs en ejecución local (Windows PowerShell)

```powershell
# Ver las últimas 50 líneas del log combinado en tiempo real
Get-Content -Path .\logs\combined.log -Tail 50 -Wait

# Ver las últimas 50 líneas del log de errores
Get-Content -Path .\logs\error.log -Tail 50

# Filtrar únicamente alertas críticas emitidas por logCriticalAlert
Select-String -Path .\logs\error.log -Pattern '"severity":"CRITICAL"'

# Parsear líneas JSON del log de errores para lectura legible en PowerShell
Get-Content -Path .\logs\error.log -Tail 20 | ForEach-Object { $_ | ConvertFrom-Json } | Format-Table timestamp, level, severity, title, message, error
```

### 1.2 Logs en Docker y Docker Compose

```powershell
# Ver logs en tiempo real usando Docker Compose
docker compose logs -f --tail 100 app

# Ver logs directamente por nombre de contenedor
docker logs -f --tail 100 itla-devops-app

# Consultar archivos de log dentro del contenedor en ejecución
docker exec itla-devops-app tail -n 50 /app/logs/combined.log
docker exec itla-devops-app tail -n 50 /app/logs/error.log

# Buscar alertas críticas dentro del archivo error.log del contenedor
docker exec itla-devops-app grep "CRITICAL" /app/logs/error.log
```

---

## 2. Inspección de `/health` y `/metrics`

### 2.1 Comandos en Windows PowerShell (`Invoke-RestMethod` / `Invoke-WebRequest`)

```powershell
# 1. Consultar estado de salud (JSON formateado)
Invoke-RestMethod -Uri "http://localhost:3000/health" | ConvertTo-Json -Depth 5

# 2. Consultar resumen de métricas en formato JSON
Invoke-RestMethod -Uri "http://localhost:3000/metrics?format=json" | ConvertTo-Json -Depth 5

# 3. Consultar métricas crudas en formato Prometheus
(Invoke-WebRequest -Uri "http://localhost:3000/metrics" -UseBasicParsing).Content

# 4. Filtrar solo métricas personalizadas de la aplicación en PowerShell
((Invoke-WebRequest -Uri "http://localhost:3000/metrics" -UseBasicParsing).Content -split "`n") |
  Where-Object { $_ -match "^(app_|http_|tasks_)" }
```

### 2.2 Comandos con `curl`

> [!NOTE]
> En Windows PowerShell, `curl` suele ser un alias de `Invoke-WebRequest`. Usa `curl.exe` en PowerShell o `curl` directamente en Git Bash / Linux / macOS.

```powershell
# Verificar /health incluyendo código HTTP
curl.exe -i http://localhost:3000/health

# Verificar /metrics?format=json
curl.exe -s http://localhost:3000/metrics?format=json

# Verificar /metrics en formato Prometheus
curl.exe -s http://localhost:3000/metrics
```

### 2.3 Valores esperados e interpretación

1. **`GET /health` saludable (`HTTP 200`):**
   - `estado`: `"ok"` y `status`: `"ok"`.
   - `db`: `"connected"` (confirma que `SELECT 1 AS ok` en SQLite respondió correctamente).
   - `uptimeSegundos`: segundos desde el último arranque del proceso Node.js.
   - `version`: versión leída de `package.json` (`1.0.0`).
   - Si responde `HTTP 503` con `db: "disconnected"`, la base de datos no está accesible o fue cerrada.

2. **`GET /metrics` y `GET /metrics?format=json` (`HTTP 200`):**
   - `app_uptime_seconds`: verifica estabilidad del proceso (si cae a valores bajos repetidamente, hay reinicios).
   - `app_memory_rss_bytes` / `app_memory_heap_used_bytes`: permite detectar fugas o picos de memoria.
   - `http_requests_total` y `http_request_duration_seconds`: volumen y latencia de peticiones por `method`, `route` y `status_code`.
   - `http_errors_total`: contador acumulado de respuestas HTTP `>= 500`.
   - `app_alerts_total{severity="CRITICAL"}`: contador de alertas críticas emitidas.
   - `tasks_total{estado="total|pendientes|completadas"}`: conteo actual de tareas en SQLite.

3. **Estado del Healthcheck de Docker:**

```powershell
docker inspect --format "{{.State.Health.Status}}" itla-devops-app
```

Debe devolver `healthy` después del `start_period` de 10 segundos.

---

## 3. Reinicio seguro de contenedores preservando la base de datos SQLite

En este proyecto, SQLite (`sql.js`) escribe de forma atómica en `DB_PATH` (`/app/data/tareas.sqlite` dentro del contenedor) usando un archivo temporal antes de renombrarlo. En `docker-compose.yml`, esa ruta está respaldada por el volumen nombrado `sqlite_data`. Además, `src/server.js` intercepta `SIGINT` y `SIGTERM` para cerrar el servidor HTTP y la base de datos limpiamente.

### 3.1 Reinicio rápido con Docker Compose (conserva volúmenes)

```powershell
docker compose restart app
```

### 3.2 Recreación limpia del contenedor sin perder datos

Usa este procedimiento cuando actualices configuración de entorno o imagen:

```powershell
# 1. Verificar tareas actuales antes del reinicio
Invoke-RestMethod -Uri "http://localhost:3000/api/tareas"

# 2. Detener y eliminar el contenedor (SIN -v para preservar sqlite_data y app_logs)
docker compose down

# 3. Levantar nuevamente el servicio
docker compose up -d

# 4. Confirmar salud y persistencia de las tareas
Invoke-RestMethod -Uri "http://localhost:3000/health"
Invoke-RestMethod -Uri "http://localhost:3000/api/tareas"
```

> [!CAUTION]
> **Nunca ejecutes `docker compose down -v`** ni `docker volume rm sqlite_data` en producción o mantenimiento rutinario: ambos comandos eliminan permanentemente el archivo `tareas.sqlite` y los logs históricos.

### 3.3 Respaldo preventivo de la base de datos SQLite

Antes de realizar cambios mayores o un rollback, exporta una copia de `tareas.sqlite` desde el contenedor hacia el host:

```powershell
New-Item -ItemType Directory -Force -Path .\backups | Out-Null
$fecha = Get-Date -Format "yyyyMMdd-HHmmss"
docker cp itla-devops-app:/app/data/tareas.sqlite ".\backups\tareas-$fecha.sqlite"
Get-Item ".\backups\tareas-$fecha.sqlite"
```

---

## 4. Procedimiento de rollback a un tag SHA anterior en GHCR

El pipeline CI/CD (`.github/workflows/ci.yml`) publica cada versión aprobada de `main` con dos tags en GitHub Container Registry: `:latest` y `:<github.sha>`. Para revertir de forma segura y determinística a una versión anterior sin perder la base de datos:

### Paso 1: Identificar el SHA de la versión estable anterior

En tu repositorio local o en GitHub (`Packages` -> imagen del repositorio):

```powershell
git log --oneline -n 10
```

Toma el **SHA completo** (40 caracteres) del commit estable al que deseas volver (por ejemplo `a1b2c3d4e5f6...`).

### Paso 2: Autenticarse en GHCR (si el paquete es privado) y descargar el tag SHA

```powershell
$IMAGE = "ghcr.io/<owner>/<repo>"
$SHA_ANTERIOR = "<SHA_COMPLETO_ANTERIOR>"

# Solo si el paquete es privado:
# $env:CR_PAT | docker login ghcr.io -u TU_USUARIO_GITHUB --password-stdin

docker pull "${IMAGE}:${SHA_ANTERIOR}"
```

### Paso 3: Realizar respaldo preventivo de SQLite (opcional pero recomendado)

```powershell
New-Item -ItemType Directory -Force -Path .\backups | Out-Null
$fecha = Get-Date -Format "yyyyMMdd-HHmmss"
docker cp itla-devops-app:/app/data/tareas.sqlite ".\backups\tareas-pre-rollback-$fecha.sqlite"
```

### Paso 4: Detener el contenedor defectuoso preservando los volúmenes

Si el servicio fue iniciado con Docker Compose:

```powershell
docker compose down
```

Si fue iniciado manualmente con `docker run`:

```powershell
docker stop itla-devops-app
docker rm itla-devops-app
```

*(Observa que los volúmenes `sqlite_data` y `app_logs` permanecen intactos.)*

### Paso 5: Levantar el contenedor con la imagen del SHA anterior

```powershell
docker run -d `
  --name itla-devops-app `
  -p 3000:3000 `
  -e NODE_ENV=production `
  -e PORT=3000 `
  -e DB_PATH=/app/data/tareas.sqlite `
  -e LOG_DIR=/app/logs `
  -v sqlite_data:/app/data `
  -v app_logs:/app/logs `
  --restart unless-stopped `
  "${IMAGE}:${SHA_ANTERIOR}"
```

*(Si deseas mantener el despliegue gestionado por `docker compose`, reemplaza temporalmente `build: .` por `image: ghcr.io/<owner>/<repo>:<SHA_COMPLETO_ANTERIOR>` en `docker-compose.yml` y ejecuta `docker compose up -d`.)*

### Paso 6: Verificar el servicio tras el rollback

```powershell
# 1. Verificar healthcheck HTTP
Invoke-RestMethod -Uri "http://localhost:3000/health"

# 2. Verificar métricas
Invoke-RestMethod -Uri "http://localhost:3000/metrics?format=json"

# 3. Verificar que los datos en SQLite sigan íntegros
Invoke-RestMethod -Uri "http://localhost:3000/api/tareas"

# 4. Revisar logs del contenedor recién levantado
docker logs --tail 30 itla-devops-app
```

---

## 5. Matriz de incidentes comunes y respuesta ante alertas críticas

| Incidente / Alerta | Severidad | Causa probable | Verificación inmediata | Acción de mitigación y resolución |
| :--- | :--- | :--- | :--- | :--- |
| `/health` responde `HTTP 503` (`db: "disconnected"`) y alerta `"Fallo de conexión con la base de datos en /health"` | **CRÍTICA** | Archivo SQLite corrupto, volumen `/app/data` sin permisos para el usuario `node`, disco lleno o base de datos cerrada inesperadamente. | `docker logs --tail 50 itla-devops-app` y `docker exec itla-devops-app ls -la /app/data`. | Verificar espacio en disco y permisos de `/app/data` (`node:node`). Si `tareas.sqlite` se corrompió, detener el contenedor, restaurar el último archivo desde `.\backups\` y reiniciar (`docker compose up -d`). |
| Alerta `"Error interno no controlado"` y aumento en `http_errors_total` / `app_alerts_total` | **CRÍTICA** | Excepción no capturada en una ruta Express o fallo inesperado en capa `db.js` tras un cambio reciente. | Consultar `logs/error.log` (o `docker exec itla-devops-app tail -n 50 /app/logs/error.log`) y revisar `Invoke-RestMethod http://localhost:3000/metrics?format=json`. | Identificar ruta y `error` en el JSON de log. Si ocurrió tras un despliegue reciente, ejecutar **rollback inmediato al SHA anterior** (Sección 4) y corregir el bug con prueba unitaria en `tests/app.test.js`. |
| Contenedor en estado `unhealthy` o reinicio en bucle (`Restarting`) | **ALTA** | Error al inicializar BD en arranque (`src/server.js` sale con código `1`), variable `PORT` mal configurada o permisos insuficientes en `/app/logs`. | `docker inspect --format "{{json .State.Health}}" itla-devops-app` y `docker logs --tail 100 itla-devops-app`. | Confirmar que `PORT=3000` coincida con el `HEALTHCHECK` (`127.0.0.1:3000/health`). Verificar variables de entorno y permisos de los volúmenes `sqlite_data` y `app_logs`. |
| Error `EADDRINUSE` o fallo al mapear puerto `3000` en Windows | **MEDIA** | Otro proceso local (una instancia previa de `node src/server.js` u otro contenedor) ocupa el puerto `3000`. | `Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue` y `docker ps`. | Detener el proceso o contenedor previo (`Stop-Process -Id <PID>` o `docker stop <id>`), o ejecutar localmente con otro puerto (`$env:PORT=3001; npm start`). |
| Falla el job `deploy-verify` con `ALERTA CRITICA DE DESPLIEGUE` en GitHub Actions | **CRÍTICA** | La imagen publicada no responde `/health` dentro de los 15 intentos (30s), `/metrics` está vacío o falla la prueba funcional `POST`/`GET /api/tareas`. | Revisar los logs del step fallido en GitHub Actions (el workflow imprime automáticamente `docker logs itla-devops-verify`). | No promover ni desplegar el SHA fallido en entornos locales/productivos. Corregir el problema en una nueva rama/PR, validar con `npm run lint` y `npm test`, y volver a hacer merge a `main`. |
| `docker pull ghcr.io/...` falla con `unauthorized` o `denied` | **MEDIA** | Paquete privado en GHCR sin sesión iniciada, token expirado o nombre de repositorio escrito con mayúsculas. | Verificar que la URL esté en **minúsculas** (`ghcr.io/<owner>/<repo>`) y comprobar `~/.docker/config.json`. | Ejecutar `docker login ghcr.io` con un PAT válido que incluya el scope `read:packages`, o configurar la visibilidad del paquete en GitHub Packages. |
