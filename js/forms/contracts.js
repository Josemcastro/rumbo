// Formularios de la sección «Contrato».
// - openNewContract: elegir una plantilla → create_contract → contrato/<id> en modo edición.
// - renderDraftEditor: editor de un borrador dentro de la página. Lo escrito vive en una copia
//   de trabajo en app.memory, así que un repintado (datos nuevos de otro dispositivo) no lo
//   borra. Guarda con update_contract enviando solo lo cambiado y su base (compare-and-set):
//   lo que otro dispositivo cambia y aquí no se ha tocado se adopta sin más; si aquí también
//   se ha cambiado, se pregunta qué versión conservar antes de guardar. Lo no guardado se copia
//   también en sessionStorage, así que sobrevive a una recarga (ver restoreDraft).
// - openSignSheet: firmar el contrato o su rescisión (nombre, recuadro de firma y casilla).
// - openWithdrawSheet / openDeleteDraft: retirar una firma o eliminar un borrador.
// También exporta statusBadge() y legalNote(), que usan las dos vistas.

import {
  h, icon, button, iconButton, menuButton, formSheet, confirmSheet, field, textInput, textArea, dateInput,
  segmented, checkbox, notice, nextId, toast,
} from '../ui.js';
import { newOpId } from '../api.js';
import { isValidISODate } from '../format.js';
import { TEMPLATES, templateByKey } from '../contract-templates.js';
import {
  LIMITS, LEGAL_NOTE, PERSONS, STATUS_LABELS, STATUS_ICONS, DOC_FORMAT_LATEST, docFormat, fillTemplate, ordinalFem,
  normalizeText, normalizeClauses, sameValue, findPlaceholders, hasSigned, shortHash, partyName, isGenericPartyName,
  partyNameIncomplete, typedNameMatches, dateWarnings,
} from '../contracts-utils.js';
import { createSignaturePad } from '../signature-pad.js';

// ---------- Piezas compartidas con las vistas ----------

export function statusBadge(status) {
  return h('span', { class: ['badge', `ct-badge-${status}`] },
    icon(STATUS_ICONS[status] || 'circle'), h('span', null, STATUS_LABELS[status] || status));
}

/** Nota legal honesta (bajo las firmas, en la lista y al elegir plantilla). */
export function legalNote(extraClass = null) {
  return h('p', { class: ['ct-legal', extraClass] }, icon('scale'), h('span', null, LEGAL_NOTE));
}

/** Huecos por completar, para un aviso: «[importe] · [día] y 3 más». */
export function holesText(holes, max = 6) {
  return `${holes.slice(0, max).join(' · ')}${holes.length > max ? ` y ${holes.length - max} más` : ''}`;
}

/** Memoria de la pestaña: modo de la página de un borrador ('edit' o nada) y su editor. */
export const modeKey = (id) => `ct-mode-${id}`;
export const editKey = (id) => `ct-edit-${id}`;

const viewing = (app, id) => app.route.name === 'contract' && String(app.route.id) === String(id);

// ---------- Nuevo contrato ----------

export function openNewContract(app) {
  const names = app.names();
  const group = nextId('ct-tpl');
  const options = TEMPLATES.map((t) => {
    const id = nextId('ct-tpl-opt');
    return h('div', { class: 'ct-template-option' },
      h('input', { type: 'radio', name: group, id, value: t.key, class: 'ct-template-input' }),
      h('label', { for: id, class: 'ct-template' },
        h('span', { class: 'ct-template-icon', 'aria-hidden': 'true' }, icon(t.icon)),
        h('span', { class: 'ct-template-text' },
          h('span', { class: 'ct-template-title' }, t.label),
          h('span', { class: 'ct-template-desc' }, t.description)),
        h('span', { class: 'ct-template-check', 'aria-hidden': 'true' }, icon('check'))));
  });
  const list = h('fieldset', { class: 'field ct-templates', dataset: { field: 'template' } },
    h('legend', { class: 'visually-hidden' }, 'Plantilla'),
    options,
    h('p', { class: 'field-error', hidden: true }));

  formSheet(app, {
    title: 'Nuevo contrato',
    intro: 'Elegid un punto de partida. Todo el texto se puede cambiar antes de firmarlo.',
    submitLabel: 'Crear borrador',
    successMessage: 'Borrador creado',
    initialFocus: list.querySelector('input'),
    build(form) {
      form.append(list, legalNote('ct-legal-sheet'));
    },
    async onSubmit(ctx) {
      const checked = list.querySelector('input:checked');
      const template = checked ? templateByKey(checked.value) : null;
      if (!template) {
        ctx.fieldError('template', 'Elige una plantilla para empezar.');
        return false;
      }
      // doc_format: la redacción del documento con la que trabaja esta versión de la app.
      const result = await app.mutate('create_contract', { ...fillTemplate(template, names), doc_format: DOC_FORMAT_LATEST }, ctx.opId);
      const id = result && result.contract ? result.contract.id : null;
      if (id != null) {
        app.memory.set(modeKey(id), 'edit');
        app.navigate({ name: 'contract', id });
      }
      return true;
    },
  });
}

// ---------- Editor del borrador: copia de trabajo y guardado ----------

const EDIT_KEYS = ['title', 'place', 'effective_date', 'end_date', 'party_a_name', 'party_b_name', 'intro', 'clauses'];

/** Valores comparables de un contrato del estado (como los dejaría el servidor). */
function snapshotOf(c) {
  return {
    title: normalizeText(c.title),
    place: normalizeText(c.place),
    effective_date: c.effective_date || null,
    end_date: c.end_date || null,
    party_a_name: normalizeText(c.party_a_name),
    party_b_name: normalizeText(c.party_b_name),
    intro: normalizeText(c.intro),
    clauses: normalizeClauses(c.clauses),
  };
}

/** Valores exactos del estado, que se envían como `base`. */
function rawOf(c) {
  return {
    title: c.title ?? '',
    place: c.place ?? '',
    effective_date: c.effective_date ?? null,
    end_date: c.end_date ?? null,
    party_a_name: c.party_a_name ?? '',
    party_b_name: c.party_b_name ?? '',
    intro: c.intro ?? '',
    clauses: (Array.isArray(c.clauses) ? c.clauses : []).map((cl) => ({ title: cl.title ?? '', body: cl.body ?? '' })),
  };
}

const newUid = () => newOpId().replace(/-/g, '').slice(0, 12);

function setWork(work, key, value) {
  if (key === 'end_date') {
    work.term = value ? 'until' : 'indefinite';
    if (value) work.end_date = value;
  } else if (key === 'effective_date') {
    work.effective_date = value || '';
  } else if (key === 'clauses') {
    work.clauses = (value || []).map((cl) => ({ uid: newUid(), title: cl.title, body: cl.body }));
  } else {
    work[key] = value ?? '';
  }
}

function workFrom(values) {
  const work = { term: 'indefinite', end_date: '' };
  for (const key of EDIT_KEYS) setWork(work, key, values[key]);
  return work;
}

/** Lo que se enviaría ahora mismo desde la copia de trabajo. */
function valuesOf(work) {
  return {
    title: normalizeText(work.title),
    place: normalizeText(work.place),
    effective_date: work.effective_date || null,
    end_date: work.term === 'until' ? (work.end_date || null) : null,
    party_a_name: normalizeText(work.party_a_name),
    party_b_name: normalizeText(work.party_b_name),
    intro: normalizeText(work.intro),
    clauses: normalizeClauses(work.clauses),
  };
}

/**
 * Editor del borrador en la memoria de la pestaña, sincronizado con el estado actual:
 * - lo que cambió fuera y aquí no se ha tocado, se adopta;
 * - lo que ya coincide (p. ej. lo que acabamos de guardar), pasa a ser la base;
 * - lo que cambió fuera y aquí también, queda en `conflicts` para que se elija.
 */
function editorFor(app, c) {
  restoreDraft(app, c.id);
  const key = editKey(c.id);
  const fresh = snapshotOf(c);
  const raw = rawOf(c);
  let ed = app.memory.get(key);
  if (!ed) {
    ed = { work: workFrom(fresh), base: fresh, raw, errors: {}, alert: null, op: null, saving: false, sending: null, conflicts: [] };
    app.memory.set(key, ed);
  } else {
    const current = valuesOf(ed.work);
    const conflicts = [];
    for (const k of EDIT_KEYS) {
      if (sameValue(fresh[k], ed.base[k])) continue;
      if (sameValue(fresh[k], current[k]) || (ed.sending && sameValue(fresh[k], ed.sending[k]))) {
        ed.base[k] = fresh[k];
        ed.raw[k] = raw[k];
      } else if (sameValue(current[k], ed.base[k])) {
        setWork(ed.work, k, fresh[k]);
        ed.base[k] = fresh[k];
        ed.raw[k] = raw[k];
      } else {
        conflicts.push(k);
      }
    }
    ed.conflicts = conflicts;
  }
  ed.fresh = fresh;
  ed.freshRaw = raw;
  return ed;
}

/** ¿Hay cambios sin guardar en el editor de este contrato (en esta pestaña)? */
export function hasUnsavedChanges(app, id) {
  restoreDraft(app, id);
  const ed = app.memory.get(editKey(id));
  if (!ed) return false;
  const values = valuesOf(ed.work);
  return EDIT_KEYS.some((k) => !sameValue(values[k], ed.base[k]));
}

// ---------- Lo no guardado sobrevive a una recarga (sessionStorage) ----------
// La copia de trabajo vive en app.memory, que se pierde al recargar la página o si el navegador
// descarta la pestaña en segundo plano. Mientras haya cambios sin guardar se copia también en
// sessionStorage (solo esta pestaña: sobrevive a recargas y a la restauración de la pestaña) y,
// al volver, se recupera pasando por la misma conciliación con el estado actual que editorFor()
// (lo que cambió en otro dispositivo se adopta o se pregunta). Además, mientras algún borrador
// tenga cambios sin guardar, cerrar o recargar la pestaña pide confirmación (beforeunload).

const STORE_PREFIX = 'rumbo.ct-edit.';
const STORE_VERSION = 1;
const PERSIST_DELAY = 400; // ms sin escribir antes de copiar (y siempre al ocultar la página)
const restoredKey = (id) => `ct-restored-${id}`;

function storeKey(app, id) {
  const space = app.state && app.state.space;
  return space && space.id != null ? `${STORE_PREFIX}${space.id}.${id}` : null;
}

function storageGet(key) {
  try { return window.sessionStorage.getItem(key); } catch { return null; }
}
function storageSet(key, value) {
  try { window.sessionStorage.setItem(key, value); } catch { /* sin almacenamiento o lleno */ }
}
function storageRemove(key) {
  try { window.sessionStorage.removeItem(key); } catch { /* sin almacenamiento */ }
}

const isText = (v) => typeof v === 'string';
const TEXT_KEYS = ['title', 'place', 'party_a_name', 'party_b_name', 'intro'];
const validClauses = (list, withUid) => Array.isArray(list) && list.length <= LIMITS.clauses
  && list.every((cl) => cl && isText(cl.title) && isText(cl.body) && (!withUid || isText(cl.uid)));
const validValues = (v) => !!v && TEXT_KEYS.every((k) => isText(v[k]))
  && ['effective_date', 'end_date'].every((k) => v[k] === null || isText(v[k])) && validClauses(v.clauses, false);
const validWork = (w) => !!w && (w.term === 'indefinite' || w.term === 'until') && isText(w.end_date)
  && isText(w.effective_date) && TEXT_KEYS.every((k) => isText(w[k])) && validClauses(w.clauses, true);

const pendingWrites = new Map(); // String(id) → app
let writeTimer = 0;
let lifecycleReady = false;
let guarding = false;
let guardApp = null;

function persistNow(app, id) {
  const key = storeKey(app, id);
  if (!key) return;
  const ed = app.memory.get(editKey(id));
  const c = app.contract(id);
  if (!ed || !c || !hasUnsavedChanges(app, id)) { storageRemove(key); return; }
  storageSet(key, JSON.stringify({
    v: STORE_VERSION, created: c.created_at, mode: app.memory.get(modeKey(id)) === 'edit' ? 'edit' : null,
    work: ed.work, base: ed.base, raw: ed.raw,
  }));
}

function flushWrites() {
  clearTimeout(writeTimer);
  writeTimer = 0;
  for (const [id, app] of pendingWrites) persistNow(app, id);
  pendingWrites.clear();
}

function listenLifecycle() {
  if (lifecycleReady) return;
  lifecycleReady = true;
  window.addEventListener('pagehide', flushWrites);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushWrites(); });
}

/** ¿Algún borrador (aún editable) con cambios sin guardar en esta pestaña? */
function anyUnsavedDraft(app) {
  const list = (app.state && app.state.contracts) || [];
  return list.some((c) => c.status === 'draft' && app.memory.has(editKey(c.id)) && hasUnsavedChanges(app, c.id));
}

function onBeforeUnload(e) {
  flushWrites();
  if (!guardApp || !anyUnsavedDraft(guardApp)) return;
  e.preventDefault();
  e.returnValue = '';
}

/** Pide confirmación al cerrar o recargar solo mientras haya algo sin guardar. */
function updateUnloadGuard(app, dirtyHere = false) {
  guardApp = app;
  const want = dirtyHere || anyUnsavedDraft(app);
  if (want === guarding) return;
  guarding = want;
  if (want) window.addEventListener('beforeunload', onBeforeUnload);
  else window.removeEventListener('beforeunload', onBeforeUnload);
}

/** Copia el editor en sessionStorage tras un momento sin escribir. */
function schedulePersist(app, id, dirty = null) {
  listenLifecycle();
  pendingWrites.set(String(id), app);
  clearTimeout(writeTimer);
  writeTimer = setTimeout(flushWrites, PERSIST_DELAY);
  updateUnloadGuard(app, dirty === true);
}

/** Olvida el editor de un contrato y su copia en sessionStorage. */
export function dropEditor(app, id) {
  app.memory.delete(editKey(id));
  pendingWrites.delete(String(id));
  const key = storeKey(app, id);
  if (key) storageRemove(key);
  if (guarding) updateUnloadGuard(app);
}

/**
 * Recupera lo que no se guardó en el editor de este contrato antes de recargar la página (una
 * vez por sesión de la vista: después manda app.memory). Se concilia con el estado actual; si ya
 * no queda nada sin guardar, se descarta.
 */
export function restoreDraft(app, id) {
  if (app.memory.has(editKey(id)) || app.memory.has(restoredKey(id))) return;
  const c = app.contract(id);
  const key = storeKey(app, id);
  if (!c || !key) return;
  app.memory.set(restoredKey(id), true);
  let rec = null;
  try { rec = JSON.parse(storageGet(key) || 'null'); } catch { rec = null; }
  if (!rec) return;
  if (rec.v !== STORE_VERSION || rec.created !== c.created_at || (c.status !== 'draft' && c.status !== 'signing')
      || !validWork(rec.work) || !validValues(rec.base) || !validValues(rec.raw)) {
    storageRemove(key);
    return;
  }
  app.memory.set(editKey(id), {
    work: rec.work, base: rec.base, raw: rec.raw, errors: {}, alert: null, op: null, saving: false, sending: null, conflicts: [],
  });
  editorFor(app, c);
  if (!hasUnsavedChanges(app, id)) { dropEditor(app, id); return; }
  if (rec.mode === 'edit' && c.status === 'draft' && !app.memory.has(modeKey(id))) app.memory.set(modeKey(id), 'edit');
  listenLifecycle();
  updateUnloadGuard(app);
  if (viewing(app, id)) queueMicrotask(() => toast('Hemos recuperado los cambios que no habías guardado'));
}

function validate(values, work) {
  const e = {};
  const max = (n) => `Máximo ${n} caracteres.`;
  if (!values.title) e.title = 'Escribe un título para el contrato.';
  else if (values.title.length > LIMITS.title) e.title = max(LIMITS.title);
  if (values.place.length > LIMITS.place) e.place = max(LIMITS.place);
  for (const k of ['party_a_name', 'party_b_name']) {
    if (!values[k]) e[k] = 'Escribe el nombre tal como aparecerá en el contrato.';
    else if (values[k].length > LIMITS.partyName) e[k] = max(LIMITS.partyName);
  }
  if (work.effective_date && !isValidISODate(work.effective_date)) e.effective_date = 'Elige una fecha válida.';
  if (work.term === 'until') {
    if (!work.end_date) e.end_date = 'Elige hasta qué fecha estará vigente o marca «Indefinida».';
    else if (!isValidISODate(work.end_date)) e.end_date = 'Elige una fecha válida.';
    else if (values.effective_date && values.end_date < values.effective_date) e.end_date = 'La fecha de fin no puede ser anterior a la de entrada en vigor.';
  }
  if (values.intro.length > LIMITS.intro) e.intro = max(LIMITS.intro);
  if (!values.clauses.length) e.clauses = 'Añade al menos una cláusula.';
  values.clauses.forEach((cl, i) => {
    const uid = work.clauses[i].uid;
    if (cl.title.length > LIMITS.clauseTitle) e[`cl:${uid}:title`] = max(LIMITS.clauseTitle);
    if (!cl.body) e[`cl:${uid}:body`] = 'Escribe el texto de la cláusula.';
    else if (cl.body.length > LIMITS.clauseBody) e[`cl:${uid}:body`] = max(LIMITS.clauseBody);
  });
  return e;
}

/** Errores del servidor («clauses.2.body»…) → claves del editor; el resto, aviso general. */
function mapServerFields(fields, work) {
  const mapped = {};
  const general = [];
  for (const [key, message] of Object.entries(fields || {})) {
    const m = /^clauses\.(\d+)(?:\.(title|body))?$/.exec(key);
    const clause = m ? work.clauses[Number(m[1])] : null;
    if (clause) mapped[`cl:${clause.uid}:${m[2] || 'body'}`] = String(message);
    else if (EDIT_KEYS.includes(key) && key !== 'clauses') mapped[key] = String(message);
    else general.push(String(message));
  }
  return { mapped, general };
}

function focusFirstInvalid() {
  const bad = document.querySelector('.ct-editor [aria-invalid="true"]');
  if (bad) {
    bad.focus({ preventScroll: true });
    bad.scrollIntoView({ block: 'center' });
  }
}

/**
 * Guarda el borrador (update_contract con compare-and-set). Devuelve true si queda guardado
 * (o no había nada que guardar). El op_id se reutiliza solo al reintentar el mismo envío.
 */
export async function saveDraft(app, id) {
  const c = app.contract(id);
  const ed = app.memory.get(editKey(id));
  if (!c || !ed || ed.saving) return false;
  ed.alert = null;
  const values = valuesOf(ed.work);
  const errors = validate(values, ed.work);
  ed.errors = errors;
  if (Object.keys(errors).length) {
    ed.alert = { message: errors.clauses || 'Revisa los campos marcados.' };
    app.render();
    focusFirstInvalid();
    return false;
  }
  if (ed.conflicts.length) {
    ed.alert = { message: 'Antes de guardar, elegid qué versión conservar de lo que cambió en otro dispositivo.' };
    app.render();
    return false;
  }
  const changes = {};
  const base = {};
  for (const k of EDIT_KEYS) {
    if (!sameValue(values[k], ed.base[k])) {
      changes[k] = values[k];
      base[k] = ed.raw[k];
    }
  }
  if (!Object.keys(changes).length) return true;
  const payload = { id, changes, base };
  const key = JSON.stringify(payload);
  if (!ed.op || ed.op.key !== key) ed.op = { opId: newOpId(), key };
  ed.saving = true;
  ed.sending = changes;
  syncSaveState(app, id);
  try {
    const result = await app.mutate('update_contract', payload, ed.op.opId);
    ed.op = null;
    const saved = result && result.contract;
    if (saved) {
      const snap = snapshotOf(saved);
      const raw = rawOf(saved);
      for (const k of Object.keys(changes)) { ed.base[k] = snap[k]; ed.raw[k] = raw[k]; }
    }
    toast('Borrador guardado');
    return true;
  } catch (err) {
    if (!(err && err.retryable)) ed.op = null;
    handleSaveError(app, ed, err);
    return false;
  } finally {
    ed.saving = false;
    ed.sending = null;
    if (app.memory.get(editKey(id)) === ed) app.render();
  }
}

function handleSaveError(app, ed, err) {
  if (!err || err.name !== 'ApiError') {
    ed.alert = { message: 'Algo no ha ido bien. Inténtalo de nuevo.', retry: true };
    return;
  }
  if (err.code === 'unauthorized') { app.invalidate(); return; }
  if (err.retryable) {
    app.reportNetwork(err.code !== 'network');
    ed.alert = { message: `${err.message} Tus cambios siguen aquí.`, retry: true };
    return;
  }
  if (err.code === 'validation' && err.fields) {
    const { mapped, general } = mapServerFields(err.fields, ed.work);
    ed.errors = mapped;
    ed.alert = { message: general.length ? general.join(' ') : err.message };
    queueMicrotask(focusFirstInvalid);
    return;
  }
  if (err.code === 'conflict') {
    ed.alert = { message: 'Este borrador cambió en otro dispositivo mientras lo editabas. Hemos cargado esa versión: elegid qué conservar y volved a guardar.' };
  } else {
    // contract_locked (lo han firmado en otro dispositivo), not_found (eliminado) u otros.
    ed.alert = { message: err.message };
    if (err.code === 'not_found') toast(err.message, { type: 'error' });
  }
  app.refresh().catch(() => {});
}

/** Actualiza el botón «Guardar» sin repintar la vista (mientras se escribe). */
function syncSaveState(app, id) {
  const ed = app.memory.get(editKey(id));
  if (!ed) return;
  const dirty = hasUnsavedChanges(app, id);
  schedulePersist(app, id, dirty);
  const btn = document.querySelector(`[data-ct-save="${CSS.escape(String(id))}"]`);
  if (btn) {
    btn.classList.toggle('btn-primary', dirty);
    btn.classList.toggle('btn-secondary', !dirty);
    btn.classList.toggle('is-busy', ed.saving);
    btn.setAttribute('aria-disabled', String(!dirty || ed.saving));
    btn.replaceChildren(dirty ? '' : icon('check'), h('span', null, ed.saving ? 'Guardando…' : dirty ? 'Guardar' : 'Guardado'));
  }
  const status = document.querySelector(`[data-ct-save-status="${CSS.escape(String(id))}"]`);
  if (status) status.textContent = dirty ? 'Hay cambios sin guardar.' : 'Todo está guardado.';
}

function showFieldError(wrap, message) {
  const err = wrap.querySelector('.field-error');
  if (!err) return wrap;
  err.replaceChildren(icon('alert'), document.createTextNode(String(message)));
  err.hidden = false;
  wrap.querySelectorAll('input, select, textarea').forEach((el) => el.setAttribute('aria-invalid', 'true'));
  return wrap;
}

function clearFieldError(ed, key, control) {
  if (!ed.errors[key]) return;
  delete ed.errors[key];
  const wrap = control.closest('.field');
  if (!wrap) return;
  const err = wrap.querySelector('.field-error');
  if (err) { err.hidden = true; err.replaceChildren(); }
  wrap.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
}

/**
 * Área de texto que crece con su contenido (hasta el 70 % de la pantalla; después, se
 * desplaza por dentro). La altura se mide en cuanto el área está en la página (el repintado
 * la inserta justo después de construir la vista) y al escribir. element.style es CSSOM:
 * lo permite la política de seguridad de contenidos.
 */
function autoGrow(el) {
  const fit = () => {
    if (!el.isConnected) return;
    el.style.height = 'auto';
    const max = Math.max(160, Math.round(window.innerHeight * 0.7));
    el.style.height = `${Math.min(el.scrollHeight + 2, max)}px`;
  };
  el.addEventListener('input', fit);
  queueMicrotask(fit);
  return el;
}

function focusFirst(keys) {
  for (const key of keys) {
    const el = document.querySelector(`[data-fk="${CSS.escape(key)}"]`);
    if (el && !el.disabled) { el.focus({ preventScroll: true }); return el; }
  }
  return null;
}

function truncateText(text, max = 90) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Editor del borrador (modo edición de contrato/<id>). */
export function renderDraftEditor(app, c) {
  const ed = editorFor(app, c);
  const id = c.id;
  const w = ed.work;
  const names = app.names();
  const labels = {
    title: 'Título', place: 'Lugar de firma', effective_date: 'Entrada en vigor', end_date: 'Vigencia',
    party_a_name: `Nombre de ${names.a}`, party_b_name: `Nombre de ${names.b}`, intro: 'Exponen', clauses: 'Cláusulas',
  };

  const bind = (control, prop, errKey, after = null) => {
    const onInput = () => {
      w[prop] = control.value;
      clearFieldError(ed, errKey, control);
      if (after) after();
      syncSaveState(app, id);
    };
    control.addEventListener('input', onInput);
    if (control.type === 'date') control.addEventListener('change', onInput);
    return control;
  };
  const withError = (wrap, errKey) => (ed.errors[errKey] ? showFieldError(wrap, ed.errors[errKey]) : wrap);
  const textField = (prop, opts) => {
    const control = bind(textInput({ maxlength: LIMITS[opts.limit], value: w[prop], dataset: { fk: `ct-e-${prop}` }, ...opts.attrs }), prop, prop);
    return withError(field({ label: labels[prop], control, name: prop, hint: opts.hint, optional: opts.optional }), prop);
  };

  // Datos del acuerdo. Fechas ya pasadas: aviso (no error), como al firmar.
  const dateWarn = h('div', { class: 'ct-date-warn', 'aria-live': 'polite' });
  const updateDateWarn = () => {
    const list = dateWarnings(valuesOf(w));
    dateWarn.replaceChildren(...list.map((text) => notice('warning', text)));
    dateWarn.hidden = !list.length;
  };
  updateDateWarn();
  const effective = bind(dateInput({ value: w.effective_date, dataset: { fk: 'ct-e-effective' } }), 'effective_date', 'effective_date', updateDateWarn);
  const endInput = bind(dateInput({ value: w.end_date, dataset: { fk: 'ct-e-end' } }), 'end_date', 'end_date', updateDateWarn);
  const endField = withError(field({ label: 'Vigente hasta el', control: endInput, name: 'end_date', hint: 'Último día en que estará en vigor.' }), 'end_date');
  endField.hidden = w.term !== 'until';
  const term = segmented({
    legend: 'Vigencia',
    name: 'ct-term',
    value: w.term,
    options: [{ value: 'indefinite', label: 'Indefinida' }, { value: 'until', label: 'Hasta una fecha' }],
    onChange: (value) => {
      w.term = value;
      endField.hidden = value !== 'until';
      clearFieldError(ed, 'end_date', endInput);
      updateDateWarn();
      syncSaveState(app, id);
    },
  });
  term.querySelectorAll('input').forEach((input) => { input.dataset.fk = `ct-e-term-${input.value}`; });

  const dataCard = h('section', { class: 'card card-pad ct-ed-card', 'aria-labelledby': 'ct-ed-data' },
    h('h2', { id: 'ct-ed-data', class: 'ct-ed-card-title' }, 'Datos del acuerdo'),
    textField('title', { limit: 'title', attrs: { autocapitalize: 'sentences' } }),
    textField('place', { limit: 'place', optional: true, hint: 'La ciudad donde lo firmáis, por ejemplo «Madrid».', attrs: { autocomplete: 'address-level2' } }),
    withError(field({ label: labels.effective_date, control: effective, name: 'effective_date', optional: true, hint: 'Si la dejáis vacía, entra en vigor cuando firméis los dos.' }), 'effective_date'),
    term,
    endField,
    dateWarn);

  const partiesCard = h('section', { class: 'card card-pad ct-ed-card', 'aria-labelledby': 'ct-ed-parties' },
    h('h2', { id: 'ct-ed-parties', class: 'ct-ed-card-title' }, 'Las partes'),
    h('p', { class: 'ct-ed-card-hint' }, 'Así aparecerán vuestros nombres en el contrato. Poned nombre y apellidos, como en un documento oficial, para que identifique bien a cada parte.'),
    textField('party_a_name', { limit: 'partyName', attrs: { autocapitalize: 'words' } }),
    textField('party_b_name', { limit: 'partyName', attrs: { autocapitalize: 'words' } }));

  const intro = autoGrow(bind(textArea({ maxlength: LIMITS.intro, value: w.intro, rows: 4, dataset: { fk: 'ct-e-intro' } }), 'intro', 'intro'));
  const introCard = h('section', { class: 'card card-pad ct-ed-card', 'aria-labelledby': 'ct-ed-intro' },
    h('h2', { id: 'ct-ed-intro', class: 'ct-ed-card-title' }, 'Exponen'),
    withError(field({
      label: 'Antecedentes', control: intro, name: 'intro', optional: true,
      hint: 'Por qué hacéis este acuerdo. Escribid cada punto en su propia línea: se numerarán I, II, III…',
    }), 'intro'));

  // Cláusulas
  function moveClause(index, dir) {
    const to = index + dir;
    if (to < 0 || to >= w.clauses.length) return;
    const [clause] = w.clauses.splice(index, 1);
    w.clauses.splice(to, 0, clause);
    app.render();
    focusFirst(dir < 0 ? [`ct-cl-up-${clause.uid}`, `ct-cl-down-${clause.uid}`] : [`ct-cl-down-${clause.uid}`, `ct-cl-up-${clause.uid}`]);
  }
  function removeClause(index) {
    if (w.clauses.length <= 1) return;
    const [clause] = w.clauses.splice(index, 1);
    delete ed.errors[`cl:${clause.uid}:title`];
    delete ed.errors[`cl:${clause.uid}:body`];
    app.render();
    const next = w.clauses[Math.min(index, w.clauses.length - 1)];
    focusFirst([`ct-cl-del-${next.uid}`, 'ct-cl-add']);
    toast(`Cláusula ${ordinalFem(index + 1)} eliminada`, {
      action: {
        label: 'Deshacer',
        onClick: () => {
          const current = app.memory.get(editKey(id));
          if (!current || current.work.clauses.length >= LIMITS.clauses) return;
          current.work.clauses.splice(Math.min(index, current.work.clauses.length), 0, clause);
          if (viewing(app, id)) app.render();
        },
      },
    });
  }
  function addClause() {
    if (w.clauses.length >= LIMITS.clauses) return;
    const clause = { uid: newUid(), title: '', body: '' };
    w.clauses.push(clause);
    delete ed.errors.clauses;
    app.render();
    const el = focusFirst([`ct-cl-t-${clause.uid}`]);
    if (el) el.scrollIntoView({ block: 'center' });
  }

  const clauseCards = w.clauses.map((clause, i) => {
    const ord = ordinalFem(i + 1);
    const headId = `ct-cl-h-${clause.uid}`;
    const titleKey = `cl:${clause.uid}:title`;
    const bodyKey = `cl:${clause.uid}:body`;
    const titleInput = textInput({ maxlength: LIMITS.clauseTitle, value: clause.title, placeholder: 'Por ejemplo: Objeto', dataset: { fk: `ct-cl-t-${clause.uid}` }, autocapitalize: 'sentences' });
    titleInput.addEventListener('input', () => { clause.title = titleInput.value; clearFieldError(ed, titleKey, titleInput); syncSaveState(app, id); });
    const bodyInput = autoGrow(textArea({ maxlength: LIMITS.clauseBody, value: clause.body, rows: 3, dataset: { fk: `ct-cl-b-${clause.uid}` } }));
    bodyInput.addEventListener('input', () => {
      clause.body = bodyInput.value;
      clearFieldError(ed, bodyKey, bodyInput);
      syncSaveState(app, id);
    });
    const hidden = (text) => h('span', { class: 'visually-hidden' }, text);
    return h('section', { class: 'card card-pad ct-ed-clause', 'aria-labelledby': headId },
      h('div', { class: 'ct-ed-clause-head' },
        h('h3', { id: headId, class: 'ct-ed-clause-title' }, `Cláusula ${ord}`),
        h('div', { class: 'ct-ed-tools' },
          iconButton('arrowUp', `Subir la cláusula ${ord}`, () => moveClause(i, -1), { disabled: i === 0, dataset: { fk: `ct-cl-up-${clause.uid}` } }),
          iconButton('arrowDown', `Bajar la cláusula ${ord}`, () => moveClause(i, 1), { disabled: i === w.clauses.length - 1, dataset: { fk: `ct-cl-down-${clause.uid}` } }),
          iconButton('trash', `Eliminar la cláusula ${ord}`, () => removeClause(i), { disabled: w.clauses.length <= 1, dataset: { fk: `ct-cl-del-${clause.uid}` } }))),
      withError(field({ label: ['Título', hidden(` de la cláusula ${ord}`)], control: titleInput, name: titleKey, optional: true }), titleKey),
      withError(field({ label: ['Texto', hidden(` de la cláusula ${ord}`)], control: bodyInput, name: bodyKey }), bodyKey));
  });
  const full = w.clauses.length >= LIMITS.clauses;
  const clausesSection = h('section', { class: 'section ct-ed-clauses', 'aria-labelledby': 'ct-ed-clauses' },
    h('h2', { id: 'ct-ed-clauses', class: 'section-title' }, 'Cláusulas'),
    ed.errors.clauses ? notice('error', ed.errors.clauses) : null,
    clauseCards,
    h('div', { class: 'ct-ed-add' },
      button('Añadir cláusula', addClause, { iconName: 'plus', disabled: full, dataset: { fk: 'ct-cl-add' } }),
      full ? h('p', { class: 'field-hint' }, `Un contrato puede tener como máximo ${LIMITS.clauses} cláusulas.`) : null));

  // Avisos: cambios de otro dispositivo y huecos por completar
  const conflictBox = ed.conflicts.length ? notice('warning',
    h('p', null, h('strong', null, 'Se ha guardado otra versión en otro dispositivo. '),
      'Mientras editabas, cambió lo siguiente. Elegid qué versión conservar en cada caso.'),
    h('ul', { class: 'ct-conflicts' }, ed.conflicts.map((k) => {
      const theirs = ed.fresh[k];
      let preview;
      if (k === 'clauses') preview = `${theirs.length} ${theirs.length === 1 ? 'cláusula' : 'cláusulas'}${theirs[0] ? `, empezando por «${truncateText(theirs[0].title || theirs[0].body, 60)}»` : ''}`;
      else if (theirs === null || theirs === '') preview = 'vacío';
      else preview = `«${truncateText(theirs)}»`;
      return h('li', { class: 'ct-conflict' },
        h('p', null, h('strong', null, labels[k]), h('span', { class: 'muted' }, ` · otra versión: ${preview}`)),
        h('div', { class: 'ct-conflict-actions' },
          button('Usar la otra versión', () => {
            setWork(w, k, ed.fresh[k]);
            ed.base[k] = ed.fresh[k];
            ed.raw[k] = ed.freshRaw[k];
            ed.alert = null;
            app.render();
          }, { small: true, dataset: { fk: `ct-cf-theirs-${k}` } }),
          button('Mantener la mía', () => {
            ed.base[k] = ed.fresh[k];
            ed.raw[k] = ed.freshRaw[k];
            ed.alert = null;
            app.render();
          }, { small: true, dataset: { fk: `ct-cf-mine-${k}` } })));
    }))) : null;
  const holes = findPlaceholders(valuesOf(w));
  const holesBox = holes.length ? notice('info',
    h('p', null, 'Completad los huecos entre corchetes con vuestros datos: ', h('span', { class: 'ct-holes' }, holesText(holes, 8)), '.')) : null;

  // Barra de guardado (fija sobre la barra de navegación)
  const dirty = hasUnsavedChanges(app, id);
  const saveBtn = button(ed.saving ? 'Guardando…' : dirty ? 'Guardar' : 'Guardado', () => {
    if (saveBtn.getAttribute('aria-disabled') === 'true') return;
    saveDraft(app, id);
  }, { variant: dirty ? 'primary' : 'secondary', iconName: dirty ? null : 'check', dataset: { fk: 'ct-save', ctSave: id } });
  saveBtn.setAttribute('aria-disabled', String(!dirty || ed.saving));
  if (ed.saving) saveBtn.classList.add('is-busy');
  const reviewBtn = button('Revisar y firmar', async () => {
    if (hasUnsavedChanges(app, id) && !(await saveDraft(app, id))) return;
    if (!viewing(app, id)) return;
    app.memory.delete(modeKey(id));
    if (!hasUnsavedChanges(app, id)) dropEditor(app, id);
    app.render();
    window.scrollTo(0, 0);
    const heading = document.querySelector('main h1');
    if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
  }, { iconName: 'signature', dataset: { fk: 'ct-review' } });
  const alertBox = ed.alert ? h('div', { class: 'form-alert', role: 'alert' },
    icon('alert'), h('span', { class: 'form-alert-text' }, ed.alert.message),
    ed.alert.retry ? h('div', { class: 'form-alert-actions' }, button('Reintentar', () => saveDraft(app, id), { small: true, dataset: { fk: 'ct-save-retry' } })) : null) : null;
  const bar = h('div', { class: 'ct-editbar' },
    alertBox,
    h('div', { class: 'ct-editbar-actions' }, saveBtn, reviewBtn),
    h('p', { class: 'visually-hidden', 'aria-live': 'polite', dataset: { ctSaveStatus: id } }, dirty ? 'Hay cambios sin guardar.' : 'Todo está guardado.'));

  // Herramientas: ver el documento, descartar, eliminar
  const tools = h('div', { class: 'ct-actions' },
    button('Ver el documento', () => {
      app.memory.delete(modeKey(id));
      app.render();
      window.scrollTo(0, 0);
    }, { small: true, iconName: 'eye', dataset: { fk: 'ct-view-doc' } }),
    menuButton({
      label: 'Más opciones del borrador',
      iconName: 'more',
      iconOnly: true,
      buttonClass: 'btn btn-secondary btn-small btn-icon',
      dataset: { fk: 'ct-edit-more' },
      items: [
        { label: 'Descartar los cambios', icon: 'undo', disabled: !dirty, onSelect: () => openDiscardSheet(app, id) },
        { label: 'Eliminar el borrador', icon: 'trash', danger: true, onSelect: () => openDeleteDraft(app, id) },
      ],
    }));

  // Copia en sessionStorage lo que cambie sin teclear (cláusulas, elegir versión, guardar…).
  schedulePersist(app, id, dirty);
  return h('div', { class: 'ct-editor' }, tools, conflictBox, holesBox, dataCard, partiesCard, introCard, clausesSection, bar);
}

function openDiscardSheet(app, id) {
  confirmSheet(app, {
    title: 'Descartar los cambios',
    message: 'Se perderán los cambios de este borrador que no has guardado. El borrador guardado no cambia.',
    confirmLabel: 'Descartar',
    danger: true,
    successMessage: 'Cambios descartados',
    async onConfirm() {
      dropEditor(app, id);
      if (viewing(app, id)) app.render();
      return true;
    },
  });
}

// ---------- Firmar (contrato o rescisión) ----------

/**
 * Hoja para firmar como `signer` ('a' | 'b'). purpose 'sign' envía sign_contract con la huella
 * del texto que se está viendo; 'rescind' envía sign_rescission.
 */
export function openSignSheet(app, id, { signer, purpose = 'sign' }) {
  const c = app.contract(id);
  // Sin docFormat, esta copia de la app no sabe mostrar el texto: no se firma a ciegas.
  if (!c || (signer !== 'a' && signer !== 'b') || !docFormat(c)) return;
  const names = app.names();
  const rescind = purpose === 'rescind';
  const hash = c.content_hash;
  const holes = rescind ? [] : findPlaceholders(c);
  const unsaved = !rescind && hasUnsavedChanges(app, id);
  // Nombres de pila o «Persona A»: solo se puede corregir mientras es un borrador.
  const vagueParties = !rescind && c.status === 'draft' && PERSONS.some((p) => partyNameIncomplete(partyName(c, p)));
  const party = partyName(c, signer);
  let submitting = false;

  // Se propone el nombre que figura en el contrato para esta parte (salvo el genérico).
  const typed = textInput({
    maxlength: LIMITS.typedName, autocomplete: 'name', autocapitalize: 'words', spellcheck: 'false',
    value: isGenericPartyName(party) ? '' : party,
    dataset: { fk: 'ct-sign-name' },
  });
  // Aviso suave si el nombre escrito no incluye el de la parte (sin mayúsculas ni tildes): se
  // muestra al salir del campo o al enviar, no mientras se escribe; no impide firmar.
  const nameCheck = h('p', { class: 'ct-name-check', id: nextId('ct-name-check'), hidden: true, 'aria-live': 'polite' });
  function checkName(show) {
    const value = typed.value.trim();
    if (!value || typedNameMatches(value, party)) { nameCheck.hidden = true; return; }
    if (!show && nameCheck.hidden) return;
    nameCheck.replaceChildren(icon('alert'), h('span', null,
      `No coincide con el nombre que figura en el contrato para esta parte («${party}»). Comprueba que firmas como la persona correcta.`));
    nameCheck.hidden = false;
  }
  typed.addEventListener('change', () => checkName(true));
  typed.addEventListener('input', () => checkName(false));
  // Cambia con cada trazo: así un reintento con otra firma usa un op_id nuevo (formSheet
  // compara los valores de los controles del formulario).
  const version = h('input', { type: 'hidden', name: 'ct-signature-version', value: '0' });
  const pad = createSignaturePad({
    label: rescind ? 'Recuadro para la firma de la rescisión' : 'Recuadro para tu firma',
    getName: () => typed.value,
    onChange: (n) => { version.value = String(n); },
  });
  const padLabel = nextId('ct-pad-label');
  const padField = h('div', { class: 'field ct-pad-field', dataset: { field: 'signature_svg' }, role: 'group', 'aria-labelledby': padLabel },
    h('p', { id: padLabel, class: 'field-label' }, 'Tu firma'),
    pad.element,
    h('p', { class: 'field-error', hidden: true }));
  const accept = checkbox({
    name: 'accept',
    label: rescind ? 'He leído el acuerdo y acepto dejarlo sin efecto de mutuo acuerdo.' : 'He leído el acuerdo y lo acepto.',
  });

  const intro = rescind
    ? [
      h('p', null, `Vas a firmar, como ${names[signer]}, la rescisión de «${c.title}»: aceptas dejarlo sin efecto de mutuo acuerdo.`),
      h('p', null, 'Quedará rescindido cuando firméis los dos. El texto y todas las firmas se conservan como constancia.'),
    ]
    : [
      h('p', null, `Vas a firmar «${c.title}» como ${names[signer]}. Antes de firmar, lee el acuerdo completo.`),
      h('p', null, 'Al firmar, el texto queda fijado y ya no se podrá cambiar. ',
        h('span', { class: 'ct-hash-inline' }, `Huella del texto: ${shortHash(hash)}`)),
    ];

  function stillValid(ctx) {
    if (submitting) return;
    const now = app.contract(id);
    let problem = null;
    if (!now) problem = 'Este contrato ya no existe: puede que se haya eliminado desde otro dispositivo.';
    else if (hasSigned(now, signer, purpose)) problem = rescind ? `${names[signer]} ya ha firmado la rescisión.` : `${names[signer]} ya ha firmado este contrato.`;
    else if (rescind && now.status !== 'signed') problem = now.status === 'rescinded' ? 'Este contrato ya está rescindido.' : 'Solo se puede rescindir un contrato firmado por los dos.';
    else if (!rescind && now.status !== 'draft' && now.status !== 'signing') problem = 'Este contrato ya está firmado por los dos.';
    else if (!rescind && now.content_hash !== hash) problem = 'El texto del contrato ha cambiado mientras firmabas. Ciérralo y vuelve a leerlo antes de firmar.';
    if (problem) {
      ctx.setAlert(problem, { actions: [{ label: 'Cerrar', onClick: () => ctx.close() }] });
      ctx.setBlocked(true);
      pad.setDisabled(true);
    }
  }

  const sheetCtx = formSheet(app, {
    title: rescind ? `Firmar la rescisión como ${names[signer]}` : `Firmar como ${names[signer]}`,
    intro: h('div', { class: 'sheet-intro' }, intro),
    submitLabel: rescind ? 'Firmar la rescisión' : 'Firmar el contrato',
    danger: rescind,
    successMessage: null,
    initialFocus: typed,
    build(form, ctx) {
      if (unsaved) form.append(notice('warning', 'Tienes cambios sin guardar en el editor: vas a firmar la última versión guardada, la que se ve en el documento.'));
      if (holes.length) {
        form.append(notice('warning', h('p', null, 'El texto aún tiene huecos sin completar: ', h('span', { class: 'ct-holes' }, holesText(holes)), '. Si lo firmas así, quedarán tal cual.')));
      }
      if (!rescind) for (const text of dateWarnings(c)) form.append(notice('warning', text));
      if (vagueParties) {
        form.append(notice('info', 'Para que el contrato identifique bien a las partes, pon nombre y apellidos en «Las partes». Puedes hacerlo con «Editar» antes de firmar.'));
      }
      const nameField = field({ label: 'Escribe tu nombre completo', control: typed, name: 'typed_name', hint: 'Nombre y apellidos, como en un documento oficial.' });
      nameField.append(nameCheck);
      typed.setAttribute('aria-describedby', `${typed.getAttribute('aria-describedby') || ''} ${nameCheck.id}`.trim());
      form.append(nameField, padField, version, accept);
      ctx.watch(() => stillValid(ctx));
    },
    async onSubmit(ctx) {
      let ok = true;
      const name = typed.value.trim();
      if (!name) { ctx.fieldError('typed_name', 'Escribe tu nombre completo.'); ok = false; }
      else if (name.length > LIMITS.typedName) { ctx.fieldError('typed_name', `Máximo ${LIMITS.typedName} caracteres.`); ok = false; }
      else checkName(true);
      let path = null;
      if (pad.isEmpty()) { ctx.fieldError('signature_svg', 'Falta la firma: dibújala en el recuadro.'); ok = false; }
      else if (!pad.hasEnoughInk()) { ctx.fieldError('signature_svg', 'La firma es demasiado corta: dibújala en el recuadro.'); ok = false; }
      else {
        path = pad.toPath();
        if (!path) { ctx.fieldError('signature_svg', 'La firma es demasiado larga. Bórrala y vuelve a firmar con un trazo más sencillo.'); ok = false; }
      }
      if (!accept.querySelector('input').checked) {
        ctx.fieldError('accept', rescind ? 'Marca la casilla para confirmar que aceptas la rescisión.' : 'Marca la casilla para confirmar que has leído el acuerdo y lo aceptas.');
        ok = false;
      }
      if (!ok) return false;
      const payload = rescind
        ? { id, signer, typed_name: name, signature_svg: path }
        : { id, signer, typed_name: name, signature_svg: path, content_hash: hash };
      submitting = true;
      let result;
      try {
        result = await app.mutate(rescind ? 'sign_rescission' : 'sign_contract', payload, ctx.opId);
      } finally {
        submitting = false;
      }
      const status = result && result.contract ? result.contract.status : null;
      if (rescind) toast(status === 'rescinded' ? 'Contrato rescindido por los dos' : 'Firma de la rescisión guardada');
      else toast(status === 'signed' ? 'Contrato firmado por los dos' : 'Firma guardada');
      return true;
    },
    onError(err, ctx) {
      if (err.code === 'conflict' && err.details && err.details.reason === 'content_changed') {
        ctx.setAlert(err.message, { actions: [{ label: 'Leer el texto nuevo', onClick: () => ctx.close() }] });
        ctx.setBlocked(true);
        pad.setDisabled(true);
        app.refresh().catch(() => {});
        return true;
      }
      if (['already_signed', 'contract_locked', 'contract_not_signed', 'not_found'].includes(err.code)) {
        ctx.setAlert(err.message, { actions: [{ label: 'Cerrar', onClick: () => ctx.close() }] });
        ctx.setBlocked(true);
        pad.setDisabled(true);
        app.refresh().catch(() => {});
        return true;
      }
      return false;
    },
  });
  sheetCtx.sheet.onClose(() => pad.destroy());
}

// ---------- Retirar una firma ----------

export function openWithdrawSheet(app, id, { signer, purpose = 'sign' }) {
  const c = app.contract(id);
  if (!c || (signer !== 'a' && signer !== 'b')) return;
  const names = app.names();
  const mine = app.me() === signer;
  const rescind = purpose === 'rescind';
  const who = mine ? 'tu firma' : `la firma de ${names[signer]}`;
  confirmSheet(app, {
    title: rescind ? `Retirar ${who} de la rescisión` : `Retirar ${who}`,
    message: rescind
      ? ['La firma de la rescisión se borrará y el contrato seguirá firmado y en vigor.']
      : ['La firma se borrará y el contrato volverá a ser un borrador: se podrá editar y habrá que firmarlo de nuevo.'],
    confirmLabel: 'Retirar la firma',
    danger: true,
    successMessage: 'Firma retirada',
    async onConfirm(ctx) {
      await app.mutate(rescind ? 'withdraw_rescission' : 'withdraw_signature', { id, signer }, ctx.opId);
      return true;
    },
    onError(err, ctx) {
      if (err.code === 'contract_locked' || err.code === 'not_signed') {
        ctx.setAlert(err.message);
        ctx.setBlocked(true);
        app.refresh().catch(() => {});
        return true;
      }
      return false;
    },
  });
}

// ---------- Eliminar un borrador ----------

export function openDeleteDraft(app, id) {
  const c = app.contract(id);
  if (!c) return;
  confirmSheet(app, {
    title: 'Eliminar el borrador',
    message: `Se eliminará «${c.title}». Esta acción no se puede deshacer.`,
    confirmLabel: 'Eliminar',
    danger: true,
    successMessage: 'Borrador eliminado',
    async onConfirm(ctx) {
      const wasViewing = viewing(app, id);
      if (wasViewing) app.memory.set('ct-deleting', id);
      try {
        await app.mutate('delete_contract', { id }, ctx.opId);
      } finally {
        app.memory.delete('ct-deleting');
      }
      dropEditor(app, id);
      app.memory.delete(modeKey(id));
      if (wasViewing && viewing(app, id)) app.navigate({ name: 'contracts' }, { replace: true });
      return true;
    },
    onError(err, ctx) {
      if (err.code === 'contract_locked') {
        ctx.setAlert(err.message);
        ctx.setBlocked(true);
        app.refresh().catch(() => {});
        return true;
      }
      return false;
    },
  });
}
