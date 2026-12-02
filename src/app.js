const path = require('path');
const express = require('express');
const morgan = require('morgan');
const { logger: defaultLogger } = require('./logger');
const { createDatabase } = require('./db');
const { createMetrics } = require('./metrics');

const PRIORIDADES_VALIDAS = new Set(['baja', 'media', 'alta']);
const FILTROS_VALIDOS = new Set(['todas', 'pendientes', 'completadas']);

function resolvePackageVersion() {
  try {
    const pkg = require('../package.json');
    return pkg.version || '1.0.0';
  } catch {
    return process.env.npm_package_version || '1.0.0';
  }
}

function parsePositiveIntId(rawId) {
  if (typeof rawId !== 'string' || !/^\d+$/.test(rawId)) {
    return null;
  }
  const parsed = Number(rawId);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

function createApp(options = {}) {
  const app = express();
  const appVersion = options.version || resolvePackageVersion();
  const appLogger = options.logger || defaultLogger;
  const metrics = options.metrics || createMetrics({
    enableDefaultMetrics: options.enableDefaultMetrics,
  });

  const defaultDbPath = process.env.DB_PATH
    || (process.env.NODE_ENV === 'test' ? ':memory:' : undefined);
  const db = options.db || createDatabase(options.dbPath || defaultDbPath);

  app.locals.db = db;
  app.locals.logger = appLogger;
  app.locals.metrics = metrics;
  app.locals.initDb = () => db.init();
  app.locals.close = () => db.close();

  app.use(metrics.metricsMiddleware);
  app.use(express.json());

  if (process.env.NODE_ENV !== 'test') {
    app.use(morgan('combined', { stream: appLogger.stream }));
  }

  app.use(express.static(path.join(__dirname, '..', 'public')));

  async function ensureDbReady(req, res, next) {
    try {
      await db.init();
      next();
    } catch (err) {
      next(err);
    }
  }

  app.get('/health', async (req, res) => {
    try {
      if (!db.isClosed()) {
        await db.init();
      }
      await db.ping();
      return res.status(200).json({
        estado: 'ok',
        status: 'ok',
        db: 'connected',
        uptimeSegundos: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
        version: appVersion,
      });
    } catch (err) {
      appLogger.logCriticalAlert('Fallo de conexión con la base de datos en /health', {
        route: '/health',
        error: err.message,
      });
      metrics.incrementAlert('CRITICAL');
      return res.status(503).json({
        estado: 'error',
        status: 'error',
        db: 'disconnected',
        error: err.message,
      });
    }
  });

  app.get('/metrics', async (req, res, next) => {
    try {
      if (!db.isClosed()) {
        try {
          await db.init();
          const counts = await db.countTareas();
          metrics.updateTaskCounts(counts);
        } catch (dbErr) {
          appLogger.warn('No se pudo actualizar el conteo de tareas en /metrics', {
            error: dbErr.message,
          });
        }
      }

      if (req.query.format === 'json') {
        const summary = await metrics.getMetricsSummary();
        return res.status(200).json(summary);
      }

      const metricsText = await metrics.getMetricsText();
      res.set('Content-Type', metrics.register.contentType);
      return res.status(200).send(metricsText);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/api/tareas', ensureDbReady, async (req, res, next) => {
    try {
      const estado = req.query.estado !== undefined ? String(req.query.estado) : 'todas';
      if (!FILTROS_VALIDOS.has(estado)) {
        return res.status(400).json({
          error: 'El parámetro estado debe ser todas, pendientes o completadas',
        });
      }
      const tareas = await db.listTareas(estado);
      return res.status(200).json(tareas);
    } catch (err) {
      return next(err);
    }
  });

  app.post('/api/tareas', ensureDbReady, async (req, res, next) => {
    try {
      if (Array.isArray(req.body)) {
        return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};

      if (typeof body.titulo !== 'string' || body.titulo.trim().length === 0) {
        return res.status(400).json({ error: 'El título es obligatorio' });
      }
      const titulo = body.titulo.trim();
      if (titulo.length > 120) {
        return res.status(400).json({ error: 'El título no puede exceder 120 caracteres' });
      }

      let descripcion = '';
      if (body.descripcion !== undefined && body.descripcion !== null) {
        if (typeof body.descripcion !== 'string') {
          return res.status(400).json({ error: 'La descripción debe ser una cadena de texto' });
        }
        descripcion = body.descripcion.trim();
        if (descripcion.length > 500) {
          return res.status(400).json({ error: 'La descripción no puede exceder 500 caracteres' });
        }
      }

      const prioridad = body.prioridad !== undefined ? body.prioridad : 'media';
      if (typeof prioridad !== 'string' || !PRIORIDADES_VALIDAS.has(prioridad)) {
        return res.status(400).json({
          error: 'La prioridad debe ser baja, media o alta',
        });
      }

      const tarea = await db.createTarea({ titulo, descripcion, prioridad });
      return res.status(201).json(tarea);
    } catch (err) {
      return next(err);
    }
  });

  app.patch('/api/tareas/:id', ensureDbReady, async (req, res, next) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        return res.status(400).json({ error: 'El ID de la tarea debe ser un entero positivo' });
      }

      if (Array.isArray(req.body)) {
        return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const keys = Object.keys(body);

      if (keys.length === 0) {
        const toggled = await db.updateTarea(id, {});
        if (!toggled) {
          return res.status(404).json({ error: 'Tarea no encontrada' });
        }
        return res.status(200).json(toggled);
      }

      const updates = {};

      if (body.titulo !== undefined) {
        if (typeof body.titulo !== 'string' || body.titulo.trim().length === 0) {
          return res.status(400).json({ error: 'El título debe ser una cadena no vacía' });
        }
        const titulo = body.titulo.trim();
        if (titulo.length > 120) {
          return res.status(400).json({ error: 'El título no puede exceder 120 caracteres' });
        }
        updates.titulo = titulo;
      }

      if (body.descripcion !== undefined) {
        if (typeof body.descripcion !== 'string') {
          return res.status(400).json({ error: 'La descripción debe ser una cadena de texto' });
        }
        const descripcion = body.descripcion.trim();
        if (descripcion.length > 500) {
          return res.status(400).json({ error: 'La descripción no puede exceder 500 caracteres' });
        }
        updates.descripcion = descripcion;
      }

      if (body.prioridad !== undefined) {
        if (typeof body.prioridad !== 'string' || !PRIORIDADES_VALIDAS.has(body.prioridad)) {
          return res.status(400).json({ error: 'La prioridad debe ser baja, media o alta' });
        }
        updates.prioridad = body.prioridad;
      }

      if (body.completada !== undefined) {
        if (typeof body.completada !== 'boolean') {
          return res.status(400).json({ error: 'El campo completada debe ser booleano' });
        }
        updates.completada = body.completada;
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'No se proporcionaron campos válidos para actualizar' });
      }

      const updated = await db.updateTarea(id, updates);
      if (!updated) {
        return res.status(404).json({ error: 'Tarea no encontrada' });
      }
      return res.status(200).json(updated);
    } catch (err) {
      return next(err);
    }
  });

  app.delete('/api/tareas/:id', ensureDbReady, async (req, res, next) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        return res.status(400).json({ error: 'El ID de la tarea debe ser un entero positivo' });
      }

      const deleted = await db.deleteTarea(id);
      if (!deleted) {
        return res.status(404).json({ error: 'Tarea no encontrada' });
      }
      return res.status(200).json({ mensaje: 'Tarea eliminada', id });
    } catch (err) {
      return next(err);
    }
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }

    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'JSON malformado en el cuerpo de la solicitud' });
    }

    appLogger.logCriticalAlert('Error interno no controlado', {
      method: req.method,
      path: req.path,
      error: err.message,
    });
    metrics.incrementAlert('CRITICAL');

    return res.status(500).json({ error: 'Error interno del servidor' });
  });

  return app;
}

module.exports = { createApp };
