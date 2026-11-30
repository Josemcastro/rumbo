// Hojas y acciones de la sección «Regalos»: añadir y editar un regalo (con compare-and-set por
// campo), eliminarlo, marcarlo como recibido (con «Deshacer»), reservarlo («Lo regalo yo») y
// editar las tallas y gustos de cada persona. Todo pasa por app.mutate / app.run con op_id,
// como el resto de formularios (ver js/forms/goal.js y js/forms/tasks.js).

import {
  h, icon, formSheet, confirmSheet, field, textInput, textArea, amountInput, urlInput, selectInput, segmented,
  conflictFieldNames,
} from '../ui.js';
import { parseAmount, centsToInput, truncate } from '../format.js';
import {
  GIFT_CATEGORIES, CATEGORY_LABELS, GIFT_PRIORITIES, GIFT_PRIORITY_LABELS, GIFT_LIMITS, PROFILE_LIMITS,
  SIZE_KEYS, SIZE_LABELS, SIZE_PLACEHOLDERS, GENERIC_SIZE_SPEC, PROFILE_TEXT_KEYS, GIFT_EDIT_KEYS,
  validCategory, validPriority, sizeSpec, showSizeField, showColorField, profileSizeSuggestions,
  normalizeGiftUrl, urlDomain, normalizeProfile, normalizedGiftValue, giftChanges, profileChanges, hasChanges, partnerOf,
} from '../gifts-utils.js';
import { mergeAfterConflict } from '../planner-utils.js';

const URL_HINT = 'Pega el enlace de la tienda: desde la lista se podrá ir directo al artículo.';
const INVALID = Symbol('invalid');
const tooLong = (max) => `Usa como máximo ${max} caracteres.`;
const isPerson = (value) => value === 'a' || value === 'b';

/** Valores editables de un regalo tal como están en el estado (la «base» del compare-and-set). */
function editableValues(gift) {
  const out = {};
  for (const key of GIFT_EDIT_KEYS) out[key] = gift[key] === undefined ? null : gift[key];
  return out;
}

function showError(wrap, message) {
  const err = wrap.querySelector('.field-error');
  if (!err) return;
  err.replaceChildren(icon('alert'), document.createTextNode(message));
  err.hidden = false;
  wrap.querySelectorAll('input, select, textarea').forEach((el) => el.setAttribute('aria-invalid', 'true'));
}

function hideError(wrap) {
  const err = wrap.querySelector('.field-error');
  if (err) { err.hidden = true; err.replaceChildren(); }
  wrap.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
}

// ---------- Formulario de un regalo (alta y edición) ----------

/**
 * Campos del formulario de un regalo de la lista de `owner`, rellenos con `initial`.
 * Devuelve { nodes, controls, sync, read, current, set }:
 * - sync(): adapta la talla (etiqueta, ayuda, sugerencias) y el color a la categoría.
 * - read(ctx): valores listos para enviar, o null si algo no es válido (marca los campos).
 * - current(key): valor normalizado de un campo, para compararlo con la base.
 * - set(key, valor del estado): pone un valor en su campo.
 */
function giftForm(app, owner, initial) {
  const own = app.me() === owner;
  const profile = () => normalizeProfile(((app.state && app.state.gift_profiles) || {})[owner], owner);
  const c = {
    name: textInput({ maxlength: GIFT_LIMITS.name, value: initial.name || '', placeholder: 'Por ejemplo, unos botines de ante', autocapitalize: 'sentences' }),
    category: selectInput(GIFT_CATEGORIES.map((k) => ({ value: k, label: CATEGORY_LABELS[k] })), validCategory(initial.category)),
    size: textInput({ maxlength: GIFT_LIMITS.size, value: initial.size || '' }),
    color: textInput({ maxlength: GIFT_LIMITS.color, value: initial.color || '', placeholder: 'Por ejemplo, azul marino' }),
    brand: textInput({ maxlength: GIFT_LIMITS.brand, value: initial.brand || '' }),
    store: textInput({ maxlength: GIFT_LIMITS.store, value: initial.store || '' }),
    price: amountInput({ value: centsToInput(initial.price_cents) }),
    // Sin maxlength: un enlace pegado no debe cortarse en silencio (se avisa si es muy largo).
    url: urlInput({ value: initial.url || '' }),
    notes: textArea({ maxlength: GIFT_LIMITS.notes, rows: 3, value: initial.notes || '', placeholder: 'Modelo exacto, alternativas, dónde lo viste…' }),
  };
  const priority = segmented({
    legend: 'Prioridad', name: 'priority', fieldName: 'priority', value: validPriority(initial.priority),
    options: GIFT_PRIORITIES.map((p) => ({ value: p, label: GIFT_PRIORITY_LABELS[p] })),
  });
  priority.classList.add('gift-priority-field');

  // Talla: la etiqueta, la ayuda y las sugerencias cambian con la categoría.
  const sizeLabel = h('span', null, 'Talla');
  const sizeField = field({ label: sizeLabel, control: c.size, name: 'size', optional: true });
  const picks = h('div', { class: 'gift-picks', role: 'group', 'aria-label': 'Tallas sugeridas' });
  sizeField.append(picks); // después de la ayuda y del error, que quedan pegados al campo
  const colorField = field({ label: 'Color', control: c.color, name: 'color', optional: true });
  const urlField = field({ label: 'Enlace del artículo', control: c.url, name: 'url', optional: true, hint: URL_HINT });

  function syncPicks() {
    const value = c.size.value.trim().toLocaleLowerCase('es');
    for (const b of picks.querySelectorAll('.gift-pick')) {
      b.setAttribute('aria-pressed', String(b.dataset.value.toLocaleLowerCase('es') === value));
    }
  }

  function pick(value, text, fromProfile) {
    return h('button', {
      type: 'button', class: ['gift-pick', fromProfile && 'is-profile'], 'aria-pressed': 'false', dataset: { value },
      title: fromProfile ? `${own ? 'Tu talla' : 'Su talla'} guardada en «Tallas y gustos»` : null,
      onClick: (e) => {
        const pressed = e.currentTarget.getAttribute('aria-pressed') === 'true';
        c.size.value = pressed ? '' : value;
        hideError(sizeField);
        syncPicks();
      },
    }, text);
  }

  function sync() {
    const category = validCategory(c.category.value);
    const spec = sizeSpec(category) || GENERIC_SIZE_SPEC;
    sizeField.hidden = !showSizeField(category, c.size.value);
    sizeLabel.textContent = spec.label;
    c.size.placeholder = spec.placeholder;
    sizeField.setHint(spec.hint);
    // Primero las tallas guardadas en «Tallas y gustos»; después, las habituales.
    const saved = profileSizeSuggestions(category, profile());
    const seen = new Set(saved.map((s) => s.value.toLocaleLowerCase('es')));
    const usual = spec.suggestions.filter((v) => !seen.has(v.toLocaleLowerCase('es')));
    picks.replaceChildren(
      ...saved.map((s) => pick(s.value, `${s.label}: ${s.value}`, true)),
      ...usual.map((v) => pick(v, v, false)));
    picks.hidden = !picks.childElementCount;
    picks.setAttribute('aria-label', `${spec.label}: sugerencias`);
    syncPicks();
    colorField.hidden = !showColorField(category, c.color.value);
  }

  /** Revisa el enlace al salir del campo: lo completa («https://») y dice adónde lleva. */
  function checkUrl() {
    const raw = c.url.value;
    if (!raw.trim()) { urlField.setHint(URL_HINT); return; }
    const res = normalizeGiftUrl(raw);
    if (res.error) { urlField.setHint(URL_HINT); showError(urlField, res.error); return; }
    if (res.value !== raw) c.url.value = res.value;
    const fixedNote = res.fixed === 'scheme' ? 'Hemos añadido «https://» al principio. '
      : res.fixed === 'extracted' ? 'Hemos dejado solo el enlace. ' : '';
    urlField.setHint(`${fixedNote}Se abrirá en ${urlDomain(res.value)}.`);
  }

  c.category.addEventListener('change', sync);
  c.size.addEventListener('input', syncPicks);
  c.url.addEventListener('blur', checkUrl);
  c.url.addEventListener('input', () => {
    hideError(urlField);
    if (!c.url.value.trim()) urlField.setHint(URL_HINT);
  });

  const nodes = [
    field({ label: 'Artículo', control: c.name, name: 'name' }),
    field({ label: 'Categoría', control: c.category, name: 'category' }),
    sizeField,
    h('div', { class: 'gift-form-row' }, colorField, field({ label: 'Marca', control: c.brand, name: 'brand', optional: true })),
    h('div', { class: 'gift-form-row' },
      field({ label: 'Tienda', control: c.store, name: 'store', optional: true }),
      field({ label: 'Precio aproximado (€)', control: c.price, name: 'price_cents', optional: true, hint: 'Orientativo: no hace falta que sea exacto.' })),
    urlField,
    priority,
    field({ label: 'Notas', control: c.notes, name: 'notes', optional: true }),
  ];

  function read(ctx) {
    let ok = true;
    const text = (key, max) => {
      const value = c[key].value.trim();
      if (value.length > max) { ctx.fieldError(key, tooLong(max)); ok = false; }
      return value;
    };
    const values = {
      name: c.name.value.trim(),
      category: validCategory(c.category.value),
      size: text('size', GIFT_LIMITS.size),
      color: text('color', GIFT_LIMITS.color),
      brand: text('brand', GIFT_LIMITS.brand),
      store: text('store', GIFT_LIMITS.store),
      price_cents: null,
      url: '',
      notes: text('notes', GIFT_LIMITS.notes),
      priority: validPriority(priority.getValue()),
    };
    if (!values.name) { ctx.fieldError('name', 'Escribe el nombre del artículo.'); ok = false; }
    else if (values.name.length > GIFT_LIMITS.name) { ctx.fieldError('name', tooLong(GIFT_LIMITS.name)); ok = false; }
    const priceText = c.price.value.trim();
    if (priceText) {
      const cents = parseAmount(priceText);
      if (cents === null) { ctx.fieldError('price_cents', 'Escribe un importe válido, por ejemplo 49,90.'); ok = false; }
      else values.price_cents = cents;
    }
    const link = normalizeGiftUrl(c.url.value);
    if (link.error) {
      ctx.fieldError('url', link.error);
      ok = false;
    } else {
      values.url = link.value;
      if (c.url.value !== link.value) c.url.value = link.value;
    }
    return ok ? values : null;
  }

  function current(key) {
    switch (key) {
      case 'category': return validCategory(c.category.value);
      case 'priority': return validPriority(priority.getValue());
      case 'price_cents': {
        const t = c.price.value.trim();
        if (!t) return null;
        const cents = parseAmount(t);
        return cents === null ? INVALID : cents;
      }
      case 'url': {
        const res = normalizeGiftUrl(c.url.value);
        return res.error ? INVALID : res.value;
      }
      default: return c[key].value.trim();
    }
  }

  function set(key, value) {
    if (key === 'price_cents') c.price.value = centsToInput(value);
    else if (key === 'category') c.category.value = validCategory(value);
    else if (key === 'priority') priority.setValue(validPriority(value));
    else c[key].value = value ?? '';
    if (key === 'url') urlField.setHint(URL_HINT);
  }

  return { nodes, controls: c, sync, read, current, set };
}

/** Añadir un regalo a la lista de `owner` ('a' o 'b'). */
export function openGiftCreate(app, owner) {
  if (!isPerson(owner)) return;
  const names = app.names();
  const own = app.me() === owner;
  const f = giftForm(app, owner, { category: 'other', priority: 'medium' });
  formSheet(app, {
    title: own ? 'Añadir a mi lista' : `Añadir a la lista de ${names[owner]}`,
    intro: own
      ? `Algo que te gustaría que te regalara ${names[partnerOf(owner)]}.`
      : `Algo que a ${names[owner]} le gustaría que le regalaran.`,
    submitLabel: 'Añadir',
    successMessage: own ? 'Añadido a tu lista' : `Añadido a la lista de ${names[owner]}`,
    initialFocus: f.controls.name,
    build(form) {
      form.append(...f.nodes);
      f.sync();
    },
    async onSubmit(ctx) {
      const values = f.read(ctx);
      if (!values) return false;
      await app.mutate('create_gift', { owner, ...values }, ctx.opId);
      return true;
    },
  });
}

/** Editar un regalo: solo se envían los campos cambiados, con su valor de partida (CAS). */
export function openGiftEdit(app, giftId) {
  const gift = app.gift(giftId);
  if (!gift) return;
  let base = editableValues(gift);
  const f = giftForm(app, gift.owner, gift);
  formSheet(app, {
    title: 'Editar regalo',
    initialFocus: f.controls.name,
    build(form, ctx) {
      form.append(...f.nodes);
      f.sync();
      let gone = false;
      ctx.watch(() => {
        const fresh = app.gift(giftId);
        if (!fresh) {
          if (!gone) {
            gone = true;
            ctx.setAlert('Este regalo se ha eliminado en otro dispositivo, así que ya no se puede guardar.');
            ctx.setBlocked(true);
          }
          return;
        }
        // Lo que no se ha tocado aquí se pone al día con lo cambiado en otro dispositivo.
        for (const key of GIFT_EDIT_KEYS) {
          const was = normalizedGiftValue(key, base[key]);
          if (f.current(key) === was && normalizedGiftValue(key, fresh[key]) !== was) {
            f.set(key, fresh[key]);
            base[key] = fresh[key] === undefined ? null : fresh[key];
          }
        }
        f.sync();
      });
    },
    async onSubmit(ctx) {
      const values = f.read(ctx);
      if (!values) return false;
      const { changes, base: sentBase } = giftChanges(base, values);
      if (!hasChanges(changes)) return true;
      await app.mutate('update_gift', { id: giftId, changes, base: sentBase }, ctx.opId);
      return true;
    },
    onConflict(err) {
      // Se recargan los campos en conflicto y los que no se han tocado (con lo que cambió en
      // el otro dispositivo); lo cambiado aquí sin conflicto se conserva con su base anterior,
      // para que el servidor lo vuelva a comprobar. Así, volver a guardar no deshace en
      // silencio lo que cambió la otra persona.
      const fresh = app.gift(giftId) || (err && err.current);
      if (!fresh) return;
      const freshRaw = editableValues(fresh);
      const normalized = (values) => Object.fromEntries(GIFT_EDIT_KEYS.map((key) => [key, normalizedGiftValue(key, values[key])]));
      const merged = mergeAfterConflict({
        keys: GIFT_EDIT_KEYS,
        current: Object.fromEntries(GIFT_EDIT_KEYS.map((key) => [key, f.current(key)])),
        base: normalized(base), raw: base, fresh: normalized(freshRaw), freshRaw,
        conflicts: conflictFieldNames(err),
      });
      for (const key of merged.reload) f.set(key, freshRaw[key]);
      base = merged.raw;
      f.sync();
    },
  });
}

/** Eliminar un regalo (con confirmación). */
export function openGiftDelete(app, giftId) {
  const gift = app.gift(giftId);
  if (!gift) return;
  const names = app.names();
  const own = app.me() === gift.owner;
  confirmSheet(app, {
    title: 'Eliminar regalo',
    message: `Se eliminará «${gift.name}» de ${own ? 'tu lista' : `la lista de ${names[gift.owner]}`}. Esta acción no se puede deshacer.`,
    confirmLabel: 'Eliminar',
    danger: true,
    successMessage: 'Regalo eliminado',
    build(form, ctx) {
      ctx.watch(() => {
        if (app.gift(giftId)) return;
        ctx.setAlert('Este regalo ya se ha eliminado en otro dispositivo.', { tone: 'info' });
        ctx.setBlocked(true);
      });
    },
    async onConfirm(ctx) {
      await app.mutate('delete_gift', { id: giftId }, ctx.opId);
      return true;
    },
    onError(err, ctx) {
      // Ya no existía (se borró en otro dispositivo): el resultado es el mismo.
      if (err.code !== 'not_found') return false;
      ctx.close();
      app.toast('Este regalo ya se había eliminado.');
      app.refresh().catch(() => {});
      return true;
    },
  });
}

// ---------- Acciones directas (sin formulario) ----------

/**
 * Ejecuta una acción sobre un regalo marcándolo como «ocupado» (su botón queda inactivo sin
 * perder el foco) para que un doble toque no la envíe dos veces.
 */
async function withBusy(app, giftId, task) {
  const key = `gift-busy-${giftId}`;
  if (app.memory.get(key)) return null;
  app.memory.set(key, true);
  app.render();
  try {
    return await task();
  } finally {
    app.memory.delete(key);
    app.render();
  }
}

/** Errores propios de estas acciones; el resto los trata app.run (red, enlace, not_found…). */
function giftActionError(app, err) {
  if (err.code === 'conflict' && err.details && err.details.reason === 'received') {
    app.toast(err.message, { type: 'error' });
    app.refresh().catch(() => {});
    return true;
  }
  if (err.code === 'validation' && err.fields) {
    const message = Object.values(err.fields)[0];
    app.toast(String(message || err.message), { type: 'error' });
    return true;
  }
  return false;
}

/** Si el elemento con el foco ha desaparecido al repintar, lo recibe el filtro de la lista. */
function keepFocusNearList() {
  if (document.activeElement && document.activeElement !== document.body) return;
  const target = document.querySelector('[data-fk="gift-filter-wanted"], [data-fk="gift-filter-received"]');
  if (target) target.focus({ preventScroll: true });
}

/** «Ya me lo han regalado» (received = true) o «Volver a pendientes» (false). */
export async function setGiftReceived(app, giftId, received) {
  const gift = app.gift(giftId);
  if (!gift) return null;
  const name = truncate(gift.name, 48);
  const result = await withBusy(app, giftId,
    () => app.run('set_gift_received', { id: giftId, received: !!received }, { success: null, onError: (err) => giftActionError(app, err) }));
  if (!result) return null;
  keepFocusNearList();
  if (received) {
    app.toast(`«${name}» ya está en «Recibidos».`, { action: { label: 'Deshacer', onClick: () => setGiftReceived(app, giftId, false) } });
  } else {
    app.toast(`«${name}» vuelve a estar en «Pendientes».`);
  }
  return result;
}

/** «Lo regalo yo»: reserva el regalo a nombre de quien usa este dispositivo. */
export function reserveGift(app, giftId) {
  const gift = app.gift(giftId);
  const me = app.me();
  if (!gift || !isPerson(me) || me === gift.owner) return null;
  const names = app.names();
  return withBusy(app, giftId, () => app.run('reserve_gift', { id: giftId, by: me }, {
    // Solo se promete lo que hace la interfaz: la reserva no aparece en su lista.
    success: `Reservado: lo regalas tú. ${names[gift.owner]} no lo verá en su lista.`,
    onError: (err) => giftActionError(app, err),
  }));
}

/** «Quitar reserva». */
export function unreserveGift(app, giftId) {
  if (!app.gift(giftId)) return null;
  return withBusy(app, giftId, () => app.run('unreserve_gift', { id: giftId }, {
    success: 'Reserva quitada',
    onError: (err) => giftActionError(app, err),
  }));
}

// ---------- Tallas y gustos ----------

/** Editar las tallas y gustos de `person`: compare-and-set por campo y por talla («sizes.shoes»). */
export function openProfileEdit(app, person) {
  if (!isPerson(person)) return;
  const names = app.names();
  const own = app.me() === person;
  const profileOf = (fallback = null) => normalizeProfile(((app.state && app.state.gift_profiles) || {})[person] || fallback, person);
  let base = profileOf();

  const sizes = {};
  for (const key of SIZE_KEYS) {
    sizes[key] = textInput({ maxlength: PROFILE_LIMITS.size, value: base.sizes[key], placeholder: SIZE_PLACEHOLDERS[key] });
  }
  const texts = {
    favorite_colors: textInput({ maxlength: PROFILE_LIMITS.favorite_colors, value: base.favorite_colors, placeholder: 'Por ejemplo, verde oliva y tonos tierra' }),
    favorite_brands: textInput({ maxlength: PROFILE_LIMITS.favorite_brands, value: base.favorite_brands, placeholder: 'Marcas o tiendas con las que se acierta' }),
    likes: textArea({ maxlength: PROFILE_LIMITS.likes, rows: 3, value: base.likes, placeholder: own ? 'Aficiones, cosas que te hacen ilusión…' : 'Aficiones, cosas que le hacen ilusión…' }),
    dislikes: textArea({ maxlength: PROFILE_LIMITS.dislikes, rows: 3, value: base.dislikes, placeholder: 'Para no repetir ni fallar.' }),
  };
  const labels = {
    favorite_colors: 'Colores favoritos',
    favorite_brands: 'Marcas favoritas',
    likes: own ? 'Me encanta' : 'Le encanta',
    dislikes: own ? 'No me gusta o ya lo tengo' : 'No le gusta o ya lo tiene',
  };
  const inputFor = (name) => (name.startsWith('sizes.') ? sizes[name.slice(6)] : texts[name]) || null;
  const baseValue = (profile, name) => (name.startsWith('sizes.') ? profile.sizes[name.slice(6)] : profile[name]);
  const allNames = [...SIZE_KEYS.map((k) => `sizes.${k}`), ...PROFILE_TEXT_KEYS];

  formSheet(app, {
    title: own ? 'Mis tallas y gustos' : `Tallas y gustos de ${names[person]}`,
    intro: own
      ? `Rellena solo lo que quieras: así ${names[partnerOf(person)]} acertará con la talla y con lo que te gusta.`
      : 'Rellena solo lo que quieras.',
    build(form, ctx) {
      form.append(
        h('fieldset', { class: 'gift-fieldset' },
          h('legend', { class: 'gift-legend' }, 'Tallas'),
          h('div', { class: 'gift-size-grid' },
            SIZE_KEYS.map((key) => field({ label: SIZE_LABELS[key], control: sizes[key], name: `sizes.${key}` })))),
        h('fieldset', { class: 'gift-fieldset' },
          h('legend', { class: 'gift-legend' }, 'Gustos'),
          PROFILE_TEXT_KEYS.map((key) => field({ label: labels[key], control: texts[key], name: key }))));
      // Lo que no se ha tocado aquí se pone al día con lo cambiado en otro dispositivo.
      ctx.watch(() => {
        const fresh = profileOf();
        for (const name of allNames) {
          const input = inputFor(name);
          const was = String(baseValue(base, name) ?? '').trim();
          const now = String(baseValue(fresh, name) ?? '');
          if (input.value.trim() === was && now.trim() !== was) {
            input.value = now;
            if (name.startsWith('sizes.')) base.sizes[name.slice(6)] = now; else base[name] = now;
          }
        }
      });
    },
    async onSubmit(ctx) {
      let ok = true;
      const values = { sizes: {} };
      for (const key of SIZE_KEYS) {
        const value = sizes[key].value.trim();
        if (value.length > PROFILE_LIMITS.size) { ctx.fieldError(`sizes.${key}`, tooLong(PROFILE_LIMITS.size)); ok = false; }
        values.sizes[key] = value;
      }
      for (const key of PROFILE_TEXT_KEYS) {
        const value = texts[key].value.trim();
        if (value.length > PROFILE_LIMITS[key]) { ctx.fieldError(key, tooLong(PROFILE_LIMITS[key])); ok = false; }
        values[key] = value;
      }
      if (!ok) return false;
      const { changes, base: sentBase } = profileChanges(base, values);
      if (!hasChanges(changes)) return true;
      await app.mutate('set_gift_profile', { person, changes, base: sentBase }, ctx.opId);
      return true;
    },
    onConflict(err) {
      // Como al editar un regalo: se recargan los campos en conflicto y los no tocados; lo
      // cambiado aquí sin conflicto conserva su base anterior, para que el servidor lo
      // vuelva a comprobar al guardar.
      const fresh = profileOf(err && err.current);
      const valuesOf = (profile, trim) => Object.fromEntries(allNames.map((name) => {
        const value = String(baseValue(profile, name) ?? '');
        return [name, trim ? value.trim() : value];
      }));
      const merged = mergeAfterConflict({
        keys: allNames,
        current: Object.fromEntries(allNames.map((name) => [name, inputFor(name).value.trim()])),
        base: valuesOf(base, true), raw: valuesOf(base, false),
        fresh: valuesOf(fresh, true), freshRaw: valuesOf(fresh, false),
        conflicts: conflictFieldNames(err),
      });
      for (const name of merged.reload) inputFor(name).value = merged.raw[name];
      const next = { ...base, sizes: { ...base.sizes } };
      for (const name of allNames) {
        if (name.startsWith('sizes.')) next.sizes[name.slice(6)] = merged.raw[name];
        else next[name] = merged.raw[name];
      }
      base = next;
    },
  });
}
