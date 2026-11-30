// Recuadro de firma manuscrita para firmar un contrato o su rescisión.
// - <canvas> con eventos de puntero: ratón, dedo y lápiz (solo un puntero a la vez).
// - touch-action: none (styles/contracts.css): firmar no desplaza la página.
// - Nítido en pantallas de alta densidad (devicePixelRatio) y redibujado al cambiar de tamaño.
// - Los trazos se guardan en la caja de 400 × 150 de contracts-utils.js (SIG_BOX), así que la
//   firma no se deforma si cambia el ancho, y se exportan como datos de trazado compactos
//   (simplificados, suavizados y con un decimal; siempre por debajo de 20 000 caracteres).
// - En pantallas estrechas el recuadro es más alto (2:1, caja SIG_BOX_TALL de 400 × 200) para
//   firmar con el dedo con holgura. Se decide al crearlo y no cambia mientras está abierto, así
//   que la caja siempre tiene la misma proporción que el recuadro y el trazo no se deforma.
// - «Deshacer», «Borrar» y, para quien no puede dibujar, «Usar una rúbrica sencilla».

import { h, button } from './ui.js';
import { LIMITS, SIG_BOX, SIG_BOX_TALL, signaturePath, inkLength, rubricStrokes } from './contracts-utils.js';

const MIN_INK = 30; // en unidades de la caja: un toque accidental no cuenta como firma
const MIN_STEP = 0.8; // distancia mínima entre puntos de un trazo
const NARROW = '(max-width: 479px)'; // el mismo corte que styles/contracts.css (.ct-pad.is-tall)

/**
 * createSignaturePad({ label, getName, onChange }) → { element, isEmpty(), hasEnoughInk(),
 * toPath(), clear(), setDisabled(), destroy() }.
 * - getName(): nombre escrito, para generar la rúbrica (sin él no se ofrece la rúbrica).
 * - onChange(version): se llama tras cada trazo, «Deshacer», «Borrar» o rúbrica.
 */
export function createSignaturePad({ label = 'Recuadro de firma', getName = null, onChange = null } = {}) {
  const canvas = h('canvas', { class: 'ct-pad-canvas', role: 'img', 'aria-label': `${label}: vacío` });
  const hint = h('p', { class: 'ct-pad-hint', 'aria-hidden': 'true' }, 'Firma aquí con el dedo, un lápiz o el ratón');
  const surface = h('div', { class: 'ct-pad-surface' }, canvas, h('span', { class: 'ct-pad-line', 'aria-hidden': 'true' }), hint);
  const message = h('p', { class: 'ct-pad-msg', role: 'status' });
  const undoBtn = button('Deshacer', () => undo(), { small: true, variant: 'plain', iconName: 'undo', disabled: true, dataset: { fk: 'ct-pad-undo' } });
  const clearBtn = button('Borrar', () => clear(), { small: true, variant: 'plain', iconName: 'trash', disabled: true, dataset: { fk: 'ct-pad-clear' } });
  const rubricBtn = getName
    ? button('Usar una rúbrica sencilla', () => useRubric(), { small: true, variant: 'plain', iconName: 'signature', dataset: { fk: 'ct-pad-rubric' } })
    : null;
  const tall = typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches;
  const box = tall ? SIG_BOX_TALL : SIG_BOX;
  const element = h('div', { class: ['ct-pad', tall && 'is-tall'] }, surface, h('div', { class: 'ct-pad-tools' }, rubricBtn, undoBtn, clearBtn), message);

  let strokes = [];
  let current = null;
  let activePointer = null;
  let version = 0;
  let disabled = false;
  let frame = 0;

  function context() {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(canvas.width / box.width, 0, 0, canvas.height / box.height, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.5;
    const ink = getComputedStyle(canvas).color || '#1d1d1f';
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    return ctx;
  }

  /** Mismo suavizado que strokesToPath(): curvas cuadráticas entre los puntos medios. */
  function drawStroke(ctx, pts) {
    if (!pts.length) return;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, 1.25, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i += 1) {
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }

  function redraw() {
    if (!canvas.width || !canvas.height) return;
    const ctx = context();
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    for (const s of strokes) drawStroke(ctx, s);
  }

  function scheduleRedraw() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; redraw(); });
  }

  /** Ajusta los píxeles del lienzo a su tamaño en pantalla (por densidad de píxeles). */
  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    redraw();
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  if (observer) observer.observe(canvas); else window.addEventListener('resize', resize);

  function toBox(e) {
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / (rect.width || 1)) * box.width;
    const y = ((e.clientY - rect.top) / (rect.height || 1)) * box.height;
    return { x: Math.max(0, Math.min(box.width, x)), y: Math.max(0, Math.min(box.height, y)) };
  }

  function changed(text = '') {
    version += 1;
    const has = strokes.length > 0;
    element.classList.toggle('has-ink', has);
    undoBtn.disabled = disabled || !has;
    clearBtn.disabled = disabled || !has;
    canvas.setAttribute('aria-label', `${label}: ${has ? 'firma dibujada' : 'vacío'}`);
    message.textContent = text;
    if (onChange) onChange(version);
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (disabled || activePointer !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    if (!canvas.width) resize();
    activePointer = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* puntero sintético o ya liberado */ }
    current = [toBox(e)];
    strokes.push(current);
    scheduleRedraw();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointer || !current) return;
    e.preventDefault();
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [e]) {
      const p = toBox(ev);
      const last = current[current.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= MIN_STEP) current.push(p);
    }
    scheduleRedraw();
  });

  const finish = (e) => {
    if (e.pointerId !== activePointer) return;
    activePointer = null;
    current = null;
    scheduleRedraw();
    changed();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('lostpointercapture', finish);

  function undo() {
    if (!strokes.length || disabled) return;
    strokes.pop();
    redraw();
    changed(strokes.length ? 'Último trazo deshecho.' : 'Firma borrada.');
  }

  function clear() {
    if (disabled) return;
    strokes = [];
    redraw();
    changed('Firma borrada.');
  }

  function useRubric() {
    if (disabled) return;
    const name = String(getName() || '').trim();
    if (!name) {
      message.textContent = 'Escribe primero tu nombre completo: la rúbrica se genera a partir de él.';
      return;
    }
    // La rúbrica se genera en la caja estándar; en la alta, se centra en vertical.
    const dy = (box.height - SIG_BOX.height) / 2;
    strokes = rubricStrokes(name).map((stroke) => stroke.map((p) => ({ x: p.x, y: p.y + dy })));
    resize();
    redraw();
    changed('Se ha añadido una rúbrica sencilla generada con tu nombre. Puedes borrarla y dibujar la tuya.');
  }

  return {
    element,
    isEmpty: () => strokes.length === 0,
    hasEnoughInk: () => inkLength(strokes) >= MIN_INK,
    /** Datos de trazado para signature_svg (null si no caben en 20 000 caracteres). */
    toPath: () => signaturePath(strokes, LIMITS.signature, box),
    clear,
    setDisabled(value) {
      disabled = !!value;
      element.classList.toggle('is-disabled', disabled);
      undoBtn.disabled = disabled || !strokes.length;
      clearBtn.disabled = disabled || !strokes.length;
      if (rubricBtn) rubricBtn.disabled = disabled;
    },
    destroy() {
      if (observer) observer.disconnect(); else window.removeEventListener('resize', resize);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
