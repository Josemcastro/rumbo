// Hojas de «Planes»: nuevo plan, editar (con comprobación de cambios por campo), eliminar,
// ficha de un plan (se actualiza sola si otro dispositivo lo cambia) y archivo .ics para
// añadirlo al calendario del móvil o del ordenador.

import {
  h, icon, button, openSheet, formSheet, confirmSheet, field, textInput, textArea, dateInput, timeInput,
  urlInput, selectInput, fillSelect, segmented, notice, safeHttpUrl, conflictFieldNames, nextId,
} from '../ui.js';
import { todayISO } from '../format.js';
import { flag } from '../labels.js';
import {
  TITLE_MAX, PLACE_MAX, NOTES_MAX, URL_MAX, DATE_MIN, DATE_MAX, CATEGORY_KEYS, CATEGORY_LABELS, REPEAT_KEYS,
  WHO_KEYS, isISODate, addDays, diffDays, isTime, timeToMinutes, shiftTime, repeatOptions, validatePlan,
  isPlanUrl, findOccurrence, firstOccurrenceFrom, whenLabel, repeatLabel, whoLabel, mapsUrl, linkLabel,
  capitalize, buildIcs, icsFileName, categoryOf, withMidnightEnd, endsAtMidnightNextDay, planChanges,
  mergeAfterConflict, longDayLabel,
} from '../planner-utils.js';

/** Campos que se pueden cambiar con update_event (todos los del alta). */
const EDIT_KEYS = ['title', 'start_date', 'end_date', 'all_day', 'start_time', 'end_time', 'place', 'url', 'notes', 'category', 'who', 'repeat', 'repeat_until'];
const URL_ERROR = 'Escribe el enlace completo, empezando por https:// y sin espacios.';
const SERIES_HINT = 'Cambia todas las repeticiones, también las pasadas. Para mover solo un día, crea un plan aparte.';

const hhmm = (value) => (value ? String(value).slice(0, 5) : null);

/** Valores de un plan tal como los usa el formulario (para comparar qué ha cambiado). */
function planSnapshot(ev) {
  const allDay = flag(ev.all_day);
  const repeat = REPEAT_KEYS.includes(ev.repeat) ? ev.repeat : 'none';
  return {
    title: ev.title || '',
    start_date: ev.start_date || null,
    end_date: ev.end_date && ev.end_date !== ev.start_date ? ev.end_date : null,
    all_day: allDay,
    start_time: allDay ? null : hhmm(ev.start_time),
    end_time: allDay ? null : hhmm(ev.end_time),
    place: ev.place || '',
    url: ev.url || '',
    notes: ev.notes || '',
    category: CATEGORY_KEYS.includes(ev.category) ? ev.category : 'other',
    who: WHO_KEYS.includes(ev.who) ? ev.who : 'both',
    repeat,
    repeat_until: repeat !== 'none' && ev.repeat_until ? ev.repeat_until : null,
  };
}

/** Valores exactos del estado (la «base» que se envía para detectar cambios de otro dispositivo). */
function rawValues(ev) {
  const out = {};
  for (const key of EDIT_KEYS) out[key] = ev[key] === undefined ? null : ev[key];
  return out;
}

// ---------- Piezas del formulario ----------

/** Interruptor (casilla con role="switch") en una fila: texto a la izquierda, interruptor a la derecha. */
function switchField({ label, checked, name = null, hint = null }) {
  const id = nextId('sw');
  const hintId = hint ? `${id}-hint` : null;
  const input = h('input', {
    type: 'checkbox', role: 'switch', id, checked: !!checked, class: 'plan-switch-input', 'aria-describedby': hintId,
  });
  const wrap = h('div', { class: 'field plan-switch', dataset: name ? { field: name } : undefined },
    h('label', { class: 'plan-switch-row', for: id },
      h('span', { class: 'plan-switch-text' }, label),
      input,
      h('span', { class: 'plan-switch-track', 'aria-hidden': 'true' }, h('span', { class: 'plan-switch-thumb' }))),
    hint ? h('p', { class: 'field-hint', id: hintId }, hint) : null,
    h('p', { class: 'field-error', hidden: true }));
  return { wrap, input };
}

/** Categoría: diez opciones con su color y su nombre (radios nativos). */
function categoryPicker(value) {
  const groupName = nextId('cat');
  const grid = h('div', { class: 'plan-cat-grid' });
  for (const key of CATEGORY_KEYS) {
    const id = nextId('cat-opt');
    grid.append(h('div', { class: 'plan-cat-item' },
      h('input', { type: 'radio', name: groupName, id, value: key, checked: key === value, class: 'plan-cat-input' }),
      h('label', { for: id, class: ['plan-cat-option', `cat-${key}`] },
        h('span', { class: 'plan-cat-swatch', 'aria-hidden': 'true' }),
        h('span', { class: 'plan-cat-name' }, CATEGORY_LABELS[key]))));
  }
  const fs = h('fieldset', { class: 'field plan-cats', dataset: { field: 'category' } },
    h('legend', { class: 'field-label' }, 'Categoría'), grid, h('p', { class: 'field-error', hidden: true }));
  fs.getValue = () => (fs.querySelector('input:checked') || {}).value || 'plan';
  fs.setValue = (v) => { fs.querySelectorAll('input').forEach((input) => { input.checked = input.value === v; }); };
  return fs;
}

function whoOptions(names) {
  return [
    { value: 'both', label: 'Ambos' },
    { value: 'a', label: names.a },
    { value: 'b', label: names.b },
  ];
}

/**
 * Campos del plan (alta y edición). Devuelve { nodes, read(ctx), values(), set(key, snapshot), refreshNames() }.
 * read() valida como el servidor y devuelve los valores o null (marcando los errores);
 * values() devuelve lo que hay escrito ahora, sin validar ni tocar nada.
 * `series`: se edita un plan que ya se repite (su fecha es la de la primera repetición).
 */
function planForm(app, initial, { series = false } = {}) {
  // Un plan que termina a medianoche se muestra como de un solo día con fin a las 0:00.
  const midnight = endsAtMidnightNextDay(initial);
  const title = textInput({ maxlength: TITLE_MAX, value: initial.title, placeholder: 'Por ejemplo: Cena con Marta y Javi', autocapitalize: 'sentences' });
  const start = dateInput({ value: initial.start_date || '', min: DATE_MIN, max: DATE_MAX, required: true });
  const allDay = switchField({ label: 'Todo el día', checked: initial.all_day, name: 'all_day' });
  const startTime = timeInput({ value: initial.start_time || '' });
  const endTime = timeInput({ value: initial.end_time || '' });
  const multi = switchField({ label: 'Termina otro día', checked: !!initial.end_date && !midnight, hint: 'Para viajes, escapadas o planes que acaban después de medianoche.' });
  const end = dateInput({ value: midnight ? '' : initial.end_date || '', min: initial.start_date || DATE_MIN, max: DATE_MAX });
  const repeat = selectInput(repeatOptions(initial.start_date), initial.repeat);
  const until = dateInput({ value: initial.repeat_until || '', min: initial.start_date || DATE_MIN, max: DATE_MAX });
  const place = textInput({ maxlength: PLACE_MAX, value: initial.place, placeholder: 'Dirección o nombre del sitio' });
  const link = urlInput({ maxlength: URL_MAX, value: initial.url });
  const who = segmented({ legend: 'Para quién', name: 'who', fieldName: 'who', value: initial.who, options: whoOptions(app.names()) });
  const category = categoryPicker(initial.category);
  const notes = textArea({ maxlength: NOTES_MAX, rows: 3, value: initial.notes, placeholder: 'Reserva, qué llevar, a quién avisar…' });

  const timesRow = h('div', { class: 'plan-time-row' },
    field({ label: 'Hora de inicio', control: startTime, name: 'start_time' }),
    field({ label: 'Hora de fin', control: endTime, name: 'end_time', optional: true }));
  const startField = field({ label: 'Fecha', control: start, name: 'start_date' });
  const startLabel = startField.querySelector('.field-label');
  const endField = field({ label: 'Fecha de fin', control: end, name: 'end_date' });
  const untilField = field({
    label: 'Hasta', control: until, name: 'repeat_until', optional: true,
    hint: 'El último día en que se repite. Si lo dejas vacío, se repite siempre.',
  });
  const when = h('fieldset', { class: 'plan-group' },
    h('legend', { class: 'visually-hidden' }, 'Cuándo'),
    startField, allDay.wrap, timesRow, multi.wrap, endField,
    field({ label: 'Repetir', control: repeat, name: 'repeat' }), untilField);

  let prevStart = start.value;
  let prevStartTime = startTime.value;

  function sync() {
    const repeats = repeat.value !== 'none';
    timesRow.hidden = allDay.input.checked;
    endField.hidden = !multi.input.checked;
    untilField.hidden = !repeats;
    end.min = isISODate(start.value) ? start.value : DATE_MIN;
    until.min = end.min;
    // En un plan que se repite, la fecha es la de la primera repetición.
    const label = repeats ? 'Primera fecha' : 'Fecha';
    if (startLabel.textContent !== label) startLabel.textContent = label;
    startField.setHint(repeats && series ? SERIES_HINT : '');
  }

  function onStartChange() {
    // Un plan de varios días conserva su duración al cambiar la fecha de inicio.
    if (multi.input.checked && isISODate(prevStart) && isISODate(start.value) && isISODate(end.value)) {
      const span = diffDays(prevStart, end.value);
      if (span > 0) end.value = addDays(start.value, span);
    }
    prevStart = start.value;
    fillSelect(repeat, repeatOptions(start.value), repeat.value);
    sync();
  }

  function onStartTimeChange() {
    // Si ya había hora de fin el mismo día, se mueve con la de inicio (se conserva la duración).
    const next = hhmm(startTime.value);
    if (!multi.input.checked && isTime(prevStartTime) && isTime(next) && isTime(hhmm(endTime.value))) {
      const duration = timeToMinutes(hhmm(endTime.value)) - timeToMinutes(prevStartTime);
      const moved = duration > 0 ? shiftTime(next, duration) : null;
      if (moved) endTime.value = moved;
    }
    prevStartTime = next || '';
  }

  start.addEventListener('change', onStartChange);
  startTime.addEventListener('change', onStartTimeChange);
  allDay.input.addEventListener('change', sync);
  repeat.addEventListener('change', sync);
  multi.input.addEventListener('change', () => {
    if (multi.input.checked && !isISODate(end.value) && isISODate(start.value)) end.value = addDays(start.value, 1);
    sync();
  });
  sync();

  /** Lo que hay escrito ahora, sin validar (el enlace, tal como se ha escrito). */
  function values() {
    const allDayOn = allDay.input.checked;
    const rep = REPEAT_KEYS.includes(repeat.value) ? repeat.value : 'none';
    const startDate = start.value || null;
    let endDate = multi.input.checked ? end.value || null : null;
    if (endDate && endDate === startDate) endDate = null; // termina el mismo día
    const whoValue = who.getValue();
    // Si termina a las 0:00 del mismo día, acaba a medianoche: fin al día siguiente a las 0:00.
    return withMidnightEnd({
      title: title.value.trim(),
      start_date: startDate,
      end_date: endDate,
      all_day: allDayOn,
      start_time: allDayOn ? null : hhmm(startTime.value),
      end_time: allDayOn ? null : hhmm(endTime.value),
      place: place.value.trim(),
      url: link.value.trim(),
      notes: notes.value.trim(),
      category: category.getValue(),
      who: WHO_KEYS.includes(whoValue) ? whoValue : 'both',
      repeat: rep,
      repeat_until: rep !== 'none' ? until.value || null : null,
    });
  }

  function read(ctx) {
    const out = values();
    const rawUrl = out.url;
    out.url = '';
    const errors = validatePlan(out);
    if (multi.input.checked && !end.value && !errors.end_date) errors.end_date = 'Elige la fecha de fin o desactiva «Termina otro día».';
    // Enlace: si falta «https://» se añade (y se muestra tal como se guardará).
    if (rawUrl && isPlanUrl(rawUrl)) {
      out.url = rawUrl;
    } else if (rawUrl) {
      const normalized = safeHttpUrl(rawUrl);
      if (normalized && isPlanUrl(normalized)) {
        out.url = normalized;
        link.value = normalized;
      } else {
        errors.url = URL_ERROR;
      }
    }
    const keys = Object.keys(errors);
    for (const key of keys) ctx.fieldError(key, errors[key]);
    return keys.length ? null : out;
  }

  /** Pone en un campo el valor de `snap` (tras un conflicto con otro dispositivo). */
  function set(key, snap) {
    switch (key) {
      case 'title': title.value = snap.title; break;
      case 'start_date':
        start.value = snap.start_date || '';
        prevStart = start.value;
        fillSelect(repeat, repeatOptions(start.value), repeat.value);
        break;
      case 'end_date': {
        const atMidnight = endsAtMidnightNextDay(snap);
        multi.input.checked = !!snap.end_date && !atMidnight;
        end.value = atMidnight ? '' : snap.end_date || '';
        break;
      }
      case 'all_day': allDay.input.checked = snap.all_day; break;
      case 'start_time': startTime.value = snap.start_time || ''; prevStartTime = startTime.value; break;
      case 'end_time': endTime.value = snap.end_time || ''; break;
      case 'place': place.value = snap.place; break;
      case 'url': link.value = snap.url; break;
      case 'notes': notes.value = snap.notes; break;
      case 'category': category.setValue(snap.category); break;
      case 'who': who.setValue(snap.who); break;
      case 'repeat': repeat.value = snap.repeat; break;
      case 'repeat_until': until.value = snap.repeat_until || ''; break;
      default: break;
    }
    sync();
  }

  /** Los nombres pueden cambiar desde Ajustes en otro dispositivo mientras la hoja está abierta. */
  function refreshNames() {
    const names = app.names();
    for (const person of ['a', 'b']) {
      const label = who.item(person)?.querySelector('.segment-title');
      if (label && label.textContent !== names[person]) label.textContent = names[person];
    }
  }

  const nodes = [
    field({ label: 'Título', control: title, name: 'title' }),
    when,
    field({ label: 'Lugar', control: place, name: 'place', optional: true }),
    field({ label: 'Enlace', control: link, name: 'url', optional: true, hint: 'La reserva, las entradas o la web del sitio.' }),
    who,
    category,
    field({ label: 'Notas', control: notes, name: 'notes', optional: true }),
  ];
  return { nodes, read, values, set, refreshNames, title };
}

// ---------- Nuevo plan ----------

/**
 * Hoja «Nuevo plan». `date`: día con el que se abre (por defecto, hoy). `onCreated(event)` se
 * llama al cerrarse la hoja tras crear el plan (p. ej. para marcar su día en el calendario).
 */
export function openPlanCreate(app, { date = null, onCreated = null } = {}) {
  const initial = {
    title: '', start_date: isISODate(date) ? date : todayISO(), end_date: null, all_day: false, start_time: null,
    end_time: null, place: '', url: '', notes: '', category: 'plan', who: 'both', repeat: 'none', repeat_until: null,
  };
  let form = null;
  let created = null;
  const ctx = formSheet(app, {
    title: 'Nuevo plan',
    submitLabel: 'Añadir plan',
    successMessage: 'Plan añadido',
    build(el, sheetCtx) {
      form = planForm(app, initial);
      el.append(...form.nodes);
      sheetCtx.watch(() => form.refreshNames());
    },
    async onSubmit(sheetCtx) {
      const values = form.read(sheetCtx);
      if (!values) return false;
      const result = await app.mutate('create_event', values, sheetCtx.opId);
      created = (result && result.event) || { start_date: values.start_date };
      return true;
    },
  });
  ctx.sheet.onClose(() => {
    if (created && onCreated) onCreated(created);
  });
}

// ---------- Editar ----------

/**
 * Hoja «Editar plan». `occurrence`: fecha de la repetición desde la que se ha abierto (en un
 * plan que se repite, los cambios se aplican a todas y la fecha es la de la primera).
 */
export function openPlanEdit(app, eventId, { occurrence = null } = {}) {
  const ev = app.event(eventId);
  if (!ev) {
    app.toast('Este plan ya no existe.', { type: 'error' });
    return;
  }
  let base = planSnapshot(ev);
  let raw = rawValues(ev);
  let form = null;
  const series = base.repeat !== 'none';
  const opened = series && isISODate(occurrence) && occurrence !== ev.start_date
    ? `Has abierto la repetición del ${longDayLabel(occurrence, todayISO())}. ` : '';
  formSheet(app, {
    title: 'Editar plan',
    successMessage: 'Cambios guardados',
    intro: series ? `${opened}Los cambios se aplican a todas las repeticiones de este plan.` : null,
    build(el, ctx) {
      form = planForm(app, base, { series });
      el.append(...form.nodes);
      ctx.watch(() => {
        form.refreshNames();
        if (!app.event(eventId)) {
          ctx.setAlert('Este plan ya no existe: puede que se haya eliminado desde otro dispositivo.');
          ctx.setBlocked(true);
        }
      });
    },
    async onSubmit(ctx) {
      const values = form.read(ctx);
      if (!values) return false;
      const { changes, base: sentBase } = planChanges(EDIT_KEYS, values, base, raw);
      if (!Object.keys(changes).length) return true;
      await app.mutate('update_event', { id: Number(eventId), changes, base: sentBase }, ctx.opId);
      return true;
    },
    onConflict(err) {
      // Se recargan los campos en conflicto y los no tocados; lo cambiado sin conflicto se
      // conserva con su base anterior (el servidor lo vuelve a comprobar al guardar).
      const fresh = app.event(eventId) || (err && err.current);
      if (!fresh) return;
      const snap = planSnapshot(fresh);
      const merged = mergeAfterConflict({
        keys: EDIT_KEYS, current: form.values(), base, raw, fresh: snap, freshRaw: rawValues(fresh),
        conflicts: conflictFieldNames(err),
      });
      for (const key of merged.reload) form.set(key, snap);
      base = merged.base;
      raw = merged.raw;
    },
  });
}

// ---------- Eliminar ----------

/** Confirmación para eliminar un plan (con todas sus repeticiones). */
export function openPlanDelete(app, eventId, { onStart = null, onFail = null } = {}) {
  const ev = app.event(eventId);
  if (!ev) return;
  const repeating = ev.repeat && ev.repeat !== 'none';
  confirmSheet(app, {
    title: 'Eliminar plan',
    message: repeating
      ? `Se eliminará «${ev.title}» con todas sus repeticiones, para los dos. Esta acción no se puede deshacer.`
      : `Se eliminará «${ev.title}» para los dos. Esta acción no se puede deshacer.`,
    confirmLabel: 'Eliminar',
    danger: true,
    successMessage: 'Plan eliminado',
    async onConfirm(ctx) {
      if (onStart) onStart();
      try {
        await app.mutate('delete_event', { id: Number(ev.id) }, ctx.opId);
      } catch (err) {
        if (onFail) onFail();
        throw err;
      }
      return true;
    },
  });
}

// ---------- Ficha de un plan ----------

/** Enlace a otra web: pestaña nueva, sin enviar de dónde venís. */
function outLink(href, content, { label = null, fk = null } = {}) {
  return h('a', {
    href, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', class: 'plan-link',
    'aria-label': label, dataset: fk ? { fk } : null,
  }, content, icon('externalLink', 'plan-link-icon'));
}

function fact(iconName, label, ...content) {
  return h('div', { class: 'plan-fact' },
    icon(iconName, 'plan-fact-icon'),
    h('div', { class: 'plan-fact-body' }, h('dt', null, label), h('dd', null, content)));
}

/** Descarga el .ics del plan (Blob + <a download>). Devuelve el nombre del archivo o null. */
function downloadIcs(ev, container) {
  let url = null;
  try {
    const name = icsFileName(ev.title);
    url = URL.createObjectURL(new Blob([buildIcs(ev, { categoryLabel: CATEGORY_LABELS[categoryOf(ev)] })], { type: 'text/calendar;charset=utf-8' }));
    // Dentro de la hoja: fuera de un diálogo modal la página está inerte.
    const a = h('a', { href: url, download: name, class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true' }, name);
    container.append(a);
    a.click();
    a.remove();
    const done = url;
    setTimeout(() => URL.revokeObjectURL(done), 60000);
    return name;
  } catch {
    if (url) URL.revokeObjectURL(url);
    return null;
  }
}

function detailContent(app, ev, occ, { onEdit, onDelete }) {
  const today = todayISO();
  const names = app.names();
  const cat = categoryOf(ev);
  const chips = h('div', { class: 'plan-chips' },
    h('span', { class: ['plan-tag', `cat-${cat}`] }, h('span', { class: 'plan-tag-dot', 'aria-hidden': 'true' }),
      h('span', { class: 'visually-hidden' }, 'Categoría: '), CATEGORY_LABELS[cat]),
    h('span', { class: 'plan-tag' }, icon(ev.who === 'a' || ev.who === 'b' ? 'user' : 'users'),
      h('span', { class: 'visually-hidden' }, 'Para: '), whoLabel(names, ev.who)));

  const facts = [fact('calendar', 'Cuándo', capitalize(whenLabel(occ, today)))];
  const repeat = repeatLabel(ev, today);
  if (repeat) facts.push(fact('repeat', 'Se repite', repeat));
  if (ev.place) {
    facts.push(fact('mapPin', 'Lugar',
      h('span', { class: 'plan-fact-text' }, ev.place),
      // El nombre accesible empieza por el texto visible (WCAG 2.5.3).
      outLink(mapsUrl(ev.place), h('span', null, 'Abrir en Mapas'), { label: `Abrir en Mapas: ${ev.place} (se abre en otra pestaña)`, fk: 'plan-maps' })));
  }
  if (ev.url && /^https?:\/\//i.test(ev.url) && isPlanUrl(ev.url)) {
    facts.push(fact('link', 'Enlace', outLink(ev.url, h('span', null, linkLabel(ev.url)), { label: `Abrir ${linkLabel(ev.url)} (se abre en otra pestaña)`, fk: 'plan-url' })));
  }
  if (ev.notes) facts.push(fact('notes', 'Notas', h('span', { class: 'plan-fact-text prewrap' }, ev.notes)));

  const status = h('p', { class: 'plan-ics-status', role: 'status' });
  const icsButton = button('Añadir a mi calendario', () => {
    const name = downloadIcs(ev, icsButton.closest('.sheet-body') || document.body);
    status.replaceChildren(name
      ? `Se ha descargado «${name}». Ábrelo para añadir el plan al calendario de tu móvil o de tu ordenador.`
      : 'No se ha podido preparar el archivo. Inténtalo de nuevo.');
    status.classList.toggle('is-error', !name);
  }, { iconName: 'calendarPlus', dataset: { fk: 'plan-ics' } });

  return [
    chips,
    h('dl', { class: 'plan-facts' }, facts),
    h('div', { class: 'plan-detail-actions' },
      button('Editar', onEdit, { variant: 'primary', iconName: 'pencil', dataset: { fk: 'plan-edit' } }),
      icsButton,
      button('Eliminar', onDelete, { variant: 'danger-outline', iconName: 'trash', dataset: { fk: 'plan-delete' } })),
    status,
  ];
}

/**
 * Ficha de un plan. `occurrenceStart`: fecha de la repetición que se ha tocado (en un plan que
 * se repite, la ficha muestra esa fecha). Se repinta si el plan cambia en otro dispositivo y,
 * si se elimina, lo dice en vez de desaparecer de golpe.
 */
export function openPlanDetail(app, eventId, occurrenceStart = null) {
  if (!app.event(eventId)) {
    app.toast('Este plan ya no existe.', { type: 'error' });
    return;
  }
  let deleting = false;
  let sheet = null;
  let shownStart = occurrenceStart; // la repetición que muestra la ficha
  const handlers = {
    onEdit: () => openPlanEdit(app, eventId, { occurrence: shownStart }),
    onDelete: () => openPlanDelete(app, eventId, {
      onStart: () => { deleting = true; },
      onFail: () => { deleting = false; if (sheet && !sheet.closed) render(); },
    }),
  };

  function build() {
    const ev = app.event(eventId);
    if (!ev) {
      return {
        title: 'Plan eliminado',
        nodes: [
          notice('info', h('p', null, 'Este plan ya no existe: puede que se haya eliminado desde otro dispositivo.')),
          h('div', { class: 'plan-detail-actions' }, button('Cerrar', () => sheet.close(), { dataset: { fk: 'plan-close' } })),
        ],
      };
    }
    const occ = (occurrenceStart && findOccurrence(ev, occurrenceStart)) || firstOccurrenceFrom(ev, todayISO());
    shownStart = occ ? occ.start : null;
    return { title: ev.title, nodes: detailContent(app, ev, occ, handlers) };
  }

  function render() {
    if (!app.event(eventId) && deleting) {
      sheet.close();
      return;
    }
    const active = document.activeElement;
    const focusKey = active && sheet.body.contains(active) ? active.closest('[data-fk]')?.dataset.fk : null;
    const { title, nodes } = build();
    sheet.dialog.querySelector('.sheet-title').textContent = title;
    sheet.body.replaceChildren(...nodes);
    if (focusKey) {
      const el = sheet.body.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`) || sheet.dialog.querySelector('.sheet-close');
      if (el) el.focus({ preventScroll: true });
    }
  }

  const first = build();
  sheet = openSheet({ title: first.title, content: first.nodes, className: 'plan-sheet' });
  const off = app.onState(() => { if (!sheet.closed) render(); });
  sheet.onClose(off);
}
