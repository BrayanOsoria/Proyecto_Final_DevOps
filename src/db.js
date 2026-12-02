const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS tareas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  prioridad TEXT NOT NULL DEFAULT 'media' CHECK(prioridad IN ('baja', 'media', 'alta')),
  completada INTEGER NOT NULL DEFAULT 0,
  creada_en TEXT NOT NULL DEFAULT (datetime('now')),
  actualizada_en TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

function mapRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    titulo: row.titulo,
    descripcion: row.descripcion,
    prioridad: row.prioridad,
    completada: Boolean(row.completada),
    creada_en: row.creada_en,
    actualizada_en: row.actualizada_en,
  };
}

function createDatabase(dbPath) {
  const targetPath = dbPath || process.env.DB_PATH || path.join(__dirname, '..', 'data', 'tareas.sqlite');
  const isMemory = targetPath === ':memory:';
  const resolvedPath = isMemory ? ':memory:' : path.resolve(targetPath);

  let db = null;
  let initialized = false;
  let closed = false;
  let initPromise = null;

  function persist() {
    if (isMemory || !db) return;
    const dir = path.dirname(resolvedPath);
    fs.mkdirSync(dir, { recursive: true });
    const data = db.export();
    const buffer = Buffer.from(data);
    const tempPath = `${resolvedPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, buffer);
    try {
      fs.renameSync(tempPath, resolvedPath);
    } catch (err) {
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
      throw err;
    }
  }

  function queryAll(sql, params = []) {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  function queryOne(sql, params = []) {
    const rows = queryAll(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  async function init() {
    if (closed) {
      throw new Error('La base de datos está cerrada');
    }
    if (initialized && db) {
      return;
    }
    if (!initPromise) {
      initPromise = (async () => {
        const SQL = await initSqlJs();
        if (isMemory) {
          db = new SQL.Database();
        } else {
          const dir = path.dirname(resolvedPath);
          fs.mkdirSync(dir, { recursive: true });
          if (fs.existsSync(resolvedPath)) {
            const fileBuffer = fs.readFileSync(resolvedPath);
            db = fileBuffer.length > 0 ? new SQL.Database(fileBuffer) : new SQL.Database();
          } else {
            db = new SQL.Database();
          }
        }
        db.run(CREATE_TABLE_SQL);
        if (!isMemory && !fs.existsSync(resolvedPath)) {
          persist();
        }
        initialized = true;
      })().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    await initPromise;
  }

  async function ensureReady() {
    if (closed) {
      throw new Error('La base de datos está cerrada');
    }
    if (!initialized || !db) {
      await init();
    }
  }

  async function ping() {
    if (closed || !db) {
      throw new Error('Base de datos no disponible');
    }
    const row = queryOne('SELECT 1 AS ok');
    if (!row || Number(row.ok) !== 1) {
      throw new Error('Error al verificar la base de datos');
    }
    return true;
  }

  async function listTareas(filtro = 'todas') {
    await ensureReady();
    let sql = 'SELECT id, titulo, descripcion, prioridad, completada, creada_en, actualizada_en FROM tareas';
    if (filtro === 'pendientes') {
      sql += ' WHERE completada = 0';
    } else if (filtro === 'completadas') {
      sql += ' WHERE completada = 1';
    }
    sql += ' ORDER BY id ASC';
    const rows = queryAll(sql);
    return rows.map(mapRow);
  }

  async function getTareaById(id) {
    await ensureReady();
    const row = queryOne(
      'SELECT id, titulo, descripcion, prioridad, completada, creada_en, actualizada_en FROM tareas WHERE id = ?',
      [Number(id)]
    );
    return mapRow(row);
  }

  async function createTarea({ titulo, descripcion = '', prioridad = 'media' }) {
    await ensureReady();
    db.run(
      'INSERT INTO tareas (titulo, descripcion, prioridad) VALUES (?, ?, ?)',
      [titulo, descripcion, prioridad]
    );
    const idRow = queryOne('SELECT last_insert_rowid() AS id');
    persist();
    return getTareaById(idRow.id);
  }

  async function updateTarea(id, fields) {
    await ensureReady();
    const existing = await getTareaById(id);
    if (!existing) {
      return null;
    }

    const input = fields && typeof fields === 'object' ? fields : {};
    const updates = [];
    const params = [];

    if (input.titulo !== undefined) {
      updates.push('titulo = ?');
      params.push(input.titulo);
    }
    if (input.descripcion !== undefined) {
      updates.push('descripcion = ?');
      params.push(input.descripcion);
    }
    if (input.prioridad !== undefined) {
      updates.push('prioridad = ?');
      params.push(input.prioridad);
    }
    if (input.completada !== undefined) {
      updates.push('completada = ?');
      params.push(input.completada ? 1 : 0);
    }

    if (updates.length === 0) {
      updates.push('completada = ?');
      params.push(existing.completada ? 0 : 1);
    }

    updates.push("actualizada_en = datetime('now')");
    params.push(Number(id));

    db.run(`UPDATE tareas SET ${updates.join(', ')} WHERE id = ?`, params);
    persist();
    return getTareaById(id);
  }

  async function deleteTarea(id) {
    await ensureReady();
    const existing = await getTareaById(id);
    if (!existing) {
      return false;
    }
    db.run('DELETE FROM tareas WHERE id = ?', [Number(id)]);
    persist();
    return true;
  }

  async function countTareas() {
    await ensureReady();
    const row = queryOne(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN completada = 0 THEN 1 ELSE 0 END), 0) AS pendientes,
        COALESCE(SUM(CASE WHEN completada = 1 THEN 1 ELSE 0 END), 0) AS completadas
      FROM tareas
    `);
    return {
      total: Number(row ? row.total : 0) || 0,
      pendientes: Number(row ? row.pendientes : 0) || 0,
      completadas: Number(row ? row.completadas : 0) || 0,
    };
  }

  async function close() {
    closed = true;
    initialized = false;
    initPromise = null;
    if (db) {
      db.close();
      db = null;
    }
  }

  return {
    init,
    ping,
    listTareas,
    getTareaById,
    createTarea,
    updateTarea,
    deleteTarea,
    countTareas,
    close,
    isClosed: () => closed,
  };
}

module.exports = { createDatabase };
