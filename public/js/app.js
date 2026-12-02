(() => {
  'use strict';

  const API_TASKS = '/api/tareas';
  const API_HEALTH = '/health';
  const API_METRICS = '/metrics?format=json';
  const VALID_PRIORITIES = new Set(['alta', 'media', 'baja']);
  const PRIORITY_LABELS = {
    alta: 'Alta',
    media: 'Media',
    baja: 'Baja'
  };

  const state = {
    tasks: [],
    filter: 'todas',
    editingTaskId: null,
    isLoading: false,
    busyTaskIds: new Set(),
    statusTimerId: null
  };

  const elements = {
    healthBadge: document.getElementById('health-badge'),
    healthBadgeText: document.getElementById('health-badge-text'),
    summaryTotal: document.getElementById('summary-total'),
    summaryPending: document.getElementById('summary-pending'),
    summaryCompleted: document.getElementById('summary-completed'),
    summaryDb: document.getElementById('summary-db'),
    summaryUptime: document.getElementById('summary-uptime'),
    statusBanner: document.getElementById('status-banner'),
    errorBanner: document.getElementById('error-banner'),
    taskForm: document.getElementById('task-form'),
    titleInput: document.getElementById('task-title'),
    prioritySelect: document.getElementById('task-priority'),
    descriptionInput: document.getElementById('task-description'),
    submitButton: document.getElementById('submit-task-btn'),
    listCounter: document.getElementById('list-counter'),
    filterButtons: Array.from(document.querySelectorAll('.filter-btn')),
    loadingState: document.getElementById('loading-state'),
    emptyState: document.getElementById('empty-state'),
    emptyStateTitle: document.getElementById('empty-state-title'),
    emptyStateSubtitle: document.getElementById('empty-state-subtitle'),
    taskList: document.getElementById('task-list'),
    metricsSummary: document.getElementById('metrics-summary')
  };

  const dateFormatter = new Intl.DateTimeFormat('es-DO', {
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  function clearFeedback() {
    if (state.statusTimerId !== null) {
      clearTimeout(state.statusTimerId);
      state.statusTimerId = null;
    }
    elements.statusBanner.textContent = '';
    elements.statusBanner.hidden = true;
    elements.errorBanner.textContent = '';
    elements.errorBanner.hidden = true;
  }

  function showStatus(message) {
    clearFeedback();
    elements.statusBanner.textContent = message;
    elements.statusBanner.hidden = false;
    state.statusTimerId = setTimeout(() => {
      elements.statusBanner.textContent = '';
      elements.statusBanner.hidden = true;
      state.statusTimerId = null;
    }, 4500);
  }

  function showError(message) {
    clearFeedback();
    elements.errorBanner.textContent = message;
    elements.errorBanner.hidden = false;
  }

  function parseJsonSafely(rawText) {
    if (!rawText) {
      return null;
    }
    try {
      return JSON.parse(rawText);
    } catch {
      return null;
    }
  }

  function extractErrorMessage(data, statusCode) {
    if (data && typeof data === 'object') {
      if (typeof data.error === 'string' && data.error.trim()) {
        return data.error.trim();
      }
      if (typeof data.message === 'string' && data.message.trim()) {
        return data.message.trim();
      }
      if (typeof data.mensaje === 'string' && data.mensaje.trim()) {
        return data.mensaje.trim();
      }
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        const firstError = data.errors[0];
        if (typeof firstError === 'string') {
          return firstError;
        }
        if (firstError && typeof firstError.msg === 'string') {
          return firstError.msg;
        }
        if (firstError && typeof firstError.message === 'string') {
          return firstError.message;
        }
      }
    }
    if (statusCode >= 500) {
      return `Error interno del servidor (HTTP ${statusCode}).`;
    }
    if (statusCode >= 400) {
      return `La solicitud no pudo procesarse (HTTP ${statusCode}).`;
    }
    return 'Ocurrió un error inesperado al comunicarse con el servidor.';
  }

  async function requestApi(url, options = {}) {
    let response;
    try {
      response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          ...(options.headers || {})
        },
        ...options
      });
    } catch {
      throw new Error(
        'No se pudo conectar con el servidor. Verifica que el servicio esté activo.'
      );
    }

    const rawText = await response.text();
    const data = parseJsonSafely(rawText);

    return {
      ok: response.ok,
      status: response.status,
      data
    };
  }

  function normalizePriority(rawPriority) {
    const value = String(rawPriority || 'media').toLowerCase().trim();
    return VALID_PRIORITIES.has(value) ? value : 'media';
  }

  function normalizeTask(raw) {
    return {
      id: raw.id !== undefined ? raw.id : raw._id,
      titulo: String(raw.titulo ?? raw.title ?? ''),
      descripcion: String(raw.descripcion ?? raw.description ?? ''),
      prioridad: normalizePriority(raw.prioridad ?? raw.priority),
      completada: Boolean(
        raw.completada ?? raw.completed ?? raw.estado === 'completada'
      ),
      fecha:
        raw.creada_en ??
        raw.created_at ??
        raw.createdAt ??
        raw.fecha_creacion ??
        raw.fecha ??
        raw.actualizada_en ??
        raw.updated_at ??
        null
    };
  }

  function extractTasksList(payload) {
    if (Array.isArray(payload)) {
      return payload.map(normalizeTask);
    }
    if (payload && typeof payload === 'object') {
      const candidates = [payload.tareas, payload.data, payload.tasks, payload.items];
      for (const candidate of candidates) {
        if (Array.isArray(candidate)) {
          return candidate.map(normalizeTask);
        }
      }
    }
    return [];
  }

  function formatDate(value) {
    if (!value) {
      return 'Sin fecha';
    }
    const normalized =
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
        ? `${value.replace(' ', 'T')}Z`
        : value;
    const parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) {
      return String(value);
    }
    return dateFormatter.format(parsed);
  }

  function formatUptime(secondsValue) {
    const totalSeconds = Number(secondsValue);
    if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
      return '--';
    }
    const rounded = Math.floor(totalSeconds);
    const days = Math.floor(rounded / 86400);
    const hours = Math.floor((rounded % 86400) / 3600);
    const minutes = Math.floor((rounded % 3600) / 60);
    const seconds = rounded % 60;

    if (days > 0) {
      return `${days}d ${hours}h ${minutes}m`;
    }
    if (hours > 0) {
      return `${hours}h ${minutes}m ${seconds}s`;
    }
    if (minutes > 0) {
      return `${minutes}m ${seconds}s`;
    }
    return `${seconds}s`;
  }

  function resolveDatabaseStatus(healthData) {
    if (!healthData || typeof healthData !== 'object') {
      return { label: 'Desconocido', healthy: false };
    }

    const dbRaw =
      healthData.database ??
      healthData.db ??
      healthData.bd ??
      (healthData.checks ? healthData.checks.database || healthData.checks.db : null);

    if (typeof dbRaw === 'boolean') {
      return {
        label: dbRaw ? 'Conectada' : 'Desconectada',
        healthy: dbRaw
      };
    }

    if (dbRaw && typeof dbRaw === 'object') {
      const nested = String(dbRaw.status ?? dbRaw.state ?? '').toLowerCase();
      const isOk =
        dbRaw.ok === true ||
        dbRaw.connected === true ||
        nested === 'ok' ||
        nested === 'connected' ||
        nested === 'up' ||
        nested === 'healthy';
      return {
        label: isOk ? 'Conectada' : dbRaw.status || 'Sin conexión',
        healthy: isOk
      };
    }

    if (typeof dbRaw === 'string') {
      const normalized = dbRaw.toLowerCase();
      const isOk =
        normalized === 'ok' ||
        normalized === 'connected' ||
        normalized === 'conectada' ||
        normalized === 'up' ||
        normalized === 'healthy';
      return {
        label: isOk ? 'Conectada' : dbRaw,
        healthy: isOk
      };
    }

    const overall = String(healthData.status ?? healthData.estado ?? '').toLowerCase();
    if (overall === 'ok' || overall === 'healthy' || healthData.ok === true) {
      return { label: 'Operativa', healthy: true };
    }
    return { label: 'Degradada', healthy: false };
  }

  function applyHealthBadge(mode, text) {
    elements.healthBadge.className = `health-badge health-badge--${mode}`;
    elements.healthBadgeText.textContent = text;
  }

  function getFilteredTasks() {
    if (state.filter === 'pendientes') {
      return state.tasks.filter((task) => !task.completada);
    }
    if (state.filter === 'completadas') {
      return state.tasks.filter((task) => task.completada);
    }
    return state.tasks;
  }

  function updateTaskCounters() {
    const total = state.tasks.length;
    const completed = state.tasks.filter((task) => task.completada).length;
    const pending = total - completed;

    elements.summaryTotal.textContent = String(total);
    elements.summaryPending.textContent = String(pending);
    elements.summaryCompleted.textContent = String(completed);
  }

  function renderFilterButtons() {
    for (const button of elements.filterButtons) {
      const isActive = button.dataset.filter === state.filter;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    }
  }

  function createTaskElement(task) {
    const isBusy = state.busyTaskIds.has(task.id);
    const isEditing = state.editingTaskId === task.id;

    const item = document.createElement('li');
    item.className = task.completada
      ? 'task-item task-item--completed'
      : 'task-item';
    item.dataset.taskId = String(task.id);

    const topRow = document.createElement('div');
    topRow.className = 'task-top';

    const mainBlock = document.createElement('div');
    mainBlock.className = 'task-main';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'task-checkbox';
    checkbox.checked = task.completada;
    checkbox.disabled = isBusy;
    checkbox.setAttribute(
      'aria-label',
      task.completada
        ? `Desmarcar tarea "${task.titulo}"`
        : `Marcar tarea "${task.titulo}" como completada`
    );
    checkbox.addEventListener('change', () => {
      handleToggleTask(task);
    });

    const textContainer = document.createElement('div');
    textContainer.className = 'task-text';

    if (isEditing) {
      const editForm = document.createElement('form');
      editForm.className = 'task-edit-form';

      const editInput = document.createElement('input');
      editInput.type = 'text';
      editInput.className = 'form-control task-edit-input';
      editInput.value = task.titulo;
      editInput.required = true;
      editInput.maxLength = 120;
      editInput.disabled = isBusy;
      editInput.setAttribute('aria-label', 'Nuevo título de la tarea');
      editInput.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          state.editingTaskId = null;
          renderTasks();
        }
      });

      editForm.addEventListener('submit', (event) => {
        event.preventDefault();
        handleSaveTitle(task, editInput.value);
      });

      const saveBtn = document.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'btn btn--primary btn--sm';
      saveBtn.textContent = 'Guardar';
      saveBtn.disabled = isBusy;

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn--secondary btn--sm';
      cancelBtn.textContent = 'Cancelar';
      cancelBtn.disabled = isBusy;
      cancelBtn.addEventListener('click', () => {
        state.editingTaskId = null;
        renderTasks();
      });

      editForm.append(editInput, saveBtn, cancelBtn);
      textContainer.appendChild(editForm);

      setTimeout(() => {
        editInput.focus();
        editInput.select();
      }, 0);
    } else {
      const titleEl = document.createElement('h3');
      titleEl.className = 'task-title';
      titleEl.textContent = task.titulo;
      textContainer.appendChild(titleEl);
    }

    if (task.descripcion) {
      const descEl = document.createElement('p');
      descEl.className = 'task-description';
      descEl.textContent = task.descripcion;
      textContainer.appendChild(descEl);
    }

    mainBlock.append(checkbox, textContainer);

    const priorityBadge = document.createElement('span');
    priorityBadge.className = `priority-badge priority-badge--${task.prioridad}`;
    priorityBadge.textContent = PRIORITY_LABELS[task.prioridad] || 'Media';

    topRow.append(mainBlock, priorityBadge);

    const footerRow = document.createElement('div');
    footerRow.className = 'task-footer';

    const metaBlock = document.createElement('div');
    metaBlock.className = 'task-meta';

    const statusSpan = document.createElement('span');
    statusSpan.textContent = task.completada ? 'Estado: Completada' : 'Estado: Pendiente';

    const dateSpan = document.createElement('span');
    dateSpan.textContent = `Creada: ${formatDate(task.fecha)}`;

    metaBlock.append(statusSpan, dateSpan);

    const actionsBlock = document.createElement('div');
    actionsBlock.className = 'task-actions';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn btn--secondary btn--sm';
    toggleBtn.textContent = task.completada ? 'Desmarcar' : 'Completar';
    toggleBtn.disabled = isBusy;
    toggleBtn.addEventListener('click', () => {
      handleToggleTask(task);
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn--secondary btn--sm';
    editBtn.textContent = 'Editar';
    editBtn.disabled = isBusy || isEditing;
    editBtn.addEventListener('click', () => {
      state.editingTaskId = task.id;
      renderTasks();
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn btn--danger btn--sm';
    deleteBtn.textContent = 'Eliminar';
    deleteBtn.disabled = isBusy;
    deleteBtn.addEventListener('click', () => {
      handleDeleteTask(task);
    });

    actionsBlock.append(toggleBtn, editBtn, deleteBtn);
    footerRow.append(metaBlock, actionsBlock);

    item.append(topRow, footerRow);
    return item;
  }

  function renderTasks() {
    updateTaskCounters();
    renderFilterButtons();

    elements.loadingState.hidden = !state.isLoading;

    if (state.isLoading) {
      elements.emptyState.hidden = true;
      elements.taskList.replaceChildren();
      elements.listCounter.textContent = 'Cargando tareas...';
      return;
    }

    const filteredTasks = getFilteredTasks();
    const totalCount = state.tasks.length;
    const shownCount = filteredTasks.length;
    elements.listCounter.textContent =
      totalCount === shownCount
        ? `Mostrando ${shownCount} ${shownCount === 1 ? 'tarea' : 'tareas'}`
        : `Mostrando ${shownCount} de ${totalCount} tareas`;

    if (shownCount === 0) {
      elements.taskList.replaceChildren();
      elements.emptyState.hidden = false;

      if (totalCount === 0) {
        elements.emptyStateTitle.textContent = 'No hay tareas registradas';
        elements.emptyStateSubtitle.textContent =
          'Agrega una nueva tarea desde el formulario para comenzar.';
      } else if (state.filter === 'pendientes') {
        elements.emptyStateTitle.textContent = 'No hay tareas pendientes';
        elements.emptyStateSubtitle.textContent =
          'Todas las tareas registradas han sido completadas.';
      } else {
        elements.emptyStateTitle.textContent = 'No hay tareas completadas';
        elements.emptyStateSubtitle.textContent =
          'Marca alguna tarea como completada para verla en esta vista.';
      }
      return;
    }

    elements.emptyState.hidden = true;
    const fragment = document.createDocumentFragment();
    for (const task of filteredTasks) {
      fragment.appendChild(createTaskElement(task));
    }
    elements.taskList.replaceChildren(fragment);
  }

  async function refreshHealth() {
    try {
      const result = await requestApi(API_HEALTH);
      const data = result.data;
      const dbInfo = resolveDatabaseStatus(data);
      const rawStatus =
        data && typeof data === 'object'
          ? String(data.status ?? data.estado ?? '').toLowerCase()
          : '';

      const isHealthy =
        result.ok &&
        rawStatus !== 'degraded' &&
        rawStatus !== 'error' &&
        rawStatus !== 'unhealthy' &&
        dbInfo.healthy;

      if (isHealthy) {
        applyHealthBadge('ok', 'Sistema operativo');
      } else if (result.status === 503 || rawStatus === 'degraded' || !dbInfo.healthy) {
        applyHealthBadge('degraded', 'Servicio degradado');
      } else {
        applyHealthBadge('error', `Alerta HTTP ${result.status}`);
      }

      elements.summaryDb.textContent = dbInfo.label;

      const uptimeCandidate =
        data && typeof data === 'object'
          ? data.uptimeSegundos ??
            data.uptime ??
            data.uptimeSeconds ??
            data.uptime_seconds
          : null;
      if (uptimeCandidate !== null && uptimeCandidate !== undefined) {
        elements.summaryUptime.textContent = `Uptime: ${formatUptime(uptimeCandidate)}`;
      }
    } catch {
      applyHealthBadge('error', 'Sin conexión');
      elements.summaryDb.textContent = 'No disponible';
      elements.summaryUptime.textContent = 'Uptime: --';
    }
  }

  async function refreshMetrics() {
    try {
      const result = await requestApi(API_METRICS);
      if (!result.ok || !result.data || typeof result.data !== 'object') {
        elements.metricsSummary.textContent = 'Métricas: no disponibles';
        return;
      }

      const data = result.data;
      const uptimeCandidate =
        data.uptimeSegundos ??
        data.uptime ??
        data.uptimeSeconds ??
        data.uptime_seconds ??
        data.processUptime ??
        (data.process ? data.process.uptime : null);

      if (uptimeCandidate !== null && uptimeCandidate !== undefined) {
        elements.summaryUptime.textContent = `Uptime: ${formatUptime(uptimeCandidate)}`;
      }

      const parts = [];
      const requestsTotal =
        data.solicitudes ??
        data.httpRequestsTotal ??
        data.requestsTotal ??
        data.totalRequests ??
        (data.http ? data.http.requestsTotal : null);
      if (requestsTotal !== undefined && requestsTotal !== null) {
        parts.push(`Peticiones: ${requestsTotal}`);
      }

      let memoryMb =
        data.memoryMb ??
        data.memoryMB ??
        (data.memory && data.memory.rssMb !== undefined ? data.memory.rssMb : null);
      if (
        (memoryMb === undefined || memoryMb === null) &&
        data.memoria &&
        typeof data.memoria.rssBytes === 'number'
      ) {
        memoryMb = (data.memoria.rssBytes / (1024 * 1024)).toFixed(1);
      }
      if (memoryMb !== undefined && memoryMb !== null) {
        parts.push(`Memoria: ${memoryMb} MB`);
      }

      if (uptimeCandidate !== undefined && uptimeCandidate !== null) {
        parts.push(`Uptime: ${formatUptime(uptimeCandidate)}`);
      }

      elements.metricsSummary.textContent =
        parts.length > 0
          ? `Métricas: ${parts.join(' · ')}`
          : 'Métricas: sincronizadas';
    } catch {
      elements.metricsSummary.textContent = 'Métricas: sin conexión';
    }
  }

  async function refreshTelemetry() {
    await Promise.allSettled([refreshHealth(), refreshMetrics()]);
  }

  async function loadTasks(showSpinner = true) {
    if (showSpinner) {
      state.isLoading = true;
      renderTasks();
    }

    try {
      const result = await requestApi(API_TASKS);
      if (!result.ok) {
        throw new Error(extractErrorMessage(result.data, result.status));
      }
      state.tasks = extractTasksList(result.data);
    } catch (error) {
      showError(error.message);
    } finally {
      state.isLoading = false;
      renderTasks();
    }
  }

  async function handleCreateTask(event) {
    event.preventDefault();

    const titulo = elements.titleInput.value.trim();
    const prioridad = normalizePriority(elements.prioritySelect.value);
    const descripcion = elements.descriptionInput.value.trim();

    if (!titulo) {
      showError('El título de la tarea es obligatorio.');
      elements.titleInput.focus();
      return;
    }

    if (titulo.length > 120) {
      showError('El título no puede superar los 120 caracteres.');
      elements.titleInput.focus();
      return;
    }

    if (descripcion.length > 500) {
      showError('La descripción no puede superar los 500 caracteres.');
      elements.descriptionInput.focus();
      return;
    }

    const payload = { titulo, prioridad };
    if (descripcion) {
      payload.descripcion = descripcion;
    }

    elements.submitButton.disabled = true;
    elements.submitButton.textContent = 'Agregando...';

    try {
      const result = await requestApi(API_TASKS, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (!result.ok) {
        throw new Error(extractErrorMessage(result.data, result.status));
      }

      elements.taskForm.reset();
      elements.prioritySelect.value = 'media';

      await loadTasks(false);
      await refreshTelemetry();
      showStatus('Tarea agregada correctamente.');
    } catch (error) {
      showError(error.message);
    } finally {
      elements.submitButton.disabled = false;
      elements.submitButton.textContent = 'Agregar tarea';
    }
  }

  async function handleToggleTask(task) {
    state.busyTaskIds.add(task.id);
    renderTasks();

    try {
      const nextCompleted = !task.completada;
      const result = await requestApi(
        `${API_TASKS}/${encodeURIComponent(String(task.id))}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ completada: nextCompleted })
        }
      );

      if (!result.ok) {
        throw new Error(extractErrorMessage(result.data, result.status));
      }

      await loadTasks(false);
      await refreshTelemetry();
      showStatus(
        nextCompleted
          ? 'Tarea marcada como completada.'
          : 'Tarea marcada como pendiente.'
      );
    } catch (error) {
      showError(error.message);
    } finally {
      state.busyTaskIds.delete(task.id);
      renderTasks();
    }
  }

  async function handleSaveTitle(task, rawNewTitle) {
    const newTitle = rawNewTitle.trim();
    if (!newTitle) {
      showError('El título de la tarea no puede quedar vacío.');
      return;
    }

    if (newTitle.length > 120) {
      showError('El título no puede superar los 120 caracteres.');
      return;
    }

    if (newTitle === task.titulo) {
      state.editingTaskId = null;
      renderTasks();
      return;
    }

    state.busyTaskIds.add(task.id);
    renderTasks();

    try {
      const result = await requestApi(
        `${API_TASKS}/${encodeURIComponent(String(task.id))}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ titulo: newTitle })
        }
      );

      if (!result.ok) {
        throw new Error(extractErrorMessage(result.data, result.status));
      }

      state.editingTaskId = null;
      await loadTasks(false);
      await refreshTelemetry();
      showStatus('Título de la tarea actualizado.');
    } catch (error) {
      showError(error.message);
    } finally {
      state.busyTaskIds.delete(task.id);
      renderTasks();
    }
  }

  async function handleDeleteTask(task) {
    state.busyTaskIds.add(task.id);
    renderTasks();

    try {
      const result = await requestApi(
        `${API_TASKS}/${encodeURIComponent(String(task.id))}`,
        {
          method: 'DELETE'
        }
      );

      if (!result.ok) {
        throw new Error(extractErrorMessage(result.data, result.status));
      }

      if (state.editingTaskId === task.id) {
        state.editingTaskId = null;
      }

      await loadTasks(false);
      await refreshTelemetry();
      showStatus('Tarea eliminada correctamente.');
    } catch (error) {
      showError(error.message);
    } finally {
      state.busyTaskIds.delete(task.id);
      renderTasks();
    }
  }

  function bindEvents() {
    elements.taskForm.addEventListener('submit', handleCreateTask);

    for (const button of elements.filterButtons) {
      button.addEventListener('click', () => {
        state.filter = button.dataset.filter || 'todas';
        renderTasks();
      });
    }
  }

  async function init() {
    bindEvents();
    await Promise.all([loadTasks(true), refreshTelemetry()]);
    setInterval(() => {
      refreshTelemetry();
    }, 30000);
  }

  init();
})();
