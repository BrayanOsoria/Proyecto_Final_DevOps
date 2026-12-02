# Guion de Presentación Grupal — Proyecto Final DevOps (ITLA)

**Duración total recomendada:** 11 minutos (margen operativo: 10–12 minutos)  
**Modalidad:** Exposición técnica + demostración en vivo (PowerShell, Docker Desktop, navegador y GitHub Actions)  
**Proyecto:** `proyecto-final-devops-itla` — Gestor de Tareas DevOps con observabilidad, Docker y CI/CD en GHCR.

---

## 1. Distribución de roles y tiempos (4 integrantes)

*(Si el equipo es de 3 personas, el Rol 1 y el Rol 2 pueden unificarse en un bloque de 4 minutos.)*

| Bloque | Tiempo | Duración | Rol asignado | Contenido principal |
| :--- | :--- | :--- | :--- | :--- |
| **1. Introducción y arquitectura** | 00:00 – 02:00 | 2 min | **Integrante 1 — Arquitecto / Líder Técnico** | Problema resuelto, stack tecnológico, arquitectura de componentes y flujo end-to-end. |
| **2. Aplicación, BD y observabilidad** | 02:00 – 04:30 | 2.5 min | **Integrante 2 — Backend & Observabilidad** | API `/api/tareas`, persistencia SQLite (`sql.js`), logs JSON con Winston, métricas Prometheus (`/metrics`) y `/health`. Demo en local. |
| **3. Contenerización y GHCR** | 04:30 – 07:00 | 2.5 min | **Integrante 3 — Contenedores & Registro** | `Dockerfile` (`node:20-alpine`, usuario `node`, `HEALTHCHECK`), `docker-compose.yml` con volúmenes persistentes y demo Docker local. |
| **4. CI/CD, demo en vivo, rollback y cierre** | 07:00 – 11:30 | 4.5 min | **Integrante 4 — DevOps / CI/CD & SRE** | Cambio de código + `git push`, ejecución de los 5 jobs en GitHub Actions, `docker pull` desde GHCR, verificación/rollback por tag SHA, desafíos y lecciones aprendidas. |

---

## 2. Preparación previa a la presentación (Checklist de 5 minutos antes)

Antes de iniciar la exposición, el **Integrante 4** o quien controle la laptop debe verificar:

1. Docker Desktop iniciado y en verde (`docker info`).
2. Sesión de GitHub abierta en el navegador en la pestaña **Actions** y **Packages** del repositorio.
3. Terminal PowerShell abierta en la raíz del proyecto, con tamaño de fuente legible (`14–16 pt`).
4. Navegador listo con pestañas en `http://localhost:3000`, `http://localhost:3000/health` y `http://localhost:3000/metrics`.
5. Puerto `3000` libre antes de empezar la demo local (`docker compose down` si quedó algo corriendo).
6. Conocer el SHA de un commit previo ya publicado en GHCR (`git log --oneline -n 5`) para la demostración de rollback.

---

## 3. Guion detallado por bloque

### Bloque 1: Introducción y arquitectura (00:00 – 02:00) — Integrante 1

- **En pantalla:** `README.md` (sección de arquitectura y tabla de componentes).
- **Puntos a exponer:**
  - Presentar el proyecto: una aplicación web full-stack de gestión de tareas diseñada bajo estándares DevOps de principio a fin.
  - Explicar que no es solo un CRUD en Node.js: incorpora calidad automatizada (ESLint 9 + Jest/Supertest), observabilidad real (`/health`, `/metrics`, logs estructurados), contenerización segura (`node:20-alpine` con usuario no-root) y entrega continua automática hacia GitHub Container Registry (`ghcr.io`).
  - Recorrer brevemente el flujo: el usuario interactúa con el frontend en `public/`, Express atiende en `src/app.js`, los datos persisten en SQLite (`src/db.js`), y cada `push` a `main` dispara el pipeline de 5 jobs que valida, construye, publica y verifica el contenedor.

---

### Bloque 2: Aplicación, pruebas y observabilidad (02:00 – 04:30) — Integrante 2

- **En pantalla:** `src/app.js`, `src/metrics.js`, `src/logger.js` y PowerShell + navegador.
- **Puntos a exponer:**
  - Explicar los endpoints principales: `/api/tareas` (`GET`, `POST`, `PATCH`, `DELETE`), `/health` (verifica SQLite con `SELECT 1 AS ok`) y `/metrics` (formato Prometheus + `?format=json`).
  - Explicar las alertas críticas (`logger.logCriticalAlert` + incremento de `app_alerts_total{severity="CRITICAL"}`).
  - **Transición a Demo Parte 1 (Local):** ejecutar lint, tests y levantar el servidor local en vivo.

---

### Bloque 3: Contenerización con Docker y Docker Compose (04:30 – 07:00) — Integrante 3

- **En pantalla:** `Dockerfile`, `docker-compose.yml` y PowerShell.
- **Puntos a exponer:**
  - Destacar decisiones de seguridad y eficiencia en `Dockerfile`: imagen base `node:20-alpine`, `npm ci --omit=dev`, carpetas `/app/data` y `/app/logs` propiedad de `node:node`, ejecución con `USER node` (sin privilegios de `root`) y `HEALTHCHECK` usando `fetch` nativo de Node 20 sin instalar herramientas extra como `curl`.
  - Destacar en `docker-compose.yml` la persistencia mediante los volúmenes nombrados `sqlite_data` y `app_logs`, más la política `restart: unless-stopped`.
  - **Transición a Demo Parte 2 (Docker):** construir y levantar con `docker compose up --build -d`, crear una tarea y demostrar que sobrevive a un reinicio.

---

### Bloque 4: Pipeline CI/CD, GHCR, Rollback y Cierre (07:00 – 11:30) — Integrante 4

- **En pantalla:** `.github/workflows/ci.yml`, GitHub Actions en vivo, PowerShell.
- **Puntos a exponer:**
  - Explicar los 5 jobs encadenados: `install` -> `lint` -> `test` (sube artefacto `coverage-report`) -> `build-and-push` (solo `push` a `main`, usando `${{ secrets.GITHUB_TOKEN }}` y `packages: write`, publicando `:latest` y `:<github.sha>`) -> `deploy-verify` (descarga la imagen recién publicada de GHCR, la ejecuta y valida `/health`, `/metrics` y `POST`/`GET /api/tareas`).
  - **Transición a Demo Parte 3–6:** hacer un cambio menor en vivo, ejecutar `git push`, observar los jobs en GitHub Actions, hacer `docker pull` desde GHCR y cerrar mostrando cómo la estrategia de tags `:<sha>` permite rollback instantáneo sin perder datos en SQLite.

---

## 4. Guion exacto para la Demo en Vivo (paso a paso)

### Paso 1: Ejecución y validación en local (Integrante 2)

```powershell
# 1. Validar estilo de código y pruebas automatizadas
npm run lint
npm test

# 2. Iniciar la aplicación en local
npm start
```

En una segunda terminal PowerShell (o navegador):

```powershell
# Verificar salud y métricas en local
Invoke-RestMethod -Uri "http://localhost:3000/health"
Invoke-RestMethod -Uri "http://localhost:3000/metrics?format=json"
```

- Abrir `http://localhost:3000`, crear una tarea (ej. *"Validar ejecución local"*) y mostrar cómo el badge de salud cambia a conectado.
- Detener el servidor local con `Ctrl + C` para liberar el puerto `3000`.

---

### Paso 2: Ejecución con Docker y Docker Compose (Integrante 3)

```powershell
# 1. Construir y levantar el contenedor en segundo plano
docker compose up --build -d

# 2. Verificar estado del contenedor y healthcheck
docker compose ps
docker inspect --format "{{.State.Health.Status}}" itla-devops-app

# 3. Crear una tarea vía API en el contenedor
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/tareas" `
  -ContentType "application/json" `
  -Body '{"titulo":"Tarea persistente en Docker","descripcion":"Demo volumen sqlite_data","prioridad":"alta"}'

# 4. Reiniciar el contenedor y comprobar que la tarea persiste
docker compose restart app
Start-Sleep -Seconds 3
Invoke-RestMethod -Uri "http://localhost:3000/api/tareas"
```

- Mencionar en voz alta: *"La tarea sigue ahí después del reinicio porque `tareas.sqlite` vive en el volumen `sqlite_data`, separado del ciclo de vida del contenedor."*

---

### Paso 3: Cambio de código y `git push` a `main` (Integrante 4)

Realiza un cambio pequeño, seguro y verificable (por ejemplo, actualizar un texto descriptivo en `public/index.html`, manteniendo intacta la lógica):

```powershell
# 1. Verificar antes del commit que lint y tests siguen pasando en local
npm run lint
npm test

# 2. Confirmar el cambio, hacer commit y push a main
git status
git add public/index.html
git commit -m "chore: actualizar texto operativo para demo CI/CD"
git push origin main
```

---

### Paso 4: Pipeline CI/CD en acción (Integrante 4)

En el navegador, abrir **GitHub -> Actions -> CI/CD Pipeline - Proyecto Final DevOps**:

1. Mostrar el disparo automático en `push` a `main`.
2. Señalar la secuencia de ejecución de los 5 jobs:
   - `Install Dependencies` (`npm ci`)
   - `Lint Code` (`npm run lint`)
   - `Run Tests & Coverage` (`npm test` + subida del artefacto `coverage-report`)
   - `Build & Push Docker Image to GHCR` (etiquetas `:latest` y `:<sha>`)
   - `Deploy & Verify Container` (prueba real contra el contenedor levantado desde GHCR)
3. Mostrar en **Packages** la imagen publicada con el tag `:latest` y el tag `:<sha>`.

---

### Paso 5: Descarga y ejecución desde GHCR (Integrante 4)

```powershell
$IMAGE = "ghcr.io/<owner>/<repo>"

# 1. Detener el contenedor de build local conservando los volúmenes
docker compose down

# 2. Descargar la imagen recién publicada desde GHCR
docker pull "${IMAGE}:latest"

# 3. Levantar el contenedor oficial de GHCR reutilizando sqlite_data y app_logs
docker run -d `
  --name itla-devops-app `
  -p 3000:3000 `
  -e NODE_ENV=production `
  -e PORT=3000 `
  -e DB_PATH=/app/data/tareas.sqlite `
  -e LOG_DIR=/app/logs `
  -v sqlite_data:/app/data `
  -v app_logs:/app/logs `
  "${IMAGE}:latest"

# 4. Verificar que la versión de GHCR responde y conserva la tarea creada en el Paso 2
Invoke-RestMethod -Uri "http://localhost:3000/health"
Invoke-RestMethod -Uri "http://localhost:3000/api/tareas"
```

---

### Paso 6: Demostración de Rollback y verificación final (Integrante 4)

```powershell
# 1. Consultar el SHA de un commit estable anterior
git log --oneline -n 3
$SHA_ANTERIOR = "<SHA_COMPLETO_ANTERIOR>"

# 2. Descargar la imagen inmutable del commit anterior
docker pull "${IMAGE}:${SHA_ANTERIOR}"

# 3. Reemplazar únicamente el contenedor manteniendo intacto sqlite_data
docker stop itla-devops-app
docker rm itla-devops-app

docker run -d `
  --name itla-devops-app `
  -p 3000:3000 `
  -e NODE_ENV=production `
  -e PORT=3000 `
  -e DB_PATH=/app/data/tareas.sqlite `
  -e LOG_DIR=/app/logs `
  -v sqlite_data:/app/data `
  -v app_logs:/app/logs `
  "${IMAGE}:${SHA_ANTERIOR}"

# 4. Verificación post-rollback: salud, métricas y datos íntegros
Invoke-RestMethod -Uri "http://localhost:3000/health"
Invoke-RestMethod -Uri "http://localhost:3000/metrics?format=json"
Invoke-RestMethod -Uri "http://localhost:3000/api/tareas"
```

---

## 5. Desafíos técnicos encontrados y soluciones aplicadas

1. **Portabilidad de SQLite entre Windows y `node:20-alpine`:**
   - *Desafío:* los drivers nativos de SQLite requieren compilación C++ (`node-gyp` / Python / `build-base`), lo que suele fallar en Windows o inflar la imagen Docker Alpine.
   - *Solución:* se adoptó `sql.js` (WebAssembly puro, cero dependencias nativas) en [`src/db.js`](../src/db.js) con escritura atómica vía archivo temporal y soporte `:memory:` para pruebas rápidas.
2. **Aislamiento de pruebas automatizadas y silenciamiento de logs:**
   - *Desafío:* las pruebas de Jest no debían ensuciar `logs/` ni alterar `data/tareas.sqlite` de desarrollo.
   - *Solución:* cuando `NODE_ENV=test`, [`src/app.js`](../src/app.js) usa `:memory:` por defecto y omite `morgan`, mientras [`src/logger.js`](../src/logger.js) silencia consola y archivos.
3. **Healthcheck en contenedor minimalista sin `curl`:**
   - *Desafío:* `node:20-alpine` no trae `curl` instalado por defecto.
   - *Solución:* en [`Dockerfile`](../Dockerfile) y [`docker-compose.yml`](../docker-compose.yml) se utilizó `node -e "fetch('http://127.0.0.1:3000/health')..."` aprovechando `fetch` nativo de Node 20, manteniendo la imagen ligera y sin paquetes adicionales.
4. **Regla de nombres en minúsculas en GHCR:**
   - *Desafío:* `docker/build-push-action` falla si el nombre de repositorio en GitHub contiene mayúsculas al construir la referencia `ghcr.io/<owner>/<repo>`.
   - *Solución:* el job `build-and-push` y `deploy-verify` normalizan `${{ github.repository }}` a minúsculas con `tr '[:upper:]' '[:lower:]'`.
5. **Consistencia de código entre backend CommonJS, tests Jest y frontend:**
   - *Desafío:* mantener reglas estrictas sin falsos positivos entre Node, Jest y scripts de navegador.
   - *Solución:* configuración modular Flat Config en [`eslint.config.js`](../eslint.config.js) separando `files` y `globals` por entorno.

---

## 6. Lecciones aprendidas

- **La verificación post-publicación cierra el ciclo CI/CD:** pasar tests unitarios no basta; el job `deploy-verify` descargando la imagen real desde GHCR garantiza que el `Dockerfile`, las variables de entorno y los endpoints críticos funcionan en condiciones de producción.
- **Los tags inmutables por SHA habilitan rollbacks confiables:** depender solo de `:latest` oculta qué commit está corriendo; etiquetar con `:${{ github.sha }}` permite auditoría exacta y reversión en segundos.
- **Separar estado de cómputo simplifica la operación:** desacoplar `tareas.sqlite` y `logs/` en volúmenes persistentes permite destruir, actualizar o revertir contenedores sin riesgo de pérdida de información.
- **La observabilidad debe diseñarse desde el día uno:** contar con `/health`, `/metrics` y logs JSON estructurados reduce drásticamente el tiempo de diagnóstico durante incidentes.
