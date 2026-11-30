// Vista «Planes»: calendario compartido. Un mes en cuadrícula (lunes primero) con puntos de
// colores por categoría, la lista de planes del día elegido y los próximos planes. El mes
// visible va en la ruta (#…/planes/AAAA-MM) para que «Atrás» funcione; el día elegido se
// recuerda en app.memory. app.js carga este módulo con import() y llama a renderPlannerView(app).

import { h, icon, button, iconButton, nextId } from '../ui.js';
import { todayISO } from '../format.js';
import { WEEKDAY_INITIALS, WEEKDAY_NAMES, MONTH_NAMES } from '../labels.js';
import { isMonthKey } from '../router.js';
import {
  CATEGORY_LABELS, REPEAT_LABELS, MONTH_MIN, MONTH_MAX, DATE_MIN, DATE_MAX, parseISO, addDays, addMonths,
  addMonthsToDate, weekdayOf, monthKeyOf, clampMonth, monthGrid, selectedDayFor, expandEvents, occurrencesByDay,
  upcomingOccurrences, isOccurrenceInProgress, nowHHMM, capitalize, longDayLabel, relativeDayLabel, dayTimeLabel,
  dayOfSpanLabel, upcomingTimeLabel, planCountLabel, dayAriaLabel, whoLabel, shortWeekday, shortMonth, categoryOf,
} from '../planner-utils.js';
import { openPlanCreate, openPlanDetail } from '../forms/planner.js';

const MEMORY_DAY = 'planner-day'; // día elegido («AAAA-MM-DD»)
const MEMORY_FOCUS = 'planner-focus'; // { key, at }: control que recibe el foco en el siguiente repintado
const MEMORY_UPCOMING = 'planner-upcoming'; // cuántos próximos planes se muestran
const UPCOMING_DAYS = 60;
const UPCOMING_STEP = 10;
const MAX_DOTS = 3;

export function renderPlannerView(app) {
  const today = todayISO();
  const now = nowHHMM();
  const events = Array.isArray(app.state.events) ? app.state.events : [];
  const names = app.names();
  const month = clampMonth(isMonthKey(app.route.month) ? app.route.month : monthKeyOf(today));
  const selected = selectedDayFor(app.memory.get(MEMORY_DAY), month, today);
  const grid = monthGrid(month);
  const from = grid[0][0];
  const to = grid[grid.length - 1][6];
  const byDay = occurrencesByDay(expandEvents(events, from, to), from, to);
  const ctx = { app, today, now, names, month, selected };

  const newPlan = events.length
    ? h('div', { class: 'planner-actions' },
      button('Nuevo plan', () => createPlan(app, selected), { variant: 'primary', iconName: 'plus', extraClass: 'planner-new', dataset: { fk: 'plan-new' } }))
    : null;

  const view = h('div', { class: 'view planner-view' },
    h('header', { class: 'view-head view-head-center' }, h('h1', { class: 'view-title' }, 'Planes')),
    h('div', { class: 'planner-layout' },
      h('div', { class: 'planner-col planner-col-cal' }, calendarCard(ctx, grid, byDay), newPlan),
      h('div', { class: 'planner-col planner-col-list' },
        events.length
          ? [daySection(ctx, byDay.get(selected) || []), upcomingSection(ctx, events)]
          : firstUse(app, selected))));
  applyFocusRequest(app, view);
  return view;
}

// ---------- Calendario ----------

function calendarCard(ctx, grid, byDay) {
  const { app, month } = ctx;
  const titleId = nextId('planner-month');
  const [year, monthNumber] = month.split('-').map(Number);
  const prev = addMonths(month, -1);
  const next = addMonths(month, 1);

  const toolbar = h('div', { class: 'planner-toolbar' },
    h('h2', { class: 'planner-month', id: titleId },
      h('span', { class: 'planner-month-name' }, capitalize(MONTH_NAMES[monthNumber - 1])),
      h('span', { class: 'visually-hidden' }, ' de'),
      ' ',
      h('span', { class: 'planner-month-year' }, String(year))),
    h('div', { class: 'planner-nav' },
      button('Hoy', () => goToday(app, month), { small: true, extraClass: 'planner-today', dataset: { fk: 'cal-today' } }),
      iconButton('chevronLeft', `Mes anterior (${monthName(prev)})`, () => goMonth(app, prev), { disabled: month <= MONTH_MIN, dataset: { fk: 'cal-prev' } }),
      iconButton('chevronRight', `Mes siguiente (${monthName(next)})`, () => goMonth(app, next), { disabled: month >= MONTH_MAX, dataset: { fk: 'cal-next' } })));

  const head = h('thead', null, h('tr', null, WEEKDAY_INITIALS.map((initial, i) => h('th', { scope: 'col' },
    h('span', { 'aria-hidden': 'true' }, initial),
    h('span', { class: 'visually-hidden' }, WEEKDAY_NAMES[i])))));
  const body = h('tbody', null, grid.map((week) => h('tr', null,
    week.map((day) => h('td', null, dayButton(ctx, day, byDay.get(day) || []))))));
  const table = h('table', { class: 'planner-grid', 'aria-labelledby': titleId }, head, body);
  table.addEventListener('keydown', (e) => onGridKey(app, e, month));

  return h('section', { class: 'card planner-cal', 'aria-labelledby': titleId }, toolbar, table);
}

function dayButton(ctx, day, list) {
  const { month, today, selected } = ctx;
  const outside = monthKeyOf(day) !== month;
  const isSelected = day === selected;
  const dots = list.slice(0, MAX_DOTS).map((occ) => h('span', { class: ['planner-dot', `cat-${categoryOf(occ.event)}`] }));
  return h('button', {
    type: 'button',
    class: ['planner-day', outside && 'is-outside', day === today && 'is-today', isSelected && 'is-selected', list.length && 'has-plans'],
    tabindex: isSelected ? '0' : '-1',
    'aria-label': dayAriaLabel(day, today, list.length),
    'aria-pressed': String(isSelected),
    'aria-current': day === today ? 'date' : null,
    dataset: { fk: `day-${day}`, day },
    onClick: () => selectDay(ctx.app, day, month),
  },
  h('span', { class: 'planner-num', 'aria-hidden': 'true' }, String(parseISO(day).d)),
  h('span', { class: 'planner-dots', 'aria-hidden': 'true' },
    dots, list.length > MAX_DOTS ? h('span', { class: 'planner-more' }, '+') : null));
}

/** Teclado en la cuadrícula: flechas (día / semana), Inicio y Fin (semana), RePág y AvPág (mes). */
function onGridKey(app, e, month) {
  const btn = e.target.closest ? e.target.closest('[data-day]') : null;
  if (!btn || e.altKey || e.ctrlKey || e.metaKey) return;
  const day = btn.dataset.day;
  let target;
  switch (e.key) {
    case 'ArrowLeft': target = addDays(day, -1); break;
    case 'ArrowRight': target = addDays(day, 1); break;
    case 'ArrowUp': target = addDays(day, -7); break;
    case 'ArrowDown': target = addDays(day, 7); break;
    case 'Home': target = addDays(day, -weekdayOf(day)); break;
    case 'End': target = addDays(day, 6 - weekdayOf(day)); break;
    case 'PageUp': target = addMonthsToDate(day, e.shiftKey ? -12 : -1); break;
    case 'PageDown': target = addMonthsToDate(day, e.shiftKey ? 12 : 1); break;
    default: return;
  }
  e.preventDefault();
  if (target < DATE_MIN || target > DATE_MAX) return;
  selectDay(app, target, month);
}

function selectDay(app, day, month) {
  app.memory.set(MEMORY_DAY, day);
  requestFocus(app, `day-${day}`);
  const target = monthKeyOf(day);
  if (target !== month) {
    announce(capitalize(monthName(target)));
    app.navigate({ name: 'planner', month: target });
  } else {
    app.render();
  }
}

function goMonth(app, target) {
  announce(capitalize(monthName(target)));
  app.navigate({ name: 'planner', month: target });
}

/** «Hoy»: la fecha se calcula al pulsar (la vista puede llevar abierta desde ayer). */
function goToday(app, month) {
  const today = todayISO();
  app.memory.set(MEMORY_DAY, today);
  if (monthKeyOf(today) !== month) {
    announce(capitalize(monthName(monthKeyOf(today))));
    app.navigate({ name: 'planner', month: monthKeyOf(today) });
  } else {
    app.render();
  }
}

const monthName = (monthKey) => {
  const [y, m] = monthKey.split('-').map(Number);
  return `${MONTH_NAMES[m - 1]} de ${y}`;
};

// ---------- Listas ----------

function daySection(ctx, list) {
  const { today, selected } = ctx;
  const headingId = nextId('plan-day');
  const relative = relativeDayLabel(selected, today);
  const sub = [relative, list.length ? planCountLabel(list.length) : ''].filter(Boolean).join(' · ');
  return h('section', { class: 'section planner-section', 'aria-labelledby': headingId },
    h('div', { class: 'planner-section-head' },
      h('h2', { class: 'section-title', id: headingId }, capitalize(longDayLabel(selected, today))),
      sub ? h('p', { class: 'planner-section-sub' }, sub) : null),
    list.length
      ? h('ul', { class: 'plan-list' }, list.map((occ) => h('li', null, planRow(ctx, occ, { day: selected }))))
      : h('p', { class: 'planner-empty' }, 'No hay planes este día.'));
}

function upcomingSection(ctx, events) {
  const { app, today, now } = ctx;
  const headingId = nextId('plan-upcoming');
  const limit = Math.max(UPCOMING_STEP, Number(app.memory.get(MEMORY_UPCOMING)) || UPCOMING_STEP);
  const { items, total } = upcomingOccurrences(events, today, now, { days: UPCOMING_DAYS, limit });
  const rest = total - items.length;
  const more = rest > 0
    ? button(`Ver ${Math.min(rest, UPCOMING_STEP)} más`, () => {
      app.memory.set(MEMORY_UPCOMING, limit + UPCOMING_STEP);
      // El foco pasa al primero de los que aparecen ahora.
      const first = upcomingOccurrences(events, today, now, { days: UPCOMING_DAYS, limit: items.length + 1 }).items[items.length];
      requestFocus(app, first ? `up-${first.key}` : 'upcoming-more');
      app.render();
    }, { variant: 'plain', small: true, extraClass: 'planner-more-btn', dataset: { fk: 'upcoming-more' } })
    : null;
  return h('section', { class: 'section planner-section', 'aria-labelledby': headingId },
    h('div', { class: 'planner-section-head' },
      h('h2', { class: 'section-title', id: headingId }, 'Próximos planes'),
      h('p', { class: 'planner-section-sub' }, 'Los próximos dos meses')),
    items.length
      ? h('ul', { class: 'plan-list' }, items.map((occ) => h('li', null, planRow(ctx, occ, {}))))
      : h('p', { class: 'planner-empty' }, 'No tenéis planes en los próximos dos meses.'),
    more);
}

/**
 * Fila de un plan (abre su ficha). En la lista del día (`day`) muestra el horario de ese día;
 * en la de próximos (sin `day`), la fecha a la izquierda.
 */
function planRow(ctx, occ, { day = null }) {
  const { app, today, now, names } = ctx;
  const ev = occ.event;
  const cat = categoryOf(ev);
  const upcoming = day === null;
  const time = upcoming ? upcomingTimeLabel(occ, today) : [dayTimeLabel(occ, day), dayOfSpanLabel(occ, day)].filter(Boolean).join(' · ');
  const tags = [
    h('span', { class: ['plan-tag', `cat-${cat}`] }, h('span', { class: 'plan-tag-dot', 'aria-hidden': 'true' }),
      h('span', { class: 'visually-hidden' }, 'Categoría: '), CATEGORY_LABELS[cat]),
    h('span', { class: 'plan-tag' }, icon(ev.who === 'a' || ev.who === 'b' ? 'user' : 'users'),
      h('span', { class: 'visually-hidden' }, 'Para: '), whoLabel(names, ev.who)),
    ev.repeat && ev.repeat !== 'none' && REPEAT_LABELS[ev.repeat]
      ? h('span', { class: 'plan-tag' }, icon('repeat'), REPEAT_LABELS[ev.repeat]) : null,
    upcoming && isOccurrenceInProgress(occ, today, now) ? h('span', { class: 'plan-tag is-now' }, 'En curso') : null,
  ];
  return h('button', {
    type: 'button',
    class: ['plan-row', `cat-${cat}`],
    dataset: { fk: upcoming ? `up-${occ.key}` : `pd-${occ.key}`, plan: String(ev.id) },
    onClick: () => openPlanDetail(app, ev.id, occ.start),
  },
  h('span', { class: 'plan-bar', 'aria-hidden': 'true' }),
  upcoming ? dateBadge(occ.start, today) : null,
  h('span', { class: 'plan-main' },
    h('span', { class: 'plan-title' }, ev.title),
    h('span', { class: 'plan-line' }, icon('clock'), h('span', null, time)),
    ev.place ? h('span', { class: 'plan-line' }, icon('mapPin'), h('span', null, ev.place)) : null,
    h('span', { class: 'plan-tags' }, tags)),
  icon('chevronRight', 'plan-chevron'));
}

/** Fecha en forma de hoja de calendario («SÁB / 6 / dic»); el lector de pantalla oye la fecha completa. */
function dateBadge(day, today) {
  const relative = relativeDayLabel(day, today);
  return h('span', { class: ['plan-date', day === today && 'is-today'] },
    h('span', { class: 'visually-hidden' }, `${relative ? `${relative}, ` : ''}${longDayLabel(day, today)}. `),
    h('span', { class: 'plan-date-wd', 'aria-hidden': 'true' }, relative && relative !== 'Ayer' ? relative : shortWeekday(day)),
    h('span', { class: 'plan-date-day', 'aria-hidden': 'true' }, String(parseISO(day).d)),
    h('span', { class: 'plan-date-mo', 'aria-hidden': 'true' }, shortMonth(day)));
}

/** Sin ningún plan todavía: qué es esto y un botón para empezar. */
function firstUse(app, selected) {
  return h('div', { class: 'empty planner-first' },
    icon('calendarPlus'),
    h('h2', { class: 'empty-title' }, 'Vuestro calendario está vacío'),
    h('p', { class: 'empty-text' }, 'Apuntad aquí cenas, viajes, citas, cumpleaños… con su hora y su lugar. Los dos veréis los mismos planes, cada uno en su móvil.'),
    button('Añadir el primer plan', () => createPlan(app, selected), { variant: 'primary', iconName: 'plus', dataset: { fk: 'plan-first' } }));
}

function createPlan(app, date) {
  openPlanCreate(app, {
    date,
    onCreated: (event) => {
      const day = event && event.start_date;
      if (!day || !parseISO(day)) return;
      app.memory.set(MEMORY_DAY, day);
      requestFocus(app, event.id != null ? `pd-${event.id}:${day}` : `day-${day}`);
      const route = app.route;
      if (route.name !== 'planner') return;
      const visible = isMonthKey(route.month) ? route.month : monthKeyOf(todayISO());
      if (monthKeyOf(day) !== visible) app.navigate({ name: 'planner', month: monthKeyOf(day) });
      else app.render();
    },
  });
}

// ---------- Foco y avisos para lectores de pantalla ----------

function requestFocus(app, key) {
  app.memory.set(MEMORY_FOCUS, { key, at: Date.now() });
}

/**
 * Tras repintar, app.js devuelve el foco al control que lo tenía; si se ha pedido otro (el día
 * elegido con el teclado, el plan recién creado…), se mueve a ese en cuanto termina.
 */
function applyFocusRequest(app, view) {
  const request = app.memory.get(MEMORY_FOCUS);
  if (!request) return;
  if (!request.key || Date.now() - request.at > 3000) {
    app.memory.delete(MEMORY_FOCUS);
    return;
  }
  const el = view.querySelector(`[data-fk="${CSS.escape(request.key)}"]`);
  if (!el) return;
  app.memory.delete(MEMORY_FOCUS);
  queueMicrotask(() => { if (el.isConnected) el.focus(); });
}

/** Anuncia un texto breve (el mes que se acaba de abrir) con una región aria-live propia. */
function announce(text) {
  let region = document.getElementById('planner-live');
  if (!region) {
    region = h('div', { id: 'planner-live', class: 'visually-hidden', 'aria-live': 'polite', 'aria-atomic': 'true' });
    document.body.append(region);
  }
  region.textContent = '';
  setTimeout(() => { region.textContent = text; }, 80);
}
