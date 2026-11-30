// Punto de entrada de «Rumbo»: configuración, sesión (secreto del fragmento), estado,
// sincronización, ruteo y renderizado de vistas. Planes, Regalos y Contratos se cargan
// con import() dinámico la primera vez que se abren (ver «Vistas que se cargan al abrirlas»).

import { createApi, createSupabaseBackend, isValidSecret, newOpId, ApiError, CONFLICT_MESSAGE, MESSAGES } from './api.js';
import { createSync } from './sync.js';
import { parseHash, buildHash, sameRoute, localTestDb } from './router.js';
import { h, icon, button, replaceChildren, initToasts, toast, closeAllSheets } from './ui.js';
import { memberNames, monthLabel } from './labels.js';
import { getMe, setMeScope } from './me.js';
import { todayISO } from './format.js';
import { applyTheme, getThemePref } from './theme.js';
import { renderShell, updateShell, setSyncStatus } from './views/shell.js';
import {
  renderSetupMissing, renderHome, renderWelcome, renderInvalid, renderLoading, renderLoadError,
} from './views/start.js';
import { renderSummary } from './views/summary.js';
import { renderSavings } from './views/savings.js';
import { renderGoalsView } from './views/goals.js';
import { renderGoalView } from './views/goal.js';
import { renderSettings, settingsTitle } from './views/settings.js';

const VIEWS = {
  summary: renderSummary,
  goals: renderGoalsView,
  savings: renderSavings,
  goal: renderGoalView,
  settings: renderSettings,
};

// Vistas en módulos aparte, que se cargan al abrirlas por primera vez. Cada módulo exporta
// su función de render, que recibe `app` y devuelve un nodo del DOM (como las de arriba), y,
// si quiere, documentTitle(app) para el título de la pestaña del navegador.
const LAZY_VIEWS = {
  planner: { path: './views/planner.js', exportName: 'renderPlannerView' },
  gifts: { path: './views/gifts.js', exportName: 'renderGiftsView' },
  contracts: { path: './views/contracts.js', exportName: 'renderContractsView' },
  contract: { path: './views/contract.js', exportName: 'renderContractView' },
};

const root = document.getElementById('app');
const config = window.RUMBO_CONFIG || {};
const backendKind = config.backend === 'pglite' || document.documentElement.dataset.backend === 'pglite' ? 'pglite' : 'supabase';
// Pruebas locales en paralelo: tests/app-local.html?db=<nombre> usa su propia base de datos.
const localDb = backendKind === 'pglite' ? localTestDb() : null;

let api = null;
let session = null; // { secret, state, status, sync, shell, refreshing, refreshAgain, route }
let currentRoute = { name: 'home' };
const stateListeners = new Set();
const uiMemory = new Map(); // memoria de la vista (borradores, «mostrar más»…), solo en esta pestaña
// Enlaces regenerados desde esta pestaña: secreto anterior → secreto actual. El historial del
// navegador conserva entradas con el anterior (p. ej. #<viejo>/ajustes al volver atrás desde
// «Enlace del espacio»); al llegar a una se reescribe con el actual en vez de abrir una sesión
// con un enlace que ya no vale. Solo en memoria: se pierde al recargar la página.
const replacedSecrets = new Map();

// ---------- Preferencias visuales (localStorage, con try/catch) ----------

const prefs = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('rumbo.' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem('rumbo.' + key, JSON.stringify(value)); } catch { /* sin almacenamiento */ }
  },
};

// ---------- Espacio recordado en este dispositivo ----------
// Algunos móviles abren el acceso de la pantalla de inicio sin el fragmento de la
// dirección (donde va el enlace privado). Para que aun así se entre directamente en
// vuestro espacio, este dispositivo recuerda el último espacio real abierto. Nunca se
// envía a ningún sitio; se olvida si el enlace deja de valer o desde Ajustes.
// Las demostraciones no se recuerdan.

// Base de datos que usa esta página: el proyecto de Supabase o la base local de pruebas.
const deviceScope = () => (backendKind === 'pglite' ? (localDb ? `local:${localDb}` : 'local') : String(config.supabaseUrl || ''));
const rememberKey = () => 'rumbo.space.' + deviceScope();
const remembered = {
  get() {
    try {
      const v = localStorage.getItem(rememberKey());
      return v && isValidSecret(v) ? v : null;
    } catch {
      return null;
    }
  },
  /** Recuerda el espacio, salvo que en Ajustes se pidiera no hacerlo en este dispositivo. */
  set(secret) {
    try {
      if (localStorage.getItem(rememberKey() + '.off') === '1') return;
      localStorage.setItem(rememberKey(), secret);
    } catch { /* sin almacenamiento */ }
  },
  /** Ajustes → «Recordar en este dispositivo». */
  enable(secret) {
    try {
      localStorage.removeItem(rememberKey() + '.off');
      localStorage.setItem(rememberKey(), secret);
    } catch { /* sin almacenamiento */ }
  },
  /** Ajustes → «Olvidar en este dispositivo». */
  disable() {
    try {
      localStorage.removeItem(rememberKey());
      localStorage.setItem(rememberKey() + '.off', '1');
    } catch { /* sin almacenamiento */ }
  },
  /** Olvida el espacio; si se indica un secreto, solo si es ese. */
  clear(secret = null) {
    try {
      if (!secret || localStorage.getItem(rememberKey()) === secret) localStorage.removeItem(rememberKey());
    } catch { /* sin almacenamiento */ }
  },
};

function isDemoState(state) {
  const v = state && state.space ? state.space.is_demo : false;
  return v === true || v === 1 || v === 't' || v === 'true';
}

// «¿Quién usa este dispositivo?» (js/me.js) va ligado al espacio abierto, por su id (no cambia
// al regenerar el enlace): lo elegido en una demostración no pasa a vuestro espacio. En las
// demostraciones solo se guarda en memoria.
setMeScope(() => {
  const state = session ? session.state : null;
  const id = state && state.space ? state.space.id : null;
  if (id === null || id === undefined || id === '') return null;
  return { key: `${deviceScope()}:${id}`, persist: !isDemoState(state) };
});

/**
 * Un servidor con una versión anterior de supabase/schema.sql aún no envía los datos de
 * Planes, Regalos y Contratos: se completan vacíos para que las vistas puedan contar con ellos.
 */
function normalizeState(state) {
  if (!state || typeof state !== 'object') return state;
  for (const key of ['contracts', 'events', 'gifts']) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  const profiles = state.gift_profiles;
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) state.gift_profiles = {};
  return state;
}

/** Elemento de una lista por su id (acepta el id como número o como texto). */
function findById(list, id) {
  if (!Array.isArray(list) || id === null || id === undefined) return null;
  return list.find((item) => item && String(item.id) === String(id)) || null;
}

// ---------- Objeto «app» que reciben las vistas y formularios ----------

const app = {
  get state() { return session ? session.state : null; },
  get secret() { return session ? session.secret : null; },
  get route() { return currentRoute; },
  get backendKind() { return backendKind; },
  get api() { return api; },
  prefs,
  memory: uiMemory,
  /** ¿Este dispositivo recuerda el espacio abierto? */
  get remembersSpace() { return !!session && remembered.get() === session.secret; },
  forgetDevice() { remembered.disable(); },
  rememberDevice() { if (session) remembered.enable(session.secret); },
  toast,

  names() { return memberNames(app.state && app.state.space); },
  /** Quién usa este dispositivo en este espacio: 'a', 'b' o null (sin indicar). Ver js/me.js. */
  me() { return getMe(); },
  /** Imprime (o guarda en PDF) la página sin el enlace privado en la dirección. */
  print() { printPage(); },
  goal(id) { return app.state ? app.state.goals.find((g) => g.id === id) || null : null; },
  contract(id) { return findById(app.state && app.state.contracts, id); },
  event(id) { return findById(app.state && app.state.events, id); },
  gift(id) { return findById(app.state && app.state.gifts, id); },
  tab(id) { return app.state ? app.state.tabs.find((t) => t.id === id) || null : null; },
  tabName(id) { const t = app.tab(id); return t ? t.name : ''; },
  sortedTabs() { return app.state ? [...app.state.tabs].sort((a, b) => a.position - b.position || a.id - b.id) : []; },

  href(route) { return buildHash(app.secret, route); },
  navigate(route, { replace = false } = {}) {
    const hash = buildHash(app.secret, route);
    if (replace) {
      history.replaceState(null, '', hash);
      onHashChange();
    } else if (location.hash === hash) {
      onHashChange();
    } else {
      location.hash = hash;
    }
  },

  /** Ejecuta una acción de escritura. Devuelve `result`; lanza ApiError si falla. */
  async mutate(action, payload, opId) {
    const s = session;
    if (!s || !s.secret) throw new ApiError('unauthorized', MESSAGES.unauthorized);
    const res = await api.mutate(s.secret, opId, action, payload);
    if (s !== session) return res.result;
    s.sync.reportNetwork(true);
    s.sync.announce(res.rev);
    try {
      await app.refresh();
    } catch {
      // El cambio está guardado; el estado se recargará con el siguiente sondeo.
    }
    return res.result;
  },

  /**
   * Acción directa (sin formulario): avisa con un toast y ofrece «Reintentar» con el mismo
   * op_id si el fallo es de red. Devuelve el resultado o null si ha fallado.
   */
  async run(action, payload, { success = 'Guardado', onError = null, opId = newOpId() } = {}) {
    try {
      const result = await app.mutate(action, payload, opId);
      if (success) toast(success);
      return result ?? true;
    } catch (err) {
      if (onError && err && err.name === 'ApiError' && (await onError(err))) return null;
      app.handleError(err, () => app.run(action, payload, { success, onError, opId: err && err.retryable ? opId : newOpId() }));
      return null;
    }
  },

  /** Muestra un error de una acción directa. */
  handleError(err, retry) {
    if (!err || err.name !== 'ApiError') {
      toast('Algo no ha ido bien. Inténtalo de nuevo.', { type: 'error', action: retry ? { label: 'Reintentar', onClick: retry } : null });
      return;
    }
    if (err.code === 'unauthorized') { app.invalidate(); return; }
    if (err.code === 'conflict') {
      toast(CONFLICT_MESSAGE, { type: 'error' });
      app.refresh().catch(() => {});
      return;
    }
    if (err.retryable) {
      app.reportNetwork(err.code !== 'network');
      toast(err.message, { type: 'error', action: retry ? { label: 'Reintentar', onClick: retry } : null });
      return;
    }
    toast(err.message, { type: 'error' });
    if (err.code === 'not_found') app.refresh().catch(() => {});
  },

  /** Recarga el estado completo (las llamadas simultáneas se agrupan). */
  refresh() {
    const s = session;
    if (!s) return Promise.resolve();
    if (s.refreshing) { s.refreshAgain = true; return s.refreshing; }
    s.refreshing = (async () => {
      try {
        do {
          s.refreshAgain = false;
          let state;
          try {
            state = await api.getState(s.secret);
          } catch (err) {
            if (s !== session) return;
            if (err && err.code === 'unauthorized') { app.invalidate(); return; }
            if (err && err.retryable) s.sync.reportNetwork(false);
            throw err;
          }
          if (s !== session) return;
          s.sync.reportNetwork(true);
          applyState(s, state);
        } while (s.refreshAgain);
      } finally {
        s.refreshing = null;
      }
    })();
    return s.refreshing;
  },

  onState(fn) {
    stateListeners.add(fn);
    return () => stateListeners.delete(fn);
  },

  reportNetwork(ok) { if (session) session.sync.reportNetwork(ok); },

  /** El enlace ya no es válido: se cierra todo y no se muestra ningún dato. */
  invalidate() {
    closeAllSheets();
    if (session) remembered.clear(session.secret);
    if (session) {
      session.sync.stop();
      session.state = null;
      session.status = 'invalid';
    }
    stateListeners.clear();
    document.title = 'Rumbo';
    showScreen(renderInvalid(app));
  },

  /**
   * Regenera el enlace: el secreto nuevo se genera aquí; el anterior deja de funcionar.
   * Lanza ApiError si falla.
   */
  async regenerate(newSecret, opId) {
    const s = session;
    const oldSecret = s.secret;
    let res;
    try {
      res = await api.mutate(oldSecret, opId, 'regenerate_link', { new_secret: newSecret });
    } catch (err) {
      // Si se perdió la respuesta pero el cambio se aplicó, el secreto nuevo ya funciona.
      if (err && err.retryable) {
        try {
          await api.getRev(newSecret);
          res = { rev: NaN };
        } catch {
          throw err;
        }
      } else {
        throw err;
      }
    }
    // El secreto anterior ya no vale en ningún sitio (aunque entretanto se haya cambiado de
    // pantalla): las entradas del historial y el espacio recordado pasan al nuevo.
    for (const [previous, current] of replacedSecrets) {
      if (current === oldSecret) replacedSecrets.set(previous, newSecret); // regenerado varias veces
    }
    replacedSecrets.set(oldSecret, newSecret);
    if (remembered.get() === oldSecret) remembered.set(newSecret);
    if (s !== session) return;
    s.secret = newSecret;
    history.replaceState(null, '', buildHash(newSecret, currentRoute));
    s.sync.switchSecret(newSecret, Number.isFinite(res.rev) ? res.rev : (s.state ? s.state.rev + 1 : 1));
    await app.refresh().catch(() => {});
  },

  /** Vuelve a pintar la vista actual (p. ej. tras cambiar un filtro). */
  render() { renderMain({ routeChanged: false }); },

  /** Abre la pantalla de inicio sin secreto (crear espacio / demostración). */
  goHome() {
    history.pushState(null, '', location.pathname + location.search);
    onHashChange();
  },

  /** Entra en un espacio recién creado. */
  openSpace(secret, route = { name: 'summary' }) {
    location.hash = buildHash(secret, route);
  },
};

// ---------- Estado ----------

function applyState(s, state) {
  if (!state || typeof state !== 'object') return;
  if (s.state && Number(state.rev) < Number(s.state.rev)) return;
  s.state = normalizeState(state);
  s.status = 'ready';
  renderMain({ routeChanged: false });
  for (const fn of [...stateListeners]) {
    try { fn(state); } catch { /* un formulario no debe romper el resto */ }
  }
}

async function startSession(secret) {
  if (session) session.sync.stop();
  closeAllSheets();
  stateListeners.clear();
  uiMemory.clear();
  const s = { secret, state: null, status: 'loading', shell: null, refreshing: null, refreshAgain: false, sync: null };
  s.sync = createSync({
    api,
    getRev: () => (s.state ? Number(s.state.rev) : -1),
    onNewRev: () => { if (s === session) app.refresh().catch(() => {}); },
    onUnauthorized: () => { if (s === session) app.invalidate(); },
    onStatus: (status) => { if (s === session) setSyncStatus(s.shell, status); },
  });
  session = s;
  replaceChildren(root, renderLoading());
  await loadInitial(s);
}

async function loadInitial(s) {
  s.status = 'loading';
  try {
    const state = await api.getState(s.secret);
    if (s !== session) return;
    s.state = normalizeState(state);
    s.status = 'ready';
    if (!isDemoState(state)) remembered.set(s.secret);
    s.sync.start(s.secret);
    renderMain({ routeChanged: true });
  } catch (err) {
    if (s !== session) return;
    if (err && err.code === 'unauthorized') { app.invalidate(); return; }
    s.status = 'error';
    replaceChildren(root, renderLoadError(app, err, () => {
      replaceChildren(root, renderLoading());
      loadInitial(s);
    }));
  }
}

// ---------- Vistas que se cargan al abrirlas (import dinámico) ----------
// Planes, Regalos y Contratos viven en sus propios módulos y se cargan la primera vez que se
// abren. Si uno no se puede cargar, solo esa sección muestra un aviso: el resto de la app sigue
// funcionando.
//  - Sin conexión (TypeError al descargar): «Reintentar».
//  - El archivo no encaja con los módulos que esta página ya tiene cargados (SyntaxError, p. ej.
//    la app seguía abierta cuando se publicó una versión nueva) o ya ha fallado un reintento
//    estando conectados: se propone «Recargar la página», porque reintentar reutiliza esos
//    mismos módulos.

// nombre de la vista → { status: 'loading'|'ready'|'error', module, attempt, retry, promise, canRetry, needsReload }
const lazyModules = new Map();

function loadLazyView(name, { retry = false } = {}) {
  const def = LAZY_VIEWS[name];
  const prev = lazyModules.get(name);
  if (prev && (prev.status === 'loading' || (prev.status === 'ready' && !retry))) return prev.promise;
  const attempt = prev ? prev.attempt + 1 : 1;
  const url = new URL(def.path, import.meta.url);
  // El navegador recuerda un módulo que falló con su misma dirección: al reintentar se pide otra.
  if (attempt > 1) url.searchParams.set('v', String(attempt));
  const entry = { status: 'loading', module: null, attempt, retry, promise: null, canRetry: true, needsReload: false };
  lazyModules.set(name, entry);
  entry.promise = import(url.href)
    .then((mod) => {
      if (typeof mod[def.exportName] !== 'function') throw new Error(`no exporta la función ${def.exportName}()`);
      entry.module = mod;
      entry.status = 'ready';
    })
    .catch((err) => {
      entry.status = 'error';
      const fetchFailed = !!err && err.name === 'TypeError';
      entry.canRetry = fetchFailed;
      // Sin conexión, recargar la página no la abriría: entonces se sigue proponiendo reintentar.
      entry.needsReload = !fetchFailed || (attempt > 1 && navigator.onLine !== false);
      console.error(`[Rumbo] No se ha podido cargar js/${def.path.slice(2)}:`, err);
    })
    .then(() => onLazySettled(name, entry));
  return entry.promise;
}

/** Al terminar de cargar (o de fallar) se pinta la vista, si sigue siendo la abierta. */
function onLazySettled(name, entry) {
  if (lazyModules.get(name) !== entry) return;
  const s = session;
  if (!s || s.status !== 'ready' || !s.state || currentRoute.name !== name) return;
  if (entry.retry) {
    if (entry.status !== 'ready') {
      toast(entry.needsReload
        ? 'Sigue sin poder abrirse. Prueba a recargar la página.'
        : 'Sigue sin poder abrirse. Comprueba la conexión e inténtalo de nuevo.', { type: 'error' });
    }
    renderMain({ routeChanged: entry.status === 'ready', focus: true, lazySettled: true });
  } else {
    renderMain({ routeChanged: true, focus: s.lazyFocus === true, lazySettled: true });
  }
}

/**
 * Vista de una sección que se carga aparte. `entering`: se acaba de abrir (no es un repintado
 * por datos nuevos); si la última vez no se pudo cargar, se vuelve a intentar.
 */
function renderLazy(name, entering) {
  const def = LAZY_VIEWS[name];
  let entry = lazyModules.get(name);
  if (!entry || (entering && entry.status === 'error')) {
    loadLazyView(name);
    entry = lazyModules.get(name);
  }
  if (entry.status === 'loading') {
    return h('div', { class: 'view view-loading', role: 'status', dataset: { lazy: 'loading' } },
      h('div', { class: 'spinner', 'aria-hidden': 'true' }),
      h('p', { class: 'view-loading-text' }, 'Cargando…'));
  }
  let { canRetry, needsReload } = entry;
  if (entry.status === 'ready') {
    try {
      const node = entry.module[def.exportName](app);
      if (node instanceof Node) return node;
      throw new Error(`${def.exportName}() no ha devuelto ningún elemento`);
    } catch (err) {
      console.error(`[Rumbo] Error al mostrar js/${def.path.slice(2)}:`, err);
    }
    // Falla al pintarse: lo más probable es una versión nueva publicada con la app abierta.
    canRetry = true;
    needsReload = true;
  }
  // La acción principal lleva data-fk="lazy-action": si un reintento falla, el foco pasa a ella.
  const reload = needsReload
    ? button('Recargar la página', () => location.reload(), { variant: 'primary', iconName: 'refresh', dataset: { fk: 'lazy-action' } })
    : null;
  let busy = false;
  const retry = canRetry ? button('Reintentar', () => {
    if (busy) return;
    busy = true;
    retry.classList.add('is-busy');
    retry.setAttribute('aria-busy', 'true');
    retry.setAttribute('aria-disabled', 'true');
    loadLazyView(name, { retry: true });
  }, reload
    ? { variant: 'secondary', dataset: { fk: 'lazy-retry' } }
    : { variant: 'primary', iconName: 'refresh', dataset: { fk: 'lazy-action' } }) : null;
  return h('div', { class: 'view' },
    h('div', { class: 'empty empty-page' },
      icon('alert'),
      h('h1', { class: 'view-title' }, TITLES[name]),
      h('p', { class: 'empty-text' }, needsReload
        ? 'Puede que haya una versión nueva de Rumbo: recarga la página para abrir esta sección.'
        : 'No se ha podido abrir esta sección. Comprueba la conexión e inténtalo de nuevo.'),
      reload && retry ? h('div', { class: 'empty-actions' }, reload, retry) : reload || retry));
}

// ---------- Renderizado ----------

const TITLES = {
  summary: 'Resumen', goals: 'Objetivos', savings: 'Ahorros', settings: 'Ajustes',
  planner: 'Planes', gifts: 'Regalos', contracts: 'Contratos', contract: 'Contrato',
};

const capitalize = (text) => (text ? text[0].toLocaleUpperCase('es') + text.slice(1) : text);

function pageTitle(route) {
  const lazy = lazyModules.get(route.name);
  if (lazy && lazy.status === 'ready' && typeof lazy.module.documentTitle === 'function') {
    try {
      const title = lazy.module.documentTitle(app);
      if (title) return String(title);
    } catch { /* se usa el título por defecto */ }
  }
  if (route.name === 'goal') return (app.goal(route.id) || {}).name || 'Objetivo';
  if (route.name === 'goals' && route.id != null) return `${app.tabName(route.id) || 'Pestaña'} · Objetivos`;
  if (route.name === 'settings' && route.section) return `${settingsTitle(route.section)} · Ajustes`;
  if (route.name === 'planner' && route.month) return `${capitalize(monthLabel(route.month))} · Planes`;
  if (route.name === 'gifts' && route.person) return `${app.names()[route.person]} · Regalos`;
  if (route.name === 'contract') return (app.contract(route.id) || {}).title || 'Contrato';
  return TITLES[route.name];
}

/**
 * Pinta la vista de la ruta actual. `routeChanged`: se llega a otra página (arriba del todo y
 * foco en el título). `focus`: fuerza (true/false) que se mueva el foco al título.
 * `lazySettled`: repintado porque una sección que se cargaba aparte ya ha terminado.
 */
function renderMain({ routeChanged, focus = null, lazySettled = false }) {
  const s = session;
  if (!s || s.status !== 'ready' || !s.state) return;
  if (!s.shell || !root.contains(s.shell.root)) {
    s.shell = renderShell(app);
    replaceChildren(root, s.shell.root);
    routeChanged = true;
  }
  // La barra inferior vuelve a «Objetivos» con la última pestaña elegida, a «Planes» con el
  // último mes visto y a «Regalos» con la última lista abierta.
  if (currentRoute.name === 'goals') uiMemory.set('goals-tab', currentRoute.id ?? null);
  if (currentRoute.name === 'planner') uiMemory.set('planner-month', currentRoute.month ?? null);
  if (currentRoute.name === 'gifts') uiMemory.set('gifts-person', currentRoute.person ?? null);
  const shell = s.shell;
  updateShell(app, shell);

  const lazyName = LAZY_VIEWS[currentRoute.name] ? currentRoute.name : null;
  const view = lazyName ? () => renderLazy(lazyName, routeChanged && !lazySettled) : VIEWS[currentRoute.name] || renderSummary;
  const main = shell.main;
  // Cambio de ruta dentro de la misma vista (p. ej. otra pestaña en Objetivos): el foco se
  // queda en el control equivalente en vez de saltar al título.
  const sameView = s.viewName === currentRoute.name;
  s.viewName = currentRoute.name;

  // Conservar foco, borradores y desplazamiento al repintar por un cambio de datos.
  const active = document.activeElement;
  const activeKey = active && main.contains(active) ? active.closest('[data-fk]')?.dataset.fk : null;
  const focusKey = !routeChanged || sameView ? activeKey : null;
  const selection = !routeChanged && focusKey && active && typeof active.selectionStart === 'number'
    ? [active.selectionStart, active.selectionEnd] : null;
  const drafts = new Map();
  main.querySelectorAll('[data-persist]').forEach((el) => drafts.set(el.dataset.persist, el.value));
  const scrollY = window.scrollY;

  const content = view(app);
  replaceChildren(main, content);
  renderedDay = todayISO();

  for (const [key, value] of drafts) {
    const el = main.querySelector(`[data-persist="${CSS.escape(key)}"]`);
    if (el && !el.value) el.value = value;
  }

  const title = pageTitle(currentRoute);
  document.title = title ? `${title} · Rumbo` : 'Rumbo';

  if (routeChanged) {
    window.scrollTo(0, 0);
    const allowFocus = focus ?? !!s.focusOnRoute;
    // Mientras se carga una sección no hay título: el foco lo recibirá la vista ya cargada.
    if (content && content.dataset && content.dataset.lazy === 'loading') s.lazyFocus = allowFocus;
    const kept = focusKey ? main.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`) : null;
    if (kept && allowFocus) {
      kept.focus({ preventScroll: true });
    } else {
      const heading = main.querySelector('h1');
      if (heading && allowFocus) {
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    }
    s.focusOnRoute = true;
  } else {
    window.scrollTo(0, scrollY);
    if (focusKey) {
      const el = main.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`);
      if (el) {
        el.focus({ preventScroll: true });
        if (selection && typeof el.setSelectionRange === 'function') {
          try { el.setSelectionRange(selection[0], selection[1]); } catch { /* no aplicable */ }
        }
      }
    }
  }
}

// ---------- Cambio de día ----------
// La app puede quedarse abierta de un día para otro (p. ej. desde la pantalla de inicio del
// móvil). Lo que depende de la fecha («Hoy», «Mañana», los próximos planes…) se calcula al
// pintar: al volver a la app, y a medianoche si sigue abierta, se repinta si ha cambiado el día
// (conservando el foco y el desplazamiento, como con los datos nuevos).

let renderedDay = null; // todayISO() del último repintado de la vista
let midnightTimer = null;

function scheduleDayCheck() {
  clearTimeout(midnightTimer);
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
  midnightTimer = setTimeout(checkDayChange, Math.max(1000, next.getTime() - now.getTime()));
}

function checkDayChange() {
  scheduleDayCheck();
  if (renderedDay !== null && todayISO() !== renderedDay) renderMain({ routeChanged: false });
}

// ---------- Imprimir sin el enlace privado ----------
// Los navegadores ponen la dirección de la página en la cabecera o el pie de lo que se imprime
// (y de los PDF). Mientras se imprime —con el botón de la app o con el menú del navegador
// (Ctrl/Cmd+P)—, la dirección pierde el fragmento (#<enlace>/…) y después se restaura.
// replaceState no lanza hashchange, así que el router no se entera.

let hiddenHash = null; // fragmento retirado mientras se imprime
const PRINT_FALLBACK_EVENTS = ['pointerdown', 'keydown'];

function hideSecretForPrint() {
  if (hiddenHash !== null || !location.hash || location.hash === '#') return;
  hiddenHash = location.hash;
  history.replaceState(history.state, '', location.pathname + location.search);
  // Por si el navegador no avisa al terminar (afterprint): se restaura al volver a usar la página.
  for (const type of PRINT_FALLBACK_EVENTS) window.addEventListener(type, restoreSecretAfterPrint, true);
}

function restoreSecretAfterPrint() {
  for (const type of PRINT_FALLBACK_EVENTS) window.removeEventListener(type, restoreSecretAfterPrint, true);
  if (hiddenHash === null) return;
  const hash = hiddenHash;
  hiddenHash = null;
  // Si entretanto se ha ido a otra dirección, no se pisa.
  if (!location.hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
}

/** app.print(): quita el enlace de la dirección también donde no hay beforeprint. */
function printPage() {
  hideSecretForPrint();
  window.print();
}

window.addEventListener('beforeprint', hideSecretForPrint);
window.addEventListener('afterprint', restoreSecretAfterPrint);

// ---------- Ruteo ----------

/** Pantalla sin espacio cargado (inicio, enlace nuevo o no válido), desde arriba. */
function showScreen(node) {
  replaceChildren(root, node);
  window.scrollTo(0, 0);
}

function onHashChange() {
  const { secret: hashSecret, route, legacy } = parseHash(location.hash);
  // Entrada con un enlace que esta pestaña ha regenerado: se sigue con el actual.
  const secret = replacedSecrets.get(hashSecret) || hashSecret;
  if (!secret) {
    const saved = remembered.get();
    if (saved) {
      history.replaceState(null, '', buildHash(saved, { name: 'summary' }));
      onHashChange();
      return;
    }
    if (session) { session.sync.stop(); session = null; }
    closeAllSheets();
    currentRoute = { name: 'home' };
    document.title = 'Rumbo';
    showScreen(renderHome(app));
    return;
  }
  if (!isValidSecret(secret)) {
    if (session) { session.sync.stop(); session = null; }
    closeAllSheets();
    currentRoute = { name: 'invalid' };
    document.title = 'Rumbo';
    showScreen(renderInvalid(app));
    return;
  }
  // Enlaces guardados con una ruta antigua (#<secreto>/tab/<id>) o con un secreto ya
  // regenerado (p. ej. al volver atrás tras «Regenerar enlace»): se reescribe la dirección.
  if (legacy || secret !== hashSecret) history.replaceState(null, '', buildHash(secret, route));
  if (route.name === 'welcome') {
    if (session) { session.sync.stop(); session = null; }
    closeAllSheets();
    currentRoute = route;
    document.title = 'Vuestro enlace · Rumbo';
    showScreen(renderWelcome(app, secret));
    return;
  }
  const changed = !sameRoute(route, currentRoute);
  currentRoute = route;
  if (!session || session.secret !== secret) {
    startSession(secret);
    return;
  }
  if (session.status === 'invalid') { app.invalidate(); return; }
  if (session.status === 'ready') {
    if (changed) closeAllSheets();
    renderMain({ routeChanged: changed });
  }
}

// ---------- Arranque ----------

async function boot() {
  // js/theme-boot.js ya lo aplicó antes de pintar; se repite por si la página se sirvió sin él.
  applyTheme(getThemePref());
  initToasts();
  try {
    if (backendKind === 'pglite') {
      document.body.prepend(h('div', { class: 'banner banner-test', role: 'note' }, icon('database'),
        h('span', null, 'Modo de pruebas locales · base de datos PGlite solo en este navegador · sin Supabase')));
      replaceChildren(root, renderLoading('Preparando la base de datos local de pruebas…'));
      const mod = await import('./backend-pglite.js');
      api = createApi(await mod.createPgliteBackend());
    } else {
      if (!config.supabaseUrl || !config.supabaseKey) {
        replaceChildren(root, renderSetupMissing());
        return;
      }
      api = createApi(createSupabaseBackend(config));
    }
  } catch (err) {
    replaceChildren(root, renderLoadError(app, err, () => location.reload()));
    return;
  }
  window.addEventListener('hashchange', onHashChange);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkDayChange();
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) checkDayChange(); });
  scheduleDayCheck();
  onHashChange();
}

if (root) {
  boot();
} else {
  document.body.append(h('p', null, 'No se ha podido iniciar la aplicación.'));
}
