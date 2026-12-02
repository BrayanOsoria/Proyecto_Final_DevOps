# Gestor de Tareas DevOps — Proyecto Final ITLA

Aplicación web full-stack de gestión de tareas (`proyecto-final-devops-itla`, versión `1.0.0`) construida con Node.js 20 LTS, Express y persistencia en SQLite mediante `sql.js`. Incluye observabilidad integrada (`/health`, `/metrics` compatible con Prometheus y logging estructurado en JSON con Winston), pruebas automatizadas con Jest y Supertest, análisis estático con ESLint 9, contenerización con Docker y Docker Compose, y un pipeline CI/CD completo en GitHub Actions con publicación y verificación automática en GitHub Container Registry (`ghcr.io`).

---

## Tabla de contenidos

1. [Descripción y arquitectura](#descripción-y-arquitectura)
2. [Endpoints disponibles](#endpoints-disponibles)
3. [Requisitos previos en Windows](#requisitos-previos-en-windows)
4. [Instalación y ejecución en local](#instalación-y-ejecución-en-local)
5. [Ejecución con Docker y Docker Compose](#ejecución-con-docker-y-docker-compose)
6. [Descarga y ejecución desde GitHub Container Registry (GHCR)](#descarga-y-ejecución-desde-github-container-registry-ghcr)
7. [Pipeline CI/CD (GitHub Actions)](#pipeline-cicd-github-actions)
8. [Monitoreo, logs, métricas y alertas](#monitoreo-logs-métricas-y-alertas)
9. [Documentación operativa y presentación](#documentación-operativa-y-presentación)

---

## Descripción y arquitectura

El sistema está diseñado bajo principios de entregas continuas e infraestructura reproducible:

- **Backend en CommonJS (`require` / `module.exports`)**: servidor HTTP en Express que expone una API REST bajo `/api/tareas` y endpoints de observabilidad (`/health`, `/metrics`).
- **Base de datos SQLite sin binarios nativos (`sql.js`)**: evita problemas de compilación entre Windows y `node:20-alpine` y persiste los cambios de forma atómica escribiendo en un archivo temporal antes de reemplazar el archivo objetivo (`DB_PATH`, por defecto `data/tareas.sqlite` en local y `/app/data/tareas.sqlite` en contenedor).
- **Frontend estático integrado**: servido desde `public/` por Express, consume la API REST y muestra en tiempo real el estado de `/health` y el resumen de `/metrics?format=json`.
- **Observabilidad nativa**: `morgan` + `winston` generan logs estructurados en consola y en disco (`logs/combined.log` y `logs/error.log`), mientras `prom-client` expone métricas Prometheus y JSON.

### Tabla de componentes

| Componente | Ruta | Responsabilidad |
| :--- | :--- | :--- |
| Punto de entrada del servidor | [`src/server.js`](src/server.js) | Inicializa la base de datos, levanta Express en `0.0.0.0:3000` y gestiona el cierre ordenado (`SIGINT` / `SIGTERM`). |
| Aplicación Express | [`src/app.js`](src/app.js) | Configura middlewares (`metricsMiddleware`, `express.json`, `morgan`, archivos estáticos), rutas `/health`, `/metrics`, CRUD `/api/tareas` y manejo global de errores. |
| Capa de persistencia SQLite | [`src/db.js`](src/db.js) | Administra la tabla `tareas` con `sql.js`, ejecuta consultas parametrizadas, realiza escrituras atómicas en disco y soporta `:memory:` para pruebas. |
| Sistema de logging y alertas | [`src/logger.js`](src/logger.js) | Configura Winston en formato JSON hacia consola y archivos (`combined.log`, `error.log`), provee `stream` para Morgan y emite alertas críticas con `logCriticalAlert`. |
| Métricas Prometheus | [`src/metrics.js`](src/metrics.js) | Registra métricas de proceso, tráfico HTTP, errores `>= 500`, alertas y conteo de tareas; exporta formato Prometheus y resumen JSON. |
| Interfaz web | [`public/index.html`](public/index.html), [`public/css/styles.css`](public/css/styles.css), [`public/js/app.js`](public/js/app.js) | Panel operativo en español para crear, filtrar, completar, editar y eliminar tareas y visualizar estado de salud/uptime. |
| Suite de pruebas | [`tests/app.test.js`](tests/app.test.js) | Pruebas unitarias y de integración con Jest y Supertest usando SQLite en memoria. |
| Linter | [`eslint.config.js`](eslint.config.js) | Configuración Flat Config de ESLint 9 para backend CommonJS, tests Jest y scripts de navegador. |
| Definición de imagen | [`Dockerfile`](Dockerfile) | Imagen basada en `node:20-alpine` con usuario no-root `node`, solo dependencias de producción (`npm ci --omit=dev`) y `HEALTHCHECK` nativo. |
| Orquestación local | [`docker-compose.yml`](docker-compose.yml) | Levanta el servicio `app` (`itla-devops-app`) en el puerto `3000` con volúmenes persistentes `sqlite_data` y `app_logs`. |
| Pipeline CI/CD | [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Automatiza `install`, `lint`, `test`, `build-and-push` a GHCR y `deploy-verify` contra el contenedor publicado. |

### Flujo de arquitectura

```mermaid
flowchart LR
    U["Usuario / Navegador (http://localhost:3000)"] --> E["Express (src/app.js + public/)"]
    E --> M["Middleware Métricas (src/metrics.js)"]
    E --> L["Morgan + Winston (src/logger.js)"]
    E --> D["Capa SQLite sql.js (src/db.js)"]
    D --> DB[("Volumen sqlite_data /app/data/tareas.sqlite")]
    L --> LOGS[("Volumen app_logs /app/logs/combined.log & error.log")]
    P["Prometheus / Monitoreo"] -->|GET /health, /metrics| E

    DEV["Git Push a main"] --> GHA["GitHub Actions (5 jobs)"]
    GHA --> GHCR["GHCR (ghcr.io/<owner>/<repo>:latest y :<sha>)"]
    GHCR -->|docker pull| VER["deploy-verify / Entorno destino"]
```

---

## Endpoints disponibles

| Método y ruta | Descripción | Códigos de respuesta |
| :--- | :--- | :--- |
| `GET /` | Interfaz web del Gestor de Tareas DevOps. | `200` |
| `GET /health` | Verifica conectividad con SQLite (`SELECT 1 AS ok`) y retorna `estado`, `status`, `db`, `uptimeSegundos`, `timestamp` y `version`. | `200` (`ok`), `503` (`error`) |
| `GET /metrics` | Expone métricas en formato de texto plano Prometheus (`prom-client`). | `200`, `500` |
| `GET /metrics?format=json` | Resumen estructurado en JSON con uptime, memoria, solicitudes, errores, alertas y conteo de tareas. | `200`, `500` |
| `GET /api/tareas` | Lista tareas. Acepta el query param `?estado=todas\|pendientes\|completadas`. | `200`, `400` |
| `POST /api/tareas` | Crea una tarea (`titulo` obligatorio max 120 caracteres, `descripcion` opcional max 500, `prioridad`: `baja` \| `media` \| `alta`). | `201`, `400` |
| `PATCH /api/tareas/:id` | Actualiza campos (`titulo`, `descripcion`, `prioridad`, `completada`) o alterna `completada` si el cuerpo está vacío `{}`. | `200`, `400`, `404` |
| `DELETE /api/tareas/:id` | Elimina una tarea por ID entero positivo. | `200`, `400`, `404` |

---

## Requisitos previos en Windows

Para desarrollar, probar y ejecutar el proyecto en Windows 10/11 (PowerShell):

1. **Node.js 20 LTS** (`>=20.0.0`, requerido en `package.json`).
2. **Git for Windows** para clonar, crear commits y hacer `push`.
3. **Visual Studio Code** (recomendado con extensiones ESLint y Docker).
4. **Docker Desktop para Windows** (con backend WSL 2 habilitado y corriendo antes de ejecutar comandos de contenedor).

Verifica las herramientas instaladas desde PowerShell:

```powershell
node -v
npm -v
git --version
docker --version
docker compose version
```

---

## Instalación y ejecución en local

Abre PowerShell en la raíz del proyecto (`C:\Users\elbra\.gemini\antigravity\scratch\Proyecto_Final_DevOps` o la ruta donde hayas clonado el repositorio):

1. **Instalar dependencias exactamente según el lockfile:**

```powershell
npm ci
```

2. **Ejecutar análisis estático (ESLint) y pruebas con cobertura (Jest):**

```powershell
npm run lint
npm test
```

3. **Iniciar la aplicación en modo estándar o desarrollo (con recarga automática de Node 20):**

```powershell
# Ejecución estándar
npm start

# Ejecución en modo desarrollo con watch nativo
npm run dev
```

4. **Acceder y verificar en local:**
   - Interfaz web: `http://localhost:3000`
   - Healthcheck: `http://localhost:3000/health`
   - Métricas Prometheus: `http://localhost:3000/metrics`
   - Resumen JSON de métricas: `http://localhost:3000/metrics?format=json`

### Variables de entorno soportadas

| Variable | Valor por defecto (local) | Valor en Docker | Descripción |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | `development` (`test` en Jest) | `production` | Controla logs HTTP de Morgan, silent mode en pruebas y métricas por defecto. |
| `PORT` | `3000` | `3000` | Puerto HTTP de escucha en `0.0.0.0`. |
| `DB_PATH` | `data/tareas.sqlite` (`:memory:` en test) | `/app/data/tareas.sqlite` | Ruta del archivo de base de datos SQLite. |
| `LOG_DIR` | `logs` | `/app/logs` | Directorio donde Winston escribe `combined.log` y `error.log`. |
| `LOG_LEVEL` | `info` | `info` | Nivel mínimo de logging en Winston. |

---

## Ejecución con Docker y Docker Compose

El archivo [`Dockerfile`](Dockerfile) construye una imagen ligera sobre `node:20-alpine`, instala únicamente dependencias de producción (`npm ci --omit=dev`), crea `/app/data` y `/app/logs` con permisos para el usuario no-root `node`, y define un `HEALTHCHECK` interno cada 30 segundos usando `fetch` nativo de Node 20.

### Opción A: Usando Docker Compose (recomendada)

```powershell
# Construir la imagen y levantar el contenedor en segundo plano
docker compose up --build -d

# Verificar estado y healthcheck del contenedor itla-devops-app
docker compose ps
docker inspect --format "{{.State.Health.Status}}" itla-devops-app

# Ver logs en tiempo real
docker compose logs -f app

# Detener el contenedor conservando la base de datos y los logs
docker compose down
```

> [!WARNING]
> No ejecutes `docker compose down -v` en operación normal, ya que `-v` elimina los volúmenes `sqlite_data` y `app_logs`, borrando las tareas almacenadas y el historial de logs.

### Opción B: Usando `docker build` y `docker run` directamente

```powershell
docker build -t proyecto-final-devops-itla:local .

docker volume create sqlite_data
docker volume create app_logs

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
  proyecto-final-devops-itla:local
```

---

## Descarga y ejecución desde GitHub Container Registry (GHCR)

Cada `push` exitoso a la rama `main` publica la imagen en `ghcr.io/<owner>/<repo>` en minúsculas (donde `<owner>` es el usuario u organización de GitHub y `<repo>` el nombre del repositorio).

1. **Autenticación en GHCR (necesaria si el paquete es privado):**

   Genera un Personal Access Token (classic) en GitHub con el permiso `read:packages` y autentícate desde PowerShell:

```powershell
$env:CR_PAT = "TU_TOKEN_GITHUB_READ_PACKAGES"
$env:CR_PAT | docker login ghcr.io -u TU_USUARIO_GITHUB --password-stdin
```

   *(Si el paquete de GHCR es público, puedes omitir el `docker login`.)*

2. **Descargar la imagen (`latest` o un tag `SHA` específico):**

```powershell
docker pull ghcr.io/<owner>/<repo>:latest
```

3. **Ejecutar el contenedor con volúmenes persistentes:**

```powershell
docker volume create sqlite_data
docker volume create app_logs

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
  ghcr.io/<owner>/<repo>:latest
```

4. **Validar que el contenedor esté sano:**

```powershell
Invoke-RestMethod -Uri "http://localhost:3000/health"
```

---

## Pipeline CI/CD (GitHub Actions)

El flujo definido en [`.github/workflows/ci.yml`](.github/workflows/ci.yml) se ejecuta en `ubuntu-latest` ante cada `push` o `pull_request` dirigido a la rama `main`.

### Permisos y secretos automáticos

- **Permisos del workflow:**
  - `contents: read`: permite clonar el repositorio con `actions/checkout@v4`.
  - `packages: write`: autoriza al token del workflow a publicar y etiquetar imágenes en GitHub Container Registry (`ghcr.io`).
- **Secretos:** utiliza únicamente el secreto automático `${{ secrets.GITHUB_TOKEN }}` junto a `${{ github.actor }}`, sin requerir credenciales externas ni configuración manual de secretos en el repositorio.

### Descripción de los 5 jobs

```mermaid
flowchart LR
    J1["1. install"] --> J2["2. lint"]
    J2 --> J3["3. test"]
    J3 -->|"Solo push a main"| J4["4. build-and-push"]
    J4 -->|"Solo push a main"| J5["5. deploy-verify"]
```

| Orden | Job (`id`) | Condición (`if`) | Qué ejecuta | Resultado / Artefactos |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `install` (`Install Dependencies`) | Siempre en `push` / `pull_request` a `main` | `actions/checkout@v4`, Node.js 20 con caché `npm`, y `npm ci`. | Verifica que las dependencias y `package-lock.json` sean consistentes. |
| 2 | `lint` (`Lint Code`) | `needs: install` | Instala dependencias con `npm ci` y ejecuta `npm run lint` (`eslint .`). | Falla el pipeline si existe cualquier error o advertencia de ESLint. |
| 3 | `test` (`Run Tests & Coverage`) | `needs: lint` | Ejecuta `npm test` (`cross-env NODE_ENV=test jest --runInBand --coverage`) y sube el reporte. | Sube el artefacto `coverage-report` desde `coverage/` (`if: always()`). |
| 4 | `build-and-push` (`Build & Push Docker Image to GHCR`) | `needs: test` y `github.ref == 'refs/heads/main' && github.event_name == 'push'` | Configura Docker Buildx, inicia sesión en `ghcr.io`, convierte `${{ github.repository }}` a minúsculas y construye/publica la imagen con `docker/build-push-action@v6`. | Publica la imagen en GHCR con doble etiquetado. |
| 5 | `deploy-verify` (`Deploy & Verify Container`) | `needs: build-and-push` y `github.ref == 'refs/heads/main' && github.event_name == 'push'` | Descarga la imagen `:${{ github.sha }}` desde GHCR, crea volúmenes temporales (`verify_sqlite_data`, `verify_app_logs`), levanta `itla-devops-verify` en puerto `3000`, espera hasta 15 intentos por `/health` (`status == "ok"` y `db == "connected"`), verifica `/metrics` (HTTP 200 no vacío), ejecuta prueba funcional `POST` + `GET` en `/api/tareas` y limpia el entorno (`if: always()`). | Garantiza que la imagen publicada arranca, persiste y responde correctamente antes de dar el despliegue por válido. Emite `::error title=ALERTA CRITICA DE DESPLIEGUE::` si alguna comprobación falla. |

### Estrategia de tags en GHCR

En `build-and-push`, cada compilación en `main` genera dos etiquetas sobre la misma imagen:

1. `ghcr.io/<owner>/<repo>:latest`: apunta siempre al último build exitoso en `main`, útil para pruebas rápidas y sincronización continua.
2. `ghcr.io/<owner>/<repo>:<github.sha>`: tag inmutable vinculado al commit exacto que originó el build. Es el tag utilizado por `deploy-verify` para probar la versión recién publicada y constituye la base para realizar **rollbacks determinísticos** sin depender de `:latest`.

---

## Monitoreo, logs, métricas y alertas

### 1. Endpoint de salud (`/health`)

- Ejecuta `SELECT 1 AS ok` contra SQLite mediante `db.ping()`.
- **Respuesta saludable (`200 OK`):**

```json
{
  "estado": "ok",
  "status": "ok",
  "db": "connected",
  "uptimeSegundos": 42,
  "timestamp": "2026-12-02T21:15:00.000Z",
  "version": "1.0.0"
}
```

- **Respuesta degradada (`503 Service Unavailable`):** devuelve `estado: "error"`, `status: "error"`, `db: "disconnected"` y el detalle del fallo, registrando automáticamente una alerta crítica.

### 2. Endpoint de métricas (`/metrics`)

Implementado con `prom-client` en [`src/metrics.js`](src/metrics.js):

- **Métricas de aplicación y negocio expuestas:**
  - `app_uptime_seconds` (Gauge): tiempo activo de la aplicación en segundos.
  - `app_memory_rss_bytes` (Gauge): memoria RSS del proceso en bytes.
  - `app_memory_heap_used_bytes` (Gauge): memoria heap usada en bytes.
  - `http_requests_total` (Counter, etiquetas `method`, `route`, `status_code`): total de solicitudes HTTP procesadas.
  - `http_request_duration_seconds` (Histogram, etiquetas `method`, `route`, `status_code`): latencia HTTP con buckets desde `0.005s` hasta `2.5s`.
  - `http_errors_total` (Counter, etiquetas `method`, `route`, `status_code`): total de respuestas con código `>= 500`.
  - `app_alerts_total` (Counter, etiqueta `severity`): total de alertas emitidas por severidad.
  - `tasks_total` (Gauge, etiqueta `estado`: `total`, `pendientes`, `completadas`): conteo actualizado en tiempo real desde SQLite al consultar `/metrics`.
  - Métricas estándar de Node.js recolectadas por `client.collectDefaultMetrics` (desactivadas en `NODE_ENV=test`).
- **Formato JSON rápido:** `GET /metrics?format=json` devuelve `uptimeSegundos`, `memoria`, `solicitudes`, `errores`, `alertas` y `tareas`.

### 3. Logs estructurados (`logs/`)

En [`src/logger.js`](src/logger.js), Winston escribe registros JSON con marca de tiempo (`timestamp`) y stack traces en errores hacia:

- **Consola (`stdout`):** capturada por Docker (`docker logs` / `docker compose logs`).
- **`logs/combined.log`:** todos los eventos de nivel `info` o superior, incluyendo trazas HTTP generadas por `morgan('combined')`.
- **`logs/error.log`:** exclusivamente eventos de nivel `error`, incluidas alertas críticas.

*(En `NODE_ENV=test`, los transportes de archivo y consola permanecen silenciados por defecto para mantener limpia la salida de Jest.)*

### 4. Alertas críticas

La aplicación dispara alertas críticas mediante `appLogger.logCriticalAlert(...)` e incrementa `app_alerts_total{severity="CRITICAL"}` en los siguientes escenarios:

1. Error al inicializar la base de datos durante el arranque ([`src/server.js`](src/server.js)).
2. Fallo de conexión a SQLite al consultar `GET /health` ([`src/app.js`](src/app.js)).
3. Excepción interna no controlada (HTTP `500`) en cualquier endpoint ([`src/app.js`](src/app.js)).

Además, en el pipeline CI/CD, cualquier fallo de verificación en `deploy-verify` emite una anotación de error crítica visible directamente en el resumen del workflow en GitHub Actions.

---

## Documentación operativa y presentación

- **Operación diaria, troubleshooting y rollback:** consulta el [Manual de Operaciones](docs/MANUAL_OPERACIONES.md).
- **Exposición académica y guion de demo en vivo:** consulta el [Guion de Presentación](docs/GUION_PRESENTACION.md).
