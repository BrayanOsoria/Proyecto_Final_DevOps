const fs = require('fs');
const path = require('path');
const winston = require('winston');

function notifyAlertListener(listener, entry) {
  if (!listener) return;
  if (typeof listener === 'function') {
    listener(entry);
  } else if (Array.isArray(listener)) {
    listener.push(entry);
  }
}

function createLogger(options = {}) {
  const isTest = process.env.NODE_ENV === 'test';
  const silent = options.silent !== undefined ? Boolean(options.silent) : isTest;
  const logDir = options.logDir || process.env.LOG_DIR || path.join(__dirname, '..', 'logs');
  const level = options.level || process.env.LOG_LEVEL || 'info';
  const enableFileTransports = options.enableFileTransports !== undefined
    ? Boolean(options.enableFileTransports)
    : !silent;

  const alertListeners = [];
  if (options.onAlert) {
    alertListeners.push(options.onAlert);
  }
  if (options.alerts) {
    alertListeners.push(options.alerts);
  }
  if (options.alertListener) {
    alertListeners.push(options.alertListener);
  }

  const baseFormat = winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  );

  const transports = [
    new winston.transports.Console({
      silent,
      format: baseFormat,
    }),
  ];

  if (enableFileTransports) {
    fs.mkdirSync(logDir, { recursive: true });
    transports.push(
      new winston.transports.File({
        filename: path.join(logDir, 'combined.log'),
        level: 'info',
        format: baseFormat,
      }),
      new winston.transports.File({
        filename: path.join(logDir, 'error.log'),
        level: 'error',
        format: baseFormat,
      })
    );
  }

  const instance = winston.createLogger({
    level,
    silent,
    format: baseFormat,
    transports,
  });

  function logCriticalAlert(title, details = {}, listenerOverride) {
    const safeDetails = details && typeof details === 'object' && !Array.isArray(details)
      ? details
      : { detail: details };

    const alertPayload = {
      ...safeDetails,
      alert: true,
      severity: 'CRITICAL',
      title,
    };

    instance.error(title, alertPayload);

    const emittedEntry = {
      ...alertPayload,
      level: 'error',
      message: title,
      timestamp: new Date().toISOString(),
    };

    for (const listener of alertListeners) {
      notifyAlertListener(listener, emittedEntry);
    }
    if (listenerOverride) {
      notifyAlertListener(listenerOverride, emittedEntry);
    }

    return emittedEntry;
  }

  function addAlertListener(listener) {
    if (typeof listener === 'function' || Array.isArray(listener)) {
      alertListeners.push(listener);
    }
  }

  return {
    info: (message, meta) => instance.info(message, meta),
    warn: (message, meta) => instance.warn(message, meta),
    error: (message, meta) => instance.error(message, meta),
    logCriticalAlert,
    addAlertListener,
    stream: {
      write: (message) => {
        instance.info(String(message).trim());
      },
    },
    winstonLogger: instance,
  };
}

const logger = createLogger();

module.exports = { createLogger, logger };
