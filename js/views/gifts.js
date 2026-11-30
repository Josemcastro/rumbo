// Vista «Regalos»: la lista de deseos de cada uno (lo que le gustaría que le regalara la otra
// persona) con sus tallas y gustos. Ruta { name: 'gifts' } o { name: 'gifts', person: 'a'|'b' }
// (app.route); sin persona se abre la lista de la pareja si este dispositivo sabe quién lo usa.
//
// Sorpresa: quien mira su propia lista nunca ve las reservas («Lo regalo yo») que le hace la
// otra persona. La vista trabaja con copias sin reserva (forViewer, js/gifts-utils.js) y no
// pinta insignias, filtros ni recuentos de reservas. Si el dispositivo no sabe quién lo usa
// (js/me.js), tampoco se ven, y se ofrece indicarlo para poder reservar. Antes de enseñar
// reservas por primera vez con una identidad (o tras cambiarla aquí, en Ajustes o en otra
// pestaña) se pide confirmarla: un toque equivocado no destapa lo que te han reservado.
// Este dispositivo recuerda, por espacio, esa confirmación y las reservas propias que ha visto,
// para avisar si la otra persona quita o recibe algo reservado (memoria de js/gifts-utils.js).
// Estado pasajero de la vista en app.memory: 'gifts-filter' ('wanted' | 'received') y
// 'gift-busy-<id>' mientras se envía una acción sobre un regalo.

import { h, icon, button, menuButton, nextId, notice, openSheet } from '../ui.js';
import { formatCents, formatDateShort, todayISO, parseTimestamp, plural } from '../format.js';
import { whoAmIPicker, setMe } from '../me.js';
import {
  CATEGORY_LABELS, CATEGORY_ICONS, GIFT_PRIORITY_LABELS, GIFT_FILTERS, GIFT_FILTER_LABELS, SIZE_KEYS, SIZE_LABELS, SIZE_SHORT_LABELS,
  GENERIC_SIZE_SPEC, validCategory, validPriority, validFilter, sizeSpec, sizeChipText, isValidGiftUrl, urlDomain,
  partnerOf, defaultPerson, viewerRole, listLabel, listShortLabel, reservationInfo, forViewer, statusOf, countByStatus, sortGifts,
  normalizeProfile, profileHasData, emptyGiftMemory, normalizeGiftMemory, needsRevealGate, confirmIdentity, trackReservations,
  changeNoticeVisible, acknowledgeChange, dismissNotice,
} from '../gifts-utils.js';
import {
  openGiftCreate, openGiftEdit, openGiftDelete, setGiftReceived, reserveGift, unreserveGift, openProfileEdit,
} from '../forms/gifts.js';

// ---------- Iconos propios de la sección (mismo estilo que js/icons.js) ----------

const SVG_NS = 'http://www.w3.org/2000/svg';
const CUSTOM_ICONS = {
  ring: [{ c: [12, 15, 5.5] }, 'M9.5 4.5h5l1.5 2.2L12 9.5 8 6.7z'],
  lipstick: ['M8.5 13h7v7.5h-7z', 'M10 13V8.6l4-2.6V13'],
  book: ['M12 6.5C10.6 5.3 8.4 4.8 4.5 5v13c3.9-.2 6.1.3 7.5 1.5 1.4-1.2 3.6-1.7 7.5-1.5V5c-3.9-.2-6.1.3-7.5 1.5z', 'M12 6.5v13'],
  puzzle: ['M10 4.5a2 2 0 0 1 4 0V6h3.5a1 1 0 0 1 1 1v3.5H17a2 2 0 0 0 0 4h1.5V18a1 1 0 0 1-1 1H14v-1.5a2 2 0 0 0-4 0V19H6.5a1 1 0 0 1-1-1v-3.5H7a2 2 0 0 0 0-4H5.5V7a1 1 0 0 1 1-1H10z'],
};

/** Icono decorativo: los de js/icons.js o uno de los propios de Regalos. */
function giftIcon(name) {
  const shapes = CUSTOM_ICONS[name];
  if (!shapes) return icon(name);
  const svg = icon(''); // <svg> vacío con los mismos atributos que el resto de iconos
  for (const shape of shapes) {
    if (typeof shape === 'string') {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', shape);
      svg.append(path);
    } else {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', String(shape.c[0]));
      circle.setAttribute('cy', String(shape.c[1]));
      circle.setAttribute('r', String(shape.c[2]));
      svg.append(circle);
    }
  }
  return svg;
}

// ---------- Lo que recuerda este dispositivo ----------
// Por espacio: en localStorage («rumbo.gifts:…»); en las demostraciones (que no se recuerdan)
// o si el navegador no deja guardar, solo en memoria durante esta visita.

const volatileMemory = new Map();

function isDemoSpace(space) {
  const v = space ? space.is_demo : false;
  return v === true || v === 1 || v === 't' || v === 'true';
}

/** Clave del espacio abierto: su id y su fecha de alta (dos bases de pruebas pueden repetir id). */
function memoryKey(app) {
  const space = app.state && app.state.space;
  if (!space || space.id === null || space.id === undefined || space.id === '') return null;
  return `rumbo.gifts:${app.backendKind}:${space.id}:${space.created_at || ''}`;
}

function loadMemory(app) {
  const key = memoryKey(app);
  if (!key) return emptyGiftMemory();
  if (volatileMemory.has(key) || isDemoSpace(app.state.space)) return normalizeGiftMemory(volatileMemory.get(key));
  try {
    return normalizeGiftMemory(JSON.parse(localStorage.getItem(key) || 'null'));
  } catch {
    return emptyGiftMemory();
  }
}

function saveMemory(app, memory) {
  const key = memoryKey(app);
  if (!key) return;
  if (!isDemoSpace(app.state.space)) {
    try {
      localStorage.setItem(key, JSON.stringify(memory));
      volatileMemory.delete(key);
      return;
    } catch { /* sin almacenamiento: solo durante esta visita */ }
  }
  volatileMemory.set(key, memory);
}

/** Cambia la memoria (fn: memoria → memoria nueva), la guarda y repinta. */
function updateMemory(app, fn) {
  saveMemory(app, fn(loadMemory(app)));
  app.render();
}

/** Al pintar: pone al día las reservas propias que recuerda el dispositivo (y sus avisos). */
function syncMemory(app, gifts, me) {
  const stored = loadMemory(app);
  const next = trackReservations(stored, gifts, me);
  if (JSON.stringify(next) !== JSON.stringify(stored)) saveMemory(app, next);
  return next;
}

/** Tras repintar, da el foco al primero de estos elementos (por data-fk) que exista. */
function focusFirst(...keys) {
  for (const key of keys) {
    const el = key ? document.querySelector(`[data-fk="${CSS.escape(key)}"]`) : null;
    if (el) {
      el.focus({ preventScroll: true });
      return;
    }
  }
}

// ---------- Vista ----------

/** Lista que se está viendo: la de la ruta o, sin ella, la que toca por defecto. */
function currentOwner(app) {
  return defaultPerson(app.route.person, app.me());
}

export function documentTitle(app) {
  return `${listLabel(currentOwner(app), app.me(), app.names())} · Regalos`;
}

export function renderGiftsView(app) {
  const names = app.names();
  const me = app.me();
  const owner = currentOwner(app);
  const role = viewerRole(owner, me);
  const all = (app.state.gifts || []).filter(Boolean);
  const memory = syncMemory(app, all, me);
  const listGifts = all.filter((g) => g.owner === owner);
  const gated = needsRevealGate(role, me, memory, listGifts.length);
  const ctx = {
    app,
    names,
    me,
    // Quien puede ver reservas en esta lista; nadie mientras no se confirme la identidad.
    viewer: gated ? null : me,
    owner,
    role,
    gated,
    memory,
    ownerName: names[owner],
    partnerName: names[partnerOf(owner)],
    profile: normalizeProfile((app.state.gift_profiles || {})[owner], owner),
  };
  // Copias sin reserva para quien no debe verla (el dueño, o un dispositivo sin identidad o sin confirmarla).
  const gifts = listGifts.map((g) => forViewer(g, ctx.viewer));

  return h('div', { class: 'view gifts-view' },
    h('header', { class: 'view-head view-head-center' }, h('h1', { class: 'view-title' }, 'Regalos')),
    listSwitch(ctx),
    topNotes(ctx, gifts),
    profileCard(ctx),
    wishSection(ctx, gifts));
}

/** Bajo el selector de listas: quién usa el dispositivo, qué se ve de las reservas y avisos. */
function topNotes(ctx, gifts) {
  if (ctx.role === 'unknown') return whoAmICard(ctx);
  if (ctx.gated) return revealGate(ctx);
  return [
    h('div', { class: 'gift-who' }, identityLine(ctx), privacyNote(ctx, gifts)),
    ctx.role === 'giver' ? reservationNotices(ctx) : null,
  ];
}

/**
 * «Mi lista» / «Lucía»: dos enlaces con aspecto de control segmentado. Solo el nombre, para
 * que quepa a 320 px; el lector de pantalla oye «Lista de Lucía».
 */
function listSwitch({ app, owner, me, names }) {
  return h('nav', { class: 'gift-seg gift-lists', 'aria-label': 'Listas de regalos' },
    ['a', 'b'].map((person) => {
      const current = person === owner;
      const mine = me === person;
      return h('a', {
        class: ['gift-seg-item', current && 'is-current'],
        href: app.href({ name: 'gifts', person }),
        'aria-current': current ? 'page' : null,
        title: listLabel(person, me, names),
        dataset: { fk: `gift-list-${person}` },
      }, h('span', { class: 'gift-seg-text' },
        mine ? null : h('span', { class: 'visually-hidden' }, 'Lista de '),
        listShortLabel(person, me, names)));
    }));
}

/** «Estás como Daniel · Cambiar»: la identidad activa, junto al selector de listas. */
function identityLine({ app, me, names }) {
  return h('p', { class: 'gift-identity' },
    h('span', null, 'Estás como ', h('strong', null, names[me])),
    h('span', { 'aria-hidden': 'true' }, '·'),
    h('button', {
      type: 'button', class: 'gift-identity-change', dataset: { fk: 'gift-me-change' },
      'aria-label': 'Cambiar quién usa este dispositivo', onClick: () => openIdentitySheet(app),
    }, 'Cambiar'));
}

/** «Cambiar»: el selector de Ajustes › Este dispositivo, en una hoja. */
function openIdentitySheet(app) {
  const picker = whoAmIPicker(app, { showLegend: false, onChange: () => app.render() });
  openSheet({
    title: '¿Quién usa este dispositivo?',
    content: h('div', { class: 'gift-me-sheet' },
      h('p', { class: 'sheet-intro' }, 'Se guarda solo en este dispositivo. Si lo cambias, te pediremos que lo confirmes antes de enseñarte tus reservas.'),
      picker),
    initialFocus: picker.querySelector('input:checked') || picker.querySelector('input'),
  });
}

/** Línea breve que explica qué se ve (y qué no) de las reservas en esta lista. */
function privacyNote({ viewer, role, ownerName, partnerName }, gifts) {
  if (role === 'owner') {
    return h('p', { class: 'gift-privacy' }, icon('eyeOff'),
      h('span', null, `Lo que ${partnerName} reserve de tu lista no aparece aquí, para que siga siendo sorpresa.`));
  }
  const reserved = gifts.filter((g) => reservationInfo(g, viewer).canUnreserve).length;
  return h('p', { class: 'gift-privacy' }, icon('lock'),
    h('span', null, `${ownerName} no ve en su lista lo que reservas: marca «Lo regalo yo» en lo que vayas a regalarle.`,
      reserved ? h('strong', null, ` Llevas ${plural(reserved, 'regalo reservado', 'regalos reservados')}.`) : null));
}

/** Sin identidad en este dispositivo: se ocultan las reservas y se ofrece indicarla. */
function whoAmICard({ app, owner }) {
  const titleId = nextId('gift-whoami');
  return h('section', { class: 'card gift-whoami', 'aria-labelledby': titleId },
    h('div', { class: 'gift-whoami-head' },
      h('span', { class: 'gift-whoami-icon', 'aria-hidden': 'true' }, icon('lock')),
      h('div', { class: 'gift-whoami-text' },
        h('h2', { class: 'gift-whoami-title', id: titleId }, '¿Quién usa este dispositivo?'),
        h('p', null, 'Indícalo para poder reservar regalos con «Lo regalo yo». Lo que reserves no aparecerá en la lista de la otra persona, y lo que te reserven a ti tampoco aparecerá en la tuya.'))),
    whoAmIPicker(app, {
      compact: true,
      includeUnset: false,
      legend: 'Elige quién eres',
      onChange: (value) => {
        if (!value) return;
        app.toast(`Listo: este dispositivo es de ${app.names()[value]}. Puedes cambiarlo en Ajustes.`);
        // Se queda en la lista que se estaba viendo (sin persona en la ruta, cambiaría a la otra).
        // Si así se mira la lista de la otra persona, antes de enseñar reservas se pide confirmar.
        if (app.route.person !== owner) app.navigate({ name: 'gifts', person: owner }, { replace: true });
        else app.render();
        focusFirst('gift-gate-title', `gift-list-${owner}`);
      },
    }));
}

/**
 * Antes de enseñar reservas con una identidad aún sin confirmar en este dispositivo: si quien
 * mira es en realidad el dueño de la lista (eligió mal), aquí aún no ha visto nada.
 */
function revealGate({ app, me, owner, names }) {
  const titleId = nextId('gift-gate');
  const meName = names[me];
  const ownerName = names[owner];
  return h('section', { class: 'card gift-whoami gift-gate', 'aria-labelledby': titleId },
    h('div', { class: 'gift-whoami-head' },
      h('span', { class: 'gift-whoami-icon', 'aria-hidden': 'true' }, icon('eyeOff')),
      h('div', { class: 'gift-whoami-text' },
        h('h2', { class: 'gift-whoami-title', id: titleId, tabindex: '-1', dataset: { fk: 'gift-gate-title' } }, `¿Eres ${meName}?`),
        h('p', null, `Vas a ver lo que has reservado para ${ownerName}. Si eres ${ownerName}, no sigas: se acabaría la sorpresa.`))),
    h('div', { class: 'gift-gate-actions' },
      button(`Soy ${meName}, continuar`, () => {
        // Si entretanto se cambió la identidad (otra pestaña), no se confirma a otra persona.
        if (app.me() === me) updateMemory(app, (memory) => confirmIdentity(memory, me));
        else app.render();
        focusFirst(`gift-list-${owner}`);
      }, { variant: 'primary', dataset: { fk: 'gift-gate-continue' } }),
      button(`Soy ${ownerName}`, () => {
        setMe(owner);
        app.toast(`Listo: este dispositivo es de ${ownerName}. Puedes cambiarlo en Ajustes.`);
        app.render();
        focusFirst(`gift-list-${owner}`);
      }, { dataset: { fk: 'gift-gate-switch' } })));
}

/** Avisos para quien regala: la otra persona quitó o recibió algo que tenía reservado. */
function reservationNotices({ app, memory, ownerName, owner }) {
  if (!memory.notices.length) return null;
  const items = memory.notices.slice().reverse(); // el más reciente, primero
  return h('div', { class: 'gift-notices' }, items.map((n, i) => notice(n.kind === 'deleted' ? 'warning' : 'info',
    h('p', null, n.kind === 'deleted'
      ? `${ownerName} ha quitado «${n.name}» de su lista. Lo tenías reservado tú.`
      : `${ownerName} ha marcado «${n.name}» como recibido y lo tenías reservado tú: si aún no se lo has dado, ya no hace falta que lo compres.`),
    h('button', {
      type: 'button', class: 'btn btn-plain btn-small gift-notice-ok', dataset: { fk: `gift-notice-${n.id}` },
      onClick: () => {
        updateMemory(app, (m) => dismissNotice(m, n.id));
        const next = items[i + 1] || items[i - 1];
        focusFirst(next ? `gift-notice-${next.id}` : null, `gift-list-${owner}`);
      },
    }, 'Entendido', h('span', { class: 'visually-hidden' }, `: aviso sobre «${n.name}»`)))));
}

// ---------- Tallas y gustos ----------

const TASTES = [
  { key: 'favorite_colors', iconName: 'palette', own: 'Colores favoritos', other: 'Colores favoritos' },
  { key: 'favorite_brands', iconName: 'store', own: 'Marcas favoritas', other: 'Marcas favoritas' },
  { key: 'likes', iconName: 'heart', own: 'Me encanta', other: 'Le encanta' },
  { key: 'dislikes', iconName: 'close', own: 'No me gusta o ya lo tengo', other: 'No le gusta o ya lo tiene' },
];

function profileCard({ app, owner, role, profile, ownerName, partnerName }) {
  const own = role === 'owner';
  const canEdit = role !== 'giver';
  const hasData = profileHasData(profile);
  const titleId = nextId('gift-profile');
  const sizes = SIZE_KEYS.filter((k) => profile.sizes[k].trim());
  const tastes = TASTES.filter((t) => profile[t.key].trim());
  const open = () => openProfileEdit(app, owner);

  const body = [];
  if (hasData) {
    if (sizes.length) {
      body.push(h('ul', { class: 'gift-sizes', 'aria-label': 'Tallas' }, sizes.map((k) => h('li', { class: 'gift-size', title: SIZE_LABELS[k] },
        h('span', { class: 'gift-size-label' }, SIZE_SHORT_LABELS[k]),
        h('span', { class: 'visually-hidden' }, ': '),
        h('strong', null, profile.sizes[k].trim())))));
    }
    if (tastes.length) {
      body.push(h('dl', { class: 'gift-tastes' }, tastes.map((t) => h('div', { class: 'gift-taste' },
        h('dt', null, icon(t.iconName), h('span', null, own ? t.own : t.other)),
        h('dd', null, profile[t.key].trim())))));
    }
  } else {
    body.push(h('p', { class: 'gift-profile-empty' }, own
      ? `Añade tus tallas y lo que te gusta: así ${partnerName} acertará siempre.`
      : role === 'giver'
        ? `${ownerName} aún no ha indicado sus tallas ni sus gustos.`
        : `Aún no hay tallas ni gustos de ${ownerName}.`));
    if (canEdit) {
      body.push(button('Añadir tallas y gustos', open, { variant: 'secondary', small: true, iconName: 'plus', extraClass: 'gift-profile-add', dataset: { fk: 'gift-profile-edit' } }));
    }
  }

  const edit = canEdit && hasData
    ? h('button', {
      type: 'button', class: 'btn btn-plain btn-small gift-profile-edit', onClick: open, dataset: { fk: 'gift-profile-edit' },
      'aria-label': own ? 'Editar mis tallas y gustos' : `Editar las tallas y gustos de ${ownerName}`,
    }, icon('pencil'), h('span', null, 'Editar'))
    : null;

  return h('section', { class: ['card', 'gift-profile', !hasData && 'is-empty'], 'aria-labelledby': titleId },
    h('div', { class: 'gift-profile-head' },
      h('h2', { class: 'gift-profile-title', id: titleId }, icon('ruler'), h('span', null, 'Tallas y gustos')),
      edit),
    body);
}

// ---------- Lista de deseos ----------

function wishSection(ctx, gifts) {
  const { app, role } = ctx;
  const filter = validFilter(app.memory.get('gifts-filter'));
  const counts = countByStatus(gifts);
  const visible = sortGifts(gifts.filter((g) => statusOf(g) === filter), filter);
  const headingId = nextId('gift-list-title');

  let empty = null;
  if (!gifts.length) empty = emptyList(ctx);
  else if (!visible.length) empty = emptyFilter(ctx, filter);

  const items = visible.map((g) => h('li', { class: 'gift-item' }, giftCard(ctx, g)));
  if (role !== 'giver' && filter === 'wanted') items.push(h('li', { class: 'gift-item' }, addTile(ctx)));

  return h('section', { class: 'section gift-list', 'aria-labelledby': headingId },
    h('h2', { class: 'section-title', id: headingId }, 'Lista de deseos'),
    gifts.length ? filterControl(app, filter, counts) : null,
    empty,
    items.length ? h('ul', { class: 'gift-grid' }, items) : null);
}

/** «Pendientes» / «Recibidos» (radios nativos: flechas del teclado y lector de pantalla). */
function filterControl(app, filter, counts) {
  const group = nextId('gift-filter');
  return h('fieldset', { class: 'gift-seg gift-filter' },
    h('legend', { class: 'visually-hidden' }, 'Mostrar'),
    GIFT_FILTERS.map((value) => {
      const id = nextId('gift-filter-opt');
      const input = h('input', {
        type: 'radio', name: group, id, value, checked: value === filter, class: 'visually-hidden',
        dataset: { fk: `gift-filter-${value}` },
      });
      input.addEventListener('change', () => {
        if (!input.checked) return;
        app.memory.set('gifts-filter', value);
        app.render();
      });
      return h('div', { class: 'gift-seg-option' }, input,
        h('label', { for: id, class: 'gift-seg-item' },
          h('span', { class: 'gift-seg-text' }, GIFT_FILTER_LABELS[value]),
          h('span', { class: 'gift-seg-count' }, String(counts[value]))));
    }));
}

function emptyNote(title, text) {
  return h('div', { class: 'empty empty-center gift-empty' },
    giftIcon('gift'),
    h('p', { class: 'empty-title' }, title),
    h('p', { class: 'empty-text' }, text));
}

function emptyList({ role, ownerName, partnerName }) {
  if (role === 'owner') {
    return emptyNote('Tu lista está vacía',
      `Apunta lo que te gustaría que te regalara ${partnerName}: el artículo, la talla, el color y el enlace de la tienda. Así acertará siempre.`);
  }
  if (role === 'giver') {
    return emptyNote(`${ownerName} aún no ha añadido nada`,
      'Cuando añada algo a su lista, lo verás aquí. Mientras, echa un vistazo a sus tallas y gustos.');
  }
  return emptyNote(`La lista de ${ownerName} está vacía`,
    `Aquí se apunta lo que a ${ownerName} le gustaría que le regalaran: el artículo, la talla, el color y el enlace de la tienda.`);
}

function emptyFilter({ role, ownerName }, filter) {
  if (filter === 'received') {
    return h('div', { class: 'empty empty-center' },
      h('p', { class: 'empty-title' }, 'Aún no hay nada recibido'),
      h('p', { class: 'empty-text' }, role === 'owner'
        ? 'Cuando te regalen algo de tu lista, márcalo con «Ya me lo han regalado» y aparecerá aquí.'
        : `Cuando ${ownerName} reciba algo de su lista, aparecerá aquí.`));
  }
  return h('div', { class: 'empty empty-center' },
    h('p', { class: 'empty-title' }, 'No queda nada pendiente'),
    h('p', { class: 'empty-text' }, role === 'owner'
      ? 'Ya te han regalado todo lo de tu lista. ¡Añade más ideas!'
      : `Ya le han regalado a ${ownerName} todo lo de su lista.`));
}

function addTile({ app, owner, role, ownerName }) {
  return h('button', {
    type: 'button', class: 'gift-add', dataset: { fk: 'gift-add' }, onClick: () => openGiftCreate(app, owner),
  }, icon('plus'), h('span', null, role === 'owner' ? 'Añadir a mi lista' : `Añadir a la lista de ${ownerName}`));
}

// ---------- Tarjeta de un regalo ----------

const trimmed = (value) => String(value ?? '').trim();

/** Botón inactivo mientras se envía su acción, sin `disabled` para que no pierda el foco. */
function markBusy(btn, busy) {
  if (busy) {
    btn.classList.add('is-busy');
    btn.setAttribute('aria-disabled', 'true');
    btn.setAttribute('aria-busy', 'true');
  }
  return btn;
}

function chip(iconName, label, ...content) {
  return h('li', { class: 'gift-chip' }, icon(iconName),
    label ? h('span', { class: 'visually-hidden' }, `${label}: `) : null,
    h('span', { class: 'gift-chip-text' }, content));
}

function priorityBadge(priority) {
  return h('span', { class: ['badge', 'gift-priority', `is-${priority}`] },
    icon(priority === 'high' ? 'heartFilled' : 'heart'),
    h('span', { class: 'visually-hidden' }, 'Prioridad: '),
    h('span', null, GIFT_PRIORITY_LABELS[priority]));
}

function receivedBadge(gift) {
  const date = parseTimestamp(gift.received_at);
  const when = date ? formatDateShort(todayISO(date)) : '';
  return h('span', { class: 'badge gift-received' }, icon('checkCircle'), h('span', null, when ? `Recibido el ${when}` : 'Recibido'));
}

/** «Ver artículo · zara.com»: se abre en otra pestaña sin decir de dónde se viene. */
function articleLink(gift) {
  if (!isValidGiftUrl(gift.url)) return null;
  const domain = urlDomain(gift.url);
  return h('a', {
    class: 'gift-link', href: gift.url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer',
    'aria-label': `Ver «${gift.name}» en ${domain} (se abre en otra pestaña)`,
    dataset: { fk: `gift-link-${gift.id}` },
  }, icon('externalLink'), h('span', { class: 'gift-link-label' }, 'Ver artículo'), h('span', { class: 'gift-link-domain' }, domain));
}

function giftMenu({ app, role }, gift, received, busy) {
  return menuButton({
    label: `Opciones de «${gift.name}»`,
    iconName: 'more',
    iconOnly: true,
    buttonClass: 'icon-btn gift-menu-btn',
    dataset: { fk: `gift-menu-${gift.id}` },
    items: [
      { label: 'Editar', icon: 'pencil', onSelect: () => openGiftEdit(app, gift.id) },
      received
        ? { label: 'Volver a pendientes', icon: 'undo', disabled: busy, onSelect: () => setGiftReceived(app, gift.id, false) }
        : { label: role === 'owner' ? 'Ya me lo han regalado' : 'Marcar como recibido', icon: 'checkCircle', disabled: busy, onSelect: () => setGiftReceived(app, gift.id, true) },
      { label: 'Eliminar', icon: 'trash', danger: true, onSelect: () => openGiftDelete(app, gift.id) },
    ],
  });
}

/** «Lucía lo ha actualizado después de tu reserva» con «Entendido» (deja de salir en esta versión). */
function changedNotice({ app, me, ownerName }, gift) {
  return h('div', { class: 'gift-changed' }, icon('info'),
    h('div', { class: 'gift-changed-text' },
      h('p', null, `${ownerName} lo ha actualizado después de tu reserva: revisa los detalles.`),
      h('button', {
        type: 'button', class: 'btn btn-plain btn-small gift-changed-ok', dataset: { fk: `gift-changed-${gift.id}` },
        onClick: () => {
          updateMemory(app, (memory) => acknowledgeChange(memory, app.gift(gift.id) || gift, me));
          focusFirst(`gift-reserve-${gift.id}`);
        },
      }, 'Entendido', h('span', { class: 'visually-hidden' }, `: cambios en «${gift.name}»`))));
}

/** «Lo regalo yo» / «Reservado por ti · Quitar reserva» (solo para quien regala). */
function reserveRow(ctx, gift, info, busy) {
  const { app, viewer, memory } = ctx;
  const fk = `gift-reserve-${gift.id}`;
  const context = h('span', { class: 'visually-hidden' }, `: ${gift.name}`);
  if (info.canReserve) {
    return h('div', { class: 'gift-reserve' },
      markBusy(h('button', { type: 'button', class: 'btn btn-primary btn-small gift-reserve-btn', dataset: { fk }, onClick: () => reserveGift(app, gift.id) },
        icon('gift'), h('span', null, 'Lo regalo yo'), context), busy));
  }
  if (info.canUnreserve) {
    return h('div', { class: 'gift-reserve is-mine' },
      changeNoticeVisible(gift, viewer, memory) ? changedNotice(ctx, gift) : null,
      h('div', { class: 'gift-reserve-row' },
        h('span', { class: 'gift-mine' }, icon('checkCircle'), h('span', null, 'Reservado por ti')),
        markBusy(h('button', { type: 'button', class: 'btn btn-plain btn-small gift-unreserve-btn', dataset: { fk }, onClick: () => unreserveGift(app, gift.id) },
          h('span', null, 'Quitar reserva'), context), busy)));
  }
  return null;
}

function giftCard(ctx, gift) {
  const { app, viewer, role } = ctx;
  const titleId = `gift-title-${gift.id}`;
  const category = validCategory(gift.category);
  const received = statusOf(gift) === 'received';
  const info = reservationInfo(gift, viewer);
  const busy = !!app.memory.get(`gift-busy-${gift.id}`);
  const meta = [CATEGORY_LABELS[category], trimmed(gift.brand), trimmed(gift.store)].filter(Boolean).join(' · ');

  const chips = [];
  const sizeText = sizeChipText(category, gift.size);
  if (sizeText) {
    const spec = sizeSpec(category) || GENERIC_SIZE_SPEC;
    chips.push(chip('ruler', /^talla\b/i.test(sizeText) ? null : spec.label, sizeText));
  }
  if (trimmed(gift.color)) chips.push(chip('palette', 'Color', trimmed(gift.color)));
  if (Number.isFinite(gift.price_cents) && gift.price_cents > 0) {
    chips.push(chip('tag', 'Precio aproximado', h('span', { 'aria-hidden': 'true' }, '≈ '), formatCents(gift.price_cents)));
  }
  const notes = trimmed(gift.notes);
  const link = articleLink(gift);
  const reserve = !received && info.visible ? reserveRow(ctx, gift, info, busy) : null;

  return h('article', { class: ['card', 'gift-card', received && 'is-received'], 'aria-labelledby': titleId },
    h('div', { class: 'gift-card-head' },
      h('span', { class: 'gift-cat', 'aria-hidden': 'true' }, giftIcon(CATEGORY_ICONS[category])),
      h('div', { class: 'gift-card-titles' },
        h('h3', { class: 'gift-card-title', id: titleId }, gift.name),
        h('p', { class: 'gift-card-meta' }, meta)),
      role !== 'giver' ? giftMenu(ctx, gift, received, busy) : null),
    h('div', { class: 'gift-card-tags' },
      received ? receivedBadge(gift) : priorityBadge(validPriority(gift.priority)),
      // No dice quién lo regaló: el dueño pudo recibirlo de otra persona.
      info.hadReserved ? h('span', { class: 'badge gift-had-reserved' }, icon('gift'), h('span', null, 'Lo tenías reservado tú')) : null),
    chips.length ? h('ul', { class: 'gift-chips' }, chips) : null,
    notes ? h('p', { class: 'gift-notes' }, notes) : null,
    link || reserve ? h('div', { class: 'gift-card-foot' }, link, reserve) : null);
}
