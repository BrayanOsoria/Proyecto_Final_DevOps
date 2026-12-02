'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createLogger } = require('../src/logger');

describe('API de gestión de tareas y observabilidad', () => {
  const activeApps = [];

  function trackApp(options = {}) {
    const app = createApp(options);
    activeApps.push(app);
    return app;
  }

  afterEach(async () => {
    while (activeApps.length > 0) {
      const app = activeApps.pop();
      await app.locals.close();
    }
  });

  describe('GET /health', () => {
    test('responde 200 con estado ok y db connected cuando la BD está operativa', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const res = await request(app).get('/health');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        estado: 'ok',
        status: 'ok',
        db: 'connected',
      });
      expect(typeof res.body.uptimeSegundos).toBe('number');
      expect(typeof res.body.timestamp).toBe('string');
      expect(typeof res.body.version).toBe('string');
    });

    test('responde 503 con db disconnected y registra alerta crítica cuando falla la BD', async () => {
      const recordedAlerts = [];
      const customLogger = createLogger({
        silent: true,
        enableFileTransports: false,
        onAlert: (entry) => recordedAlerts.push(entry),
      });
      const alertSpy = jest.spyOn(customLogger, 'logCriticalAlert');

      const app = trackApp({
        dbPath: ':memory:',
        logger: customLogger,
      });

      await app.locals.initDb();
      await app.locals.close();

      const res = await request(app).get('/health');

      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({
        estado: 'error',
        status: 'error',
        db: 'disconnected',
      });
      expect(typeof res.body.error).toBe('string');
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(recordedAlerts).toHaveLength(1);
      expect(recordedAlerts[0]).toMatchObject({
        alert: true,
        severity: 'CRITICAL',
        route: '/health',
      });

      const metricsRes = await request(app).get('/metrics?format=json');
      expect(metricsRes.status).toBe(200);
      expect(metricsRes.body.alertas).toBeGreaterThanOrEqual(1);
    });
  });

  describe('GET /metrics', () => {
    test('responde 200 en formato Prometheus text/plain con las métricas esperadas', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      await request(app).get('/health');
      await request(app)
        .post('/api/tareas')
        .send({ titulo: 'Métrica de prueba', prioridad: 'media' });

      const res = await request(app).get('/metrics');

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/plain/);
      expect(res.text).toContain('app_uptime_seconds');
      expect(res.text).toContain('app_memory_rss_bytes');
      expect(res.text).toContain('http_requests_total');
      expect(res.text).toContain('http_request_duration_seconds');
      expect(res.text).toContain('tasks_total');
      expect(res.text).toContain('tasks_total{estado="total"} 1');
      expect(res.text).toContain('tasks_total{estado="pendientes"} 1');
      expect(res.text).toContain('tasks_total{estado="completadas"} 0');
    });

    test('GET /metrics?format=json responde 200 en JSON con métricas resumidas', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const created = await request(app)
        .post('/api/tareas')
        .send({ titulo: 'Tarea completada', prioridad: 'alta' });
      await request(app).patch(`/api/tareas/${created.body.id}`);
      await request(app)
        .post('/api/tareas')
        .send({ titulo: 'Tarea pendiente', prioridad: 'baja' });

      const res = await request(app).get('/metrics?format=json');

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(typeof res.body.uptimeSegundos).toBe('number');
      expect(res.body.memoria).toEqual(
        expect.objectContaining({
          rssBytes: expect.any(Number),
          heapUsedBytes: expect.any(Number),
          heapTotalBytes: expect.any(Number),
        })
      );
      expect(res.body.solicitudes).toBeGreaterThanOrEqual(3);
      expect(res.body.errores).toBe(0);
      expect(res.body.alertas).toBe(0);
      expect(res.body.tareas).toEqual({
        total: 2,
        pendientes: 1,
        completadas: 1,
      });
    });
  });

  describe('POST /api/tareas', () => {
    test('crea una tarea válida con título, descripción y prioridad y devuelve 201', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const res = await request(app)
        .post('/api/tareas')
        .send({
          titulo: 'Configurar pipeline CI/CD',
          descripcion: 'Agregar pruebas y build Docker en GitHub Actions',
          prioridad: 'alta',
        });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        id: expect.any(Number),
        titulo: 'Configurar pipeline CI/CD',
        descripcion: 'Agregar pruebas y build Docker en GitHub Actions',
        prioridad: 'alta',
        completada: false,
      });
      expect(typeof res.body.creada_en).toBe('string');
      expect(typeof res.body.actualizada_en).toBe('string');
    });

    test('rechaza título ausente o vacío con 400', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const missingRes = await request(app)
        .post('/api/tareas')
        .send({ descripcion: 'Sin título', prioridad: 'media' });
      expect(missingRes.status).toBe(400);
      expect(missingRes.body.error).toBeTruthy();

      const emptyRes = await request(app)
        .post('/api/tareas')
        .send({ titulo: '   ', descripcion: 'Espacios en blanco', prioridad: 'media' });
      expect(emptyRes.status).toBe(400);
      expect(emptyRes.body.error).toBeTruthy();
    });

    test('rechaza prioridad inválida con 400', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const res = await request(app)
        .post('/api/tareas')
        .send({
          titulo: 'Tarea con prioridad inválida',
          descripcion: 'Debe ser rechazada',
          prioridad: 'urgente',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBeTruthy();
    });
  });

  describe('GET /api/tareas', () => {
    test('lista todas las tareas y filtra por ?estado=pendientes y ?estado=completadas', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const t1 = await request(app)
        .post('/api/tareas')
        .send({ titulo: 'Tarea 1 pendiente', prioridad: 'baja' });
      const t2 = await request(app)
        .post('/api/tareas')
        .send({ titulo: 'Tarea 2 completada', prioridad: 'alta' });

      await request(app).patch(`/api/tareas/${t2.body.id}`);

      const allRes = await request(app).get('/api/tareas');
      expect(allRes.status).toBe(200);
      expect(allRes.body).toHaveLength(2);

      const pendingRes = await request(app).get('/api/tareas?estado=pendientes');
      expect(pendingRes.status).toBe(200);
      expect(pendingRes.body).toHaveLength(1);
      expect(pendingRes.body[0].id).toBe(t1.body.id);
      expect(pendingRes.body[0].completada).toBe(false);

      const completedRes = await request(app).get('/api/tareas?estado=completadas');
      expect(completedRes.status).toBe(200);
      expect(completedRes.body).toHaveLength(1);
      expect(completedRes.body[0].id).toBe(t2.body.id);
      expect(completedRes.body[0].completada).toBe(true);
    });
  });

  describe('PATCH /api/tareas/:id', () => {
    test('alterna completada cuando no hay body y actualiza campos cuando hay body', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const created = await request(app)
        .post('/api/tareas')
        .send({
          titulo: 'Título original',
          descripcion: 'Descripción original',
          prioridad: 'baja',
        });
      const id = created.body.id;

      const toggleToTrue = await request(app).patch(`/api/tareas/${id}`);
      expect(toggleToTrue.status).toBe(200);
      expect(toggleToTrue.body.completada).toBe(true);

      const toggleToFalse = await request(app).patch(`/api/tareas/${id}`);
      expect(toggleToFalse.status).toBe(200);
      expect(toggleToFalse.body.completada).toBe(false);

      const updated = await request(app)
        .patch(`/api/tareas/${id}`)
        .send({
          titulo: 'Título actualizado',
          descripcion: 'Descripción actualizada',
          prioridad: 'alta',
          completada: true,
        });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({
        id,
        titulo: 'Título actualizado',
        descripcion: 'Descripción actualizada',
        prioridad: 'alta',
        completada: true,
      });
    });

    test('devuelve 404 si la tarea no existe y 400 si el ID es inválido', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const notFoundRes = await request(app)
        .patch('/api/tareas/99999')
        .send({ titulo: 'Inexistente' });
      expect(notFoundRes.status).toBe(404);

      const invalidAlphaRes = await request(app).patch('/api/tareas/abc');
      expect(invalidAlphaRes.status).toBe(400);

      const invalidZeroRes = await request(app).patch('/api/tareas/0');
      expect(invalidZeroRes.status).toBe(400);
    });
  });

  describe('DELETE /api/tareas/:id', () => {
    test('elimina una tarea existente con 200 y devuelve 404 si no existe', async () => {
      const app = trackApp({ dbPath: ':memory:' });

      const created = await request(app)
        .post('/api/tareas')
        .send({ titulo: 'Tarea a eliminar', prioridad: 'media' });
      const id = created.body.id;

      const deleteRes = await request(app).delete(`/api/tareas/${id}`);
      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body).toMatchObject({
        mensaje: 'Tarea eliminada',
        id,
      });

      const listRes = await request(app).get('/api/tareas');
      expect(listRes.status).toBe(200);
      expect(listRes.body).toHaveLength(0);

      const secondDeleteRes = await request(app).delete(`/api/tareas/${id}`);
      expect(secondDeleteRes.status).toBe(404);
    });
  });

  describe('Persistencia real en SQLite en disco', () => {
    test('persiste tareas en archivo SQLite temporal entre reinicios de instancia', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devops-itla-sqlite-'));
      const tmpFile = path.join(tmpDir, 'tareas.sqlite');
      let app1 = null;
      let app2 = null;

      try {
        app1 = createApp({ dbPath: tmpFile });
        const createRes = await request(app1)
          .post('/api/tareas')
          .send({
            titulo: 'Persistir en disco',
            descripcion: 'Verificación entre instancias SQLite',
            prioridad: 'alta',
          });

        expect(createRes.status).toBe(201);
        expect(fs.existsSync(tmpFile)).toBe(true);

        await app1.locals.close();
        app1 = null;

        app2 = createApp({ dbPath: tmpFile });
        const listRes = await request(app2).get('/api/tareas');

        expect(listRes.status).toBe(200);
        expect(listRes.body).toHaveLength(1);
        expect(listRes.body[0]).toMatchObject({
          id: createRes.body.id,
          titulo: 'Persistir en disco',
          descripcion: 'Verificación entre instancias SQLite',
          prioridad: 'alta',
          completada: false,
        });
      } finally {
        if (app1) {
          await app1.locals.close();
        }
        if (app2) {
          await app2.locals.close();
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
