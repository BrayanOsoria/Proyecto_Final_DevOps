const client = require('prom-client');

function createMetrics({ enableDefaultMetrics = process.env.NODE_ENV !== 'test' } = {}) {
  const register = new client.Registry();

  if (enableDefaultMetrics) {
    client.collectDefaultMetrics({ register });
  }

  const appUptimeSeconds = new client.Gauge({
    name: 'app_uptime_seconds',
    help: 'Tiempo activo de la aplicación en segundos',
    registers: [register],
  });

  const appMemoryRssBytes = new client.Gauge({
    name: 'app_memory_rss_bytes',
    help: 'Uso de memoria RSS del proceso en bytes',
    registers: [register],
  });

  const appMemoryHeapUsedBytes = new client.Gauge({
    name: 'app_memory_heap_used_bytes',
    help: 'Uso de memoria heap del proceso en bytes',
    registers: [register],
  });

  const httpRequestsTotal = new client.Counter({
    name: 'http_requests_total',
    help: 'Total de solicitudes HTTP procesadas',
    labelNames: ['method', 'route', 'status_code'],
    registers: [register],
  });

  const httpRequestDurationSeconds = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duración de las solicitudes HTTP en segundos',
    labelNames: ['method', 'route', 'status_code'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [register],
  });

  const httpErrorsTotal = new client.Counter({
    name: 'http_errors_total',
    help: 'Total de respuestas HTTP con error >= 500',
    labelNames: ['method', 'route', 'status_code'],
    registers: [register],
  });

  const appAlertsTotal = new client.Counter({
    name: 'app_alerts_total',
    help: 'Total de alertas registradas por severidad',
    labelNames: ['severity'],
    registers: [register],
  });

  const tasksTotal = new client.Gauge({
    name: 'tasks_total',
    help: 'Número de tareas por estado',
    labelNames: ['estado'],
    registers: [register],
  });

  function refreshProcessMetrics() {
    const uptime = process.uptime();
    const memory = process.memoryUsage();
    appUptimeSeconds.set(uptime);
    appMemoryRssBytes.set(memory.rss);
    appMemoryHeapUsedBytes.set(memory.heapUsed);
    return { uptime, memory };
  }

  function metricsMiddleware(req, res, next) {
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationSeconds = Number(process.hrtime.bigint() - startNs) / 1e9;
      const route = req.route ? `${req.baseUrl || ''}${req.route.path}` : (req.path || '/');
      const labels = {
        method: req.method,
        route,
        status_code: String(res.statusCode),
      };
      httpRequestsTotal.inc(labels);
      httpRequestDurationSeconds.observe(labels, durationSeconds);
      if (res.statusCode >= 500) {
        httpErrorsTotal.inc(labels);
      }
    });
    next();
  }

  function incrementAlert(severity = 'CRITICAL') {
    appAlertsTotal.inc({ severity: String(severity) });
  }

  function updateTaskCounts(counts = {}) {
    tasksTotal.set({ estado: 'total' }, Number(counts.total) || 0);
    tasksTotal.set({ estado: 'pendientes' }, Number(counts.pendientes) || 0);
    tasksTotal.set({ estado: 'completadas' }, Number(counts.completadas) || 0);
  }

  async function getMetricsText() {
    refreshProcessMetrics();
    return register.metrics();
  }

  async function getMetricsSummary() {
    const { uptime, memory } = refreshProcessMetrics();
    const [reqData, errData, alertData, taskData] = await Promise.all([
      httpRequestsTotal.get(),
      httpErrorsTotal.get(),
      appAlertsTotal.get(),
      tasksTotal.get(),
    ]);

    const sumMetric = (metric) =>
      (metric.values || []).reduce((acc, item) => acc + (Number(item.value) || 0), 0);

    const tareas = { total: 0, pendientes: 0, completadas: 0 };
    for (const item of taskData.values || []) {
      const estado = item.labels && item.labels.estado;
      if (estado === 'total' || estado === 'pendientes' || estado === 'completadas') {
        tareas[estado] = Number(item.value) || 0;
      }
    }

    return {
      uptimeSegundos: Math.round(uptime),
      memoria: {
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        heapTotalBytes: memory.heapTotal,
      },
      solicitudes: sumMetric(reqData),
      errores: sumMetric(errData),
      alertas: sumMetric(alertData),
      tareas,
    };
  }

  return {
    register,
    metricsMiddleware,
    getMetricsText,
    getMetricsSummary,
    incrementAlert,
    updateTaskCounts,
  };
}

module.exports = { createMetrics };
