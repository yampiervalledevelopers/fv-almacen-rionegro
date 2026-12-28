// ============================================================
//  Inventario FVIECOM - Logica de la interfaz (renderer)
//  Incluye: movimientos con responsable, 3 tipos de orden
//  (salida / entrada / devolucion), impresion con firmas y
//  seccion de historial por responsable.
// ============================================================

import {
  alCambiarSesion, iniciarSesion, registrarUsuario,
  recuperarClave, cerrarSesion, mensajeError
} from './auth.js';

import {
  escucharMateriales, agregarMaterial, actualizarMaterial, eliminarMaterial,
  importarMateriales, registrarMovimiento, escucharMovimientos, obtenerMovimientos,
  registrarOrden, recibirOrden, escucharOrdenes,
  eliminarMovimiento, eliminarOrden,
  escucharKits, agregarKit, actualizarKit, eliminarKit,
  escucharCategorias, agregarCategoria, eliminarCategoria,
  actualizarHerramientaDespacho,
  actualizarEstadoOrden,
  escucharContratos, guardarContratosEnNube,
  PROPIETARIO_ADMIN_UID, esCuentaPropietario,
  asegurarPerfilUsuario, escucharPerfilUsuario, escucharUsuarios, actualizarPermisoUsuario,
  roundPrec, obtenerMetrosPorRollo, soportaConversionRolloMetro,
  convertirCantidadEntreUnidades, convertirAUnidadBase, desglosarRollosYMetros,
  esCategoriaTablerosProtecciones, normalizarAsignacionesFrente,
  resumenAsignacionesFrente, descontarAsignacionesPorSalida, actualizarAsignacionesFrente
} from './db.js?v=88';

/* ------------------------------------------------------------------ */
/* Estado global                                                       */
/* ------------------------------------------------------------------ */
const estado = {
  usuario: null,
  perfilUsuario: null,
  usuarios: [],
  _unsubUsuarios: null,
  _registroPendiente: null,
  materiales: [],
  movimientos: [],
  ordenes: [],
  kits: [],
  categorias: [],
  contratos: {},
  itemsImportados: [],
  itemsOrden: [],
  itemsKit: [],
  itemsAdicion: [],
  desuscribir: []
};

const CATEGORIAS = [
  'Cables y Conductores', 'Canalizacion y Tuberia', 'Iluminacion',
  'Tableros y Proteccion', 'Tomas e Interruptores', 'Cajas y Accesorios',
  'Puesta a Tierra', 'Comunicaciones', 'Herramientas', 'EPP y Seguridad',
  'Sin clasificar'
];

const UNIDADES = ['unidad', 'metro', 'kilometro', 'centimetro', 'kilogramo',
  'gramo', 'litro', 'galon', 'bulto', 'rollo', 'caja', 'paquete', 'bolsa',
  'tramo', 'juego', 'par'];

// Correo por defecto para el boton "Compartir por Gmail".
const CORREO_COMPARTIR = 'proyectos.4@fviecomsas.com';

// Configuracion de los 3 tipos de movimiento / orden.
const TIPOS = {
  salida: { label: 'Salida', titulo: 'ORDEN DE SALIDA DE MATERIALES', campo: 'frente', campoLabel: 'Frente de obra' },
  entrada: { label: 'Entrada / Pedido', titulo: 'ORDEN DE ENTRADA / PEDIDO DE MATERIALES', campo: 'proveedor', campoLabel: 'Proveedor' },
  devolucion: { label: 'Devolucion', titulo: 'ORDEN DE DEVOLUCION DE MATERIALES', campo: 'frente', campoLabel: 'Frente de obra (origen)' }
};

// Contratos y sus frentes de obra base (predeterminados).
const CONTRATOS_DEFAULT = {
  'Contrato 1': ['3', '3A', '3B', '3C'],
  'Contrato 2': ['4', '5', '5B', '11'],
  'Contrato 3': ['A']
};

const CLAVE_CONTRATOS = 'fviecom_contratos_personalizados';

// Obtiene todos los contratos y frentes combinando base, local y sincronizado
function obtenerContratos() {
  let guardados = {};
  try {
    guardados = JSON.parse(localStorage.getItem(CLAVE_CONTRATOS) || '{}');
  } catch (e) { guardados = {}; }

  if (estado && estado.contratos && typeof estado.contratos === 'object') {
    for (const c in estado.contratos) {
      if (!guardados[c]) guardados[c] = [];
      const lista = Array.isArray(estado.contratos[c]) ? estado.contratos[c] : [];
      for (const f of lista) {
        if (!guardados[c].includes(f)) guardados[c].push(f);
      }
    }
  }

  const resultado = {};
  // 1. Cargar base predeterminado
  for (const c in CONTRATOS_DEFAULT) {
    resultado[c] = [...CONTRATOS_DEFAULT[c]];
  }
  // 2. Fusionar guardados
  for (const c in guardados) {
    if (!resultado[c]) {
      resultado[c] = Array.isArray(guardados[c]) ? [...guardados[c]] : [];
    } else if (Array.isArray(guardados[c])) {
      for (const f of guardados[c]) {
        if (!resultado[c].includes(f)) resultado[c].push(f);
      }
    }
  }
  return resultado;
}

// Agrega un nuevo frente a un contrato
function agregarFrenteAContrato(nombreContrato, nombreFrente) {
  if (!puedeEditar()) throw new Error('Modo Solo lectura: no tienes permisos para modificar contratos o frentes.');
  const c = String(nombreContrato || '').trim();
  const f = String(nombreFrente || '').toUpperCase().trim();
  if (!c) throw new Error('Ingresa o selecciona un contrato.');
  if (!f) throw new Error('Ingresa el nombre o número del frente.');

  const contratos = obtenerContratos();
  if (!contratos[c]) contratos[c] = [];
  if (!contratos[c].includes(f)) {
    contratos[c].push(f);
  }

  try {
    localStorage.setItem(CLAVE_CONTRATOS, JSON.stringify(contratos));
  } catch (e) { /* ignore */ }

  if (estado) estado.contratos = contratos;

  try { guardarContratosEnNube(contratos); } catch (_e) { /* ignore */ }

  refrescarFiltrosContratos();
  return { contrato: c, frente: f };
}

// Elimina un frente de un contrato
function eliminarFrenteDeContrato(nombreContrato, nombreFrente) {
  if (!puedeEditar()) return;
  const c = String(nombreContrato || '').trim();
  const f = String(nombreFrente || '').toUpperCase().trim();
  const contratos = obtenerContratos();
  if (!contratos[c]) return;
  contratos[c] = (contratos[c] || []).filter((item) => String(item).toUpperCase().trim() !== f);
  if (contratos[c].length === 0 && !CONTRATOS_DEFAULT[c]) {
    delete contratos[c];
  }
  try {
    localStorage.setItem(CLAVE_CONTRATOS, JSON.stringify(contratos));
  } catch (e) { /* ignore */ }
  if (estado) estado.contratos = contratos;
  try { guardarContratosEnNube(contratos); } catch (_e) { /* ignore */ }
  refrescarFiltrosContratos();
}

// Deduce el contrato a partir del frente de obra (insensible a mayúsculas)
function contratoDeFrente(frente) {
  const f = String(frente || '').toUpperCase().trim();
  if (!f) return '';
  const contratos = obtenerContratos();
  for (const c in contratos) {
    const fs = (contratos[c] || []).map((x) => String(x).toUpperCase().trim());
    if (fs.includes(f)) return c;
  }
  return '';
}

// El contrato REAL se deriva siempre del frente (fuente de verdad). Solo si no
// hay frente se usa el contrato que quedo guardado. Evita inconsistencias.
function contratoReal(obj) {
  return (obj && obj.frente) ? contratoDeFrente(obj.frente) : ((obj && obj.contrato) || '');
}

// Genera el selector de frentes agrupados por contrato con opción de agregar rápido
function frenteSelectHtml(id, sel, conBotonAgregar = true) {
  const contratos = obtenerContratos();
  let optHtml = `<option value="">— Sin frente —</option>`;
  for (const c in contratos) {
    optHtml += `<optgroup label="${esc(c)}">`;
    for (const f of contratos[c]) {
      optHtml += `<option value="${esc(f)}" ${String(f).toUpperCase() === String(sel || '').toUpperCase() ? 'selected' : ''}>Frente ${esc(f)}</option>`;
    }
    optHtml += `</optgroup>`;
  }

  if (!conBotonAgregar) {
    return `<select id="${id}">${optHtml}</select>`;
  }

  return `
    <div class="frente-picker-wrap" id="${id}-wrap" style="display:flex;flex-direction:column;gap:4px">
      <div style="display:flex;gap:6px;align-items:center">
        <select id="${id}" style="flex:1">${optHtml}</select>
        <button type="button" class="btn-ghost btn-toggle-frente" data-frente-id="${id}" title="Agregar nuevo frente o contrato" style="padding:6px 10px;font-size:12px;font-weight:600;white-space:nowrap;border:1px solid rgba(0,200,255,0.3);color:#00c8ff;border-radius:8px;background:rgba(0,200,255,0.06);cursor:pointer">+ Frente</button>
      </div>
      <div id="${id}-creador" class="creador-frente-inline" style="display:none;margin-top:6px;padding:10px 12px;background:rgba(4,18,43,0.85);border:1px solid rgba(0,200,255,0.25);border-radius:10px;backdrop-filter:blur(8px)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <span style="font-size:12px;font-weight:700;color:#00c8ff">➕ Agregar Nuevo Frente / Contrato</span>
          <button type="button" class="btn-cerrar-frente-box" data-frente-id="${id}" style="border:none;background:none;color:#7a8ba5;cursor:pointer;font-size:14px;padding:2px" title="Cerrar">✕</button>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">
          <div>
            <label style="display:block;font-size:11px;color:var(--texto-dim);margin-bottom:3px">Contrato</label>
            <select id="${id}-contrato-sel" class="select" style="font-size:12px;padding:6px 8px;width:100%"></select>
          </div>
          <div id="${id}-nuevo-contrato-box" style="display:none">
            <label style="display:block;font-size:11px;color:var(--texto-dim);margin-bottom:3px">Nombre nuevo contrato</label>
            <input type="text" id="${id}-nuevo-contrato-inp" placeholder="Ej: Contrato 4" style="font-size:12px;padding:6px 8px;width:100%" />
          </div>
          <div>
            <label style="display:block;font-size:11px;color:var(--texto-dim);margin-bottom:3px">Nombre del frente</label>
            <input type="text" id="${id}-nuevo-frente-inp" placeholder="Ej: B, 6, Pista..." style="font-size:12px;padding:6px 8px;width:100%" />
          </div>
        </div>
        <div style="display:flex;gap:6px;justify-content:flex-end">
          <button type="button" class="btn-ghost btn-mini btn-cancelar-frente" data-frente-id="${id}" style="font-size:11.5px;padding:5px 10px">Cancelar</button>
          <button type="button" class="btn-primary btn-mini btn-guardar-frente" data-frente-id="${id}" style="font-size:11.5px;padding:5px 12px">Guardar frente</button>
        </div>
      </div>
    </div>`;
}

function poblarSelectorContratosInline(fid) {
  const sel = document.getElementById(`${fid}-contrato-sel`);
  if (!sel) return;
  const contratos = obtenerContratos();
  let h = '';
  for (const c in contratos) {
    h += `<option value="${esc(c)}">${esc(c)}</option>`;
  }
  h += `<option value="__NUEVO__">+ Crear nuevo contrato...</option>`;
  sel.innerHTML = h;

  const boxNuevo = document.getElementById(`${fid}-nuevo-contrato-box`);
  const inpNuevo = document.getElementById(`${fid}-nuevo-contrato-inp`);
  if (boxNuevo) boxNuevo.style.display = 'none';

  sel.onchange = () => {
    if (sel.value === '__NUEVO__') {
      if (boxNuevo) {
        boxNuevo.style.display = 'block';
        if (inpNuevo) inpNuevo.focus();
      }
    } else {
      if (boxNuevo) boxNuevo.style.display = 'none';
    }
  };
  const inpFrente = document.getElementById(`${fid}-nuevo-frente-inp`);
  if (inpFrente) inpFrente.focus();
}

function ejecutarGuardarFrenteInline(fid) {
  const selContrato = document.getElementById(`${fid}-contrato-sel`);
  const inpNuevoContrato = document.getElementById(`${fid}-nuevo-contrato-inp`);
  const inpNuevoFrente = document.getElementById(`${fid}-nuevo-frente-inp`);
  if (!selContrato || !inpNuevoFrente) return;

  let contrato = selContrato.value;
  if (contrato === '__NUEVO__') {
    contrato = (inpNuevoContrato ? inpNuevoContrato.value : '').trim();
    if (!contrato) {
      toast('Escribe el nombre del nuevo contrato', 'error');
      if (inpNuevoContrato) inpNuevoContrato.focus();
      return;
    }
  }

  const frente = inpNuevoFrente.value.trim();
  if (!frente) {
    toast('Escribe el nombre del nuevo frente', 'error');
    inpNuevoFrente.focus();
    return;
  }

  try {
    agregarFrenteAContrato(contrato, frente);
    toast(`Frente "${frente}" agregado a ${contrato}`, 'ok');

    const box = document.getElementById(`${fid}-creador`);
    if (box) box.style.display = 'none';
    inpNuevoFrente.value = '';
    if (inpNuevoContrato) inpNuevoContrato.value = '';

    const targetSelect = document.getElementById(fid);
    if (targetSelect) {
      targetSelect.value = frente.toUpperCase();
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

function refrescarFiltrosContratos() {
  const selMov = document.getElementById('filtro-frente-mov');
  if (selMov) {
    const valPrevio = selMov.value;
    selMov.innerHTML = '<option value="">Todos los frentes</option>' + frentesOptions(valPrevio);
    selMov.value = valPrevio;
  }
  const consC = document.getElementById('cons-contrato');
  if (consC) {
    llenarConsumo();
  }
  ['o-frente', 'mv-frente'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      const val = el.value;
      const contratos = obtenerContratos();
      let optHtml = `<option value="">— Sin frente —</option>`;
      for (const c in contratos) {
        optHtml += `<optgroup label="${esc(c)}">`;
        for (const f of contratos[c]) {
          optHtml += `<option value="${esc(f)}" ${String(f).toUpperCase() === String(val).toUpperCase() ? 'selected' : ''}>Frente ${esc(f)}</option>`;
        }
        optHtml += `</optgroup>`;
      }
      el.innerHTML = optHtml;
      if (val) el.value = val;
    }
  });
}

/* ------------------------------------------------------------------ */
/* Utilidades DOM                                                      */
/* ------------------------------------------------------------------ */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function fmtNum(n) { return (Number(n) || 0).toLocaleString('es-CO', { maximumFractionDigits: 2 }); }
function fmtFecha(f) {
  if (!f) return '-';
  try {
    const d = new Date(f);
    if (isNaN(d.getTime())) return String(f);
    // Si la hora es exactamente medianoche UTC (00:00:00.000Z), la fecha fue
    // guardada sin hora real (bug historico). Mostrar solo la fecha sin hora.
    const esMedianocheUTC = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
    if (esMedianocheUTC) return d.toLocaleDateString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short' });
    return d.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });
  }
  catch (e) { return String(f); }
}

// Genera la hora actual en zona horaria de Colombia como string para datetime-local
function fechaLocalColombia() {
  const ahora = new Date();
  // Obtener la hora en Colombia (UTC-5)
  const col = new Date(ahora.toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const y = col.getFullYear();
  const m = String(col.getMonth() + 1).padStart(2, '0');
  const d = String(col.getDate()).padStart(2, '0');
  const h = String(col.getHours()).padStart(2, '0');
  const min = String(col.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${h}:${min}`;
}
// HTML del campo de fecha con boton "Hora actual"
function htmlCampoFecha(id) {
  return `<div class="campo full"><label>Fecha y hora</label>
    <div class="fecha-picker">
      <input type="datetime-local" id="${id}" value="${fechaLocalColombia()}" data-tocado="0" />
      <button type="button" class="btn-ghost btn-ahora" id="${id}-ahora">🕐 Hora actual</button>
    </div>
  </div>`;
}
function vincularCampoFecha(id) {
  const inp = $(`#${id}`);
  const btn = $(`#${id}-ahora`);
  if (inp) inp.addEventListener('change', () => { inp.dataset.tocado = '1'; });
  if (btn) btn.addEventListener('click', () => { if (inp) { inp.value = fechaLocalColombia(); inp.dataset.tocado = '0'; } });
}

let toastTimer = null;
function toast(msg, tipo) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (tipo ? ' ' + tipo : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3400);
}
function esBajoStock(m) {
  if (!m) return false;
  const min = Number(m.minimo);
  if (!(min > 0)) return false;
  if (soportaConversionRolloMetro(m)) {
    const d = desglosarRollosYMetros(m);
    const uMin = m.unidadMinimo || m.unidad;
    if (uMin === 'metro') return d.totalMetros <= min;
    if (uMin === 'rollo') return d.totalRollos <= min;
  }
  return (Number(m.cantidad) || 0) <= min;
}

function formatearStockCompacto(m) {
  if (!m) return '0';
  if (soportaConversionRolloMetro(m)) {
    const d = desglosarRollosYMetros(m);
    if (m.unidad === 'rollo') {
      if (d.totalMetros === 0) return '0 rollos (0 m)';
      if (d.metrosSueltos === 0) {
        return `${fmtNum(d.rollosCompletos)} ${Math.abs(d.rollosCompletos) === 1 ? 'rollo' : 'rollos'} (${fmtNum(d.totalMetros)} m)`;
      }
      if (Math.abs(d.rollosCompletos) >= 1) {
        return `${fmtNum(d.rollosCompletos)} ${Math.abs(d.rollosCompletos) === 1 ? 'rollo' : 'rollos'} + ${fmtNum(d.metrosSueltos)} m (${fmtNum(d.totalMetros)} m)`;
      }
      return `${fmtNum(d.metrosSueltos)} m sueltos (${fmtNum(m.cantidad)} rollo)`;
    }
    // Unidad base 'metro' con equivalencia por rollo configurada
    if (d.totalMetros === 0) return '0 metro';
    return `${fmtNum(d.totalMetros)} m (${fmtNum(d.rollosCompletos)} ${Math.abs(d.rollosCompletos) === 1 ? 'rollo' : 'rollos'}${d.metrosSueltos ? ' + ' + fmtNum(d.metrosSueltos) + ' m' : ''})`;
  }
  return `${fmtNum(m.cantidad)} ${m.unidad || 'unidad'}`;
}

function formatearCantidadTablaInv(m) {
  if (!m) return '0';
  if (m.unidad === 'rollo' && soportaConversionRolloMetro(m)) {
    const d = desglosarRollosYMetros(m);
    let principal = '0';
    if (d.totalMetros !== 0) {
      if (d.metrosSueltos === 0) {
        principal = `${fmtNum(d.rollosCompletos)} ${Math.abs(d.rollosCompletos) === 1 ? 'rollo' : 'rollos'}`;
      } else if (Math.abs(d.rollosCompletos) >= 1) {
        principal = `${fmtNum(d.rollosCompletos)} ${Math.abs(d.rollosCompletos) === 1 ? 'rollo' : 'rollos'} + ${fmtNum(d.metrosSueltos)} m`;
      } else {
        principal = `${fmtNum(d.metrosSueltos)} m sueltos`;
      }
    }
    return `<div>${principal}</div><div style="font-size:10.5px;color:#7dd3fc;font-weight:600;margin-top:1px">= ${fmtNum(d.totalMetros)} m tot.</div>`;
  }
  if (m.unidad === 'metro' && soportaConversionRolloMetro(m)) {
    const d = desglosarRollosYMetros(m);
    return `<div>${fmtNum(d.totalMetros)}</div><div style="font-size:10.5px;color:#7dd3fc;font-weight:600;margin-top:1px">≈ ${fmtNum(d.rollosCompletos)} rollo${Math.abs(d.rollosCompletos) === 1 ? '' : 's'}${d.metrosSueltos ? ' + ' + fmtNum(d.metrosSueltos) + ' m' : ''}</div>`;
  }
  return fmtNum(m.cantidad);
}

function formatearUnidadTablaInv(m) {
  if (!m) return '';
  if (soportaConversionRolloMetro(m)) {
    const mpr = obtenerMetrosPorRollo(m);
    return `${esc(m.unidad)} <div style="font-size:10px;color:#93c5fd;white-space:nowrap">(${fmtNum(mpr)} m/rollo)</div>`;
  }
  return esc(m.unidad);
}

function formatearMinimoTablaInv(m) {
  if (!m || !m.minimo) return '-';
  if (soportaConversionRolloMetro(m) && m.unidadMinimo && m.unidadMinimo !== m.unidad) {
    return `${fmtNum(m.minimo)} <span style="font-size:10px;color:var(--texto-mute)">${esc(m.unidadMinimo)}</span>`;
  }
  return fmtNum(m.minimo);
}
function agrupar(lista, campo) {
  const g = {};
  for (const item of lista) { const k = item[campo] || 'Sin clasificar'; (g[k] = g[k] || []).push(item); }
  return g;
}
function opcionesSelect(lista, sel) {
  return lista.map((v) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
}

/* ------------------------------------------------------------------ */
/* Modal generico                                                      */
/* ------------------------------------------------------------------ */
/* ---------------- Multitarea: varias ventanas abiertas a la vez ----------------
   Solo una ventana se muestra a la vez; las demas quedan "estacionadas" en la
   barra inferior con todo su contenido (los nodos se sacan del documento, asi
   no chocan los ids y se conservan valores escritos y eventos). */
const TAB_ID = Math.random().toString(36).slice(2, 8);
const CLAVE_VIVAS = 'fviecom_ventanas_vivas';
const ventanas = { lista: [], activa: null, seq: 0, proxima: null };

// Llamar al inicio de un formulario de trabajo (orden, movimiento, material...)
// ANTES de tocar estado.itemsOrden / itemsKit / itemsAdicion.
function iniciarVentanaTrabajo(icono) {
  const desplazadaId = ventanas.activa ? ventanas.activa.id : null;
  liberarPantalla();
  ventanas.proxima = { icono: icono || '🗂', desplazada: desplazadaId };
}
// Deja la pantalla libre: estaciona la ventana de trabajo activa o cierra la pasajera.
function liberarPantalla() {
  const v = ventanas.activa;
  if (!v) return;
  if (v.multitarea) estacionarVentana(v);
  else cerrarModal({ sinRestaurar: true });
}
function quitarVentana(v) {
  if (typeof v.alCerrar === 'function') { try { v.alCerrar(); } catch (_e) { /* ignore */ } }
  ventanas.lista = ventanas.lista.filter((x) => x !== v);
  if (ventanas.activa === v) ventanas.activa = null;
  if (v.draftKey) {
    try {
      const vivas = JSON.parse(localStorage.getItem(CLAVE_VIVAS) || '{}');
      delete vivas[v.draftKey];
      localStorage.setItem(CLAVE_VIVAS, JSON.stringify(vivas));
    } catch (_e) { /* ignore */ }
  }
}
function ocultarCascaronModal() {
  const wrap = $('#modal');
  wrap.hidden = true;
  const m = $('#modal .modal');
  if (m) {
    m.classList.remove('modal-minimizado', 'modal-resized', 'modal-maximizado');
    m.style.left = '';
    m.style.top = '';
    m.style.width = '';
    m.style.height = '';
    m.style.maxWidth = '';
    m.style.maxHeight = '';
    m.style.position = '';
  }
  wrap.classList.remove('modal-draggable');
}
function estacionarVentana(v) {
  if (!v || ventanas.activa !== v) return;
  v.multitarea = true;
  if (!v.icono) v.icono = '🗂';
  const body = $('#modal-body');
  const m = $('#modal .modal');
  const nodo = document.createElement('div');
  while (body.firstChild) nodo.appendChild(body.firstChild);
  v.nodo = nodo;
  v.snapshot = { itemsOrden: estado.itemsOrden, itemsKit: estado.itemsKit, itemsAdicion: estado.itemsAdicion };
  v.pos = m ? {
    left: m.style.left,
    top: m.style.top,
    width: m.style.width,
    height: m.style.height,
    maxWidth: m.style.maxWidth,
    maxHeight: m.style.maxHeight,
    position: m.style.position,
    drag: $('#modal').classList.contains('modal-draggable'),
    resized: m.classList.contains('modal-resized'),
    maximizado: m.classList.contains('modal-maximizado')
  } : null;
  ventanas.activa = null;
  ocultarCascaronModal();
  renderBarraVentanas();
}
function restaurarVentana(v) {
  if (!v || ventanas.activa === v || !ventanas.lista.includes(v)) return;
  liberarPantalla();
  $('#modal-titulo').textContent = v.titulo;
  const body = $('#modal-body');
  body.innerHTML = '';
  if (v.nodo) { while (v.nodo.firstChild) body.appendChild(v.nodo.firstChild); v.nodo = null; }
  if (v.snapshot) {
    estado.itemsOrden = v.snapshot.itemsOrden;
    estado.itemsKit = v.snapshot.itemsKit;
    estado.itemsAdicion = v.snapshot.itemsAdicion;
    v.snapshot = null;
  }
  const wrap = $('#modal');
  const m = $('#modal .modal');
  if (m) {
    const wDefault = v.ancho ? `min(${v.ancho}, 96vw)` : '';
    m.classList.remove('modal-minimizado');
    if (v.pos && (v.pos.drag || v.pos.resized || v.pos.maximizado)) {
      if (v.pos.drag) wrap.classList.add('modal-draggable'); else wrap.classList.remove('modal-draggable');
      m.classList.toggle('modal-resized', !!v.pos.resized);
      m.classList.toggle('modal-maximizado', !!v.pos.maximizado);
      m.style.position = v.pos.position || '';
      m.style.left = v.pos.left || '';
      m.style.top = v.pos.top || '';
      m.style.width = v.pos.width || wDefault;
      m.style.height = v.pos.height || '';
      m.style.maxWidth = v.pos.maxWidth || wDefault;
      m.style.maxHeight = v.pos.maxHeight || '';
    } else {
      wrap.classList.remove('modal-draggable');
      m.classList.remove('modal-resized', 'modal-maximizado');
      m.style.position = '';
      m.style.left = '';
      m.style.top = '';
      m.style.width = wDefault;
      m.style.height = '';
      m.style.maxWidth = wDefault;
      m.style.maxHeight = '';
    }
  }
  wrap.hidden = false;
  ventanas.activa = v;
  setTimeout(() => habilitarDragModal(), 50);
  renderBarraVentanas();
}
// Cierra una ventana concreta (aunque ya no sea la visible).
function cerrarVentana(v) {
  if (!v) return;
  if (ventanas.activa === v) { cerrarModal({ sinRestaurar: true }); return; }
  if (ventanas.lista.includes(v)) { quitarVentana(v); renderBarraVentanas(); }
}
function cerrarTodasVentanas() {
  ventanas.lista.slice().forEach(quitarVentana);
  ventanas.activa = null;
  ventanas.proxima = null;
  ocultarCascaronModal();
  $('#modal-body').innerHTML = '';
  renderBarraVentanas();
}
// Marca como "vivas" las ventanas con borrador, para que otra pestana no las recupere.
function marcarVentanasVivas() {
  try {
    const vivas = JSON.parse(localStorage.getItem(CLAVE_VIVAS) || '{}');
    const ahora = Date.now();
    for (const k in vivas) if (ahora - vivas[k] > 60000) delete vivas[k];
    ventanas.lista.forEach((v) => { if (v.draftKey) vivas[v.draftKey] = ahora; });
    localStorage.setItem(CLAVE_VIVAS, JSON.stringify(vivas));
  } catch (_e) { /* ignore */ }
}
setInterval(marcarVentanasVivas, 4000);
window.addEventListener('beforeunload', () => {
  try {
    const vivas = JSON.parse(localStorage.getItem(CLAVE_VIVAS) || '{}');
    ventanas.lista.forEach((v) => { if (v.draftKey) delete vivas[v.draftKey]; });
    localStorage.setItem(CLAVE_VIVAS, JSON.stringify(vivas));
  } catch (_e) { /* ignore */ }
});

function renderBarraVentanas() {
  let barra = document.getElementById('barra-ventanas');
  if (!barra) {
    const st = document.createElement('style');
    st.textContent = `
      #barra-ventanas { position:fixed; left:50%; transform:translateX(-50%); bottom:12px; z-index:70; display:flex; gap:6px; align-items:center; flex-wrap:wrap; justify-content:center; max-width:calc(100vw - 220px); padding:6px 8px; background:rgba(4,18,43,0.94); border:1px solid rgba(0,200,255,0.28); border-radius:14px; box-shadow:0 8px 30px rgba(0,0,0,0.55); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); }
      #barra-ventanas[hidden] { display:none; }
      #barra-ventanas .vt-lbl { font-size:11px; color:var(--texto-dim); padding:0 4px; white-space:nowrap; font-weight:600; }
      #barra-ventanas .vt-chip { display:flex; align-items:center; gap:6px; max-width:240px; padding:6px 6px 6px 10px; border-radius:10px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.1); color:#e8edf5; font-size:12px; cursor:pointer; transition:all .15s ease; }
      #barra-ventanas .vt-chip:hover { border-color:rgba(0,200,255,0.5); background:rgba(0,200,255,0.08); }
      #barra-ventanas .vt-chip.activa { border-color:#00c8ff; background:rgba(0,200,255,0.18); box-shadow:0 0 12px rgba(0,200,255,0.2); }
      #barra-ventanas .vt-tit { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      #barra-ventanas .vt-x { background:none; border:none; color:#7a8ba5; cursor:pointer; font-size:12px; padding:2px 4px; border-radius:6px; }
      #barra-ventanas .vt-x:hover { color:#ff5470; background:rgba(255,84,112,0.12); }
      #barra-ventanas .vt-new-wrap { position:relative; }
      #barra-ventanas .vt-new-btn { background:rgba(0,200,255,0.12); border:1px dashed rgba(0,200,255,0.45); color:#00c8ff; font-size:11.5px; font-weight:700; padding:6px 10px; border-radius:10px; cursor:pointer; white-space:nowrap; transition:all .15s ease; }
      #barra-ventanas .vt-new-btn:hover { background:rgba(0,200,255,0.22); border-style:solid; }
      .vt-quick-menu { position:fixed; bottom:62px; left:50%; transform:translateX(-50%); z-index:85; background:#0b1730; border:1px solid rgba(0,200,255,0.35); border-radius:12px; padding:6px; box-shadow:0 12px 35px rgba(0,0,0,0.65); min-width:230px; display:flex; flex-direction:column; gap:2px; }
      .vt-quick-menu .vt-qm-tit { font-size:11px; color:var(--texto-dim); padding:5px 10px 6px; border-bottom:1px solid rgba(255,255,255,0.08); margin-bottom:2px; font-weight:700; }
      .vt-quick-menu button { background:none; border:none; color:#e8edf5; text-align:left; padding:8px 10px; border-radius:8px; font-size:12.5px; cursor:pointer; display:flex; align-items:center; gap:8px; }
      .vt-quick-menu button:hover { background:rgba(0,200,255,0.12); color:#00c8ff; }
      .topbar-multitask-btn { margin-left:auto; margin-right:12px; background:rgba(0,200,255,0.1); border:1px solid rgba(0,200,255,0.32); color:#00c8ff; border-radius:9px; padding:7px 12px; font-size:12px; font-weight:700; cursor:pointer; display:inline-flex; align-items:center; gap:6px; transition:all .15s ease; }
      .topbar-multitask-btn:hover { background:rgba(0,200,255,0.2); border-color:#00c8ff; }
      @media (max-width:900px) { #barra-ventanas { left:8px; right:80px; transform:none; max-width:none; flex-wrap:nowrap; overflow-x:auto; justify-content:flex-start; } }
      @media print { #barra-ventanas, .vt-quick-menu, .topbar-multitask-btn { display:none !important; } }`;
    document.head.appendChild(st);
    barra = document.createElement('div');
    barra.id = 'barra-ventanas';
    document.body.appendChild(barra);
    barra.addEventListener('click', (e) => {
      const x = e.target.closest('[data-cerrar-vid]');
      if (x) {
        e.stopPropagation();
        const v = ventanas.lista.find((w) => w.id === x.dataset.cerrarVid);
        if (!v) return;
        if (!confirm('¿Cerrar "' + v.titulo + '"? Lo que no hayas guardado se perdera.')) return;
        if (v.draftKey) { try { localStorage.removeItem(v.draftKey); } catch (_e) { /* ignore */ } }
        cerrarVentana(v);
        return;
      }
      const btnNew = e.target.closest('[data-vt-nueva]');
      if (btnNew) {
        e.stopPropagation();
        abrirMenuNuevaVentana(btnNew);
        return;
      }
      const chip = e.target.closest('[data-vid]');
      if (!chip) return;
      const v = ventanas.lista.find((w) => w.id === chip.dataset.vid);
      if (!v) return;
      if (ventanas.activa === v) estacionarVentana(v); else restaurarVentana(v);
    });
  }
  const trabajo = ventanas.lista.filter((v) => v.multitarea);
  barra.hidden = trabajo.length === 0;
  barra.innerHTML = `<span class="vt-lbl">🗂 Multitarea (${trabajo.length})</span>` + trabajo.map((v) => {
    const ico = v.icono || '🗂';
    const titLimpio = (v.titulo || '').startsWith(ico) ? v.titulo.slice(ico.length).trim() : (v.titulo || '');
    return `
    <div class="vt-chip ${ventanas.activa === v ? 'activa' : ''}" data-vid="${v.id}" title="${ventanas.activa === v ? 'Minimizar' : 'Abrir'}: ${esc(titLimpio)}">
      <span>${ico}</span><span class="vt-tit">${esc(titLimpio)}</span>
      <button type="button" class="vt-x" data-cerrar-vid="${v.id}" title="Cerrar ventana">✕</button>
    </div>`;
  }).join('') + `<button type="button" class="vt-new-btn" data-vt-nueva="1" title="Abrir otra orden, material o movimiento sin cerrar lo actual">＋ Nueva tarea</button>`;
}

let menuRapidoEl = null;
function cerrarMenuNuevaVentana() {
  if (menuRapidoEl) { menuRapidoEl.remove(); menuRapidoEl = null; document.removeEventListener('click', cerrarMenuNuevaVentana); }
}
function abrirMenuNuevaVentana(anchorEl) {
  if (!exigirPermisoEdicion()) return;
  if (menuRapidoEl) { cerrarMenuNuevaVentana(); return; }
  const m = document.createElement('div');
  m.className = 'vt-quick-menu';
  m.innerHTML = `
    <div class="vt-qm-tit">⚡ Abrir nueva ventana paralela</div>
    <button type="button" data-qm="orden-salida">📤 Nueva orden de salida</button>
    <button type="button" data-qm="orden-entrada">📥 Nueva orden de entrada / pedido</button>
    <button type="button" data-qm="orden-devolucion">🔄 Nueva orden de devolución</button>
    <button type="button" data-qm="movimiento">⇄ Registrar movimiento individual</button>
    <button type="button" data-qm="material">📦 Nuevo material de inventario</button>
    <button type="button" data-qm="herramienta">🔧 Nueva herramienta</button>
    <button type="button" data-qm="kit">🧰 Nuevo kit (plantilla)</button>`;
  document.body.appendChild(m);
  menuRapidoEl = m;
  if (anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    const topSpace = r.top;
    if (topSpace > 290) {
      m.style.bottom = (window.innerHeight - r.top + 8) + 'px';
      m.style.top = 'auto';
    } else {
      m.style.top = (r.bottom + 8) + 'px';
      m.style.bottom = 'auto';
    }
    const leftPos = Math.max(12, Math.min(r.left, window.innerWidth - m.offsetWidth - 12));
    m.style.left = leftPos + 'px';
    m.style.transform = 'none';
  }
  m.querySelectorAll('[data-qm]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const act = b.dataset.qm;
    cerrarMenuNuevaVentana();
    if (act === 'orden-salida') modalOrden('salida');
    else if (act === 'orden-entrada') modalOrden('entrada');
    else if (act === 'orden-devolucion') modalOrden('devolucion');
    else if (act === 'movimiento') modalMovimiento(null);
    else if (act === 'material') modalMaterial(null);
    else if (act === 'herramienta') modalMaterial(null, { esHerramienta: true });
    else if (act === 'kit') modalKit(null);
  }));
  setTimeout(() => document.addEventListener('click', cerrarMenuNuevaVentana), 0);
}

let ultimoArrastreModal = 0;

function abrirModal(titulo, htmlBody, ancho) {
  // Si hay una ventana visible: la de trabajo se estaciona, la pasajera se reemplaza.
  let desplazada = null;
  const prev = ventanas.activa;
  if (prev) {
    if (prev.multitarea) { estacionarVentana(prev); desplazada = prev.id; }
    else { desplazada = prev.desplazada; quitarVentana(prev); }
  }
  const prox = ventanas.proxima;
  ventanas.proxima = null;
  const v = {
    id: TAB_ID + '-' + (++ventanas.seq), titulo, ancho: ancho || '',
    multitarea: !!prox, icono: prox ? prox.icono : '',
    desplazada: (prox && prox.desplazada) ? prox.desplazada : desplazada, nodo: null, snapshot: null, draftKey: null
  };
  ventanas.lista.push(v);
  ventanas.activa = v;

  $('#modal-titulo').textContent = titulo;
  $('#modal-body').innerHTML = htmlBody;
  const wrap = $('#modal');
  const m = $('#modal .modal');
  if (m) {
    const wCss = ancho ? `min(${ancho}, 96vw)` : '';
    m.style.width = wCss;
    m.style.maxWidth = wCss;
    m.style.height = '';
    m.style.maxHeight = '';
    m.classList.remove('modal-minimizado', 'modal-resized', 'modal-maximizado');
    // Centrar el modal
    m.style.left = '';
    m.style.top = '';
    m.style.position = '';
    wrap.classList.remove('modal-draggable');
  }
  wrap.hidden = false;
  // Habilitar arrastre y estiramiento manual por todos los lados despues de abrir
  setTimeout(() => habilitarDragModal(), 50);
  renderBarraVentanas();
}
function cerrarModal(opts) {
  const v = ventanas.activa;
  ocultarCascaronModal();
  $('#modal-body').innerHTML = '';
  try { if (asistente && asistente.estadoAgente === 'en_modal') { asistente.estadoAgente = 'libre'; asistente.modalTipo = null; } } catch (_e) { /* asistente aun no inicializado */ }
  if (v) {
    quitarVentana(v);
    // Al cerrar una ventana que tapó a otra, vuelve la que tapó.
    const sinRestaurar = opts && opts.sinRestaurar === true;
    if (!sinRestaurar && v.desplazada) {
      const d = ventanas.lista.find((x) => x.id === v.desplazada);
      if (d) restaurarVentana(d);
    }
  }
  renderBarraVentanas();
}
function minimizarModal() {
  const v = ventanas.activa;
  if (v) {
    v.multitarea = true;
    if (!v.icono) v.icono = '🗂';
    estacionarVentana(v);
    toast('Ventana minimizada en la barra inferior. Puedes seguir trabajando.', 'ok');
    return;
  }
  const m = $('#modal .modal');
  if (m) m.classList.toggle('modal-minimizado');
}
function maximizarModal() {
  const m = $('#modal .modal');
  if (!m) return;
  m.classList.remove('modal-minimizado');
  const max = m.classList.toggle('modal-maximizado');
  const btnMax = $('#modal-maximizar');
  if (btnMax) {
    btnMax.textContent = max ? '🗗' : '🗖';
    btnMax.title = max ? 'Restaurar tamaño anterior' : 'Ver en marco completo / Pantalla completa';
  }
}
function habilitarDragModal() {
  const wrap = $('#modal');
  const m = wrap.querySelector('.modal');
  const head = wrap.querySelector('.modal-head');
  if (!m || !head) return;

  // Botón de Marco Completo / Maximizar en la cabecera
  const controles = head.querySelector('.modal-controles');
  if (controles && !controles.querySelector('#modal-maximizar')) {
    const btnMax = document.createElement('button');
    btnMax.type = 'button';
    btnMax.className = 'modal-maximizar';
    btnMax.id = 'modal-maximizar';
    btnMax.title = 'Ver en marco completo / Restaurar tamaño (o doble clic en la barra superior)';
    btnMax.textContent = '🗖';
    btnMax.addEventListener('click', maximizarModal);
    const btnCerrar = controles.querySelector('#modal-cerrar');
    controles.insertBefore(btnMax, btnCerrar || null);
  }
  const btnMaxAct = head.querySelector('#modal-maximizar');
  if (btnMaxAct) {
    const isMax = m.classList.contains('modal-maximizado');
    btnMaxAct.textContent = isMax ? '🗗' : '🗖';
  }

  // Crear los 8 bordes y esquinas para estirar manualmente hacia todos los lados
  if (!m._resizeSetup) {
    m._resizeSetup = true;
    const dirs = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];
    dirs.forEach((dir) => {
      const h = document.createElement('div');
      h.className = `modal-rz-handle rz-${dir}`;
      h.dataset.rzDir = dir;
      h.title = 'Arrastra para estirar y ajustar el tamaño de la ventana';
      m.appendChild(h);
    });

    let rzState = null;
    const iniciarResize = (dir, clientX, clientY) => {
      const rect = m.getBoundingClientRect();
      m.classList.remove('modal-maximizado', 'modal-minimizado');
      const bMax = head.querySelector('#modal-maximizar');
      if (bMax) bMax.textContent = '🗖';
      wrap.classList.add('modal-draggable');
      m.classList.add('modal-resized');
      m.style.position = 'absolute';
      m.style.left = rect.left + 'px';
      m.style.top = rect.top + 'px';
      m.style.width = rect.width + 'px';
      m.style.height = rect.height + 'px';
      m.style.maxWidth = 'none';
      m.style.maxHeight = 'none';
      rzState = {
        dir,
        startX: clientX,
        startY: clientY,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      };
      ultimoArrastreModal = Date.now();
    };

    const moverResize = (clientX, clientY) => {
      if (!rzState) return;
      const dx = clientX - rzState.startX;
      const dy = clientY - rzState.startY;
      const minW = 340;
      const minH = 220;
      let newLeft = rzState.left;
      let newTop = rzState.top;
      let newW = rzState.width;
      let newH = rzState.height;

      if (rzState.dir.includes('e')) {
        newW = Math.max(minW, rzState.width + dx);
      }
      if (rzState.dir.includes('s')) {
        newH = Math.max(minH, rzState.height + dy);
      }
      if (rzState.dir.includes('w')) {
        const w = Math.max(minW, rzState.width - dx);
        newLeft = rzState.left + (rzState.width - w);
        newW = w;
      }
      if (rzState.dir.includes('n')) {
        const h = Math.max(minH, rzState.height - dy);
        newTop = Math.max(0, rzState.top + (rzState.height - h));
        newH = h;
      }

      m.style.left = newLeft + 'px';
      m.style.top = newTop + 'px';
      m.style.width = newW + 'px';
      m.style.height = newH + 'px';
      ultimoArrastreModal = Date.now();
    };

    const finResize = () => {
      if (rzState) {
        ultimoArrastreModal = Date.now();
        rzState = null;
      }
    };

    m.querySelectorAll('.modal-rz-handle').forEach((handle) => {
      handle.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        iniciarResize(handle.dataset.rzDir, e.clientX, e.clientY);
      });
      handle.addEventListener('touchstart', (e) => {
        if (!e.touches || !e.touches[0]) return;
        e.stopPropagation();
        iniciarResize(handle.dataset.rzDir, e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: true });
    });

    document.addEventListener('mousemove', (e) => {
      if (rzState) moverResize(e.clientX, e.clientY);
    });
    document.addEventListener('mouseup', finResize);
    document.addEventListener('touchmove', (e) => {
      if (rzState && e.touches && e.touches[0]) {
        moverResize(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: true });
    document.addEventListener('touchend', finResize);
  }

  let isDragging = false, startX = 0, startY = 0, origX = 0, origY = 0;
  if (head._dragSetup) return;
  head._dragSetup = true;
  head.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) return;
    maximizarModal();
  });
  head.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    if (m.classList.contains('modal-maximizado')) return;
    isDragging = true;
    // Switch to draggable mode
    if (!wrap.classList.contains('modal-draggable')) {
      const rect = m.getBoundingClientRect();
      wrap.classList.add('modal-draggable');
      m.style.position = 'absolute';
      m.style.left = rect.left + 'px';
      m.style.top = rect.top + 'px';
      m.style.width = rect.width + 'px';
    }
    startX = e.clientX;
    startY = e.clientY;
    origX = parseFloat(m.style.left) || 0;
    origY = parseFloat(m.style.top) || 0;
    ultimoArrastreModal = Date.now();
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    m.style.left = (origX + dx) + 'px';
    m.style.top = Math.max(0, origY + dy) + 'px';
    ultimoArrastreModal = Date.now();
  });
  document.addEventListener('mouseup', () => {
    if (isDragging) {
      ultimoArrastreModal = Date.now();
      isDragging = false;
    }
  });
  // Touch support for mobile
  head.addEventListener('touchstart', (e) => {
    if (e.target.closest('button')) return;
    if (m.classList.contains('modal-maximizado')) return;
    isDragging = true;
    const touch = e.touches[0];
    if (!wrap.classList.contains('modal-draggable')) {
      const rect = m.getBoundingClientRect();
      wrap.classList.add('modal-draggable');
      m.style.position = 'absolute';
      m.style.left = rect.left + 'px';
      m.style.top = rect.top + 'px';
      m.style.width = rect.width + 'px';
    }
    startX = touch.clientX;
    startY = touch.clientY;
    origX = parseFloat(m.style.left) || 0;
    origY = parseFloat(m.style.top) || 0;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!isDragging) return;
    const touch = e.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    m.style.left = (origX + dx) + 'px';
    m.style.top = Math.max(0, origY + dy) + 'px';
    ultimoArrastreModal = Date.now();
  }, { passive: true });
  document.addEventListener('touchend', () => {
    if (isDragging) {
      ultimoArrastreModal = Date.now();
      isDragging = false;
    }
  });
}

$('#modal-cerrar').addEventListener('click', cerrarModal);
$('#modal-minimizar').addEventListener('click', minimizarModal);
$('#modal').addEventListener('click', (e) => {
  if (e.target.id !== 'modal') return;
  if (Date.now() - ultimoArrastreModal < 300) return;
  // Al hacer clic fuera de la ventana NO se cierra ni se borra lo que se está haciendo.
  // Brindamos una suave animación de atención visual (pulso/glow).
  const m = $('#modal .modal');
  if (m) {
    m.classList.remove('modal-atencion');
    void m.offsetWidth; // reiniciar animación
    m.classList.add('modal-atencion');
    setTimeout(() => { if (m) m.classList.remove('modal-atencion'); }, 320);
  }
});

/* ==================================================================
   INYECCION de estilos, menu, vistas y area de impresion
   (para no tener que editar index.html ni styles.css)
   ================================================================== */
// Reglas ultraligeras EXCLUSIVAS para el documento impreso (solo se aplican dentro del iframe de impresión
// y dentro de @media print; NUNCA en pantalla para no alterar el tema oscuro de la aplicación).
const CSS_DOC_IMPRESION_REGLAS = `
  * { box-sizing: border-box; box-shadow: none !important; text-shadow: none !important; filter: none !important; backdrop-filter: none !important; }
  html, body { background: #ffffff !important; background-image: none !important; color: #000000 !important; margin: 0 !important; padding: 0 !important; height: auto !important; min-height: 0 !important; overflow: visible !important; font-family: Arial, Helvetica, sans-serif; }
  .doc { color: #111111; font-family: Arial, Helvetica, sans-serif; padding: 0 0 8mm 0; max-width: none; margin: 0; background: #ffffff; }
  .doc-head { display: flex; align-items: center; gap: 16px; border-bottom: 2px solid #0a1a3a; padding-bottom: 10px; }
  .doc-logo { width: 130px; height: 64px; object-fit: contain; background: #ffffff; }
  .doc-emp h1 { font-size: 20px; margin: 0; color: #0a1a3a; }
  .doc-emp p { margin: 2px 0; font-size: 11px; color: #222222; }
  .doc-titulo { text-align: center; font-size: 16px; margin: 14px 0 10px; color: #0a1a3a; letter-spacing: 0.4px; page-break-after: avoid; break-after: avoid; }
  .doc-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 22px; font-size: 12px; margin-bottom: 12px; }
  .doc-meta b { color: #0a1a3a; }
  .doc-sub { font-size: 13px; color: #0a1a3a; margin: 16px 0 4px; border-bottom: 1.5px solid #334155; padding-bottom: 3px; page-break-after: avoid; break-after: avoid; }
  .doc-rango { font-size: 11px; color: #444444; margin-bottom: 6px; }
  .doc-head-inv { display: flex; align-items: center; justify-content: space-between; gap: 14px; border-bottom: 2px solid #0a1a3a; padding-bottom: 10px; margin-bottom: 12px; }
  .doc-head-inv-izq { display: flex; align-items: center; gap: 14px; }
  .doc-head-inv-der { text-align: right; font-size: 10.5px; color: #1e293b; line-height: 1.4; min-width: 175px; border-left: 1.5px solid #94a3b8; padding-left: 12px; }
  .doc-emblema-wrap { display: inline-flex; align-items: center; gap: 6px; margin-bottom: 4px; padding: 3px 8px; border: 1.5px solid #0a1a3a; }
  .doc-meta-box { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 20px; font-size: 11px; border: 1px solid #64748b; padding: 8px 12px; margin-bottom: 12px; page-break-inside: avoid; break-inside: avoid; }
  .doc-meta-box b { color: #0a1a3a; }
  .doc-kpi-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-bottom: 12px; page-break-inside: avoid; break-inside: avoid; }
  .doc-kpi-card { border: 1px solid #64748b; border-top: 2.5px solid #0a1a3a; padding: 6px 4px; text-align: center; background: #ffffff; page-break-inside: avoid; break-inside: avoid; }
  .doc-kpi-card.alerta { border-top-color: #b45309; }
  .doc-kpi-card.peligro { border-top-color: #b91c1c; }
  .doc-kpi-card.ok { border-top-color: #15803d; }
  .doc-kpi-val { font-size: 15px; font-weight: 800; color: #000000; line-height: 1.15; }
  .doc-kpi-lbl { font-size: 9px; color: #334155; margin-top: 2px; text-transform: uppercase; }
  .doc-inv-cat { margin-top: 12px; margin-bottom: 10px; }
  .doc-inv-cat-head { display: flex; justify-content: space-between; align-items: center; border: 1px solid #334155; border-bottom: 2px solid #0a1a3a; background: #ffffff; color: #0a1a3a; padding: 5px 8px; font-size: 11.5px; font-weight: 800; page-break-after: avoid; break-after: avoid; }
  .doc-inv-cat-head span.sub { font-size: 10px; font-weight: bold; color: #334155; }
  .doc-tabla { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 4px; page-break-inside: auto; }
  .doc-tabla th { border: 1px solid #475569; border-bottom: 2px solid #0a1a3a; background: #ffffff; color: #0a1a3a; padding: 6px 7px; text-align: left; font-weight: 700; }
  .doc-tabla td { border: 1px solid #94a3b8; padding: 5px 7px; color: #111111; }
  .doc-tabla tr, .doc-tabla td, .doc-tabla th { page-break-inside: avoid; break-inside: avoid; }
  .doc-tabla thead { display: table-header-group; }
  .doc-tabla tfoot { display: table-footer-group; }
  .doc-tabla-inv { width: 100%; border-collapse: collapse; font-size: 10.5px; margin-top: 0; }
  .doc-tabla-inv th { border: 1px solid #475569; border-bottom: 1.8px solid #0a1a3a; background: #ffffff; color: #0a1a3a; font-weight: 700; padding: 5px 5px; text-align: left; font-size: 9.5px; text-transform: uppercase; }
  .doc-tabla-inv td { border: 1px solid #94a3b8; padding: 4px 5px; vertical-align: top; color: #111111; }
  .doc-tabla-inv td.num, .doc-tabla-inv th.num { text-align: right; white-space: nowrap; }
  .doc-tabla-inv td.cen, .doc-tabla-inv th.cen { text-align: center; white-space: nowrap; }
  .doc-badge-est { display: inline-block; padding: 1px 4px; font-size: 8.5px; font-weight: 700; border: 1px solid #475569; }
  .doc-badge-ok { color: #166534; border-color: #166534; }
  .doc-badge-bajo { color: #92400e; border-color: #b45309; }
  .doc-badge-cero { color: #991b1b; border-color: #b91c1c; }
  .doc-nota { margin-top: 10px; font-size: 11.5px; color: #222222; }
  .doc-firmas { display: flex; gap: 48px; justify-content: space-around; margin-top: 56px; page-break-inside: avoid; break-inside: avoid; }
  .doc-firma { text-align: center; flex: 1; max-width: 260px; }
  .doc-firma .linea { border-top: 1.4px solid #222222; margin-bottom: 5px; }
  .doc-firma .rol { font-size: 10.5px; color: #444444; }
  .doc-firma .nombre { font-size: 12px; font-weight: bold; color: #111111; }
  .doc-pie-control { margin-top: 16px; padding-top: 6px; border-top: 1px solid #94a3b8; display: flex; justify-content: space-between; font-size: 9.5px; color: #475569; page-break-inside: avoid; break-inside: avoid; }
  .grafico-barras { margin: 8px 0 4px; font-size: 12px; page-break-inside: avoid; break-inside: avoid; }
  .gb-eje { font-size: 11px; color: #555555; margin-bottom: 6px; }
  .gb-row { display: grid; grid-template-columns: 170px 1fr 72px; gap: 8px; align-items: center; margin-bottom: 5px; page-break-inside: avoid; break-inside: avoid; }
  .gb-lab { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .gb-track { border: 1px solid #94a3b8; height: 12px; background: #ffffff; }
  .gb-fill { background: #0d6efd; height: 10px; }
  .gb-val { text-align: right; font-weight: bold; }
  .gb-svg { display: block; width: 100%; height: auto; max-width: 720px; margin-top: 2px; }
`;

const CSS_DOC_IMPRESION_LIGERA = `
  @page { size: letter portrait; margin: 15mm 13mm 22mm 13mm; }
  ${CSS_DOC_IMPRESION_REGLAS}
`;

function inyectarExtras() {
  // ---- Estilos nuevos (impresion + componentes) ----
  const css = `
  #print-area { display: none; }
  @page { size: letter portrait; margin: 15mm 13mm 22mm 13mm; }
  @media print {
    .app, .login-wrap, .modal-wrap, .toast, .ai-widget, .ai-panel, #barra-ventanas, .vt-quick-menu, .ctx-menu { display: none !important; }
    #print-frame { visibility: hidden !important; position: absolute !important; left: -10000px !important; width: 0 !important; height: 0 !important; }
    #print-area { display: block !important; width: 100% !important; }
    ${CSS_DOC_IMPRESION_REGLAS}
  }
  .grafico-barras { margin:8px 0 4px; font-size:12px; }
  .gb-eje { font-size:11px; opacity:.7; margin-bottom:6px; }
  .gb-row { display:grid; grid-template-columns:170px 1fr 72px; gap:8px; align-items:center; margin-bottom:5px; }
  .gb-lab { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .gb-track { background:rgba(120,120,120,0.25); border-radius:4px; height:14px; }
  .gb-fill { background:#0d6efd; height:14px; border-radius:4px; }
  .gb-val { text-align:right; font-weight:bold; }
  .gb-svg { display:block; width:100%; height:auto; max-width:720px; margin-top:2px; }
  .chk { display:inline-flex; align-items:center; gap:6px; font-size:12.5px; color:var(--texto-dim); }
  .chk input { width:auto; }
  .doc-firma .linea { border-top:1.6px solid #333; margin-bottom:6px; }
  .doc-firma .rol { font-size:11px; color:#666; }
  .doc-firma .nombre { font-size:13px; font-weight:bold; color:#111; }
  .orden-items { margin:6px 0 4px; }
  .orden-item-row { display:grid; grid-template-columns: 1fr auto 42px; gap:8px; margin-bottom:10px; align-items:end; }
  .orden-item-row.con-req-dev { grid-template-columns: 1fr auto auto 42px; }
  .orden-item-row .btn-icon { height:38px; }
  .orden-cant-box { display:flex; gap:5px; align-items:center; }
  .orden-cant-box input[data-campo="cantidad"] { width:105px; }
  .orden-cant-box select[data-campo="unidad"] { width:116px; font-size:12px; font-weight:700; padding:7px 6px; border-color:rgba(0,200,255,0.45); color:#7dd3fc; }
  .mat-rollo-hint { font-size:11px; color:#7dd3fc; margin-top:2px; line-height:1.35; }
  @media (max-width:640px) {
    .orden-item-row, .orden-item-row.con-req-dev { grid-template-columns: 1fr; }
    .orden-cant-box input[data-campo="cantidad"], .orden-cant-box select[data-campo="unidad"] { flex:1; width:auto; }
  }
  .orden-add { margin-top:4px; }
  .orden-total { font-size:12.5px; color:var(--texto-dim); margin-top:6px; }
  .mat-picker { display:flex; flex-direction:column; gap:5px; min-width:0; }
  .mat-picker .mat-filtro { font-size:12px; padding:7px 9px; }
  .orden-aviso { background:rgba(46,204,113,0.12); border:1px solid rgba(46,204,113,0.35); color:#c9f0d8; border-radius:8px; padding:9px 12px; font-size:12.5px; margin-bottom:12px; }
  .link-btn { background:none; border:none; color:#4da3ff; cursor:pointer; text-decoration:underline; font-size:12.5px; padding:0; }
  /* --- Modal draggable, minimizable, maximizable & 8-way resizable --- */
  .modal { position:relative; display:flex; flex-direction:column; max-width:96vw; max-height:92vh; overflow:visible !important; }
  .modal-head { flex:0 0 auto; cursor:move; user-select:none; }
  .modal-body { flex:1 1 auto; min-height:0; overflow-y:auto; overflow-x:hidden; }
  .modal-wrap.modal-draggable { align-items:flex-start; justify-content:flex-start; pointer-events:none; }
  .modal-wrap.modal-draggable .modal { pointer-events:all; position:absolute; cursor:default; margin:0; }
  .modal-head .modal-controles { display:flex; gap:6px; align-items:center; }
  .modal-head .modal-minimizar, .modal-head .modal-maximizar { background:none; border:none; color:var(--texto-dim); font-size:16px; cursor:pointer; padding:2px 6px; border-radius:6px; transition:all 0.15s ease; }
  .modal-head .modal-minimizar:hover, .modal-head .modal-maximizar:hover { color:var(--cian); background:rgba(0,200,255,0.1); }
  .modal.modal-minimizado { overflow:hidden !important; }
  .modal.modal-minimizado .modal-body, .modal.modal-minimizado .modal-rz-handle { display:none !important; }
  .modal.modal-minimizado { max-height:56px !important; height:56px !important; min-height:auto !important; resize:none; }
  .modal.modal-maximizado { position:fixed !important; left:8px !important; top:8px !important; width:calc(100vw - 16px) !important; height:calc(100vh - 16px) !important; max-width:none !important; max-height:none !important; border-radius:12px !important; z-index:80; }
  @keyframes modal-atencion {
    0% { transform: scale(1); box-shadow: var(--sombra); }
    50% { transform: scale(1.012); box-shadow: 0 0 0 3px rgba(0,200,255,0.45), 0 22px 50px rgba(0,0,0,0.8); }
    100% { transform: scale(1); box-shadow: var(--sombra); }
  }
  @keyframes modal-atencion-max {
    0% { box-shadow: inset 0 0 0 0 rgba(0,200,255,0); }
    50% { box-shadow: inset 0 0 0 3px rgba(0,200,255,0.6), 0 0 25px rgba(0,200,255,0.4); }
    100% { box-shadow: inset 0 0 0 0 rgba(0,200,255,0); }
  }
  .modal.modal-atencion { animation: modal-atencion 0.28s cubic-bezier(0.2, 0.8, 0.2, 1); }
  .modal.modal-maximizado.modal-atencion { animation: modal-atencion-max 0.28s cubic-bezier(0.2, 0.8, 0.2, 1); }
  .modal-rz-handle { position:absolute; z-index:30; user-select:none; transition:background 0.15s ease; }
  .modal-rz-handle:hover { background:rgba(0,200,255,0.28); }
  .modal-rz-handle.rz-n { top:-5px; left:12px; right:12px; height:10px; cursor:ns-resize; border-radius:4px; }
  .modal-rz-handle.rz-s { bottom:-5px; left:12px; right:12px; height:10px; cursor:ns-resize; border-radius:4px; }
  .modal-rz-handle.rz-e { right:-5px; top:12px; bottom:12px; width:10px; cursor:ew-resize; border-radius:4px; }
  .modal-rz-handle.rz-w { left:-5px; top:12px; bottom:12px; width:10px; cursor:ew-resize; border-radius:4px; }
  .modal-rz-handle.rz-nw { top:-6px; left:-6px; width:16px; height:16px; cursor:nwse-resize; border-radius:4px; }
  .modal-rz-handle.rz-ne { top:-6px; right:-6px; width:16px; height:16px; cursor:nesw-resize; border-radius:4px; }
  .modal-rz-handle.rz-sw { bottom:-6px; left:-6px; width:16px; height:16px; cursor:nesw-resize; border-radius:4px; }
  .modal-rz-handle.rz-se { bottom:-4px; right:-4px; width:18px; height:18px; cursor:nwse-resize; border-radius:0 0 14px 0; background:linear-gradient(135deg, transparent 50%, rgba(0,200,255,0.45) 50%); }
  .modal-rz-handle.rz-se:hover { background:linear-gradient(135deg, transparent 40%, #00c8ff 40%); }
  .ia-scan-grid { display:grid; grid-template-columns:minmax(280px, 0.85fr) minmax(360px, 1.35fr); gap:14px; align-items:start; }
  .ia-scan-grid > div { min-width:0; }
  @media (max-width: 780px) { .ia-scan-grid { grid-template-columns: 1fr !important; } }
  /* --- Responsive --- */
  @media (max-width: 900px) {
    .app { grid-template-columns: 1fr !important; }
    .sidebar { position:fixed; left:-280px; top:0; bottom:0; width:264px; z-index:60; transition:left .25s ease; box-shadow:4px 0 20px rgba(0,0,0,0.5); }
    .sidebar.sidebar-open { left:0; }
    .sidebar-overlay { display:none; position:fixed; inset:0; z-index:55; background:rgba(0,0,0,0.4); }
    .sidebar-overlay.activo { display:block; }
    .topbar { padding-left:12px; }
    .btn-menu-hamburger { display:flex !important; align-items:center; justify-content:center; background:none; border:1px solid var(--linea); color:var(--texto); border-radius:8px; width:38px; height:38px; font-size:20px; margin-right:10px; cursor:pointer; }
    .contenido { padding:0 12px 30px; }
    .barra-acciones { flex-wrap:wrap; }
    .cards { grid-template-columns:1fr 1fr !important; }
    .grid-2, .cards-reportes { grid-template-columns:1fr !important; }
    .form-grid { grid-template-columns:1fr !important; }
    .doc-meta { grid-template-columns:1fr !important; }
    .doc-firmas { flex-direction:column; gap:30px; align-items:center; }
    .orden-item-row { grid-template-columns:1fr 90px 38px !important; }
    .tabla { font-size:12px; }
    .tabla thead th, .tabla tbody td { padding:8px 6px; }
    .modal { width:96vw !important; max-width:96vw !important; }
  }
  @media (max-width: 600px) {
    .cards { grid-template-columns:1fr !important; }
    .topbar h2 { font-size:16px; }
    .topbar-proyecto { display:none; }
    .barra-acciones { gap:6px; }
    .barra-acciones .btn-primary, .barra-acciones .btn-ghost { font-size:12px; padding:8px 10px; }
    .select, .input-buscar { min-width:0 !important; width:100%; font-size:12px; padding:9px 10px; }
    .tabla thead th, .tabla tbody td { padding:6px 4px; font-size:11px; }
    .acciones-cel { flex-wrap:wrap; }
  }
  /* --- Filtro tipo material en responsables --- */
  #filtro-tipo-resp { min-width:160px; }
  /* --- Campo fecha en modales --- */
  .fecha-picker { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  .fecha-picker input[type="datetime-local"] { flex:1; min-width:180px; }
  .fecha-picker .btn-ahora { font-size:11.5px; padding:7px 12px; white-space:nowrap; }
  /* --- Asistente de voz (legacy removed - new widget in initAsistente) --- */
  .kit-cargar { display:flex; gap:8px; margin:0 0 10px; }
  .kit-cargar select { flex:1; min-width:0; }
  .tipo-badge { font-size:10.5px; font-weight:700; padding:3px 9px; border-radius:6px; }
  .tipo-badge.salida { background:rgba(255,84,112,0.15); color:#ff9db0; }
  .tipo-badge.entrada { background:rgba(46,204,113,0.15); color:#7ee6a8; }
  .tipo-badge.devolucion { background:rgba(255,176,32,0.15); color:#ffd08a; }
  .estado-badge { font-size:10.5px; font-weight:700; padding:3px 9px; border-radius:6px; }
  .estado-badge.pendiente { background:rgba(255,176,32,0.18); color:#ffd08a; }
  .estado-badge.recibido { background:rgba(46,204,113,0.15); color:#7ee6a8; }
  .estado-badge.completado { background:rgba(120,160,220,0.15); color:#9fc2ef; }
  .estado-badge.falta { background:rgba(255,84,112,0.18); color:#ff9db0; }
  .estado-badge.adicion { background:rgba(46,204,113,0.15); color:#7ee6a8; }
  .estado-badge.mixto { background:rgba(255,176,32,0.18); color:#ffd08a; }
  .estado-badge.disponible { background:rgba(46,204,113,0.15); color:#7ee6a8; }
  .estado-badge.en_uso { background:rgba(77,163,255,0.18); color:#9fc2ef; }
  .estado-badge.mantenimiento { background:rgba(255,176,32,0.18); color:#ffd08a; }
  .estado-badge.baja { background:rgba(255,84,112,0.18); color:#ff9db0; }
  .estado-badge.devolucion_completada { background:rgba(46,204,113,0.15); color:#7ee6a8; }
  .estado-badge.devolucion_parcial { background:rgba(255,176,32,0.18); color:#ffd08a; }
  .rec-sub { display:block; font-size:12px; color:var(--texto-dim); font-weight:700; margin:0 0 8px; }
  .rec-row { display:grid; grid-template-columns:1fr 130px; gap:10px; align-items:center; margin-bottom:8px; }
  .rec-row .rec-mat { align-self:center; }
  .adic-row { margin-bottom:10px; }
  .adic-linea { display:grid; grid-template-columns:1fr 120px 42px; gap:8px; align-items:end; }
  .adic-nuevo { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:8px; padding:10px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); border-radius:8px; }
  .rec-adic-tit { font-size:12px; color:var(--texto-dim); margin:10px 0 6px; font-weight:600; }
  tr.grupo-row { cursor:pointer; }
  tr.grupo-row:hover { background:rgba(255,255,255,0.03); }
  tr.grupo-row .caret { display:inline-block; transition:transform .15s ease; color:var(--texto-mute); font-size:11px; margin-right:4px; }
  tr.grupo-row.abierto .caret { transform:rotate(90deg); }
  tr.grupo-detalle > td { padding:0 0 0 26px; background:rgba(0,0,0,0.18); }
  .tabla-detalle { width:100%; border-collapse:collapse; font-size:12.5px; }
  .tabla-detalle th, .tabla-detalle td { padding:6px 12px; border-bottom:1px solid rgba(255,255,255,0.06); text-align:left; }
  .tabla-detalle th.der, .tabla-detalle td.der { text-align:right; }
  .tabla-detalle th { color:var(--texto-dim); font-weight:600; }
  .mov-hint { font-size:12px; color:var(--texto-dim); padding:8px 4px 12px; }
  tr.inv-tipo > td { background:rgba(77,163,255,0.10); color:#dce9ff; font-weight:700; font-size:13px; padding:9px 12px; letter-spacing:.3px; }
  tr.inv-clase > td { background:rgba(255,255,255,0.03); color:var(--texto-dim); font-weight:600; font-size:12px; padding:6px 12px 6px 26px; }
  tr.inv-tipo, tr.inv-clase { cursor:pointer; }
  tr.inv-tipo:hover > td, tr.inv-clase:hover > td { filter:brightness(1.15); }
  tr.inv-tipo .caret, tr.inv-clase .caret { display:inline-block; transition:transform .15s ease; color:var(--texto-mute); font-size:11px; margin-right:2px; }
  tr.inv-tipo.abierto .caret, tr.inv-clase.abierto .caret { transform:rotate(90deg); }
  tr.inv-vacio-grupo > td { color:var(--texto-mute); font-size:12px; font-style:italic; padding:8px 12px 8px 26px; }
  .cat-lista { display:flex; flex-direction:column; gap:6px; max-height:300px; overflow:auto; }
  .cat-item { display:flex; align-items:center; justify-content:space-between; gap:10px; background:rgba(255,255,255,0.03); border-radius:8px; padding:8px 12px; font-size:13px; }
  .cat-base { font-size:10.5px; color:var(--texto-mute); border:1px solid rgba(255,255,255,0.12); border-radius:5px; padding:2px 7px; }
  .conteo { color:var(--texto-mute); font-weight:400; font-size:11.5px; }
  .ctx-menu { position:fixed; z-index:1000; background:#0f1830; border:1px solid rgba(255,255,255,0.12); border-radius:10px; padding:6px; box-shadow:0 12px 30px rgba(0,0,0,0.5); min-width:210px; }
  .ctx-menu .ctx-titulo { font-size:11.5px; color:var(--texto-mute); padding:6px 10px 8px; border-bottom:1px solid rgba(255,255,255,0.08); margin-bottom:4px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .ctx-menu button { display:block; width:100%; text-align:left; background:none; border:none; color:var(--texto); padding:9px 10px; border-radius:7px; cursor:pointer; font-size:13px; }
  .ctx-menu button:hover { background:rgba(255,255,255,0.06); }
  .ctx-menu button.peligro { color:#ff9db0; }
  /* --- Franja separadora de dia en Ordenes (azul claro sutil + grabado FV INGENIERIA + desplegable) --- */
  tr.ord-dia-sep {
    cursor: pointer;
  }
  tr.ord-dia-sep > td {
    padding: 5px 14px !important;
    background: linear-gradient(90deg, rgba(56, 189, 248, 0.16) 0%, rgba(14, 165, 233, 0.08) 50%, rgba(56, 189, 248, 0.14) 100%) !important;
    border-top: 1px solid rgba(125, 211, 252, 0.32) !important;
    border-bottom: 1px solid rgba(56, 189, 248, 0.22) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07), inset 0 -1px 0 rgba(0, 0, 0, 0.35);
    user-select: none;
    transition: background 0.18s ease, border-color 0.18s ease;
  }
  tr.ord-dia-sep:hover > td {
    background: linear-gradient(90deg, rgba(56, 189, 248, 0.24) 0%, rgba(14, 165, 233, 0.13) 50%, rgba(56, 189, 248, 0.20) 100%) !important;
    border-top-color: rgba(125, 211, 252, 0.5) !important;
  }
  .ord-dia-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 18px;
  }
  .ord-dia-izq {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 11.5px;
    font-weight: 700;
    color: #bae6fd;
    letter-spacing: 0.4px;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.55);
  }
  .ord-dia-caret {
    display: inline-block;
    font-size: 11px;
    color: #38bdf8;
    transition: transform 0.18s ease;
    line-height: 1;
  }
  tr.ord-dia-sep.cerrado .ord-dia-caret {
    transform: rotate(-90deg);
    color: #7dd3fc;
  }
  tr.ord-dia-sep.cerrado .ord-dia-dot {
    opacity: 0.45;
    box-shadow: none;
  }
  .ord-dia-izq .ord-dia-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #38bdf8;
    box-shadow: 0 0 8px #38bdf8;
    transition: opacity 0.18s ease, box-shadow 0.18s ease;
  }
  .ord-dia-izq .ord-dia-cnt {
    font-size: 10.5px;
    font-weight: 600;
    color: #7dd3fc;
    background: rgba(14, 165, 233, 0.16);
    border: 1px solid rgba(125, 211, 252, 0.25);
    padding: 1px 7px;
    border-radius: 999px;
  }
  .ord-dia-linea {
    flex: 1;
    height: 1px;
    background: linear-gradient(90deg, rgba(125, 211, 252, 0.28), rgba(125, 211, 252, 0.08) 60%, rgba(125, 211, 252, 0.25));
  }
  .ord-dia-grabado {
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 3.2px;
    text-transform: uppercase;
    color: rgba(186, 230, 253, 0.38);
    text-shadow: -1px -1px 0 rgba(2, 8, 23, 0.85), 1px 1px 0 rgba(255, 255, 255, 0.14);
    white-space: nowrap;
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
  }
  .chk-req-dev {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 8px;
    border-radius: 7px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.03);
    color: var(--texto-dim);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    flex: none;
    user-select: none;
    transition: all 0.16s ease;
  }
  .chk-req-dev:hover {
    border-color: rgba(245, 158, 11, 0.55);
    color: #fde68a;
  }
  .chk-req-dev.activo {
    border-color: rgba(245, 158, 11, 0.85);
    background: rgba(245, 158, 11, 0.18);
    color: #fcd34d;
    box-shadow: 0 0 10px rgba(245, 158, 11, 0.15);
  }
  .chk-req-dev input[type="checkbox"] {
    width: 14px !important;
    height: 14px !important;
    margin: 0 !important;
    padding: 0 !important;
    accent-color: #f59e0b;
    cursor: pointer;
    flex: none;
  }
  .doc-tabla tr[data-req-dev="1"] td:nth-child(2)::after {
    content: "  ⚠️ [REQ. DEVOLUCIÓN]";
    color: #c0392b;
    font-weight: 700;
    font-size: 11px;
  }
  .btn-ia-scan {
    background: linear-gradient(135deg, rgba(0, 200, 255, 0.14), rgba(99, 102, 241, 0.18)) !important;
    border: 1px solid rgba(0, 200, 255, 0.45) !important;
    color: #7dd3fc !important;
    font-weight: 700 !important;
    transition: all 0.2s ease !important;
  }
  .btn-ia-scan:hover {
    background: linear-gradient(135deg, rgba(0, 200, 255, 0.26), rgba(99, 102, 241, 0.3)) !important;
    border-color: #00c8ff !important;
    color: #fff !important;
    box-shadow: 0 4px 16px rgba(0, 200, 255, 0.25);
  }
  .ia-dropzone {
    border: 2px dashed rgba(0, 200, 255, 0.38);
    border-radius: 12px;
    background: rgba(0, 200, 255, 0.04);
    padding: 14px;
    text-align: center;
    cursor: pointer;
    transition: all 0.2s ease;
  }
  .ia-dropzone:hover, .ia-dropzone.dragover {
    border-color: #00c8ff;
    background: rgba(0, 200, 255, 0.1);
  }
  .ia-conf-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    white-space: nowrap;
  }
  .ia-conf-alta { background: rgba(16, 185, 129, 0.18); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.35); }
  .ia-conf-media { background: rgba(245, 158, 11, 0.18); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.35); }
  .ia-conf-baja { background: rgba(244, 63, 94, 0.18); color: #fda4af; border: 1px solid rgba(244, 63, 94, 0.35); }
  .ord-th-sort {
    cursor: pointer;
    user-select: none;
    transition: all 0.15s ease;
    position: relative;
    white-space: nowrap;
  }
  .ord-th-sort:hover {
    color: #00c8ff !important;
    background: rgba(0, 200, 255, 0.08);
  }
  .ord-th-sort.activo {
    color: #00c8ff !important;
    background: rgba(0, 200, 255, 0.12);
  }
  .ord-sort-ic {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    font-size: 10.5px;
    margin-left: 4px;
    opacity: 0.45;
    color: #7dd3fc;
  }
  .ord-th-sort:hover .ord-sort-ic,
  .ord-th-sort.activo .ord-sort-ic {
    opacity: 1;
  }
  .ord-sort-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    background: #00c8ff;
    color: #04122b;
    font-size: 9.5px;
    font-weight: 800;
  }
  .ord-controles-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-bottom: 10px;
    padding: 8px 12px;
    background: rgba(15, 23, 42, 0.65);
    border: 1px solid rgba(0, 200, 255, 0.16);
    border-radius: 10px;
  }
  .ord-dd-wrap {
    position: relative;
  }
  .ord-dd-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.04);
    color: #cbd5e1;
    font-size: 12px;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  }
  .ord-dd-btn:hover {
    border-color: rgba(0, 200, 255, 0.5);
    color: #fff;
  }
  .ord-dd-btn.con-filtro {
    border-color: #00c8ff;
    background: rgba(0, 200, 255, 0.14);
    color: #7dd3fc;
    font-weight: 700;
  }
  .ord-dd-menu {
    position: absolute;
    top: calc(100% + 5px);
    left: 0;
    z-index: 80;
    min-width: 230px;
    max-width: 310px;
    background: #07142b;
    border: 1px solid rgba(0, 200, 255, 0.4);
    border-radius: 10px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.7);
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .ord-dd-menu[hidden] {
    display: none !important;
  }
  .ord-dd-lista {
    max-height: 210px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .ord-dd-item {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 4px 6px;
    border-radius: 6px;
    font-size: 12px;
    color: #e2e8f0;
    cursor: pointer;
  }
  .ord-dd-item:hover {
    background: rgba(0, 200, 255, 0.12);
  }
  .ord-dd-item input {
    width: auto;
    margin: 0;
    accent-color: #00c8ff;
  }
  .ord-sel-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 14px;
    margin-bottom: 10px;
    background: linear-gradient(90deg, rgba(0, 200, 255, 0.16), rgba(16, 185, 129, 0.14));
    border: 1px solid rgba(0, 200, 255, 0.45);
    border-radius: 10px;
  }
  .ord-sel-bar[hidden] {
    display: none !important;
  }
  tr.grupo-row.ord-fila-sel {
    background: rgba(0, 200, 255, 0.11) !important;
  }
  /* --- Roles, Modo Solo Lectura y Panel de Usuarios --- */
  .rol-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.2px;
    white-space: nowrap;
  }
  .rol-pill.admin {
    background: rgba(0, 200, 255, 0.16);
    color: #7dd3fc;
    border: 1px solid rgba(0, 200, 255, 0.42);
  }
  .rol-pill.editor {
    background: rgba(16, 185, 129, 0.16);
    color: #6ee7b7;
    border: 1px solid rgba(16, 185, 129, 0.42);
  }
  .rol-pill.lector {
    background: rgba(245, 158, 11, 0.15);
    color: #fcd34d;
    border: 1px solid rgba(245, 158, 11, 0.38);
  }
  .rol-pill.bloqueado {
    background: rgba(244, 63, 94, 0.16);
    color: #fda4af;
    border: 1px solid rgba(244, 63, 94, 0.42);
  }
  .banner-solo-lectura {
    display: none;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0 0 14px 0;
    padding: 9px 14px;
    border-radius: 10px;
    background: rgba(245, 158, 11, 0.1);
    border: 1px solid rgba(245, 158, 11, 0.32);
    color: #fde68a;
    font-size: 12.5px;
  }
  body.modo-solo-lectura .banner-solo-lectura {
    display: flex;
  }
  body:not(.es-admin) .solo-admin {
    display: none !important;
  }
  .solo-lectura-ver {
    display: none !important;
  }
  body.modo-solo-lectura .solo-lectura-ver {
    display: inline-flex !important;
  }
  body.modo-solo-lectura .topbar-multitask-btn,
  body.modo-solo-lectura #barra-ventanas,
  body.modo-solo-lectura .menu-item[data-vista="importar"],
  body.modo-solo-lectura #btn-nuevo-material,
  body.modo-solo-lectura #btn-nueva-categoria,
  body.modo-solo-lectura #btn-escanear-ia-inv,
  body.modo-solo-lectura #btn-nuevo-mov,
  body.modo-solo-lectura #btn-ir-ordenes,
  body.modo-solo-lectura [data-nueva-orden],
  body.modo-solo-lectura #btn-escanear-ia-ord,
  body.modo-solo-lectura #ord-btn-del-sel,
  body.modo-solo-lectura #btn-nuevo-kit,
  body.modo-solo-lectura #btn-nueva-herr,
  body.modo-solo-lectura #btn-gestionar-contratos,
  body.modo-solo-lectura .btn-ia-scan,
  body.modo-solo-lectura .ai-fab-cam,
  body.modo-solo-lectura #ai-chat-cam,
  body.modo-solo-lectura [data-mov],
  body.modo-solo-lectura [data-marcar-frentes],
  body.modo-solo-lectura [data-duplicar],
  body.modo-solo-lectura [data-editar],
  body.modo-solo-lectura [data-eliminar],
  body.modo-solo-lectura [data-del-grupo],
  body.modo-solo-lectura [data-del-mov],
  body.modo-solo-lectura [data-recibir],
  body.modo-solo-lectura [data-devolver-herr],
  body.modo-solo-lectura [data-repetir],
  body.modo-solo-lectura [data-del-orden],
  body.modo-solo-lectura [data-usar-kit],
  body.modo-solo-lectura [data-duplicar-kit],
  body.modo-solo-lectura [data-editar-kit],
  body.modo-solo-lectura [data-del-kit],
  body.modo-solo-lectura [data-herr-editar],
  body.modo-solo-lectura .btn-devolver-directa,
  body.modo-solo-lectura .btn-devolver-item-orden,
  body.modo-solo-lectura #doc-regresar-orden {
    display: none !important;
  }
  /* --- Pre-asignacion de Frentes en Stock (Tableros y Protecciones) --- */
  tr.inv-fila-tablero {
    cursor: pointer;
    transition: background 0.16s ease;
  }
  tr.inv-fila-tablero:hover > td {
    background: rgba(0, 200, 255, 0.055);
  }
  tr.inv-fila-tablero.inv-tablero-abierto > td {
    background: rgba(0, 200, 255, 0.09);
    border-bottom-color: rgba(0, 200, 255, 0.25);
  }
  .tablero-resumen-inline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin-top: 4px;
  }
  .tb-pill-marcado {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1.5px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    background: rgba(0, 200, 255, 0.15);
    color: #7dd3fc;
    border: 1px solid rgba(0, 200, 255, 0.38);
  }
  .tb-pill-frente {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1.5px 7px;
    border-radius: 6px;
    font-size: 10.5px;
    font-weight: 700;
    background: rgba(59, 130, 246, 0.16);
    color: #bae6fd;
    border: 1px solid rgba(96, 165, 250, 0.34);
  }
  .tb-pill-libre {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1.5px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    background: rgba(16, 185, 129, 0.13);
    color: #6ee7b7;
    border: 1px solid rgba(16, 185, 129, 0.3);
  }
  .tb-pill-neutro {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1.5px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    color: #94a3b8;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.1);
  }
  .tb-caret-inline {
    font-size: 10.5px;
    color: #38bdf8;
    font-weight: 600;
    margin-left: 2px;
    opacity: 0.9;
  }
  tr.inv-frentes-detalle > td {
    padding: 10px 14px 14px 26px !important;
    background: rgba(3, 12, 30, 0.72) !important;
    border-bottom: 1px solid rgba(0, 200, 255, 0.24) !important;
  }
  .tb-inline-panel {
    background: linear-gradient(145deg, rgba(9, 25, 56, 0.92), rgba(4, 14, 34, 0.96));
    border: 1px solid rgba(0, 200, 255, 0.28);
    border-radius: 12px;
    padding: 12px 14px;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 8px 22px rgba(0, 0, 0, 0.35);
  }
  .tb-inline-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding-bottom: 9px;
    margin-bottom: 10px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .tb-unit-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(215px, 1fr));
    gap: 8px;
  }
  .tb-unit-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 9px 11px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.1);
    transition: transform 0.14s ease, border-color 0.14s ease;
  }
  .tb-unit-card.asignada {
    background: linear-gradient(135deg, rgba(0, 200, 255, 0.11), rgba(37, 99, 235, 0.1));
    border-color: rgba(0, 200, 255, 0.38);
  }
  .tb-unit-card.libre {
    background: rgba(16, 185, 129, 0.05);
    border-color: rgba(16, 185, 129, 0.22);
  }
  .tb-unit-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .tb-unit-num {
    font-size: 10.5px;
    font-weight: 800;
    letter-spacing: 0.4px;
    text-transform: uppercase;
    padding: 2px 7px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.08);
    color: #cbd5e1;
  }
  .tb-unit-card.asignada .tb-unit-num {
    background: rgba(0, 200, 255, 0.22);
    color: #bae6fd;
  }
  .tb-unit-card.libre .tb-unit-num {
    background: rgba(16, 185, 129, 0.18);
    color: #a7f3d0;
  }
  .tb-contrato-tag {
    font-size: 10px;
    font-weight: 700;
    color: #93c5fd;
    background: rgba(30, 64, 175, 0.35);
    border: 1px solid rgba(147, 197, 253, 0.28);
    padding: 1px 6px;
    border-radius: 999px;
    white-space: nowrap;
  }
  .asig-editor-list {
    display: flex;
    flex-direction: column;
    gap: 7px;
    max-height: 46vh;
    overflow-y: auto;
    padding-right: 4px;
  }
  .asig-row-card {
    display: grid;
    grid-template-columns: 92px minmax(175px, 1.15fr) minmax(170px, 1.25fr) 34px;
    gap: 8px;
    align-items: center;
    padding: 8px 10px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.1);
    transition: border-color 0.15s ease, background 0.15s ease;
  }
  .asig-row-card.con-frente {
    background: rgba(0, 200, 255, 0.08);
    border-color: rgba(0, 200, 255, 0.36);
  }
  @media (max-width: 680px) {
    .asig-row-card {
      grid-template-columns: 1fr;
    }
  }
  /* --- Constructor Rapido Multi-Seleccion de Ordenes y Kits (v86) --- */
  .despacho-rapido-panel {
    background: linear-gradient(145deg, rgba(8, 24, 54, 0.92), rgba(4, 14, 34, 0.95));
    border: 1px solid rgba(0, 200, 255, 0.3);
    border-radius: 12px;
    padding: 11px 13px;
    margin: 10px 0 12px;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }
  .oq-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 9px;
  }
  .oq-tabs {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .oq-tab-btn {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: var(--texto-dim);
    font-size: 12px;
    font-weight: 700;
    padding: 6px 11px;
    border-radius: 8px;
    cursor: pointer;
    transition: all 0.15s ease;
  }
  .oq-tab-btn:hover {
    border-color: rgba(0, 200, 255, 0.45);
    color: #fff;
  }
  .oq-tab-btn.activa {
    background: rgba(0, 200, 255, 0.16);
    border-color: #00c8ff;
    color: #bae6fd;
  }
  .oq-filtros-bar {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-bottom: 7px;
  }
  .oq-filtros-bar input[type="search"] {
    flex: 1;
    min-width: 210px;
    padding: 8px 11px;
    font-size: 13px;
    border-color: rgba(0, 200, 255, 0.35);
  }
  .oq-cat-chips {
    display: flex;
    gap: 5px;
    overflow-x: auto;
    padding-bottom: 5px;
    margin-bottom: 6px;
    scrollbar-width: thin;
  }
  .oq-chip {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: #cbd5e1;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 9px;
    border-radius: 999px;
    cursor: pointer;
    white-space: nowrap;
    flex: none;
    transition: all 0.14s ease;
  }
  .oq-chip:hover {
    border-color: rgba(0, 200, 255, 0.45);
    color: #fff;
  }
  .oq-chip.activo {
    background: rgba(0, 200, 255, 0.2);
    border-color: #00c8ff;
    color: #e0f2fe;
  }
  .oq-resultados {
    max-height: 230px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-right: 3px;
  }
  .oq-row {
    display: grid;
    grid-template-columns: 26px 1fr auto;
    gap: 8px;
    align-items: center;
    padding: 6px 8px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.025);
    border: 1px solid rgba(255, 255, 255, 0.07);
    transition: background 0.13s ease, border-color 0.13s ease;
  }
  .oq-row:hover {
    background: rgba(0, 200, 255, 0.06);
    border-color: rgba(0, 200, 255, 0.22);
  }
  .oq-row.seleccionado {
    background: rgba(0, 200, 255, 0.12);
    border-color: rgba(0, 200, 255, 0.48);
  }
  .oq-row input.oq-chk {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: #00c8ff;
    cursor: pointer;
  }
  .oq-row-info {
    min-width: 0;
    cursor: pointer;
  }
  .oq-row-nom {
    font-size: 12.5px;
    font-weight: 600;
    color: #f1f5f9;
    line-height: 1.3;
    word-break: break-word;
  }
  .oq-row-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    margin-top: 2px;
    font-size: 10.5px;
    color: var(--texto-mute);
  }
  .oq-badge-enlista {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    background: rgba(16, 185, 129, 0.18);
    color: #6ee7b7;
    border: 1px solid rgba(16, 185, 129, 0.35);
  }
  .oq-row-ctrl {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: nowrap;
  }
  .oq-row-ctrl select.oq-uni {
    width: 102px;
    font-size: 11px;
    font-weight: 700;
    padding: 5px 4px;
    border-color: rgba(0, 200, 255, 0.4);
    color: #7dd3fc;
  }
  .oq-btn-uno {
    background: rgba(0, 200, 255, 0.14);
    border: 1px solid rgba(0, 200, 255, 0.4);
    color: #7dd3fc;
    font-weight: 800;
    font-size: 14px;
    width: 30px;
    height: 30px;
    border-radius: 7px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .oq-btn-uno:hover {
    background: #00c8ff;
    color: #04122b;
  }
  .cant-stepper {
    display: inline-flex;
    align-items: center;
    background: rgba(2, 10, 28, 0.65);
    border: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 7px;
    overflow: hidden;
  }
  .cant-stepper button {
    background: rgba(255, 255, 255, 0.05);
    border: none;
    color: #bae6fd;
    width: 24px;
    height: 29px;
    font-size: 14px;
    font-weight: 700;
    cursor: pointer;
    padding: 0;
  }
  .cant-stepper button:hover {
    background: rgba(0, 200, 255, 0.22);
    color: #fff;
  }
  .cant-stepper input {
    width: 58px !important;
    border: none !important;
    border-left: 1px solid rgba(255, 255, 255, 0.09) !important;
    border-right: 1px solid rgba(255, 255, 255, 0.09) !important;
    border-radius: 0 !important;
    background: transparent !important;
    text-align: center;
    padding: 4px 3px !important;
    font-size: 12.5px !important;
    font-weight: 700;
    color: #fff;
  }
  .oq-footer-canasta {
    margin-top: 9px;
    padding-top: 9px;
    border-top: 1px solid rgba(0, 200, 255, 0.2);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .oq-canasta-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    flex: 1;
    min-width: 180px;
    max-height: 60px;
    overflow-y: auto;
  }
  .oq-canasta-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 10.5px;
    background: rgba(0, 200, 255, 0.14);
    border: 1px solid rgba(0, 200, 255, 0.36);
    color: #e0f2fe;
    padding: 2px 6px;
    border-radius: 999px;
    max-width: 220px;
  }
  .oq-canasta-chip span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .oq-canasta-chip button {
    background: none;
    border: none;
    color: #93c5fd;
    cursor: pointer;
    padding: 0 2px;
    font-size: 11px;
    line-height: 1;
  }
  .oq-canasta-chip button:hover {
    color: #ff9db0;
  }
  .orden-item-compacto {
    display: grid;
    grid-template-columns: 28px 1fr auto auto 32px;
    gap: 8px;
    align-items: center;
    padding: 7px 9px;
    margin-bottom: 6px;
    border-radius: 9px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.09);
  }
  .orden-item-compacto.sin-reqdev {
    grid-template-columns: 28px 1fr auto 32px;
  }
  .orden-item-compacto:hover {
    border-color: rgba(0, 200, 255, 0.25);
  }
  .ord-item-idx {
    font-size: 11px;
    font-weight: 800;
    color: #7dd3fc;
    text-align: center;
  }
  .ord-item-info {
    min-width: 0;
  }
  .ord-item-nom-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .ord-item-nom {
    font-size: 12.5px;
    font-weight: 700;
    color: #f8fafc;
  }
  .ord-item-stock {
    font-size: 10.5px;
    color: var(--texto-mute);
  }
  .ord-item-edit-btn {
    background: none;
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #93c5fd;
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: 5px;
    cursor: pointer;
  }
  .ord-item-edit-btn:hover {
    border-color: #00c8ff;
    color: #fff;
  }
  .ord-item-uni-tag {
    font-size: 11px;
    color: #cbd5e1;
    min-width: 48px;
  }
  .oq-paste-area {
    width: 100%;
    min-height: 118px;
    font-size: 12.5px;
    line-height: 1.5;
    padding: 9px 11px;
    border-radius: 9px;
    resize: vertical;
  }
  .oq-paste-aviso {
    margin-top: 7px;
    padding: 7px 10px;
    border-radius: 8px;
    font-size: 11.5px;
    background: rgba(245, 158, 11, 0.12);
    border: 1px solid rgba(245, 158, 11, 0.38);
    color: #fde68a;
  }
  body.modo-solo-lectura .inv-col-sel,
  body.modo-solo-lectura #inv-barra-seleccion {
    display: none !important;
  }
  tr[data-fila].inv-fila-sel > td {
    background: rgba(0, 200, 255, 0.09) !important;
  }
  @media (max-width: 700px) {
    .oq-row {
      grid-template-columns: 24px 1fr;
    }
    .oq-row-ctrl {
      grid-column: 1 / -1;
      justify-content: flex-end;
    }
    .orden-item-compacto,
    .orden-item-compacto.sin-reqdev {
      grid-template-columns: 24px 1fr 30px;
    }
    .orden-item-compacto .orden-cant-box,
    .orden-item-compacto .chk-req-dev {
      grid-column: 2 / 3;
      justify-self: start;
    }
  }
  /* --- Barra de Dictado por Voz en Vivo dentro de Ordenes (v87) --- */
  .o-dictado-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 11px;
    margin: 0 0 11px;
    border-radius: 11px;
    background: linear-gradient(135deg, rgba(6, 24, 54, 0.92), rgba(4, 15, 36, 0.95));
    border: 1px solid rgba(0, 200, 255, 0.28);
    transition: border-color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
  }
  .o-dictado-bar.activo {
    border-color: rgba(255, 84, 112, 0.65);
    background: linear-gradient(135deg, rgba(46, 16, 36, 0.5), rgba(6, 20, 44, 0.94));
    box-shadow: 0 0 18px rgba(255, 84, 112, 0.18), inset 0 0 14px rgba(0, 200, 255, 0.06);
  }
  .o-dictado-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 13px;
    border-radius: 999px;
    border: 1px solid rgba(0, 200, 255, 0.48);
    background: rgba(0, 200, 255, 0.14);
    color: #e0f2fe;
    font-size: 12.5px;
    font-weight: 700;
    cursor: pointer;
    transition: all 0.16s ease;
    white-space: nowrap;
  }
  .o-dictado-btn:hover {
    background: rgba(0, 200, 255, 0.24);
    border-color: #00c8ff;
    color: #fff;
  }
  .o-dictado-btn.grabando {
    background: rgba(255, 84, 112, 0.24);
    border-color: rgba(255, 84, 112, 0.85);
    color: #ffe4e6;
    animation: ai-ripple-red 1.2s ease-in-out infinite;
  }
  .o-dictado-estado {
    flex: 1;
    min-width: 200px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .o-dictado-live {
    font-size: 12.5px;
    color: #e2e8f0;
    line-height: 1.35;
    word-break: break-word;
  }
  .o-dictado-feedback {
    align-self: flex-start;
    display: inline-block;
    font-size: 11.5px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    line-height: 1.4;
  }
  .o-dictado-feedback.ok {
    color: #86efac;
    background: rgba(16, 185, 129, 0.14);
    border: 1px solid rgba(16, 185, 129, 0.35);
  }
  .o-dictado-feedback.warn {
    color: #fde68a;
    background: rgba(245, 158, 11, 0.14);
    border: 1px solid rgba(245, 158, 11, 0.38);
  }
  @keyframes voz-flash-kf {
    0% { box-shadow: 0 0 0 2px rgba(0, 200, 255, 0.85), 0 0 20px rgba(0, 200, 255, 0.45); background: rgba(0, 200, 255, 0.18); }
    100% { box-shadow: none; background: rgba(255, 255, 255, 0.03); }
  }
  .voz-flash {
    animation: voz-flash-kf 1.1s ease-out;
  }
  @media print {
    .banner-solo-lectura,
    .o-dictado-bar { display: none !important; }
  }
  `;
  const style = document.createElement('style');
  style.id = 'fviecom-extra';
  style.textContent = css;
  document.head.appendChild(style);

  // ---- Items del menu (Ordenes y Responsables) despues de Movimientos ----
  const menu = $('.menu');
  const itemMov = $('.menu-item[data-vista="movimientos"]');
  const btnOrdenes = document.createElement('button');
  btnOrdenes.className = 'menu-item';
  btnOrdenes.dataset.vista = 'ordenes';
  btnOrdenes.innerHTML = '<span class="ic">🧾</span> Ordenes';
  const btnResp = document.createElement('button');
  btnResp.className = 'menu-item';
  btnResp.dataset.vista = 'responsables';
  btnResp.innerHTML = '<span class="ic">👷</span> Responsables';
  const btnConsumo = document.createElement('button');
  btnConsumo.className = 'menu-item';
  btnConsumo.dataset.vista = 'consumo';
  btnConsumo.innerHTML = '<span class="ic">▪</span> Consumo x contrato';
  const btnKits = document.createElement('button');
  btnKits.className = 'menu-item';
  btnKits.dataset.vista = 'kits';
  btnKits.innerHTML = '<span class="ic">📦</span> Kits';
  const btnHerr = document.createElement('button');
  btnHerr.className = 'menu-item';
  btnHerr.dataset.vista = 'herramientas';
  btnHerr.innerHTML = '<span class="ic">🔧</span> Herramientas';
  const btnUsuarios = document.createElement('button');
  btnUsuarios.className = 'menu-item solo-admin';
  btnUsuarios.dataset.vista = 'usuarios';
  btnUsuarios.innerHTML = '<span class="ic">👥</span> Usuarios y accesos';
  if (menu && itemMov) {
    // Insertar en orden: Movimientos -> Ordenes -> Kits -> Herramientas -> Responsables -> Consumo
    itemMov.insertAdjacentElement('afterend', btnConsumo);
    itemMov.insertAdjacentElement('afterend', btnResp);
    itemMov.insertAdjacentElement('afterend', btnHerr);
    itemMov.insertAdjacentElement('afterend', btnKits);
    itemMov.insertAdjacentElement('afterend', btnOrdenes);
  } else if (menu) {
    menu.appendChild(btnOrdenes); menu.appendChild(btnKits); menu.appendChild(btnHerr); menu.appendChild(btnResp); menu.appendChild(btnConsumo);
  }
  if (menu) {
    const itemAcerca = $('.menu-item[data-vista="acerca"]');
    if (itemAcerca) itemAcerca.insertAdjacentElement('beforebegin', btnUsuarios);
    else menu.appendChild(btnUsuarios);
  }

  // ---- Vistas nuevas ----
  const cont = $('.contenido');
  const vistaOrdenes = document.createElement('section');
  vistaOrdenes.className = 'vista';
  vistaOrdenes.id = 'vista-ordenes';
  vistaOrdenes.hidden = true;
  vistaOrdenes.innerHTML = `
    <div class="barra-acciones" style="flex-wrap:wrap">
      <button class="btn-primary" data-nueva-orden="salida">📤 Nueva salida</button>
      <button class="btn-primary" data-nueva-orden="entrada">📥 Nueva entrada / pedido</button>
      <button class="btn-primary" data-nueva-orden="devolucion">🔄 Nueva devolucion</button>
      <button class="btn-ghost btn-ia-scan" id="btn-escanear-ia-ord" title="Leer una lista escrita a mano o foto para armar la orden automáticamente">📷 Escanear lista (Foto / Letra a mano)</button>
    </div>
    <div class="ord-controles-bar" id="ord-controles-bar">
      <input type="search" id="ord-buscar-txt" class="input-buscar" placeholder="🔎 Buscar orden, responsable, frente o material..." style="min-width:210px;flex:1;padding:5px 10px;font-size:12px" />
      <div class="ord-dd-wrap" data-dd="tipo">
        <button type="button" class="ord-dd-btn" id="ord-dd-btn-tipo" title="Escoger uno o varios Tipos a la vez">🏷 Tipo: <span id="ord-dd-lbl-tipo">Todos</span> ▾</button>
        <div class="ord-dd-menu" id="ord-dd-menu-tipo" hidden></div>
      </div>
      <div class="ord-dd-wrap" data-dd="estado">
        <button type="button" class="ord-dd-btn" id="ord-dd-btn-estado" title="Escoger uno o varios Estados a la vez">📌 Estado: <span id="ord-dd-lbl-estado">Todos</span> ▾</button>
        <div class="ord-dd-menu" id="ord-dd-menu-estado" hidden></div>
      </div>
      <div class="ord-dd-wrap" data-dd="responsable">
        <button type="button" class="ord-dd-btn" id="ord-dd-btn-responsable" title="Escoger uno o varios Responsables a la vez">👷 Responsable: <span id="ord-dd-lbl-responsable">Todos</span> ▾</button>
        <div class="ord-dd-menu" id="ord-dd-menu-responsable" hidden></div>
      </div>
      <div class="ord-dd-wrap" data-dd="lugar">
        <button type="button" class="ord-dd-btn" id="ord-dd-btn-lugar" title="Escoger uno o varios Frentes / Proveedores a la vez">🏗 Frente / Prov.: <span id="ord-dd-lbl-lugar">Todos</span> ▾</button>
        <div class="ord-dd-menu" id="ord-dd-menu-lugar" hidden></div>
      </div>
      <button type="button" class="ord-dd-btn" id="ord-btn-multisort" title="Actívalo para escoger varios títulos de columna a la vez y combinar el orden (también puedes usar Shift + Clic en los títulos)">🔗 Combinar títulos</button>
      <button type="button" class="ord-dd-btn" id="ord-btn-reset" hidden style="border-color:rgba(244,63,94,0.45);color:#fda4af" title="Volver al orden por defecto (Fecha y N° de Orden) y limpiar filtros">↺ Por defecto</button>
    </div>
    <div class="ord-sel-bar" id="ord-barra-seleccion" hidden>
      <div style="font-size:12.5px;color:#e2e8f0;font-weight:700">
        ✅ <span id="ord-sel-count">0</span> orden(es) seleccionada(s)
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button type="button" class="btn-primary" id="ord-btn-print-sel" style="font-size:12px;padding:5px 11px">🖨 Imprimir seleccionadas</button>
        <button type="button" class="btn-ghost" id="ord-btn-del-sel" style="font-size:12px;padding:5px 11px;border-color:rgba(244,63,94,0.5);color:#fda4af">🗑 Eliminar seleccionadas</button>
        <button type="button" class="btn-ghost" id="ord-btn-clear-sel" style="font-size:12px;padding:5px 10px">✕ Quitar selección</button>
      </div>
    </div>
    <div class="mov-hint" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
      <span>💡 Haz <b>clic en cualquier título de columna</b> (Tipo, Estado, Responsable, Frente/Proveedor...) para ordenar, o <b>doble clic</b> en una fila para ver sus materiales.</span>
      <span id="ord-estado-ordenamiento" style="color:#7dd3fc;font-size:11.5px;font-weight:600">Orden actual: Por defecto (Fecha y N° Orden ▼)</span>
    </div>
    <div class="panel sin-pad">
      <table class="tabla" id="tabla-ordenes">
        <thead><tr>
          <th class="cen" style="width:34px"><input type="checkbox" id="ord-chk-all" title="Seleccionar o deseleccionar todas las órdenes visibles" style="width:auto;margin:0;accent-color:#00c8ff;cursor:pointer" /></th>
          <th class="ord-th-sort" data-sort="numero" title="Clic para ordenar por N° de Orden">N° Orden <span class="ord-sort-ic">⇅</span></th>
          <th class="ord-th-sort" data-sort="fecha" title="Clic para ordenar por Fecha">Fecha <span class="ord-sort-ic">⇅</span></th>
          <th class="ord-th-sort" data-sort="tipo" title="Clic para ordenar por Tipo (Salida, Entrada, Devolución)">Tipo <span class="ord-sort-ic">⇅</span></th>
          <th class="ord-th-sort" data-sort="estado" title="Clic para ordenar por Estado (Completado, Req. devolución, Pendiente...)">Estado <span class="ord-sort-ic">⇅</span></th>
          <th class="ord-th-sort" data-sort="responsable" title="Clic para ordenar por Responsable">Responsable <span class="ord-sort-ic">⇅</span></th>
          <th class="ord-th-sort" data-sort="lugar" title="Clic para ordenar por Frente de obra o Proveedor">Frente / Proveedor <span class="ord-sort-ic">⇅</span></th>
          <th class="ord-th-sort der" data-sort="items" title="Clic para ordenar por cantidad de materiales">Items <span class="ord-sort-ic">⇅</span></th>
          <th class="cen">Acciones</th>
        </tr></thead>
        <tbody id="cuerpo-ordenes"></tbody>
      </table>
      <div id="ord-vacio" class="vacio" hidden>Aun no hay ordenes registradas. Crea una con los botones de arriba.</div>
    </div>`;
  const vistaResp = document.createElement('section');
  vistaResp.className = 'vista';
  vistaResp.id = 'vista-responsables';
  vistaResp.hidden = true;
  vistaResp.innerHTML = `
    <div class="barra-acciones" style="flex-wrap:wrap">
      <select id="sel-responsable" class="select" style="min-width:260px"></select>
      <input type="search" id="buscar-resp" class="input-buscar" placeholder="Buscar material o herramienta..." disabled />
      <select id="filtro-tipo-resp" class="select">
        <option value="">Todos los tipos</option>
        <option value="materiales">Solo materiales</option>
        <option value="herramientas">Solo herramientas</option>
      </select>
      <select id="vista-resp" class="select">
        <option value="pedido">Ver por pedido</option>
        <option value="totales">Ver por totales</option>
      </select>
      <button class="btn-primary" id="btn-imprimir-historial">🖨 Imprimir historial</button>
    </div>
    <div class="mov-hint">💡 El historial separa <b>herramientas</b> de <b>materiales</b> y se organiza por fecha. Las herramientas en posesion se muestran primero con su estado actual.</div>
    <div class="panel sin-pad">
      <table class="tabla">
        <thead><tr>
          <th>Estado / Tipo</th><th>Material / Herramienta</th><th>Detalle</th><th>Orden / Frente</th><th>Info</th>
        </tr></thead>
        <tbody id="cuerpo-responsable"></tbody>
      </table>
      <div id="resp-vacio" class="vacio">Elige un responsable para ver su historial completo.</div>
    </div>`;
  const vistaConsumo = document.createElement('section');
  vistaConsumo.className = 'vista';
  vistaConsumo.id = 'vista-consumo';
  vistaConsumo.hidden = true;
  vistaConsumo.innerHTML = `
    <div class="barra-acciones" style="flex-wrap:wrap">
      <select id="cons-contrato" class="select"></select>
      <select id="cons-frente" class="select"></select>
      <select id="cons-periodo" class="select">
        <option value="todo">Todo el historico</option>
        <option value="hoy">Hoy</option>
        <option value="semana">Ultimos 7 dias</option>
        <option value="mes">Este mes</option>
        <option value="trimestre">Este trimestre</option>
        <option value="anio">Este año</option>
        <option value="personalizado">Personalizado</option>
      </select>
      <input type="date" id="cons-desde" class="select" title="Desde" />
      <input type="date" id="cons-hasta" class="select" title="Hasta" />
      <select id="cons-tipo-item" class="select">
        <option value="todo">Materiales + Herramientas</option>
        <option value="materiales">Solo materiales</option>
        <option value="herramientas">Solo herramientas</option>
      </select>
      <label class="chk"><input type="checkbox" id="cons-grafico" /> Grafico</label>
      <button class="btn-primary" id="btn-imprimir-consumo">🖨 Imprimir consumo</button>
      <button type="button" class="btn-ghost" id="btn-gestionar-contratos" title="Gestionar contratos y frentes">⚙ Contratos y frentes</button>
    </div>
    <div class="cards" id="cons-cards"></div>
    <div id="cons-grafico-cont"></div>
    <div class="panel sin-pad">
      <table class="tabla">
        <thead><tr>
          <th>Material</th><th>Categoria</th><th class="der">Salidas</th>
          <th class="der">Devoluciones</th><th class="der">Consumo neto</th><th>Unidad</th>
        </tr></thead>
        <tbody id="cuerpo-consumo"></tbody>
      </table>
      <div id="cons-vacio" class="vacio">Elige un contrato o frente para ver el consumo de materiales.</div>
    </div>`;
  const vistaKits = document.createElement('section');
  vistaKits.className = 'vista';
  vistaKits.id = 'vista-kits';
  vistaKits.hidden = true;
  vistaKits.innerHTML = `
    <div class="barra-acciones">
      <button class="btn-primary" id="btn-nuevo-kit">+ Nuevo kit</button>
    </div>
    <div class="mov-hint">💡 Un kit es un grupo de materiales que sueles despachar juntos (ej. "Kit herramientas"). Al crear una orden puedes cargarlo con un clic.</div>
    <div class="panel sin-pad">
      <table class="tabla">
        <thead><tr><th>Kit</th><th class="der">Materiales / Herramientas</th><th class="cen">Acciones</th></tr></thead>
        <tbody id="cuerpo-kits"></tbody>
      </table>
      <div id="kits-vacio" class="vacio" hidden>Aun no hay kits. Crea uno para despachar grupos de materiales de una.</div>
    </div>`;
  const vistaHerr = document.createElement('section');
  vistaHerr.className = 'vista';
  vistaHerr.id = 'vista-herramientas';
  vistaHerr.hidden = true;
  vistaHerr.innerHTML = `
    <div class="barra-acciones" style="flex-wrap:wrap">
      <input type="text" id="buscar-herr" class="select" placeholder="Buscar por serial o nombre..." style="min-width:220px" />
      <select id="filtro-estado-herr" class="select">
        <option value="">Todos los estados</option>
        <option value="disponible">Disponible</option>
        <option value="en_uso">En uso</option>
        <option value="mantenimiento">Mantenimiento</option>
        <option value="baja">Baja</option>
      </select>
      <button class="btn-primary" id="btn-nueva-herr">+ Nueva herramienta</button>
    </div>
    <div class="mov-hint">🔧 Haz <b>doble clic</b> en una herramienta para ver su trazabilidad completa (historial de asignaciones).</div>
    <div class="panel sin-pad">
      <table class="tabla" id="tabla-herramientas">
        <thead><tr>
          <th>Serial</th><th>Herramienta</th><th>Marca/Modelo</th><th>Estado</th>
          <th>Responsable actual</th><th>Frente actual</th><th class="cen">Acciones</th>
        </tr></thead>
        <tbody id="cuerpo-herramientas"></tbody>
      </table>
      <div id="herr-vacio" class="vacio" hidden>No hay herramientas registradas. Marca un material como herramienta al crearlo o editarlo.</div>
    </div>`;
  const vistaUsuarios = document.createElement('section');
  vistaUsuarios.className = 'vista solo-admin';
  vistaUsuarios.id = 'vista-usuarios';
  vistaUsuarios.hidden = true;
  vistaUsuarios.innerHTML = `
    <div class="barra-acciones" style="flex-wrap:wrap;justify-content:space-between">
      <div style="display:flex;gap:8px;flex-wrap:wrap;flex:1">
        <input type="search" id="buscar-usuario-acc" class="input-buscar" placeholder="🔎 Buscar por nombre, cargo o correo..." style="min-width:240px" />
      </div>
      <button type="button" class="btn-primary" id="btn-copiar-invitacion">🔗 Copiar enlace de invitación para la empresa</button>
    </div>
    <div class="mov-hint">
      👁️ <b>Control de acceso seguro:</b> Cualquier compañero de <b>FVIECOM</b> que se registre desde la pantalla de inicio entra automáticamente en modo <b>Solo lectura</b> (puede ver el inventario en tiempo real e imprimir reportes PDF, pero no editar ni borrar nada). Desde aquí puedes cambiar su permiso cuando quieras.
    </div>
    <div class="cards" id="usuarios-cards"></div>
    <div class="panel sin-pad">
      <table class="tabla" id="tabla-usuarios">
        <thead>
          <tr>
            <th>Persona / Cargo</th>
            <th>Correo electrónico</th>
            <th>Último acceso</th>
            <th>Nivel de permiso</th>
            <th class="cen">Acceso</th>
          </tr>
        </thead>
        <tbody id="cuerpo-usuarios"></tbody>
      </table>
      <div id="usuarios-vacio" class="vacio" hidden>Aún no hay otros usuarios registrados. Comparte el enlace de invitación con tu equipo.</div>
    </div>`;
  if (cont) {
    const bannerLectura = document.createElement('div');
    bannerLectura.className = 'banner-solo-lectura';
    bannerLectura.id = 'banner-solo-lectura';
    bannerLectura.innerHTML = `
      <span>👁️ <b>Modo Consulta (Solo lectura)</b> — Puedes explorar el inventario en tiempo real, filtrar movimientos/consumos e imprimir informes o guardarlos en PDF.</span>
      <span style="font-size:11.5px;opacity:0.85">Edición reservada a Almacén</span>`;
    const topbarEl = cont.querySelector('.topbar');
    if (topbarEl) topbarEl.insertAdjacentElement('afterend', bannerLectura);
    else cont.prepend(bannerLectura);

    cont.appendChild(vistaOrdenes);
    cont.appendChild(vistaResp);
    cont.appendChild(vistaConsumo);
    cont.appendChild(vistaKits);
    cont.appendChild(vistaHerr);
    cont.appendChild(vistaUsuarios);
  }

  // ---- Area de impresion ----
  const area = document.createElement('div');
  area.id = 'print-area';
  document.body.appendChild(area);

  // ---- Responsive: hamburger menu + sidebar overlay ----
  const topbar = $('.topbar');
  if (topbar) {
    const btnHamburger = document.createElement('button');
    btnHamburger.className = 'btn-menu-hamburger';
    btnHamburger.innerHTML = '☰';
    btnHamburger.title = 'Menu';
    topbar.insertBefore(btnHamburger, topbar.firstChild);
    const overlay = document.createElement('div');
    overlay.className = 'sidebar-overlay';
    document.body.appendChild(overlay);
    const sidebar = $('.sidebar');
    btnHamburger.addEventListener('click', () => {
      sidebar.classList.toggle('sidebar-open');
      overlay.classList.toggle('activo');
    });
    overlay.addEventListener('click', () => {
      sidebar.classList.remove('sidebar-open');
      overlay.classList.remove('activo');
    });
    // Close sidebar on nav click (mobile)
    document.querySelectorAll('.menu-item').forEach((mi) => {
      mi.addEventListener('click', () => {
        if (window.innerWidth <= 900) {
          sidebar.classList.remove('sidebar-open');
          overlay.classList.remove('activo');
        }
      });
    });
    const btnQuickTask = document.createElement('button');
    btnQuickTask.type = 'button';
    btnQuickTask.className = 'topbar-multitask-btn';
    btnQuickTask.innerHTML = '🗂 ＋ Nueva tarea';
    btnQuickTask.title = 'Abrir orden, material o movimiento en paralelo';
    const proy = topbar.querySelector('.topbar-proyecto');
    if (proy) topbar.insertBefore(btnQuickTask, proy);
    else topbar.appendChild(btnQuickTask);
    btnQuickTask.addEventListener('click', (e) => {
      e.stopPropagation();
      abrirMenuNuevaVentana(btnQuickTask);
    });
  }

  // ---- Viewport meta for responsive (web version) ----
  if (!document.querySelector('meta[name="viewport"]')) {
    const meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1, maximum-scale=1';
    document.head.appendChild(meta);
  }

  // ---- Reconstruir encabezado de la tabla de movimientos ----
  const theadMov = $('#tabla-mov thead tr');
  if (theadMov) {
    theadMov.innerHTML = `
      <th>Fecha</th><th>N° Orden / Material</th><th>Tipo</th><th class="cen">Items</th>
      <th>Frente / Proveedor</th><th>Responsable</th><th>Usuario</th><th class="cen">Acciones</th>`;
  }

  // ---- Ayuda: los movimientos se agrupan por orden ----
  const tablaMov = $('#tabla-mov');
  if (tablaMov && tablaMov.parentElement) {
    const hintMov = document.createElement('div');
    hintMov.className = 'mov-hint';
    hintMov.innerHTML = '💡 Los movimientos se agrupan por orden y fecha. Haz <b>doble clic</b> en una fila (o clic en la ▸) para desplegar todo lo que se pidio en esa orden.';
    tablaMov.parentElement.insertBefore(hintMov, tablaMov);
  }

  // ---- Encabezado de inventario: casilla de seleccion multiple + "Clase" ----
  // (el "Tipo"/categoria ahora es el encabezado de cada grupo).
  const theadInv = $('#tabla-inventario thead tr');
  if (theadInv) {
    theadInv.innerHTML = `
      <th class="cen inv-col-sel" style="width:34px"><input type="checkbox" id="inv-chk-all" title="Seleccionar materiales visibles" style="width:auto;margin:0;accent-color:#00c8ff;cursor:pointer" /></th>
      <th>Codigo</th><th>Material</th><th>Clase</th>
      <th class="der">Cantidad</th><th>Unidad</th><th class="der">Minimo</th>
      <th>Ubicacion</th><th class="cen">Acciones</th>`;
  }
  const tablaInv = $('#tabla-inventario');
  if (tablaInv && tablaInv.parentElement) {
    const barraSelInv = document.createElement('div');
    barraSelInv.className = 'ord-sel-bar';
    barraSelInv.id = 'inv-barra-seleccion';
    barraSelInv.hidden = true;
    barraSelInv.innerHTML = `
      <div style="font-size:12.5px;color:#e2e8f0;font-weight:700">
        ✅ <span id="inv-sel-count">0</span> material(es) seleccionado(s)
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button type="button" class="btn-primary" id="inv-btn-add-activa" hidden style="font-size:12px;padding:5px 11px;background:linear-gradient(135deg,#10b981,#059669);color:#fff">➕ Agregar a orden abierta</button>
        <button type="button" class="btn-primary" id="inv-btn-ord-salida" style="font-size:12px;padding:5px 11px">📤 Crear Orden de Salida</button>
        <button type="button" class="btn-ghost" id="inv-btn-ord-entrada" style="font-size:12px;padding:5px 11px;border-color:rgba(0,200,255,0.45);color:#7dd3fc">📥 Crear Pedido / Entrada</button>
        <button type="button" class="btn-ghost" id="inv-btn-crear-kit" style="font-size:12px;padding:5px 11px">🧰 Crear Kit</button>
        <button type="button" class="btn-ghost" id="inv-btn-clear-sel" style="font-size:12px;padding:5px 10px">✕ Quitar selección</button>
      </div>`;
    tablaInv.parentElement.parentElement.insertBefore(barraSelInv, tablaInv.parentElement);

    const hintInv = document.createElement('div');
    hintInv.className = 'mov-hint';
    hintInv.innerHTML = '💡 El inventario se agrupa por <b>Tipo</b> y <b>Clase</b>. Marca varios materiales con <b>☑️</b> para despacharlos todos juntos en una sola orden. En <b>Tableros y Protección</b>: <b>1 clic</b> despliega el destino por unidad, <b>👁</b> abre la ficha completa y <b>doble clic</b> (administrador) marca frentes.';
    tablaInv.parentElement.insertBefore(hintInv, tablaInv);

    const construirLoteSeleccionInv = () => {
      const lote = [];
      for (const mid of invSeleccionados) {
        const m = estado.materiales.find((x) => x.id === mid);
        if (!m) continue;
        lote.push({ materialId: m.id, cantidad: 1, unidad: m.unidad || 'unidad', reqDevolucion: !!m.esHerramienta });
      }
      return lote;
    };

    const chkAllInv = $('#inv-chk-all');
    if (chkAllInv) {
      chkAllInv.addEventListener('change', () => {
        $$('#cuerpo-inventario tr[data-fila]:not([hidden]) .inv-chk-mat').forEach((chk) => {
          const mid = chk.dataset.matId;
          if (chkAllInv.checked) invSeleccionados.add(mid);
          else invSeleccionados.delete(mid);
          chk.checked = chkAllInv.checked;
          const tr = chk.closest('tr[data-fila]');
          if (tr) tr.classList.toggle('inv-fila-sel', chkAllInv.checked);
        });
        actualizarBarraSeleccionInv();
      });
    }

    $('#inv-btn-clear-sel')?.addEventListener('click', () => {
      invSeleccionados.clear();
      renderInventario();
    });
    $('#inv-btn-add-activa')?.addEventListener('click', () => {
      if (!exigirPermisoEdicion()) return;
      const vOrd = ventanas.lista.slice().reverse().find((w) => w.multitarea && typeof w.agregarItemsExternos === 'function');
      if (!vOrd) { toast('No hay una orden abierta o minimizada.', 'error'); return; }
      const lote = construirLoteSeleccionInv();
      if (lote.length === 0) return;
      invSeleccionados.clear();
      renderInventario();
      vOrd.agregarItemsExternos(lote);
    });
    $('#inv-btn-ord-salida')?.addEventListener('click', () => {
      if (!exigirPermisoEdicion()) return;
      const lote = construirLoteSeleccionInv();
      if (lote.length === 0) return;
      invSeleccionados.clear();
      renderInventario();
      $('.menu-item[data-vista="ordenes"]')?.click();
      modalOrden('salida', { aviso: `📤 ${lote.length} material(es) cargados desde Inventario. Ajusta cantidades y confirma la salida.`, items: lote });
    });
    $('#inv-btn-ord-entrada')?.addEventListener('click', () => {
      if (!exigirPermisoEdicion()) return;
      const lote = construirLoteSeleccionInv();
      if (lote.length === 0) return;
      invSeleccionados.clear();
      renderInventario();
      $('.menu-item[data-vista="ordenes"]')?.click();
      modalOrden('entrada', { aviso: `📥 ${lote.length} material(es) cargados desde Inventario. Ajusta cantidades para el pedido.`, items: lote });
    });
    $('#inv-btn-crear-kit')?.addEventListener('click', () => {
      if (!exigirPermisoEdicion()) return;
      const lote = construirLoteSeleccionInv();
      if (lote.length === 0) return;
      invSeleccionados.clear();
      renderInventario();
      $('.menu-item[data-vista="kits"]')?.click();
      modalKit(null, { nombre: '', items: lote });
    });
  }

  // ---- Boton "Nueva categoria" junto a "Nuevo material" ----
  const btnNuevoMat = $('#btn-nuevo-material');
  if (btnNuevoMat) {
    const btnCat = document.createElement('button');
    btnCat.className = 'btn-ghost';
    btnCat.id = 'btn-nueva-categoria';
    btnCat.innerHTML = '🏷 Nueva categoria';
    btnNuevoMat.insertAdjacentElement('afterend', btnCat);
  }

  // ---- Boton "Nueva orden" en la barra de movimientos ----
  const barraMov = $('#btn-nuevo-mov');
  if (barraMov) {
    const b = document.createElement('button');
    b.className = 'btn-ghost';
    b.id = 'btn-ir-ordenes';
    b.textContent = '📦 Crear orden (varios)';
    barraMov.insertAdjacentElement('afterend', b);
    b.addEventListener('click', () => $('.menu-item[data-vista="ordenes"]').click());
  }

  // ---- Filtro por frente en Movimientos ----
  const filtroTipo = $('#filtro-tipo-mov');
  if (filtroTipo) {
    const selF = document.createElement('select');
    selF.className = 'select';
    selF.id = 'filtro-frente-mov';
    selF.innerHTML = '<option value="">Todos los frentes</option>' + frentesOptions();
    filtroTipo.insertAdjacentElement('afterend', selF);
    selF.addEventListener('change', renderMovimientos);
  }

  // ---- Filtros de herramientas ----
  const buscarHerr = $('#buscar-herr');
  const filtroEstadoHerr = $('#filtro-estado-herr');
  if (buscarHerr) buscarHerr.addEventListener('input', renderHerramientas);
  if (filtroEstadoHerr) filtroEstadoHerr.addEventListener('change', renderHerramientas);

  // ---- Graficas de consumo en el Panel general ----
  const vistaDash = $('#vista-dashboard');
  if (vistaDash) {
    const div = document.createElement('div');
    div.className = 'grid-2';
    div.innerHTML = `
      <div class="panel"><div class="panel-head"><h3>Consumo por contrato</h3></div><div id="dash-consumo-contrato" class="lista-barras"></div></div>
      <div class="panel"><div class="panel-head"><h3>Consumo por frente</h3></div><div id="dash-consumo-frente" class="lista-barras"></div></div>`;
    vistaDash.appendChild(div);
  }
}

// Opciones de frentes agrupadas por contrato (para <select>).
function frentesOptions(sel) {
  const contratos = obtenerContratos();
  let h = '';
  for (const c in contratos) {
    h += `<optgroup label="${esc(c)}">`;
    for (const f of contratos[c]) h += `<option value="${esc(f)}" ${String(f).toUpperCase() === String(sel || '').toUpperCase() ? 'selected' : ''}>Frente ${esc(f)}</option>`;
    h += `</optgroup>`;
  }
  return h;
}

/* ==================================================================
   LOGIN
   ================================================================== */
$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#btn-login');
  const errBox = $('#login-error');
  errBox.hidden = true;
  btn.disabled = true; btn.textContent = 'Ingresando...';
  try {
    await iniciarSesion($('#login-correo').value, $('#login-clave').value);
  } catch (err) {
    errBox.textContent = mensajeError(err); errBox.hidden = false;
  } finally {
    btn.disabled = false; btn.textContent = 'Ingresar';
  }
});

$('#link-registro').addEventListener('click', (e) => {
  e.preventDefault();
  abrirModal('Registrarse para ver el inventario', `
    <div style="background:rgba(0,200,255,0.08);border:1px solid rgba(0,200,255,0.28);border-radius:10px;padding:10px 12px;margin-bottom:14px;font-size:12px;color:#cbd5e1;line-height:1.5">
      👁️ Tu cuenta ingresará en modo <b>Solo lectura (Consulta)</b>: podrás ver todo el inventario en vivo, movimientos, consumos e imprimir informes PDF sin riesgo de alterar los datos de almacén.
    </div>
    <div class="campo full" style="margin-bottom:12px"><label>Nombre completo *</label>
      <input id="reg-nombre" type="text" placeholder="Ej: Ing. Carlos Pérez" /></div>
    <div class="campo full" style="margin-bottom:12px"><label>Cargo o área en FVIECOM (opcional)</label>
      <input id="reg-cargo" type="text" placeholder="Ej: Ingeniero Residente / Coordinación / Compras" /></div>
    <div class="campo full" style="margin-bottom:12px"><label>Correo electrónico *</label>
      <input id="reg-correo" type="email" placeholder="usuario@fviecom.com" /></div>
    <div class="campo full"><label>Contraseña * (mínimo 6 caracteres)</label>
      <input id="reg-clave" type="password" placeholder="********" /></div>
    <div id="reg-error" class="login-error" hidden style="margin-top:14px"></div>
    <div class="modal-acciones">
      <button class="btn-ghost" id="reg-cancelar">Cancelar</button>
      <button class="btn-primary" id="reg-guardar">Crear cuenta</button>
    </div>`);
  $('#reg-cancelar').addEventListener('click', cerrarModal);
  $('#reg-guardar').addEventListener('click', async () => {
    const err = $('#reg-error'); err.hidden = true;
    const nombre = ($('#reg-nombre').value || '').trim();
    const cargo = ($('#reg-cargo').value || '').trim();
    const correo = ($('#reg-correo').value || '').trim();
    const clave = $('#reg-clave').value;
    if (!nombre) { err.textContent = 'Por favor escribe tu nombre completo.'; err.hidden = false; return; }
    if (!correo || clave.length < 6) { err.textContent = 'Ingresa un correo válido y una contraseña de al menos 6 caracteres.'; err.hidden = false; return; }
    const btn = $('#reg-guardar');
    btn.disabled = true;
    btn.textContent = 'Creando cuenta...';
    try {
      estado._registroPendiente = { nombre, cargo };
      await registrarUsuario(correo, clave, nombre);
      cerrarModal();
      toast('Cuenta creada correctamente. Bienvenido al inventario FVIECOM.', 'ok');
    } catch (e2) {
      estado._registroPendiente = null;
      err.textContent = mensajeError(e2);
      err.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Crear cuenta';
    }
  });
});

$('#link-recuperar').addEventListener('click', async (e) => {
  e.preventDefault();
  const correo = $('#login-correo').value.trim();
  if (!correo) { toast('Escribe tu correo en el campo de arriba primero', 'error'); return; }
  try { await recuperarClave(correo); toast('Te enviamos un correo para restablecer la contrasena', 'ok'); }
  catch (err) { toast(mensajeError(err), 'error'); }
});

$('#btn-salir').addEventListener('click', async () => { await cerrarSesion(); });

/* ==================================================================
   Sesion, Roles y Control de Permisos
   ================================================================== */
function nombreUsuario() {
  if (estado.perfilUsuario && estado.perfilUsuario.nombre) return estado.perfilUsuario.nombre;
  return estado.usuario ? (estado.usuario.displayName || estado.usuario.email) : '';
}

function rolActual() {
  if (!estado.usuario) return 'lector';
  if (esCuentaPropietario(estado.usuario)) return 'admin';
  const r = estado.perfilUsuario && estado.perfilUsuario.rol;
  if (r === 'admin' || r === 'editor' || r === 'lector') return r;
  return 'lector';
}

function esAdmin() {
  return rolActual() === 'admin';
}

function puedeEditar() {
  const r = rolActual();
  return r === 'admin' || r === 'editor';
}

function exigirPermisoEdicion(mensaje) {
  if (puedeEditar()) return true;
  toast(mensaje || '👁️ Modo Solo lectura: tu cuenta es de consulta y no puede editar ni modificar el inventario.', 'error');
  return false;
}

function etiquetaRolInfo(rol, activo = true) {
  if (activo === false) return { cls: 'bloqueado', texto: '🚫 Acceso bloqueado' };
  if (rol === 'admin') return { cls: 'admin', texto: '👑 Administrador' };
  if (rol === 'editor') return { cls: 'editor', texto: '✏️ Editor almacén' };
  return { cls: 'lector', texto: '👁️ Solo lectura' };
}

function sincronizarSuscripcionUsuariosAdmin() {
  if (esAdmin() && estado.usuario) {
    if (!estado._unsubUsuarios) {
      estado._unsubUsuarios = escucharUsuarios((lista) => {
        estado.usuarios = lista;
        renderUsuarios();
      }, (err) => console.warn('Usuarios:', err.message));
    }
  } else if (estado._unsubUsuarios) {
    try { estado._unsubUsuarios(); } catch (_e) {}
    estado._unsubUsuarios = null;
    estado.usuarios = [];
  }
}

function aplicarModoPermisosUI() {
  const editable = puedeEditar();
  const admin = esAdmin();
  document.body.classList.toggle('modo-solo-lectura', !editable);
  document.body.classList.toggle('es-admin', admin);

  // Mostrar insignia de rol debajo del nombre del usuario en la barra lateral
  const boxDatos = $('.usuario-datos');
  if (boxDatos && estado.usuario) {
    let badge = document.getElementById('usuario-rol-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'usuario-rol-badge';
      badge.style.marginTop = '3px';
      const btnSalir = document.getElementById('btn-salir');
      if (btnSalir) boxDatos.insertBefore(badge, btnSalir);
      else boxDatos.appendChild(badge);
    }
    const info = etiquetaRolInfo(rolActual(), true);
    badge.innerHTML = `<span class="rol-pill ${info.cls}">${info.texto}</span>`;
  }

  // Si el usuario estaba en una vista exclusiva (ej. importar o usuarios) y ya no tiene ese rol, regresar al Panel general
  const vistaActiva = $('.menu-item.active')?.dataset?.vista || '';
  if ((!editable && vistaActiva === 'importar') || (!admin && vistaActiva === 'usuarios')) {
    const btnDash = $('.menu-item[data-vista="dashboard"]');
    if (btnDash) btnDash.click();
  }

  // Si pasó a modo solo lectura con modales de edición abiertos, cerrarlos limpiamente
  if (!editable && ventanas.lista.some((w) => w.multitarea)) {
    cerrarTodasVentanas();
  }

  sincronizarSuscripcionUsuariosAdmin();
  if ($('#cuerpo-ordenes')) renderOrdenes();
}

function copiarInvitacionEmpresa() {
  const urlApp = 'https://yampiervalledevelopers.github.io/fv-almacen-rionegro/';
  const texto = [
    '📦 *Inventario de Obra FVIECOM — Aeropuerto JMC (Rionegro)*',
    '',
    'Ya puedes consultar el inventario en tiempo real e imprimir informes desde el computador o celular:',
    '🔗 ' + urlApp,
    '',
    '1️⃣ Abre el enlace y haz clic en *"Crear usuario"*.',
    '2️⃣ Ingresa tu nombre, cargo, correo y crea una contraseña (mínimo 6 caracteres).',
    '3️⃣ Tu acceso queda en modo *Solo lectura* para ver existencias, movimientos, consumos y descargar PDF.'
  ].join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(texto)
      .then(() => toast('Invitación copiada al portapapeles. Pégala en WhatsApp o correo.', 'ok'))
      .catch(() => prompt('Copia este mensaje para compartirlo con el equipo:', texto));
  } else {
    prompt('Copia este mensaje para compartirlo con el equipo:', texto);
  }
}

function renderUsuarios() {
  const cuerpo = $('#cuerpo-usuarios');
  if (!cuerpo) return;
  const q = normTxt(($('#buscar-usuario-acc') || {}).value || '');

  const listaBase = (estado.usuarios || []).slice().sort((a, b) => {
    const aProp = a.id === PROPIETARIO_ADMIN_UID ? 1 : 0;
    const bProp = b.id === PROPIETARIO_ADMIN_UID ? 1 : 0;
    if (aProp !== bProp) return bProp - aProp;
    const peso = { admin: 3, editor: 2, lector: 1 };
    const pa = peso[a.rol || 'lector'] || 1;
    const pb = peso[b.rol || 'lector'] || 1;
    if (pa !== pb) return pb - pa;
    return String(a.nombre || a.correo || '').localeCompare(String(b.nombre || b.correo || ''), 'es');
  });

  const nTotal = listaBase.length;
  const nAdmins = listaBase.filter((u) => u.activo !== false && u.rol === 'admin').length;
  const nEditores = listaBase.filter((u) => u.activo !== false && u.rol === 'editor').length;
  const nLectores = listaBase.filter((u) => u.activo !== false && (!u.rol || u.rol === 'lector')).length;

  const cardsEl = $('#usuarios-cards');
  if (cardsEl) {
    cardsEl.innerHTML = `
      ${cardHtml('Usuarios registrados', nTotal, '👥')}
      ${cardHtml('Solo lectura', nLectores, '👁️')}
      ${cardHtml('Editores almacén', nEditores, '✏️')}
      ${cardHtml('Administradores', nAdmins, '👑')}`;
  }

  const filtrados = listaBase.filter((u) => {
    if (!q) return true;
    return normTxt([u.nombre, u.cargo, u.correo, u.rol].join(' ')).includes(q);
  });

  const vacioEl = $('#usuarios-vacio');
  if (vacioEl) vacioEl.hidden = filtrados.length > 0;

  cuerpo.innerHTML = filtrados.map((u) => {
    const esProp = u.id === PROPIETARIO_ADMIN_UID || esCuentaPropietario(u);
    const esMismo = estado.usuario && u.id === estado.usuario.uid;
    const activo = esProp ? true : (u.activo !== false);
    const rol = esProp ? 'admin' : (u.rol || 'lector');
    const info = etiquetaRolInfo(rol, activo);
    const ultAcceso = u.ultimoIngresoISO ? fmtFecha(u.ultimoIngresoISO) : (u.creadoISO ? fmtFecha(u.creadoISO) : 'Reciente');

    const controlRol = esProp
      ? `<span class="rol-pill admin">👑 Propietario principal (protegido)</span>`
      : `<select class="select sel-rol-usuario" data-uid-rol="${esc(u.id)}" style="font-size:12px;padding:6px 10px;min-width:230px" ${!activo ? 'disabled' : ''}>
          <option value="lector" ${rol === 'lector' ? 'selected' : ''}>👁️ Solo lectura (solo ver e imprimir)</option>
          <option value="editor" ${rol === 'editor' ? 'selected' : ''}>✏️ Editor almacén (crear órdenes y editar)</option>
          <option value="admin" ${rol === 'admin' ? 'selected' : ''}>👑 Administrador (control total + usuarios)</option>
        </select>`;

    const controlEstado = (esProp || esMismo)
      ? `<span class="rol-pill ${info.cls}">${activo ? '● Activo' : 'Bloqueado'}</span>`
      : `<button type="button" class="btn-ghost btn-toggle-acceso-usr" data-uid-acc="${esc(u.id)}" data-activo-actual="${activo ? '1' : '0'}" style="font-size:11.5px;padding:5px 10px;border-color:${activo ? 'rgba(244,63,94,0.45)' : 'rgba(16,185,129,0.5)'};color:${activo ? '#fda4af' : '#6ee7b7'}">
          ${activo ? '🚫 Bloquear' : '✅ Reactivar'}
        </button>`;

    return `<tr style="${!activo ? 'opacity:0.6' : ''}">
      <td>
        <div style="font-weight:700;color:#fff">${esc(u.nombre || 'Sin nombre')}${esMismo ? ' <span style="color:#00c8ff;font-size:11px">(Tú)</span>' : ''}</div>
        <div style="font-size:11.5px;color:var(--texto-mute)">${esc(u.cargo || 'Personal FVIECOM')}</div>
      </td>
      <td>${esc(u.correo || '-')}</td>
      <td style="font-size:12px;color:var(--texto-dim)">${ultAcceso}</td>
      <td>${controlRol}</td>
      <td class="cen">${controlEstado}</td>
    </tr>`;
  }).join('');

  cuerpo.querySelectorAll('.sel-rol-usuario').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const uid = sel.dataset.uidRol;
      const nuevoRol = sel.value;
      sel.disabled = true;
      try {
        await actualizarPermisoUsuario(uid, { rol: nuevoRol });
        const info = etiquetaRolInfo(nuevoRol, true);
        toast(`Permiso actualizado a: ${info.texto}`, 'ok');
      } catch (err) {
        toast('Error al cambiar permiso: ' + err.message, 'error');
        renderUsuarios();
      } finally {
        sel.disabled = false;
      }
    });
  });

  cuerpo.querySelectorAll('.btn-toggle-acceso-usr').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const uid = btn.dataset.uidAcc;
      const estabaActivo = btn.dataset.activoActual === '1';
      const u = (estado.usuarios || []).find((x) => x.id === uid);
      const nom = (u && (u.nombre || u.correo)) || 'este usuario';
      if (estabaActivo && !confirm(`¿Bloquear el acceso de "${nom}" al inventario? Podrás reactivarlo cuando quieras.`)) return;
      btn.disabled = true;
      try {
        await actualizarPermisoUsuario(uid, { activo: !estabaActivo });
        toast(!estabaActivo ? `Acceso reactivado para ${nom}` : `Acceso bloqueado para ${nom}`, 'ok');
      } catch (err) {
        toast('Error: ' + err.message, 'error');
        btn.disabled = false;
      }
    });
  });
}

alCambiarSesion(async (usuario) => {
  estado.usuario = usuario;
  if (usuario) {
    // Establecer perfil provisional seguro antes de leer Firestore (propietario = admin, cualquier otro = lector)
    estado.perfilUsuario = {
      id: usuario.uid,
      uid: usuario.uid,
      correo: usuario.email || '',
      nombre: usuario.displayName || usuario.email || '',
      rol: esCuentaPropietario(usuario) ? 'admin' : 'lector',
      activo: true
    };
    aplicarModoPermisosUI();

    $('#pantalla-login').hidden = true;
    $('#app').hidden = false;
    const nombre = nombreUsuario();
    $('#usuario-nombre').textContent = nombre;
    $('#usuario-avatar').textContent = (nombre || '?').charAt(0).toUpperCase();

    const datosExtraReg = estado._registroPendiente || {};
    estado._registroPendiente = null;
    asegurarPerfilUsuario(usuario, datosExtraReg).then((perfilInicial) => {
      if (!estado.usuario || estado.usuario.uid !== usuario.uid || !perfilInicial) return;
      if (perfilInicial.activo === false && !esCuentaPropietario(usuario)) {
        const errBox = $('#login-error');
        if (errBox) {
          errBox.textContent = 'Tu acceso al inventario está deshabilitado. Contacta al administrador de almacén.';
          errBox.hidden = false;
        }
        toast('Acceso deshabilitado por el administrador', 'error');
        cerrarSesion();
        return;
      }
      estado.perfilUsuario = perfilInicial;
      $('#usuario-nombre').textContent = nombreUsuario();
      $('#usuario-avatar').textContent = (nombreUsuario() || '?').charAt(0).toUpperCase();
      aplicarModoPermisosUI();
    });

    iniciarSuscripciones();
    cargarInfoApp();
  } else {
    cerrarTodasVentanas();
    $('#pantalla-login').hidden = false;
    $('#app').hidden = true;
    estado.desuscribir.forEach((fn) => { try { fn(); } catch (e) {} });
    estado.desuscribir = [];
    if (estado._unsubUsuarios) {
      try { estado._unsubUsuarios(); } catch (_e) {}
      estado._unsubUsuarios = null;
    }
    estado.perfilUsuario = null;
    estado.usuarios = [];
    estado.materiales = []; estado.movimientos = []; estado.ordenes = []; estado.kits = []; estado.categorias = [];
    document.body.classList.remove('modo-solo-lectura', 'es-admin');
  }
});

function iniciarSuscripciones() {
  estado.desuscribir.forEach((fn) => { try { fn(); } catch (e) {} });
  estado.desuscribir = [];

  if (estado.usuario && estado.usuario.uid) {
    estado.desuscribir.push(escucharPerfilUsuario(estado.usuario.uid, (perfil) => {
      if (!perfil) return;
      if (perfil.activo === false && !esCuentaPropietario(estado.usuario)) {
        const errBox = $('#login-error');
        if (errBox) {
          errBox.textContent = 'Tu acceso al inventario fue deshabilitado por el administrador.';
          errBox.hidden = false;
        }
        toast('Tu acceso fue deshabilitado por el administrador', 'error');
        cerrarSesion();
        return;
      }
      estado.perfilUsuario = perfil;
      $('#usuario-nombre').textContent = nombreUsuario();
      $('#usuario-avatar').textContent = (nombreUsuario() || '?').charAt(0).toUpperCase();
      aplicarModoPermisosUI();
    }, (err) => console.warn('Perfil usuario:', err.message)));
  }

  estado.desuscribir.push(escucharMateriales((items) => {
    estado.materiales = items;
    renderInventario(); renderDashboard(); llenarFiltroCategorias(); renderHerramientas();
  }, (err) => { console.error(err); toast('Error de conexion: ' + err.message, 'error'); }));

  estado.desuscribir.push(escucharMovimientos((items) => {
    estado.movimientos = items;
    renderMovimientos(); renderDashboard(); llenarResponsables(); llenarConsumo();
  }, (err) => console.error(err)));

  estado.desuscribir.push(escucharOrdenes((items) => {
    estado.ordenes = items;
    renderOrdenes();
  }, (err) => console.error(err)));

  estado.desuscribir.push(escucharKits((items) => {
    estado.kits = items;
    renderKits();
  }, (err) => console.error(err)));

  estado.desuscribir.push(escucharCategorias((items) => {
    estado.categorias = items;
    renderInventario(); llenarFiltroCategorias(); renderListaCategorias();
  }, (err) => console.error(err)));

  estado.desuscribir.push(escucharContratos((datos) => {
    if (datos && typeof datos === 'object') {
      estado.contratos = datos;
      try { localStorage.setItem(CLAVE_CONTRATOS, JSON.stringify(datos)); } catch (_e) { /* ignore */ }
      refrescarFiltrosContratos();
    } else if (datos === null && puedeEditar()) {
      // Si el documento aun no existe en la nube y tiene permisos de edicion, subir la configuracion actual
      try { guardarContratosEnNube(obtenerContratos()); } catch (_e) { /* ignore */ }
    }
  }, (err) => console.warn('Firestore contratos:', err.message)));
}

window.addEventListener('online', () => { $('#estado-conexion').classList.remove('offline'); $('#estado-conexion').innerHTML = '<span class="dot"></span> Conectado'; });
window.addEventListener('offline', () => { $('#estado-conexion').classList.add('offline'); $('#estado-conexion').innerHTML = '<span class="dot"></span> Sin conexion (guardando local)'; });

/* ==================================================================
   Navegacion
   ================================================================== */
const TITULOS = {
  dashboard: 'Panel general', inventario: 'Inventario', movimientos: 'Movimientos',
  ordenes: 'Ordenes', responsables: 'Responsables', consumo: 'Consumo por contrato / frente',
  kits: 'Kits (plantillas de materiales)', herramientas: 'Herramientas',
  importar: 'Importar PDF', reportes: 'Reportes PDF', usuarios: 'Usuarios y permisos de acceso', acerca: 'Acerca de'
};
function activarNavegacion() {
  $$('.menu-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vista = btn.dataset.vista;
      $$('.menu-item').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.vista').forEach((v) => v.hidden = true);
      const v = $('#vista-' + vista);
      if (v) v.hidden = false;
      $('#titulo-vista').textContent = TITULOS[vista] || '';
    });
  });
}

/* ==================================================================
   DASHBOARD
   ================================================================== */
function renderDashboard() {
  const mats = estado.materiales;
  const totalCant = mats.reduce((s, m) => s + (Number(m.cantidad) || 0), 0);
  const bajos = mats.filter(esBajoStock);
  const categorias = new Set(mats.map((m) => m.categoria || 'Sin clasificar')).size;

  if (!$('#dash-cards')) return;
  $('#dash-cards').innerHTML = `
    ${cardHtml('Tipos de material', mats.length, '▦')}
    ${cardHtml('Cantidad total', fmtNum(totalCant), '∑')}
    ${cardHtml('Categorias', categorias, '▚')}
    ${cardHtml('Stock bajo', bajos.length, '⚠', bajos.length > 0)}`;

  $('#dash-bajos').innerHTML = bajos.length === 0
    ? '<div class="vacio" style="padding:20px">Sin alertas. Todo el stock esta por encima del minimo. ✓</div>'
    : bajos.slice(0, 8).map((m) => `<div class="alerta-item"><span>${esc(m.nombre)}</span><span class="cant">${esc(formatearStockCompacto(m))} (min ${fmtNum(m.minimo)}${m.unidadMinimo ? ' ' + esc(m.unidadMinimo) : ''})</span></div>`).join('');

  const grupos = agrupar(mats, 'categoria');
  const cats = Object.keys(grupos).sort((a, b) => grupos[b].length - grupos[a].length);
  const max = Math.max(1, ...cats.map((c) => grupos[c].length));
  $('#dash-categorias').innerHTML = cats.length === 0
    ? '<div class="vacio" style="padding:20px">Aun no hay materiales.</div>'
    : cats.map((c) => `<div class="barra-row"><div class="barra-top"><span>${esc(c)}</span><span>${grupos[c].length}</span></div><div class="barra-bg"><div class="barra-fill" style="width:${(grupos[c].length / max) * 100}%"></div></div></div>`).join('');

  const ult = estado.movimientos.slice(0, 6);
  $('#dash-movimientos').innerHTML = ult.length === 0
    ? '<div class="vacio" style="padding:20px">Sin movimientos recientes.</div>'
    : ult.map((mv) => `<div class="mov-item"><span class="tipo-badge ${mv.tipo}">${(TIPOS[mv.tipo] || {}).label || mv.tipo}</span><span class="mov-desc">${esc(mv.materialNombre)} — <b>${fmtNum(mv.cantidad)}</b> ${esc(mv.unidad || '')}</span><span class="mov-fecha">${fmtFecha(mv.fecha)}</span></div>`).join('');

  // Consumo por contrato / frente (cantidad neta = salidas - devoluciones)
  const porContrato = {};
  const porFrente = {};
  for (const mv of estado.movimientos) {
    if (mv.tipo !== 'salida' && mv.tipo !== 'devolucion') continue;
    if (!mv.frente) continue;
    const q = (Number(mv.cantidad) || 0) * (mv.tipo === 'salida' ? 1 : -1);
    const contrato = contratoDeFrente(mv.frente) || 'Sin contrato';
    porContrato[contrato] = (porContrato[contrato] || 0) + q;
    const kf = 'Frente ' + mv.frente;
    porFrente[kf] = (porFrente[kf] || 0) + q;
  }
  const barrasConsumo = (obj) => {
    const keys = Object.keys(obj).sort((a, b) => obj[b] - obj[a]);
    const mx = Math.max(1, ...keys.map((k) => Math.abs(obj[k])));
    return keys.length === 0
      ? '<div class="vacio" style="padding:20px">Sin consumo registrado aun.</div>'
      : keys.map((k) => `<div class="barra-row"><div class="barra-top"><span>${esc(k)}</span><span>${fmtNum(obj[k])}</span></div><div class="barra-bg"><div class="barra-fill" style="width:${(Math.abs(obj[k]) / mx) * 100}%"></div></div></div>`).join('');
  };
  if ($('#dash-consumo-contrato')) $('#dash-consumo-contrato').innerHTML = barrasConsumo(porContrato);
  if ($('#dash-consumo-frente')) $('#dash-consumo-frente').innerHTML = barrasConsumo(porFrente);
}
function cardHtml(label, valor, ic, warn) {
  return `<div class="card ${warn ? 'warn' : ''}"><div class="card-label">${label}</div><div class="card-valor">${valor}</div><div class="card-ic">${ic}</div></div>`;
}

/* ==================================================================
   INVENTARIO
   ================================================================== */
function llenarFiltroCategorias() {
  const sel = $('#filtro-categoria');
  if (!sel) return;
  const actual = sel.value;
  const set = new Set(estado.materiales.map((m) => m.categoria || 'Sin clasificar'));
  estado.categorias.forEach((c) => { if ((c.nombre || '').trim()) set.add(c.nombre.trim()); });
  const cats = Array.from(set).sort((a, b) => a.localeCompare(b));
  sel.innerHTML = '<option value="">Todas las categorias</option>' + cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  sel.value = actual;
}
function materialesFiltrados() {
  const q = ($('#buscar-material').value || '').trim();
  const cat = $('#filtro-categoria').value;
  return estado.materiales.filter((m) => {
    if (cat && (m.categoria || 'Sin clasificar') !== cat) return false;
    if (!q) return true;
    if (coincideBusquedaFlexible(m, q)) return true;
    if (esCategoriaTablerosProtecciones(m) && Array.isArray(m.asignacionesFrente)) {
      const qLow = q.toLowerCase();
      return m.asignacionesFrente.some((a) => a && [
        a.frente ? ('frente ' + a.frente) : '',
        a.frente,
        a.contrato || (a.frente ? contratoDeFrente(a.frente) : ''),
        a.detalle
      ].some((v) => String(v || '').toLowerCase().includes(qLow)));
    }
    return false;
  });
}
// Clases (subgrupos) ya usadas en el inventario, para autocompletar.
function clasesExistentes() {
  return Array.from(new Set(estado.materiales.map((m) => (m.clase || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}
// Clases que pertenecen a una categoria (tipo). Si no hay categoria, todas.
function clasesDeCategoria(cat) {
  const c = (cat || '').trim().toLowerCase();
  const s = new Set();
  estado.materiales.forEach((m) => {
    if (!c || (m.categoria || '').trim().toLowerCase() === c) {
      const cl = (m.clase || '').trim();
      if (cl) s.add(cl);
    }
  });
  return Array.from(s).sort((a, b) => a.localeCompare(b));
}
// Categorias (tipos) disponibles: las de la lista base + las ya usadas en el
// inventario. Permite elegir una existente o escribir una nueva.
function categoriasExistentes() {
  const s = new Set(CATEGORIAS);
  estado.materiales.forEach((m) => { if ((m.categoria || '').trim()) s.add(m.categoria.trim()); });
  estado.categorias.forEach((c) => { if ((c.nombre || '').trim()) s.add(c.nombre.trim()); });
  return Array.from(s).sort((a, b) => a.localeCompare(b));
}

// Pinta la lista de categorias dentro del modal de categorias (si esta abierto).
function renderListaCategorias() {
  const cont = $('#cat-lista');
  if (!cont) return;
  const all = categoriasExistentes();
  cont.innerHTML = all.map((nombre) => {
    const cat = estado.categorias.find((c) => (c.nombre || '').trim() === nombre);
    return `<div class="cat-item"><span>${esc(nombre)}</span>${cat
      ? `<button class="btn-icon peligro" title="Eliminar categoria" data-del-cat="${cat.id}">🗑</button>`
      : '<span class="cat-base">base</span>'}</div>`;
  }).join('');
  cont.querySelectorAll('[data-del-cat]').forEach((b) => b.addEventListener('click', async () => {
    try { await eliminarCategoria(b.dataset.delCat); toast('Categoria eliminada', 'ok'); }
    catch (e) { toast('Error: ' + e.message, 'error'); }
  }));
}

// Modal para crear (y quitar) categorias personalizadas.
function modalCategorias() {
  if (!exigirPermisoEdicion()) return;
  abrirModal('Categorias (tipos)', `
    <p style="color:var(--texto-dim);line-height:1.6;margin-bottom:12px">Crea categorias nuevas para clasificar tus materiales (por ejemplo "Cables y Conductores"). Quedan disponibles al crear o editar un material.</p>
    <div style="display:flex;gap:8px;margin-bottom:16px">
      <input id="cat-nombre" placeholder="Nombre de la nueva categoria" style="flex:1" autocomplete="off" />
      <button class="btn-primary" id="cat-add">Agregar</button>
    </div>
    <label style="display:block;font-size:12px;color:var(--texto-dim);margin-bottom:6px;font-weight:600">Categorias disponibles</label>
    <div id="cat-lista" class="cat-lista"></div>
    <div class="modal-acciones"><button class="btn-ghost" id="cat-cerrar">Cerrar</button></div>`);
  renderListaCategorias();
  const agregar = async () => {
    const nombre = $('#cat-nombre').value.trim();
    if (!nombre) { toast('Escribe el nombre de la categoria', 'error'); return; }
    if (categoriasExistentes().some((c) => c.toLowerCase() === nombre.toLowerCase())) { toast('Esa categoria ya existe', 'error'); return; }
    const btn = $('#cat-add'); btn.disabled = true;
    try { await agregarCategoria(nombre); $('#cat-nombre').value = ''; toast('Categoria creada', 'ok'); }
    catch (e) { toast('Error: ' + e.message, 'error'); }
    finally { btn.disabled = false; const inp = $('#cat-nombre'); if (inp) inp.focus(); }
  };
  $('#cat-add').addEventListener('click', agregar);
  $('#cat-nombre').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); agregar(); } });
  $('#cat-cerrar').addEventListener('click', cerrarModal);
}
// Conjunto de ítems de Tableros y Protección cuyo desglose por unidad está desplegado en Inventario (1 clic).
const invTablerosDesplegados = new Set();

// Mapa { materialId: material } solo con Tableros y Protecciones, para que la base de datos
// libere automáticamente las unidades marcadas para el frente al registrar una salida.
function mapaCatalogoTableros(items) {
  const mapa = {};
  for (const it of (items || [])) {
    const m = it && it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
    if (m && esCategoriaTablerosProtecciones(m)) mapa[m.id] = m;
  }
  return mapa;
}

// Texto de aviso de destinos reservados (para formularios de salida).
function textoAvisoDestinosTablero(m, frenteDestino, cantidad) {
  if (!m || !esCategoriaTablerosProtecciones(m)) return '';
  const res = resumenAsignacionesFrente(m, contratoDeFrente);
  if (res.marcados === 0) return '';
  const lista = res.porFrente.map((pf) => `Fr. ${pf.frente} (${pf.cantidad})`).join(', ');
  let txt = `🎯 Destinos marcados en bodega: ${lista} · Libres: ${res.libres}`;
  const fDest = String(frenteDestino || '').toUpperCase().trim();
  const cant = Math.round(Number(cantidad) || 0);
  if (cant > 0) {
    const paraEste = fDest ? ((res.porFrente.find((pf) => pf.frente === fDest) || {}).cantidad || 0) : 0;
    const disponiblesSinTocarOtros = paraEste + res.libres;
    if (cant > disponiblesSinTocarOtros) {
      txt += ` ⚠️ Atención: esta salida usaría ${cant - disponiblesSinTocarOtros} unidad(es) reservada(s) para otro frente.`;
    } else if (paraEste > 0) {
      txt += ` ✅ Se descontará(n) primero la(s) unidad(es) reservada(s) para Fr. ${fDest}.`;
    }
  }
  return txt;
}

function htmlPanelInlineTablero(m, res) {
  const mostrarIndividualMax = 30;
  let contenidoUnidades = '';
  if (res.total <= 0) {
    contenidoUnidades = `<div style="font-size:12px;color:var(--texto-mute);padding:4px 2px">Actualmente hay <b>0 unidades</b> en stock en almacén para asignar a frentes.</div>`;
  } else {
    const slotsVisibles = res.total <= mostrarIndividualMax
      ? res.slots
      : res.slots.filter((s) => s.frente || s.detalle);
    const libresOcultos = res.total > mostrarIndividualMax
      ? (res.total - slotsVisibles.length)
      : 0;

    const tarjetas = slotsVisibles.map((s) => {
      const contrato = s.frente ? (contratoDeFrente(s.frente) || s.contrato || '') : '';
      return `
        <div class="tb-unit-card ${s.frente ? 'asignada' : 'libre'}">
          <div class="tb-unit-top">
            <span class="tb-unit-num">Unidad #${s.slot}</span>
            ${contrato ? `<span class="tb-contrato-tag">${esc(contrato)}</span>` : `<span style="font-size:10px;color:${s.frente ? '#7dd3fc' : '#6ee7b7'};font-weight:700">${s.frente ? 'RESERVADO' : 'DISPONIBLE'}</span>`}
          </div>
          ${s.frente
            ? `<div style="font-size:13px;font-weight:800;color:#e0f2fe;margin-top:1px">🏗 Frente ${esc(s.frente)}</div>`
            : `<div style="font-size:12.5px;font-weight:700;color:#6ee7b7;margin-top:1px">🟢 Libre en almacén</div>`}
          ${s.detalle ? `<div style="font-size:11px;color:#cbd5e1;line-height:1.35">📍 ${esc(s.detalle)}</div>` : ''}
        </div>`;
    }).join('');

    const tarjetaRestoLibres = libresOcultos > 0 ? `
      <div class="tb-unit-card libre" style="justify-content:center">
        <div class="tb-unit-top">
          <span class="tb-unit-num">+ ${libresOcultos} unidades</span>
          <span style="font-size:10px;color:#6ee7b7;font-weight:700">DISPONIBLES</span>
        </div>
        <div style="font-size:12.5px;font-weight:700;color:#6ee7b7;margin-top:2px">🟢 Libres en almacén sin frente asignado</div>
      </div>` : '';

    contenidoUnidades = `<div class="tb-unit-grid">${tarjetas}${tarjetaRestoLibres}</div>`;
  }

  return `
    <div class="tb-inline-panel">
      <div class="tb-inline-head">
        <div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px">
          <span style="font-size:12.5px;font-weight:800;color:#7dd3fc">🎯 Destino en obra por unidad</span>
          <span class="tb-pill-neutro">Total: <b style="color:#fff">${res.total}</b></span>
          <span class="tb-pill-marcado">Marcados: <b>${res.marcados}</b></span>
          <span class="tb-pill-libre">Libres: <b>${res.libres}</b></span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn-ghost" data-ver-ficha="${m.id}" style="font-size:11.5px;padding:5px 10px">👁 Ver ficha completa</button>
          <button type="button" class="btn-primary" data-marcar-frentes="${m.id}" style="font-size:11.5px;padding:5px 11px">🎯 Marcar / editar frentes</button>
        </div>
      </div>
      ${contenidoUnidades}
    </div>`;
}

function filaMaterialHtml(m, clase, oculto) {
  const esTablero = esCategoriaTablerosProtecciones(m);
  const res = esTablero ? resumenAsignacionesFrente(m, contratoDeFrente) : null;
  const abierto = esTablero && invTablerosDesplegados.has(m.id);

  let bloqueResumenTablero = '';
  if (esTablero) {
    if (res.total > 0 && res.marcados > 0) {
      const chips = res.porFrente.slice(0, 4).map((pf) =>
        `<span class="tb-pill-frente">🏗 Fr. ${esc(pf.frente)}${pf.cantidad > 1 ? ` ×${pf.cantidad}` : ''}</span>`
      ).join('');
      const mas = res.porFrente.length > 4 ? `<span class="tb-pill-neutro">+${res.porFrente.length - 4} frentes</span>` : '';
      const libresPill = res.libres > 0 ? `<span class="tb-pill-libre">🟢 ${res.libres} libre${res.libres === 1 ? '' : 's'}</span>` : '';
      bloqueResumenTablero = `
        <div class="tablero-resumen-inline">
          <span class="tb-pill-marcado">🎯 ${res.marcados}/${res.total} marcado${res.marcados === 1 ? '' : 's'}</span>
          ${chips}${mas}${libresPill}
          <span class="tb-caret-inline">${abierto ? '▴ Ocultar unidades' : '▾ Clic para ver por unidad'}</span>
        </div>`;
    } else if (res.total > 0) {
      bloqueResumenTablero = `
        <div class="tablero-resumen-inline">
          <span class="tb-pill-neutro">🎯 ${res.total} en stock sin frente marcado</span>
          <span class="tb-caret-inline">${abierto ? '▴ Ocultar unidades' : '▾ Clic para ver por unidad'}</span>
        </div>`;
    } else {
      bloqueResumenTablero = `
        <div class="tablero-resumen-inline">
          <span class="tb-pill-neutro">Sin stock en almacén</span>
        </div>`;
    }
  }

  const tooltipFila = esTablero
    ? (puedeEditar()
      ? '1 clic: desplegar destino de cada unidad · Doble clic: editar asignación de frentes'
      : '1 clic: desplegar destino de cada unidad · Clic en 👁: ver ficha ejecutiva completa')
    : 'Doble clic para ver detalles u opciones';

  const estaSel = invSeleccionados.has(m.id);
  const filaPrincipal = `
    <tr data-fila="${m.id}" class="${esTablero ? ('inv-fila-tablero' + (abierto ? ' inv-tablero-abierto' : '')) : ''}${estaSel ? ' inv-fila-sel' : ''}"${oculto ? ' hidden' : ''} title="${esc(tooltipFila)}">
      <td class="cen inv-col-sel" style="width:34px"><input type="checkbox" class="inv-chk-mat" data-mat-id="${m.id}" ${estaSel ? 'checked' : ''} style="width:auto;margin:0;accent-color:#00c8ff;cursor:pointer" title="Seleccionar para orden o kit" /></td>
      <td class="codigo-cel">${esc(m.codigo || '-')}</td>
      <td>
        <div style="font-weight:${esTablero ? '600' : 'normal'}">${esc(m.nombre)}${esBajoStock(m) ? '<span class="badge-bajo">STOCK BAJO</span>' : ''}</div>
        ${bloqueResumenTablero}
      </td>
      <td><span class="chip">${esc(clase)}</span></td>
      <td class="der ${esBajoStock(m) ? 'cant-bajo' : ''}">${formatearCantidadTablaInv(m)}</td>
      <td>${formatearUnidadTablaInv(m)}</td>
      <td class="der">${formatearMinimoTablaInv(m)}</td>
      <td>${esc(m.ubicacion || '-')}</td>
      <td class="cen"><div class="acciones-cel">
        <button class="btn-icon${esTablero ? '' : ' solo-lectura-ver'}" title="${esTablero ? 'Ver ficha completa y destinos por frente' : 'Ver ficha detallada'}" data-ver-ficha="${m.id}"${(esTablero && res && res.marcados > 0) ? ' style="color:#7dd3fc;border-color:rgba(0,200,255,0.42)"' : ''}>👁</button>
        ${esTablero ? `<button class="btn-icon" title="Marcar hacia qué frente va cada unidad" data-marcar-frentes="${m.id}" style="color:#38bdf8;border-color:rgba(56,189,248,0.35)">🎯</button>` : ''}
        <button class="btn-icon" title="Registrar movimiento" data-mov="${m.id}">⇄</button>
        <button class="btn-icon" title="Duplicar" data-duplicar="${m.id}">⧉</button>
        <button class="btn-icon" title="Editar" data-editar="${m.id}">✎</button>
        <button class="btn-icon peligro" title="Eliminar" data-eliminar="${m.id}">🗑</button>
      </div></td>
    </tr>`;

  if (!esTablero) return filaPrincipal;

  const filaDetalle = `
    <tr class="inv-frentes-detalle" data-detalle-tablero="${m.id}"${(oculto || !abierto) ? ' hidden' : ''}>
      <td colspan="9">${htmlPanelInlineTablero(m, res)}</td>
    </tr>`;

  return filaPrincipal + filaDetalle;
}
// Materiales seleccionados con checkbox en la tabla de Inventario para despacho rapido.
const invSeleccionados = new Set();

function actualizarBarraSeleccionInv() {
  const barra = $('#inv-barra-seleccion');
  const countEl = $('#inv-sel-count');
  const btnActiva = $('#inv-btn-add-activa');
  const chkAll = $('#inv-chk-all');
  if (barra && countEl) {
    const n = invSeleccionados.size;
    barra.hidden = n === 0 || !puedeEditar();
    countEl.textContent = n;
    if (btnActiva) {
      const hayOrdActiva = ventanas.lista.some((w) => w.multitarea && typeof w.agregarItemsExternos === 'function');
      btnActiva.hidden = !hayOrdActiva;
    }
  }
  if (chkAll) {
    const visibles = $$('#cuerpo-inventario tr[data-fila]:not([hidden]) .inv-chk-mat');
    chkAll.checked = visibles.length > 0 && visibles.every((c) => invSeleccionados.has(c.dataset.matId));
  }
}

// Estado de grupos plegados en el inventario (por Tipo y por Clase).
// Estado de grupos en el inventario. Se guarda qué está ABIERTO (por defecto todo cerrado).
const invAbierto = { tipos: new Set(), clases: new Set() };
// Estado de dias abiertos en Movimientos (por defecto todo cerrado).
const movDiasAbiertos = new Set();
// Estado de grupos abiertos en Herramientas (por defecto todo cerrado).
const herrGruposAbiertos = { tipos: new Set(), clases: new Set() };

function renderInventario() {
  if (!$('#cuerpo-inventario')) return;
  const idsMatExistentes = new Set(estado.materiales.map((m) => m.id));
  Array.from(invSeleccionados).forEach((id) => { if (!idsMatExistentes.has(id)) invSeleccionados.delete(id); });

  const lista = materialesFiltrados();
  $('#inv-vacio').hidden = estado.materiales.length !== 0;

  // Agrupar por Tipo (categoria) y, dentro, por Clase.
  const porTipo = {};
  for (const m of lista) {
    const tipo = m.categoria || 'Sin clasificar';
    const clase = (m.clase || '').trim() || 'Sin clase';
    porTipo[tipo] = porTipo[tipo] || {};
    (porTipo[tipo][clase] = porTipo[tipo][clase] || []).push(m);
  }
  // Incluir categorias creadas por el usuario aunque no tengan materiales aun.
  estado.categorias.forEach((c) => { const n = (c.nombre || '').trim(); if (n && !porTipo[n]) porTipo[n] = {}; });
  const tipos = Object.keys(porTipo).sort((a, b) => a.localeCompare(b));

  let html = '';
  for (const tipo of tipos) {
    const clases = Object.keys(porTipo[tipo]).sort((a, b) => a.localeCompare(b));
    const totalTipo = clases.reduce((s, c) => s + porTipo[tipo][c].length, 0);
    const tipoCerrado = !invAbierto.tipos.has(tipo);
    html += `<tr class="inv-tipo ${tipoCerrado ? '' : 'abierto'}" data-toggle-tipo="${esc(tipo)}"><td colspan="9"><span class="caret">▸</span> ▦ ${esc(tipo)} <span class="conteo">(${totalTipo})</span></td></tr>`;
    if (clases.length === 0) {
      html += `<tr class="inv-vacio-grupo"${tipoCerrado ? ' hidden' : ''}><td colspan="9">Sin materiales todavia en esta categoria.</td></tr>`;
    }
    for (const clase of clases) {
      const mats = porTipo[tipo][clase].slice().sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
      const cKey = tipo + '||' + clase;
      const claseCerrada = !invAbierto.clases.has(cKey);
      html += `<tr class="inv-clase ${claseCerrada ? '' : 'abierto'}" data-toggle-clase="${esc(cKey)}"${tipoCerrado ? ' hidden' : ''}><td colspan="9"><span class="caret">▸</span> ${esc(clase)} <span class="conteo">(${mats.length})</span></td></tr>`;
      const filasOcultas = tipoCerrado || claseCerrada;
      html += mats.map((m) => filaMaterialHtml(m, clase, filasOcultas)).join('');
    }
  }

  const cuerpo = $('#cuerpo-inventario');
  cuerpo.innerHTML = html;
  actualizarBarraSeleccionInv();

  // Checkboxes de seleccion multiple en Inventario (sin disparar el desplegable de Tableros)
  cuerpo.querySelectorAll('.inv-chk-mat').forEach((chk) => {
    chk.addEventListener('click', (e) => e.stopPropagation());
    chk.addEventListener('dblclick', (e) => e.stopPropagation());
    chk.addEventListener('change', (e) => {
      e.stopPropagation();
      const mid = chk.dataset.matId;
      if (chk.checked) invSeleccionados.add(mid);
      else invSeleccionados.delete(mid);
      const tr = chk.closest('tr[data-fila]');
      if (tr) tr.classList.toggle('inv-fila-sel', chk.checked);
      actualizarBarraSeleccionInv();
    });
  });
  // Plegar / desplegar grupos
  cuerpo.querySelectorAll('[data-toggle-tipo]').forEach((el) => el.addEventListener('click', () => {
    const t = el.dataset.toggleTipo;
    if (invAbierto.tipos.has(t)) invAbierto.tipos.delete(t); else invAbierto.tipos.add(t);
    renderInventario();
  }));
  cuerpo.querySelectorAll('[data-toggle-clase]').forEach((el) => el.addEventListener('click', () => {
    const c = el.dataset.toggleClase;
    if (invAbierto.clases.has(c)) invAbierto.clases.delete(c); else invAbierto.clases.add(c);
    renderInventario();
  }));
  cuerpo.querySelectorAll('[data-ver-ficha]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    modalFichaMaterialLectura(b.dataset.verFicha);
  }));
  cuerpo.querySelectorAll('[data-marcar-frentes]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    modalAsignarFrentesMaterial(b.dataset.marcarFrentes);
  }));
  cuerpo.querySelectorAll('[data-editar]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    modalMaterial(b.dataset.editar);
  }));
  cuerpo.querySelectorAll('[data-eliminar]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    confirmarEliminar(b.dataset.eliminar);
  }));
  cuerpo.querySelectorAll('[data-mov]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    modalMovimiento(b.dataset.mov);
  }));
  cuerpo.querySelectorAll('[data-duplicar]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    duplicarMaterial(b.dataset.duplicar);
  }));
  cuerpo.querySelectorAll('tr[data-fila]').forEach((row) => {
    let timerClicSimple = null;

    row.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, select')) return;
      const mat = estado.materiales.find((x) => x.id === row.dataset.fila);
      if (!mat || !esCategoriaTablerosProtecciones(mat)) return;

      if (timerClicSimple) clearTimeout(timerClicSimple);
      timerClicSimple = setTimeout(() => {
        timerClicSimple = null;
        const id = mat.id;
        const detRow = cuerpo.querySelector(`tr[data-detalle-tablero="${id}"]`);
        const estabaAbierto = invTablerosDesplegados.has(id);
        if (estabaAbierto) invTablerosDesplegados.delete(id);
        else invTablerosDesplegados.add(id);
        row.classList.toggle('inv-tablero-abierto', !estabaAbierto);
        if (detRow) detRow.hidden = estabaAbierto;
        const caretEl = row.querySelector('.tb-caret-inline');
        if (caretEl) {
          caretEl.textContent = !estabaAbierto ? '▴ Ocultar unidades' : '▾ Clic para ver por unidad';
        }
      }, 200);
    });

    row.addEventListener('dblclick', (e) => {
      if (e.target.closest('button, a, input, select')) return;
      if (timerClicSimple) {
        clearTimeout(timerClicSimple);
        timerClicSimple = null;
      }
      const mat = estado.materiales.find((x) => x.id === row.dataset.fila);
      if (!puedeEditar()) {
        modalFichaMaterialLectura(row.dataset.fila);
        return;
      }
      if (mat && esCategoriaTablerosProtecciones(mat)) {
        modalAsignarFrentesMaterial(mat.id);
        return;
      }
      menuMaterial(row.dataset.fila, e.clientX, e.clientY);
    });
  });
}

function docFichaDestinosTablero(m) {
  const res = resumenAsignacionesFrente(m, contratoDeFrente);
  const fechaIso = new Date().toISOString();
  const filasResumen = res.porFrente.map((pf, idx) => `
    <tr>
      <td class="cen">${idx + 1}</td>
      <td><b>Frente ${esc(pf.frente)}</b></td>
      <td>${esc(pf.contrato || '-')}</td>
      <td class="num"><b>${pf.cantidad}</b> ${esc(m.unidad || 'unidad')}</td>
      <td>Unidades: ${pf.slots.map((n) => '#' + n).join(', ')}</td>
    </tr>`).join('') + (res.libres > 0 ? `
    <tr>
      <td class="cen">${res.porFrente.length + 1}</td>
      <td><b>Libre en almacén (Sin asignar)</b></td>
      <td>—</td>
      <td class="num"><b>${res.libres}</b> ${esc(m.unidad || 'unidad')}</td>
      <td>Disponible en bodega para asignar</td>
    </tr>` : '');

  const filasUnidades = res.slots.map((s) => {
    const contrato = s.frente ? (contratoDeFrente(s.frente) || s.contrato || '-') : '—';
    return `
      <tr>
        <td class="cen"><b>Unidad #${s.slot}</b></td>
        <td>${s.frente ? `<b>Frente ${esc(s.frente)}</b>` : 'Libre en almacén'}</td>
        <td>${esc(contrato)}</td>
        <td>${esc(s.detalle || (s.frente ? 'Reservado en bodega' : 'Disponible sin frente asignado'))}</td>
        <td>${s.fechaAsignacion ? fmtFecha(s.fechaAsignacion) : '—'}</td>
      </tr>`;
  }).join('');

  return `<div class="doc">
    ${cabeceraDoc()}
    <h2 class="doc-titulo">FICHA DE ASIGNACIÓN DE DESTINOS EN STOCK</h2>
    <div class="doc-meta">
      <div><b>Artículo:</b> ${esc(m.nombre || '-')}</div>
      <div><b>Código:</b> ${esc(m.codigo || '-')}</div>
      <div><b>Categoría / Clase:</b> ${esc(m.categoria || '-')} · ${esc(m.clase || '-')}</div>
      <div><b>Ubicación en bodega:</b> ${esc(m.ubicacion || 'Almacén principal')}</div>
      <div><b>Stock total actual:</b> ${res.total} ${esc(m.unidad || 'unidad')} (${res.marcados} marcados · ${res.libres} libres)</div>
      <div><b>Fecha de consulta:</b> ${fmtFecha(fechaIso)}</div>
    </div>

    <h3 class="doc-sub">RESUMEN AGRUPADO POR FRENTE Y CONTRATO</h3>
    <table class="doc-tabla">
      <thead>
        <tr>
          <th class="cen" style="width:34px">#</th>
          <th>Frente Destino</th>
          <th>Contrato</th>
          <th class="num">Cantidad</th>
          <th>Unidades asignadas</th>
        </tr>
      </thead>
      <tbody>${filasResumen || '<tr><td colspan="5">Sin unidades en stock actualmente.</td></tr>'}</tbody>
    </table>

    <h3 class="doc-sub">DESGLOSE UNIDAD POR UNIDAD EN BODEGA (${res.total})</h3>
    <table class="doc-tabla">
      <thead>
        <tr>
          <th class="cen" style="width:92px">Unidad</th>
          <th>Destino / Frente</th>
          <th>Contrato</th>
          <th>Referencia / Detalle</th>
          <th>Fecha marca</th>
        </tr>
      </thead>
      <tbody>${filasUnidades || '<tr><td colspan="5">No hay unidades disponibles en stock.</td></tr>'}</tbody>
    </table>
    ${m.nota ? `<p class="doc-nota"><b>Nota del artículo:</b> ${esc(m.nota)}</p>` : ''}
    <div class="doc-pie-control">
      <span>FVIECOM S.A.S · Control de Tableros y Protecciones — Aeropuerto JMC Rionegro</span>
      <span>Emitido el ${fmtFecha(fechaIso)}</span>
    </div>
  </div>`;
}

function modalFichaMaterialLectura(id) {
  const m = estado.materiales.find((x) => x.id === id);
  if (!m) return;
  const cant = Number(m.cantidad) || 0;
  const bajo = esBajoStock(m);
  const estTxt = cant <= 0 ? '🔴 Agotado (0 en stock)' : (bajo ? '🟡 Stock bajo' : '🟢 Disponible en almacén');

  // Vista ejecutiva especializada, ordenada y completa para Tableros y Protecciones
  if (esCategoriaTablerosProtecciones(m)) {
    const res = resumenAsignacionesFrente(m, contratoDeFrente);
    const pctMarcado = res.total > 0 ? Math.round((res.marcados / res.total) * 100) : 0;

    const chipsResumenHtml = res.total <= 0
      ? `<div style="font-size:12.5px;color:var(--texto-mute);padding:8px 0">Este artículo se encuentra actualmente con <b>0 unidades</b> en bodega.</div>`
      : `
        <div style="display:flex;flex-wrap:wrap;gap:8px">
          ${res.porFrente.map((pf) => `
            <div style="display:flex;align-items:center;gap:8px;padding:7px 11px;border-radius:10px;background:rgba(0,200,255,0.1);border:1px solid rgba(0,200,255,0.34)">
              <div style="font-weight:800;color:#e0f2fe;font-size:13px">🏗 Frente ${esc(pf.frente)}</div>
              ${pf.contrato ? `<span class="tb-contrato-tag">${esc(pf.contrato)}</span>` : ''}
              <span style="font-size:12px;font-weight:800;color:#38bdf8;background:rgba(2,132,199,0.22);padding:1px 8px;border-radius:999px">${pf.cantidad} ${pf.cantidad === 1 ? 'und' : 'unds'}</span>
            </div>
          `).join('')}
          ${res.libres > 0 ? `
            <div style="display:flex;align-items:center;gap:8px;padding:7px 11px;border-radius:10px;background:rgba(16,185,129,0.1);border:1px solid rgba(16,185,129,0.3)">
              <div style="font-weight:700;color:#a7f3d0;font-size:13px">🟢 Libre en almacén</div>
              <span style="font-size:12px;font-weight:800;color:#6ee7b7;background:rgba(16,185,129,0.2);padding:1px 8px;border-radius:999px">${res.libres} ${res.libres === 1 ? 'und' : 'unds'}</span>
            </div>
          ` : ''}
        </div>`;

    const filasDetalleHtml = res.slots.length === 0
      ? `<div style="padding:18px;text-align:center;color:var(--texto-mute);font-size:12.5px">No hay unidades físicas en stock en este momento.</div>`
      : res.slots.map((s) => {
        const contrato = s.frente ? (contratoDeFrente(s.frente) || s.contrato || '') : '';
        const metaAutor = (s.asignadoPor || s.fechaAsignacion)
          ? `<div style="font-size:10.5px;color:#64748b;margin-top:2px">${s.asignadoPor ? ('Marcado por ' + esc(s.asignadoPor)) : ''}${s.asignadoPor && s.fechaAsignacion ? ' · ' : ''}${s.fechaAsignacion ? fmtFecha(s.fechaAsignacion) : ''}</div>`
          : '';
        return `
          <div style="display:grid;grid-template-columns:96px 1fr auto;gap:10px;align-items:center;padding:10px 12px;border-radius:10px;background:${s.frente ? 'linear-gradient(90deg, rgba(0,200,255,0.11), rgba(30,58,138,0.14))' : 'rgba(255,255,255,0.025)'};border:1px solid ${s.frente ? 'rgba(0,200,255,0.34)' : 'rgba(255,255,255,0.08)'}">
            <div>
              <span class="tb-unit-num" style="${s.frente ? 'background:rgba(0,200,255,0.22);color:#e0f2fe' : 'background:rgba(16,185,129,0.18);color:#a7f3d0'}">UNIDAD #${s.slot}</span>
            </div>
            <div style="min-width:0">
              ${s.frente
                ? `<div style="font-size:13.5px;font-weight:800;color:#fff">🏗 Destino: <span style="color:#7dd3fc">Frente ${esc(s.frente)}</span></div>`
                : `<div style="font-size:13px;font-weight:700;color:#6ee7b7">🟢 Disponible en bodega (Sin frente asignado)</div>`}
              ${s.detalle ? `<div style="font-size:12px;color:#cbd5e1;margin-top:2px">📍 ${esc(s.detalle)}</div>` : ''}
              ${metaAutor}
            </div>
            <div style="text-align:right">
              ${s.frente
                ? (contrato
                  ? `<span class="tb-contrato-tag" style="font-size:11px;padding:3px 9px">${esc(contrato)}</span>`
                  : `<span class="tb-pill-marcado">Reservado</span>`)
                : `<span class="tb-pill-libre">Libre</span>`}
            </div>
          </div>`;
      }).join('');

    abrirModal('⚡ Ficha Ejecutiva de Stock y Destinos en Obra', `
      <div style="display:flex;flex-direction:column;gap:12px">
        <!-- Cabecera técnica del artículo -->
        <div style="background:linear-gradient(135deg, rgba(0,200,255,0.1), rgba(15,23,42,0.85));border:1px solid rgba(0,200,255,0.28);border-radius:13px;padding:14px 16px">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
            <div>
              <div style="font-size:10.5px;font-weight:800;letter-spacing:0.9px;color:#38bdf8;text-transform:uppercase;margin-bottom:3px">⚡ ${esc(m.categoria || 'Tableros y Protección')} · ${esc(m.clase || 'General')}</div>
              <div style="font-size:17px;font-weight:800;color:#fff;line-height:1.3">${esc(m.nombre || '-')}</div>
            </div>
            <span style="font-size:11.5px;font-weight:700;padding:4px 10px;border-radius:999px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12)">${estTxt}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px 14px;margin-top:11px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.08);font-size:12px">
            <div><span style="color:var(--texto-mute)">Código:</span> <b style="color:#e2e8f0">${esc(m.codigo || '-')}</b></div>
            <div><span style="color:var(--texto-mute)">Ubicación bodega:</span> <b style="color:#e2e8f0">${esc(m.ubicacion || 'Almacén principal')}</b></div>
            <div><span style="color:var(--texto-mute)">Stock mínimo:</span> <b style="color:#e2e8f0">${m.minimo ? (fmtNum(m.minimo) + ' ' + esc(m.unidad || 'unidad')) : '-'}</b></div>
          </div>
          ${m.nota ? `<div style="margin-top:8px;font-size:12px;color:#cbd5e1"><span style="color:var(--texto-mute)">Nota general:</span> ${esc(m.nota)}</div>` : ''}
        </div>

        <!-- KPIs de disponibilidad y pre-asignación -->
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:9px">
          <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.1);border-radius:11px;padding:10px 12px;text-align:center">
            <div style="font-size:11px;color:var(--texto-mute);font-weight:600">Total en Almacén</div>
            <div style="font-size:21px;font-weight:800;color:#fff;margin-top:2px">${res.total}</div>
            <div style="font-size:10.5px;color:#94a3b8">${esc(m.unidad || 'unidades')}</div>
          </div>
          <div style="background:rgba(0,200,255,0.08);border:1px solid rgba(0,200,255,0.3);border-radius:11px;padding:10px 12px;text-align:center">
            <div style="font-size:11px;color:#7dd3fc;font-weight:700">Marcados con Frente</div>
            <div style="font-size:21px;font-weight:800;color:#38bdf8;margin-top:2px">${res.marcados}</div>
            <div style="font-size:10.5px;color:#bae6fd">${pctMarcado}% pre-asignado</div>
          </div>
          <div style="background:rgba(16,185,129,0.07);border:1px solid rgba(16,185,129,0.28);border-radius:11px;padding:10px 12px;text-align:center">
            <div style="font-size:11px;color:#6ee7b7;font-weight:700">Libres / Sin Marcar</div>
            <div style="font-size:21px;font-weight:800;color:#34d399;margin-top:2px">${res.libres}</div>
            <div style="font-size:10.5px;color:#a7f3d0">disponibles en stock</div>
          </div>
        </div>

        <!-- Resumen agrupado por Frente y Contrato -->
        <div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.08);border-radius:11px;padding:11px 13px">
          <div style="font-size:11.5px;font-weight:800;color:#93c5fd;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px">📊 Distribución por Frente y Contrato</div>
          ${chipsResumenHtml}
        </div>

        <!-- Desglose ordenado unidad por unidad -->
        <div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.08);border-radius:11px;padding:11px 13px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap">
            <span style="font-size:11.5px;font-weight:800;color:#93c5fd;text-transform:uppercase;letter-spacing:0.5px">🔢 Desglose Unidad por Unidad (${res.total})</span>
            <span style="font-size:11px;color:var(--texto-mute)">Stock físico actual en bodega</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:7px;max-height:36vh;overflow-y:auto;padding-right:3px">
            ${filasDetalleHtml}
          </div>
        </div>
      </div>

      <div class="modal-acciones" style="margin-top:14px;flex-wrap:wrap">
        <button type="button" class="btn-ghost" id="ficha-imprimir-tablero" style="margin-right:auto">🖨️ Imprimir ficha PDF</button>
        ${puedeEditar() ? `<button type="button" class="btn-ghost" id="ficha-editar-frentes" style="border-color:rgba(0,200,255,0.45);color:#7dd3fc">🎯 Editar asignación de frentes</button>` : ''}
        <button type="button" class="btn-primary" id="ficha-cerrar">Cerrar</button>
      </div>`, '660px');

    if ($('#ficha-imprimir-tablero')) {
      $('#ficha-imprimir-tablero').addEventListener('click', () => {
        imprimir(docFichaDestinosTablero(m), 'Destinos_' + (m.nombre || 'Tablero'));
      });
    }
    if ($('#ficha-editar-frentes')) {
      $('#ficha-editar-frentes').addEventListener('click', () => {
        cerrarModal();
        modalAsignarFrentesMaterial(m.id);
      });
    }
    $('#ficha-cerrar').addEventListener('click', cerrarModal);
    return;
  }

  const mpr = obtenerMetrosPorRollo(m);
  const tieneRollo = soportaConversionRolloMetro(m);
  const dRollo = tieneRollo ? desglosarRollosYMetros(m) : null;
  abrirModal((m.esHerramienta ? '🔧 Ficha de herramienta' : '📦 Ficha de material'), `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px 16px;font-size:13px;line-height:1.6;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:14px 16px">
      <div style="grid-column:1 / -1;font-size:16px;font-weight:800;color:#fff">${esc(m.nombre || '-')}</div>
      <div><span style="color:var(--texto-mute)">Código:</span> <b>${esc(m.codigo || '-')}</b></div>
      <div><span style="color:var(--texto-mute)">Estado:</span> <b>${estTxt}</b></div>
      <div><span style="color:var(--texto-mute)">Categoría:</span> <b>${esc(m.categoria || 'Sin clasificar')}</b></div>
      <div><span style="color:var(--texto-mute)">Clase:</span> <b>${esc(m.clase || '-')}</b></div>
      <div><span style="color:var(--texto-mute)">Cantidad actual:</span> <b style="font-size:15px;color:#00c8ff">${esc(formatearStockCompacto(m))}</b></div>
      <div><span style="color:var(--texto-mute)">Stock mínimo:</span> <b>${m.minimo ? (fmtNum(m.minimo) + ' ' + esc(m.unidadMinimo || m.unidad || '')) : '-'}</b></div>
      ${tieneRollo ? `
        <div><span style="color:var(--texto-mute)">Medida por rollo:</span> <b>${fmtNum(mpr)} metros / rollo</b></div>
        <div><span style="color:var(--texto-mute)">Total en metros:</span> <b style="color:#6ee7b7">${fmtNum(dRollo.totalMetros)} metros</b></div>
      ` : ''}
      <div style="grid-column:1 / -1"><span style="color:var(--texto-mute)">Ubicación en bodega:</span> <b>${esc(m.ubicacion || 'No especificada')}</b></div>
      ${m.esHerramienta ? `
        <div><span style="color:var(--texto-mute)">Serial:</span> <b>${esc(m.serial || '-')}</b></div>
        <div><span style="color:var(--texto-mute)">Marca / Modelo:</span> <b>${esc([m.marca, m.modelo].filter(Boolean).join(' / ') || '-')}</b></div>
        <div><span style="color:var(--texto-mute)">Responsable actual:</span> <b>${esc(m.responsableActual || 'En almacén')}</b></div>
        <div><span style="color:var(--texto-mute)">Frente actual:</span> <b>${m.frenteActual ? ('Frente ' + esc(m.frenteActual)) : '-'}</b></div>
      ` : ''}
      ${m.nota ? `<div style="grid-column:1 / -1"><span style="color:var(--texto-mute)">Nota:</span> ${esc(m.nota)}</div>` : ''}
    </div>
    <div class="modal-acciones" style="margin-top:14px">
      ${m.esHerramienta ? `<button type="button" class="btn-ghost" id="ficha-ver-traza">📍 Ver trazabilidad</button>` : ''}
      <button type="button" class="btn-primary" id="ficha-cerrar">Cerrar</button>
    </div>`, '520px');
  if ($('#ficha-ver-traza')) {
    $('#ficha-ver-traza').addEventListener('click', () => { cerrarModal(); modalTrazabilidad(m.id); });
  }
  $('#ficha-cerrar').addEventListener('click', cerrarModal);
}

/**
 * Editor cómodo e intuitivo (doble clic del Administrador) para marcar a qué Frente de Obra
 * va cada unidad en stock de Tableros y Protecciones.
 */
function modalAsignarFrentesMaterial(id) {
  if (!exigirPermisoEdicion()) return;
  const m = estado.materiales.find((x) => x.id === id);
  if (!m) return;

  const slotsOriginales = normalizarAsignacionesFrente(m);
  const slotsEdit = slotsOriginales.map((s) => ({ ...s }));

  const opcionesFrentesAsignacion = (sel) => {
    const contratos = obtenerContratos();
    const selUp = String(sel || '').toUpperCase().trim();
    let encontrado = !selUp;
    let h = `<option value="">🟢 Libre en almacén (Sin frente)</option>`;
    for (const c in contratos) {
      h += `<optgroup label="${esc(c)}">`;
      for (const f of contratos[c]) {
        const fUp = String(f).toUpperCase().trim();
        const isSel = fUp === selUp;
        if (isSel) encontrado = true;
        h += `<option value="${esc(f)}" ${isSel ? 'selected' : ''}>🏗 Frente ${esc(f)}</option>`;
      }
      h += `</optgroup>`;
    }
    if (!encontrado && selUp) {
      h += `<optgroup label="Frente guardado"><option value="${esc(selUp)}" selected>🏗 Frente ${esc(selUp)}</option></optgroup>`;
    }
    return h;
  };

  iniciarVentanaTrabajo('🎯');
  abrirModal(`🎯 Marcar Frente por Unidad — ${m.nombre}`, `
    <div style="display:flex;flex-direction:column;gap:11px">
      <!-- Barra superior con datos rápidos y accesos directos a otras acciones del ítem -->
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 12px;border-radius:11px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.09)">
        <div style="min-width:0">
          <div style="font-size:14.5px;font-weight:800;color:#fff">${esc(m.nombre)}</div>
          <div style="font-size:11.5px;color:var(--texto-mute);margin-top:2px">
            Código: <b style="color:#cbd5e1">${esc(m.codigo || '-')}</b> · Clase: <b style="color:#cbd5e1">${esc(m.clase || '-')}</b> · Bodega: <b style="color:#cbd5e1">${esc(m.ubicacion || '-')}</b>
          </div>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" class="btn-ghost" id="asig-ir-ficha" title="Ver cómo lo visualizan los demás usuarios en el ojito" style="font-size:11.5px;padding:5px 9px">👁 Vista previa</button>
          <button type="button" class="btn-ghost" id="asig-ir-mov" title="Registrar entrada, salida o devolución" style="font-size:11.5px;padding:5px 9px">⇄ Movimiento</button>
          <button type="button" class="btn-ghost" id="asig-ir-editar" title="Editar nombre, código, cantidad o mínimo del material" style="font-size:11.5px;padding:5px 9px">✎ Editar ítem</button>
        </div>
      </div>

      <!-- Indicadores en tiempo real -->
      <div id="asig-kpis-live" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px"></div>

      ${slotsEdit.length === 0 ? `
        <div style="padding:22px 16px;text-align:center;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.3);border-radius:11px;color:#fde68a;font-size:13px;line-height:1.6">
          ⚠️ Este artículo tiene actualmente <b>0 unidades en stock</b> en el almacén.<br>
          Cuando ingresen unidades al stock podrás marcar aquí hacia qué frente va cada una.
        </div>
      ` : `
        <!-- Herramientas rápidas: Asignación en lote + Crear nuevo frente + Limpiar -->
        <div style="display:flex;flex-direction:column;gap:8px;padding:9px 11px;border-radius:10px;background:rgba(0,200,255,0.05);border:1px solid rgba(0,200,255,0.2)">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
            ${slotsEdit.length > 1 ? `
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:1">
                <span style="font-size:11.5px;font-weight:700;color:#7dd3fc;white-space:nowrap">⚡ Asignar rápido:</span>
                <input type="number" id="asig-lote-cant" min="1" max="${slotsEdit.length}" value="1" style="width:64px;padding:5px 7px;font-size:12px" title="Cantidad de unidades libres a marcar" />
                <span style="font-size:11.5px;color:var(--texto-dim)">und. libres a</span>
                <select id="asig-lote-frente" style="min-width:165px;flex:1;max-width:230px;padding:5px 8px;font-size:12px">${opcionesFrentesAsignacion('')}</select>
                <button type="button" class="btn-primary" id="asig-lote-aplicar" style="font-size:11.5px;padding:5px 11px">Aplicar</button>
              </div>
            ` : `<span style="font-size:12px;color:#bae6fd;font-weight:600">Elige abajo el frente destino para esta unidad en almacén:</span>`}
            <div style="display:flex;gap:6px">
              <button type="button" class="btn-ghost" id="asig-btn-nuevo-frente" style="font-size:11.5px;padding:5px 9px;border-color:rgba(0,200,255,0.35);color:#00c8ff">+ Frente</button>
              <button type="button" class="btn-ghost" id="asig-btn-limpiar-todo" style="font-size:11.5px;padding:5px 9px;color:#fda4af;border-color:rgba(244,63,94,0.35)" title="Dejar todas las unidades libres sin frente">↺ Limpiar</button>
            </div>
          </div>

          <!-- Creador rápido de Frente / Contrato sin salir de la ventana -->
          <div id="asig-creador-frente" hidden style="padding:10px 12px;background:rgba(4,18,43,0.92);border:1px solid rgba(0,200,255,0.32);border-radius:9px">
            <div style="font-size:12px;font-weight:700;color:#00c8ff;margin-bottom:7px">➕ Crear nuevo Frente / Contrato</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:end">
              <div>
                <label style="font-size:11px;color:var(--texto-dim);display:block;margin-bottom:3px">Contrato</label>
                <select id="asig-nf-contrato" style="width:100%;font-size:12px;padding:6px 8px"></select>
              </div>
              <div id="asig-nf-nuevo-c-wrap" style="display:none">
                <label style="font-size:11px;color:var(--texto-dim);display:block;margin-bottom:3px">Nombre del contrato</label>
                <input type="text" id="asig-nf-nuevo-c" placeholder="Ej: Contrato 4" style="width:100%;font-size:12px;padding:6px 8px" />
              </div>
              <div>
                <label style="font-size:11px;color:var(--texto-dim);display:block;margin-bottom:3px">Nombre o N° de Frente</label>
                <input type="text" id="asig-nf-nombre" placeholder="Ej: 12, Torre, Pista..." style="width:100%;font-size:12px;padding:6px 8px" />
              </div>
              <div style="display:flex;gap:6px">
                <button type="button" class="btn-primary" id="asig-nf-guardar" style="font-size:11.5px;padding:6px 11px">Guardar</button>
                <button type="button" class="btn-ghost" id="asig-nf-cancelar" style="font-size:11.5px;padding:6px 9px">Cancelar</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Lista cómoda unidad por unidad -->
        <div class="asig-editor-list" id="asig-lista-unidades"></div>
      `}
    </div>

    <div class="modal-acciones" style="margin-top:14px">
      <button type="button" class="btn-ghost" id="asig-minimizar" title="Estacionar en la barra inferior">▬ Minimizar</button>
      <button type="button" class="btn-ghost" id="asig-cancelar">Cancelar</button>
      ${slotsEdit.length > 0 ? `<button type="button" class="btn-primary" id="asig-guardar">💾 Guardar asignación de frentes</button>` : ''}
    </div>`, '720px');

  const vActual = ventanas.activa;

  const actualizarKpisLive = () => {
    const kpiBox = $('#asig-kpis-live');
    if (!kpiBox) return;
    const total = slotsEdit.length;
    const marcados = slotsEdit.filter((s) => !!s.frente).length;
    const libres = Math.max(0, total - marcados);
    kpiBox.innerHTML = `
      <div style="padding:7px 10px;border-radius:9px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.09);display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:11.5px;color:var(--texto-dim)">📦 En stock</span>
        <b style="font-size:15px;color:#fff">${total}</b>
      </div>
      <div style="padding:7px 10px;border-radius:9px;background:rgba(0,200,255,0.09);border:1px solid rgba(0,200,255,0.3);display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:11.5px;color:#7dd3fc;font-weight:600">🎯 Marcados</span>
        <b style="font-size:15px;color:#38bdf8">${marcados}</b>
      </div>
      <div style="padding:7px 10px;border-radius:9px;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.28);display:flex;justify-content:space-between;align-items:center">
        <span style="font-size:11.5px;color:#6ee7b7;font-weight:600">🟢 Libres</span>
        <b style="font-size:15px;color:#34d399">${libres}</b>
      </div>`;
  };

  const renderFilasUnidades = () => {
    const cont = $('#asig-lista-unidades');
    if (!cont) return;
    cont.innerHTML = slotsEdit.map((s, idx) => {
      const contrato = s.frente ? (contratoDeFrente(s.frente) || s.contrato || '') : '';
      return `
        <div class="asig-row-card ${s.frente ? 'con-frente' : ''}" data-slot-idx="${idx}">
          <div style="display:flex;flex-direction:column;gap:2px">
            <span class="tb-unit-num" style="text-align:center;${s.frente ? 'background:rgba(0,200,255,0.22);color:#e0f2fe' : ''}">Unidad #${idx + 1}</span>
            <span class="asig-row-contrato" style="font-size:10px;color:#93c5fd;text-align:center;min-height:13px">${esc(contrato)}</span>
          </div>
          <div>
            <select class="asig-sel-frente" style="width:100%;font-size:12.5px;padding:7px 8px;font-weight:${s.frente ? '700' : '500'}">
              ${opcionesFrentesAsignacion(s.frente)}
            </select>
          </div>
          <div>
            <input type="text" class="asig-inp-detalle" value="${esc(s.detalle || '')}" placeholder="Detalle opcional (ej: Piso 2, Cuarto bombas...)" style="width:100%;font-size:12px;padding:7px 9px" />
          </div>
          <button type="button" class="btn-icon peligro asig-btn-limpiar-fila" title="Dejar libre esta unidad" style="width:32px;height:32px">✕</button>
        </div>`;
    }).join('');

    cont.querySelectorAll('.asig-row-card').forEach((row) => {
      const idx = Number(row.dataset.slotIdx);
      const selF = row.querySelector('.asig-sel-frente');
      const inpD = row.querySelector('.asig-inp-detalle');
      const lblC = row.querySelector('.asig-row-contrato');
      const btnClr = row.querySelector('.asig-btn-limpiar-fila');

      selF.addEventListener('change', () => {
        const val = String(selF.value || '').toUpperCase().trim();
        slotsEdit[idx].frente = val;
        slotsEdit[idx].contrato = val ? contratoDeFrente(val) : '';
        row.classList.toggle('con-frente', !!val);
        selF.style.fontWeight = val ? '700' : '500';
        const numBadge = row.querySelector('.tb-unit-num');
        if (numBadge) {
          numBadge.style.background = val ? 'rgba(0,200,255,0.22)' : '';
          numBadge.style.color = val ? '#e0f2fe' : '';
        }
        if (lblC) lblC.textContent = slotsEdit[idx].contrato || '';
        actualizarKpisLive();
      });

      inpD.addEventListener('input', () => {
        slotsEdit[idx].detalle = inpD.value;
      });

      btnClr.addEventListener('click', () => {
        slotsEdit[idx].frente = '';
        slotsEdit[idx].contrato = '';
        slotsEdit[idx].detalle = '';
        selF.value = '';
        inpD.value = '';
        row.classList.remove('con-frente');
        selF.style.fontWeight = '500';
        const numBadge = row.querySelector('.tb-unit-num');
        if (numBadge) {
          numBadge.style.background = '';
          numBadge.style.color = '';
        }
        if (lblC) lblC.textContent = '';
        actualizarKpisLive();
      });
    });
  };

  actualizarKpisLive();
  renderFilasUnidades();

  // Asignación rápida en lote a unidades libres
  if ($('#asig-lote-aplicar')) {
    $('#asig-lote-aplicar').addEventListener('click', () => {
      const cantLote = Math.max(1, parseInt(($('#asig-lote-cant') || {}).value, 10) || 1);
      const frenteLote = String((($('#asig-lote-frente') || {}).value) || '').toUpperCase().trim();
      if (!frenteLote) {
        toast('Elige primero a qué frente deseas asignar las unidades', 'error');
        return;
      }
      let aplicadas = 0;
      for (let i = 0; i < slotsEdit.length && aplicadas < cantLote; i++) {
        if (!slotsEdit[i].frente) {
          slotsEdit[i].frente = frenteLote;
          slotsEdit[i].contrato = contratoDeFrente(frenteLote);
          aplicadas++;
        }
      }
      if (aplicadas === 0) {
        toast('Todas las unidades ya tienen frente asignado. Limpia alguna fila o cámbiala directamente abajo.', 'error');
        return;
      }
      renderFilasUnidades();
      actualizarKpisLive();
      toast(`⚡ ${aplicadas} unidad(es) marcada(s) para Frente ${frenteLote}`, 'ok');
    });
  }

  // Limpiar todas las marcas
  if ($('#asig-btn-limpiar-todo')) {
    $('#asig-btn-limpiar-todo').addEventListener('click', () => {
      const hayMarcas = slotsEdit.some((s) => s.frente || s.detalle);
      if (!hayMarcas) return;
      if (!confirm('¿Dejar todas las unidades de este artículo como Libres (sin frente asignado)?')) return;
      slotsEdit.forEach((s) => {
        s.frente = '';
        s.contrato = '';
        s.detalle = '';
      });
      renderFilasUnidades();
      actualizarKpisLive();
    });
  }

  // Crear nuevo Frente / Contrato inline
  const boxNuevoFrente = $('#asig-creador-frente');
  if ($('#asig-btn-nuevo-frente') && boxNuevoFrente) {
    const poblarContratosModal = () => {
      const selC = $('#asig-nf-contrato');
      if (!selC) return;
      const contratos = obtenerContratos();
      selC.innerHTML = Object.keys(contratos).map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('') +
        `<option value="__NUEVO__">+ Crear nuevo contrato...</option>`;
      const wrapNC = $('#asig-nf-nuevo-c-wrap');
      if (wrapNC) wrapNC.style.display = 'none';
      selC.onchange = () => {
        if (wrapNC) wrapNC.style.display = selC.value === '__NUEVO__' ? 'block' : 'none';
      };
    };

    $('#asig-btn-nuevo-frente').addEventListener('click', () => {
      boxNuevoFrente.hidden = !boxNuevoFrente.hidden;
      if (!boxNuevoFrente.hidden) {
        poblarContratosModal();
        $('#asig-nf-nombre')?.focus();
      }
    });
    $('#asig-nf-cancelar')?.addEventListener('click', () => { boxNuevoFrente.hidden = true; });
    $('#asig-nf-guardar')?.addEventListener('click', () => {
      const selC = $('#asig-nf-contrato');
      const nombreContrato = selC.value === '__NUEVO__'
        ? (($('#asig-nf-nuevo-c') || {}).value || '').trim()
        : selC.value;
      const nombreFrente = (($('#asig-nf-nombre') || {}).value || '').trim();
      try {
        const creado = agregarFrenteAContrato(nombreContrato, nombreFrente);
        boxNuevoFrente.hidden = true;
        if ($('#asig-nf-nombre')) $('#asig-nf-nombre').value = '';
        if ($('#asig-nf-nuevo-c')) $('#asig-nf-nuevo-c').value = '';
        if ($('#asig-lote-frente')) {
          $('#asig-lote-frente').innerHTML = opcionesFrentesAsignacion(creado.frente);
          $('#asig-lote-frente').value = creado.frente;
        }
        renderFilasUnidades();
        toast(`Frente ${creado.frente} agregado a ${creado.contrato}`, 'ok');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  // Accesos directos superiores
  if ($('#asig-ir-ficha')) {
    $('#asig-ir-ficha').addEventListener('click', () => {
      cerrarVentana(vActual);
      modalFichaMaterialLectura(m.id);
    });
  }
  if ($('#asig-ir-mov')) {
    $('#asig-ir-mov').addEventListener('click', () => {
      cerrarVentana(vActual);
      modalMovimiento(m.id);
    });
  }
  if ($('#asig-ir-editar')) {
    $('#asig-ir-editar').addEventListener('click', () => {
      cerrarVentana(vActual);
      modalMaterial(m.id);
    });
  }

  if ($('#asig-minimizar')) $('#asig-minimizar').addEventListener('click', minimizarModal);
  $('#asig-cancelar').addEventListener('click', () => cerrarVentana(vActual));

  if ($('#asig-guardar')) {
    $('#asig-guardar').addEventListener('click', async () => {
      const btn = $('#asig-guardar');
      btn.disabled = true;
      btn.textContent = 'Guardando...';
      const ahoraIso = new Date().toISOString();
      const autor = nombreUsuario();
      const payload = slotsEdit.map((s, idx) => {
        const prev = slotsOriginales[idx] || {};
        const frenteUp = String(s.frente || '').toUpperCase().trim();
        const detLimpio = String(s.detalle || '').trim();
        const cambio = (frenteUp !== String(prev.frente || '').toUpperCase().trim()) ||
          (detLimpio !== String(prev.detalle || '').trim());
        const tieneMarca = !!(frenteUp || detLimpio);
        return {
          slot: idx + 1,
          frente: frenteUp,
          contrato: frenteUp ? (contratoDeFrente(frenteUp) || s.contrato || '') : '',
          detalle: detLimpio,
          asignadoPor: tieneMarca ? (cambio ? autor : (prev.asignadoPor || autor)) : '',
          fechaAsignacion: tieneMarca ? (cambio ? ahoraIso : (prev.fechaAsignacion || ahoraIso)) : ''
        };
      });
      try {
        await actualizarAsignacionesFrente(m.id, payload);
        if (payload.some((p) => p.frente || p.detalle)) {
          invTablerosDesplegados.add(m.id);
        }
        toast('Asignación de frentes guardada correctamente', 'ok');
        cerrarVentana(vActual);
      } catch (err) {
        toast('Error al guardar asignación: ' + err.message, 'error');
        btn.disabled = false;
        btn.textContent = '💾 Guardar asignación de frentes';
      }
    });
  }
}

// Menu contextual al hacer doble clic en un material.
let menuCtxEl = null;
function cerrarMenuCtx() {
  if (menuCtxEl) { menuCtxEl.remove(); menuCtxEl = null; document.removeEventListener('click', cerrarMenuCtx); }
}
function menuMaterial(id, x, y) {
  const m = estado.materiales.find((mm) => mm.id === id);
  if (!m) return;
  cerrarMenuCtx();
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.innerHTML = `
    <div class="ctx-titulo">${esc(m.nombre)}</div>
    <button data-accion="mov">⇄ Registrar movimiento</button>
    <button data-accion="duplicar">⧉ Duplicar</button>
    <button data-accion="editar">✎ Editar</button>
    <button data-accion="eliminar" class="peligro">🗑 Eliminar</button>`;
  document.body.appendChild(menu);
  menuCtxEl = menu;
  const px = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8));
  const py = Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8));
  menu.style.left = px + 'px';
  menu.style.top = py + 'px';
  menu.querySelectorAll('button').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const a = b.dataset.accion;
    cerrarMenuCtx();
    if (a === 'mov') modalMovimiento(id);
    else if (a === 'duplicar') duplicarMaterial(id);
    else if (a === 'editar') modalMaterial(id);
    else if (a === 'eliminar') confirmarEliminar(id);
  }));
  setTimeout(() => document.addEventListener('click', cerrarMenuCtx), 0);
}

// Abre el formulario como material NUEVO, precargado a partir de uno existente.
function duplicarMaterial(id) {
  if (!exigirPermisoEdicion()) return;
  const m = estado.materiales.find((x) => x.id === id);
  if (!m) return;
  modalMaterial(null, {
    codigo: '', nombre: (m.nombre || '') + ' (copia)', categoria: m.categoria,
    clase: m.clase || '', unidad: m.unidad, metrosPorRollo: m.metrosPorRollo || null,
    minimo: m.minimo, unidadMinimo: m.unidadMinimo || null,
    ubicacion: m.ubicacion, nota: m.nota, cantidad: ''
  });
}

function modalMaterial(id, prefill) {
  if (!exigirPermisoEdicion()) return;
  const m = id ? estado.materiales.find((x) => x.id === id) : null;
  const b = m || prefill || {};
  const editando = !!m;
  const listaClases = clasesDeCategoria(b.categoria);
  const esHerr = !!b.esHerramienta;
  const uInicial = b.unidad || 'unidad';
  const mprInicial = obtenerMetrosPorRollo({ ...b, unidad: uInicial });
  const desgloseIni = (uInicial === 'rollo' && mprInicial > 0 && b.cantidad != null && b.cantidad !== '')
    ? desglosarRollosYMetros({ ...b, unidad: 'rollo', metrosPorRollo: mprInicial })
    : null;
  const uMinInicial = b.unidadMinimo || (uInicial === 'rollo' ? 'rollo' : 'metro');
  iniciarVentanaTrabajo(esHerr ? '🔧' : '📦');
  const tituloBase = editando ? (esHerr ? 'Editar herramienta' : 'Editar material') : (prefill ? (esHerr ? 'Nueva herramienta (duplicar)' : 'Duplicar material') : (esHerr ? 'Nueva herramienta' : 'Nuevo material / herramienta'));
  abrirModal(tituloBase, `
    <div class="form-grid">
      <div class="campo"><label>Codigo</label><input id="f-codigo" value="${esc(b.codigo || '')}" placeholder="Opcional" /></div>
      <div class="campo"><label>Unidad de medida</label><select id="f-unidad">${opcionesSelect(UNIDADES, uInicial)}</select></div>
      <div class="campo full"><label>Nombre del material *</label><input id="f-nombre" value="${esc(b.nombre || '')}" placeholder="Ej: Cable THHN #12 AWG" /></div>
      <div class="campo"><label>Tipo (categoria)</label>
        <input id="f-categoria" list="lista-categorias" value="${esc(b.categoria || '')}" placeholder="Elige o escribe una nueva" autocomplete="off" />
        <datalist id="lista-categorias">${categoriasExistentes().map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
      </div>
      <div class="campo"><label>Clase (subgrupo)</label>
        <input id="f-clase" list="lista-clases" value="${esc(b.clase || '')}" placeholder="Ej: Herramientas manuales" autocomplete="off" />
        <datalist id="lista-clases">${listaClases.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
      </div>

      <!-- Configuración de metros por rollo (se muestra cuando unidad = rollo o metro) -->
      <div class="campo full" id="box-rollo-metros" style="display:${(uInicial === 'rollo' || uInicial === 'metro') ? 'block' : 'none'};background:rgba(0,200,255,0.07);border:1px solid rgba(0,200,255,0.28);border-radius:10px;padding:11px 13px">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:8px">
          <span id="lbl-rollo-titulo" style="font-size:12.5px;font-weight:700;color:#7dd3fc">
            📏 ${uInicial === 'rollo' ? 'Medida del rollo en metros (para poder descontar también por metros)' : 'Equivalencia opcional por rollo (para ingresar o despachar por rollos)'}
          </span>
          <div style="display:flex;gap:4px;flex-wrap:wrap">
            ${[50, 100, 150, 200, 300, 500].map((v) => `<button type="button" class="btn-ghost btn-preset-mpr" data-mpr="${v}" style="padding:2px 7px;font-size:11px;border-radius:6px">${v} m</button>`).join('')}
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;align-items:end">
          <div>
            <label style="font-size:11.5px;color:var(--texto-dim)">Metros por cada rollo ${uInicial === 'rollo' ? '*' : '(opcional)'}</label>
            <input id="f-metros-por-rollo" type="number" step="any" min="1" placeholder="${uInicial === 'rollo' ? '100' : 'Ej: 100'}" value="${mprInicial > 0 ? mprInicial : (uInicial === 'rollo' ? 100 : '')}" />
          </div>
          <div id="wrap-rollos-enteros" style="display:${uInicial === 'rollo' ? 'block' : 'none'}">
            <label style="font-size:11.5px;color:var(--texto-dim)">Rollos completos</label>
            <input id="f-rollos-enteros" type="number" step="1" min="0" placeholder="0" value="${desgloseIni ? desgloseIni.rollosCompletos : ''}" />
          </div>
          <div id="wrap-metros-sueltos" style="display:${uInicial === 'rollo' ? 'block' : 'none'}">
            <label style="font-size:11.5px;color:var(--texto-dim)">+ Metros sueltos (empezado)</label>
            <input id="f-metros-sueltos" type="number" step="any" min="0" placeholder="0" value="${desgloseIni && desgloseIni.metrosSueltos ? desgloseIni.metrosSueltos : ''}" />
          </div>
        </div>
        <div id="f-rollo-resumen" style="font-size:11.5px;color:#a7f3d0;margin-top:7px;font-weight:600"></div>
      </div>

      <div class="campo"><label id="lbl-f-cantidad">${editando ? 'Cantidad actual' : 'Cantidad inicial (opcional)'}</label><input id="f-cantidad" type="number" step="any" min="0" placeholder="0" value="${b.cantidad != null ? b.cantidad : ''}" /></div>
      <div class="campo">
        <label>Stock minimo (alerta)</label>
        <div style="display:flex;gap:6px">
          <input id="f-minimo" type="number" step="any" min="0" value="${b.minimo != null ? b.minimo : 0}" style="flex:1" />
          <select id="f-unidad-minimo" style="width:110px;display:${(uInicial === 'rollo' || (uInicial === 'metro' && mprInicial > 0)) ? 'block' : 'none'}">
            <option value="rollo" ${uMinInicial === 'rollo' ? 'selected' : ''}>rollos</option>
            <option value="metro" ${uMinInicial === 'metro' ? 'selected' : ''}>metros</option>
          </select>
        </div>
      </div>
      <div class="campo full"><label>Ubicacion en almacen</label><input id="f-ubicacion" value="${esc(b.ubicacion || '')}" placeholder="Ej: Estante A-3" /></div>
      <div class="campo full"><label>Nota</label><textarea id="f-nota" placeholder="Opcional">${esc(b.nota || '')}</textarea></div>
      <div class="campo full"><label class="chk"><input type="checkbox" id="f-es-herramienta" ${esHerr ? 'checked' : ''} /> Es herramienta (activa ficha de trazabilidad)</label></div>
      <div id="campos-herr" style="${esHerr ? '' : 'display:none'}">
        <div class="form-grid">
          <div class="campo"><label>Serial *</label><input id="f-serial" value="${esc(b.serial || '')}" placeholder="Numero de serie" /></div>
          <div class="campo"><label>Marca</label><input id="f-marca" value="${esc(b.marca || '')}" placeholder="Marca" /></div>
          <div class="campo"><label>Modelo</label><input id="f-modelo" value="${esc(b.modelo || '')}" placeholder="Modelo" /></div>
          <div class="campo"><label>Estado</label>
            <select id="f-estado-herr">
              <option value="disponible" ${(b.estadoHerr || 'disponible') === 'disponible' ? 'selected' : ''}>Disponible</option>
              <option value="en_uso" ${b.estadoHerr === 'en_uso' ? 'selected' : ''}>En uso</option>
              <option value="mantenimiento" ${b.estadoHerr === 'mantenimiento' ? 'selected' : ''}>Mantenimiento</option>
              <option value="baja" ${b.estadoHerr === 'baja' ? 'selected' : ''}>Baja</option>
            </select>
          </div>
        </div>
      </div>
    </div>
    <div class="modal-acciones">
      <button class="btn-ghost" id="m-minimizar" title="Guardar en la barra inferior y seguir haciendo otra cosa">▬ Minimizar</button>
      <button class="btn-ghost" id="m-cancelar">Cancelar</button>
      ${editando ? '' : `<button class="btn-ghost" id="m-guardar-otro">Guardar y agregar ${esHerr ? 'otra' : 'otro'}</button>`}
      <button class="btn-primary" id="m-guardar">${editando ? 'Guardar cambios' : (esHerr ? 'Agregar herramienta' : 'Agregar material')}</button>
    </div>`, '580px');
  const vActual = ventanas.activa;
  const actualizarTitMat = () => {
    if (!vActual) return;
    const nom = (($('#f-nombre') || {}).value || '').trim();
    const esH = ($('#f-es-herramienta') || {}).checked;
    vActual.icono = esH ? '🔧' : '📦';
    vActual.titulo = nom ? `${esH ? 'Herramienta' : 'Material'}: ${nom}` : tituloBase;
    if (ventanas.activa === vActual) $('#modal-titulo').textContent = vActual.titulo;
    renderBarraVentanas();
  };
  if ($('#f-nombre')) $('#f-nombre').addEventListener('input', actualizarTitMat);
  if (b.nombre) actualizarTitMat();

  // --- Lógica interactiva de Rollos ↔ Metros en el formulario de material ---
  const selUnidadEl = $('#f-unidad');
  const boxRolloEl = $('#box-rollo-metros');
  const lblRolloTit = $('#lbl-rollo-titulo');
  const inpMpr = $('#f-metros-por-rollo');
  const wrapRollosEnt = $('#wrap-rollos-enteros');
  const wrapMetrosSuel = $('#wrap-metros-sueltos');
  const inpRollosEnt = $('#f-rollos-enteros');
  const inpMetrosSuel = $('#f-metros-sueltos');
  const inpCantTotal = $('#f-cantidad');
  const selUnidadMin = $('#f-unidad-minimo');
  const resRolloEl = $('#f-rollo-resumen');

  const actualizarResumenRollo = () => {
    const u = selUnidadEl.value;
    const mpr = Number(inpMpr.value) || 0;
    const cant = Number(inpCantTotal.value) || 0;
    if (u === 'rollo' && mpr > 0) {
      const d = desglosarRollosYMetros({ unidad: 'rollo', metrosPorRollo: mpr, cantidad: cant });
      resRolloEl.textContent = `📦 Stock total equivalente: ${d.rollosCompletos} rollo(s) + ${fmtNum(d.metrosSueltos)} m = ${fmtNum(d.totalMetros)} metros en total (${fmtNum(d.totalRollos)} rollos)`;
    } else if (u === 'metro' && mpr > 0) {
      const d = desglosarRollosYMetros({ unidad: 'metro', metrosPorRollo: mpr, cantidad: cant });
      resRolloEl.textContent = `📦 Equivalente: ${fmtNum(d.totalMetros)} metros ≈ ${d.rollosCompletos} rollo(s) de ${fmtNum(mpr)} m${d.metrosSueltos ? ' + ' + fmtNum(d.metrosSueltos) + ' m' : ''}`;
    } else {
      resRolloEl.textContent = '';
    }
    if (selUnidadMin) {
      selUnidadMin.style.display = (u === 'rollo' || (u === 'metro' && mpr > 0)) ? 'block' : 'none';
    }
  };

  const recalcularCantDesdeDesglose = () => {
    if (selUnidadEl.value !== 'rollo') return;
    const mpr = Number(inpMpr.value) || 100;
    const rEnt = Number(inpRollosEnt.value) || 0;
    const mSuel = Number(inpMetrosSuel.value) || 0;
    if (inpRollosEnt.value === '' && inpMetrosSuel.value === '') {
      inpCantTotal.value = '';
    } else {
      inpCantTotal.value = roundPrec(rEnt + (mpr > 0 ? (mSuel / mpr) : 0), 8);
    }
    actualizarResumenRollo();
  };

  const recalcularDesgloseDesdeCant = () => {
    if (selUnidadEl.value === 'rollo') {
      const mpr = Number(inpMpr.value) || 100;
      if (inpCantTotal.value === '') {
        inpRollosEnt.value = '';
        inpMetrosSuel.value = '';
      } else {
        const d = desglosarRollosYMetros({ unidad: 'rollo', metrosPorRollo: mpr, cantidad: Number(inpCantTotal.value) || 0 });
        inpRollosEnt.value = d.rollosCompletos;
        inpMetrosSuel.value = d.metrosSueltos || '';
      }
    }
    actualizarResumenRollo();
  };

  const refrescarVisibilidadRollo = () => {
    const u = selUnidadEl.value;
    const mostrar = (u === 'rollo' || u === 'metro');
    boxRolloEl.style.display = mostrar ? 'block' : 'none';
    wrapRollosEnt.style.display = (u === 'rollo') ? 'block' : 'none';
    wrapMetrosSuel.style.display = (u === 'rollo') ? 'block' : 'none';
    if (u === 'rollo') {
      lblRolloTit.textContent = '📏 Medida del rollo en metros (para poder descontar también por metros)';
      if (!Number(inpMpr.value)) {
        inpMpr.value = obtenerMetrosPorRollo({ nombre: $('#f-nombre').value, unidad: 'rollo' }) || 100;
      }
      if (!b.unidadMinimo && selUnidadMin) selUnidadMin.value = 'rollo';
      recalcularDesgloseDesdeCant();
    } else if (u === 'metro') {
      lblRolloTit.textContent = '📦 Equivalencia opcional por rollo (llénalo si también quieres ingresar o despachar por rollos)';
      if (!b.unidadMinimo && selUnidadMin) selUnidadMin.value = 'metro';
      actualizarResumenRollo();
    } else {
      actualizarResumenRollo();
    }
  };

  selUnidadEl.addEventListener('change', refrescarVisibilidadRollo);
  inpMpr.addEventListener('input', () => {
    if (selUnidadEl.value === 'rollo' && (inpRollosEnt.value !== '' || inpMetrosSuel.value !== '')) {
      recalcularCantDesdeDesglose();
    } else {
      actualizarResumenRollo();
    }
  });
  inpRollosEnt.addEventListener('input', recalcularCantDesdeDesglose);
  inpMetrosSuel.addEventListener('input', recalcularCantDesdeDesglose);
  inpCantTotal.addEventListener('input', recalcularDesgloseDesdeCant);
  $$('.btn-preset-mpr').forEach((btn) => btn.addEventListener('click', () => {
    inpMpr.value = btn.dataset.mpr;
    inpMpr.dispatchEvent(new Event('input'));
  }));
  actualizarResumenRollo();

  // Toggle campos herramienta
  const chkHerr = $('#f-es-herramienta');
  const camposHerr = $('#campos-herr');
  if (chkHerr) chkHerr.addEventListener('change', () => { camposHerr.style.display = chkHerr.checked ? '' : 'none'; actualizarTitMat(); });

  const leerDatos = () => {
    const esH = $('#f-es-herramienta').checked;
    const u = $('#f-unidad').value;
    const mprVal = Number(($('#f-metros-por-rollo') || {}).value) || 0;
    const tieneMpr = (u === 'rollo') ? (mprVal > 0 ? mprVal : 100) : (u === 'metro' && mprVal > 0 ? mprVal : null);
    const uMinVal = ((u === 'rollo' || (u === 'metro' && tieneMpr)) && $('#f-unidad-minimo'))
      ? $('#f-unidad-minimo').value
      : null;
    const datos = {
      codigo: $('#f-codigo').value.trim(), nombre: $('#f-nombre').value.trim(),
      categoria: $('#f-categoria').value.trim() || 'Sin clasificar', clase: $('#f-clase').value.trim(),
      cantidad: $('#f-cantidad').value, unidad: u,
      metrosPorRollo: tieneMpr,
      minimo: $('#f-minimo').value,
      unidadMinimo: uMinVal,
      ubicacion: $('#f-ubicacion').value.trim(), nota: $('#f-nota').value.trim(),
      esHerramienta: esH
    };
    if (esH) {
      datos.serial = $('#f-serial').value.trim();
      datos.marca = $('#f-marca').value.trim();
      datos.modelo = $('#f-modelo').value.trim();
      datos.estadoHerr = $('#f-estado-herr').value;
    }
    return datos;
  };
  // La lista de clases (subgrupos) depende del Tipo elegido.
  const refrescarClases = () => {
    const dl = $('#lista-clases');
    if (dl) dl.innerHTML = clasesDeCategoria($('#f-categoria').value).map((c) => `<option value="${esc(c)}"></option>`).join('');
  };
  if ($('#f-categoria')) { $('#f-categoria').addEventListener('input', refrescarClases); $('#f-categoria').addEventListener('change', refrescarClases); }

  const guardar = async (cerrar) => {
    const datos = leerDatos();
    if (!datos.nombre) { toast('El nombre del material es obligatorio', 'error'); return; }
    if (datos.unidad === 'rollo' && !(Number(datos.metrosPorRollo) > 0)) { toast('Indica cuántos metros mide cada rollo', 'error'); return; }
    if (datos.esHerramienta && !datos.serial) { toast('El serial es obligatorio para herramientas', 'error'); return; }
    try {
      if (m) { await actualizarMaterial(m.id, datos); toast('Material actualizado', 'ok'); }
      else { await agregarMaterial(datos); toast('Material agregado', 'ok'); }
      if (cerrar) { cerrarVentana(vActual); return; }
      // "Guardar y agregar otro": conserva tipo/clase/unidad/metrosPorRollo/ubicacion; limpia lo demas.
      $('#f-codigo').value = '';
      $('#f-nombre').value = '';
      $('#f-cantidad').value = '';
      if ($('#f-rollos-enteros')) $('#f-rollos-enteros').value = '';
      if ($('#f-metros-sueltos')) $('#f-metros-sueltos').value = '';
      $('#f-serial').value = '';
      $('#f-marca').value = '';
      $('#f-modelo').value = '';
      actualizarResumenRollo();
      actualizarTitMat();
      refrescarClases();
      const dlc = $('#lista-categorias');
      if (dlc) dlc.innerHTML = categoriasExistentes().map((c) => `<option value="${esc(c)}"></option>`).join('');
      $('#f-nombre').focus();
    } catch (e) { toast('Error: ' + e.message, 'error'); }
  };

  if ($('#m-minimizar')) $('#m-minimizar').addEventListener('click', minimizarModal);
  $('#m-cancelar').addEventListener('click', () => cerrarVentana(vActual));
  $('#m-guardar').addEventListener('click', () => guardar(true));
  if ($('#m-guardar-otro')) $('#m-guardar-otro').addEventListener('click', () => guardar(false));
}

function confirmarEliminar(id) {
  if (!exigirPermisoEdicion()) return;
  const m = estado.materiales.find((x) => x.id === id);
  if (!m) return;
  abrirModal('Eliminar material', `
    <p style="color:var(--texto-dim);line-height:1.6">Vas a eliminar <b style="color:#fff">${esc(m.nombre)}</b> del inventario. Esta accion no se puede deshacer.</p>
    <div class="modal-acciones">
      <button class="btn-ghost" id="del-cancelar">Cancelar</button>
      <button class="btn-primary" id="del-ok" style="background:linear-gradient(135deg,#ff5470,#c0392b);color:#fff">Si, eliminar</button>
    </div>`);
  $('#del-cancelar').addEventListener('click', cerrarModal);
  $('#del-ok').addEventListener('click', async () => {
    try { await eliminarMaterial(id); toast('Material eliminado', 'ok'); cerrarModal(); }
    catch (e) { toast('Error: ' + e.message, 'error'); }
  });
}

/* ==================================================================
   MOVIMIENTOS individuales
   ================================================================== */
function renderMovimientos() {
  if (!$('#cuerpo-mov')) return;
  const q = normTxt($('#buscar-mov').value || '');
  const tipo = $('#filtro-tipo-mov').value;
  const fFrente = (($('#filtro-frente-mov') || {}).value) || '';

  // 1) Agrupar por numero de orden. Los movimientos sin orden (sueltos)
  //    quedan como grupos individuales de un solo item.
  const grupos = [];
  const porOrden = {};
  for (const mv of estado.movimientos) {
    if (mv.ordenNumero) {
      let g = porOrden[mv.ordenNumero];
      if (!g) {
        g = porOrden[mv.ordenNumero] = {
          key: 'ord-' + mv.ordenNumero, esOrden: true,
          ordenNumero: mv.ordenNumero, ordenId: mv.ordenId || '',
          tipo: mv.tipo, fecha: mv.fecha, frente: mv.frente, contrato: contratoDeFrente(mv.frente),
          proveedor: mv.proveedor, responsable: mv.responsable, usuario: mv.usuario,
          movimientos: []
        };
        grupos.push(g);
      }
      g.movimientos.push(mv);
      if (mv.fecha && String(mv.fecha) > String(g.fecha || '')) g.fecha = mv.fecha;
    } else {
      grupos.push({
        key: 'mov-' + mv.id, esOrden: false,
        ordenNumero: '', ordenId: '',
        tipo: mv.tipo, fecha: mv.fecha, frente: mv.frente, contrato: contratoDeFrente(mv.frente),
        proveedor: mv.proveedor, responsable: mv.responsable, usuario: mv.usuario,
        movimientos: [mv]
      });
    }
  }

  // 2) Filtrar a nivel de grupo (asi la orden se conserva completa aunque el
  //    texto coincida con un solo material).
  const filtrados = grupos.filter((g) => {
    if (tipo && g.tipo !== tipo) return false;
    if (fFrente && (g.frente || '') !== fFrente) return false;
    if (!q) return true;
    const base = normTxt([g.ordenNumero, g.frente, g.contrato, g.proveedor, g.responsable, g.usuario].join(' '));
    if (base.includes(q)) return true;
    return g.movimientos.some((mv) => normTxt((mv.materialNombre || '') + ' ' + (mv.nota || '')).includes(q));
  });

  // 3) Ordenar por fecha, mas reciente primero.
  filtrados.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));

  $('#mov-vacio').hidden = estado.movimientos.length !== 0;

  const cuerpo = $('#cuerpo-mov');
  const mapa = {};
  filtrados.forEach((g) => { mapa[g.key] = g; });

  if (filtrados.length === 0) {
    cuerpo.innerHTML = estado.movimientos.length === 0 ? '' :
      '<tr><td colspan="8" class="cen" style="padding:22px;color:var(--texto-mute)">No hay movimientos que coincidan con el filtro.</td></tr>';
    return;
  }

  // Agrupar los grupos por dia (YYYY-MM-DD) para mostrar encabezados de fecha.
  const porDia = {};
  for (const g of filtrados) {
    const dia = (g.fecha || '').slice(0, 10) || 'Sin fecha';
    if (!porDia[dia]) porDia[dia] = [];
    porDia[dia].push(g);
  }
  const dias = Object.keys(porDia).sort((a, b) => b.localeCompare(a));

  let html = '';
  for (const dia of dias) {
    const grupos = porDia[dia];
    const diaAbierto = movDiasAbiertos.has(dia);
    const fechaLabel = dia === 'Sin fecha' ? 'Sin fecha' : fmtFechaCorta(dia);
    html += `<tr class="inv-tipo ${diaAbierto ? 'abierto' : ''}" data-toggle-dia="${esc(dia)}"><td colspan="8"><span class="caret">▸</span> 📅 ${esc(fechaLabel)} <span class="conteo">(${grupos.length} orden(es))</span></td></tr>`;
    for (const g of grupos) {
      mapa[g.key] = g;
      const lugar = g.frente
        ? (esc(g.frente) + (g.contrato ? ` <span style="color:var(--texto-mute)">(${esc(g.contrato)})</span>` : ''))
        : esc(g.proveedor || '-');
      const idCol = g.esOrden
        ? `<span class="caret">▸</span> <b>${esc(g.ordenNumero)}</b>`
        : `<span class="caret">▸</span> <span style="color:var(--texto-mute)">Individual:</span> ${esc((g.movimientos[0] || {}).materialNombre || '-')}`;
      const acciones = g.esOrden
        ? `<button class="btn-icon" title="Imprimir orden" data-print-grupo="${g.key}">🖨</button>
           <button class="btn-icon peligro" title="Eliminar orden" data-del-grupo="${g.key}">🗑</button>`
        : `<button class="btn-icon" title="Imprimir comprobante" data-print-mov="${g.movimientos[0].id}">🖨</button>
           <button class="btn-icon peligro" title="Eliminar movimiento" data-del-mov="${g.movimientos[0].id}">🗑</button>`;
      const detalle = g.movimientos.map((mv) => `
        <tr><td>${esc(mv.materialNombre)}</td><td class="der"><b>${fmtNum(mv.cantidad)}</b> ${esc(mv.unidad || '')}</td><td>${esc(mv.nota || '-')}</td></tr>`).join('');
      html += `
        <tr class="grupo-row" data-key="${g.key}" title="Doble clic para ver el detalle"${diaAbierto ? '' : ' hidden'}>
          <td>${fmtFecha(g.fecha)}</td>
          <td class="codigo-cel">${idCol}</td>
          <td><span class="tipo-badge ${g.tipo}">${(TIPOS[g.tipo] || {}).label || g.tipo}</span></td>
          <td class="cen">${g.movimientos.length}</td>
          <td>${lugar}</td>
          <td>${esc(g.responsable || '-')}</td>
          <td>${esc(g.usuario || '-')}</td>
          <td class="cen"><div class="acciones-cel">${acciones}</div></td>
        </tr>
        <tr class="grupo-detalle" data-key="${g.key}" hidden>
          <td colspan="8">
            <table class="tabla-detalle">
              <thead><tr><th>Material</th><th class="der">Cantidad</th><th>Nota</th></tr></thead>
              <tbody>${detalle}</tbody>
            </table>
          </td>
        </tr>`;
    }
  }
  cuerpo.innerHTML = html;

  // Toggle dias
  cuerpo.querySelectorAll('[data-toggle-dia]').forEach((el) => el.addEventListener('click', () => {
    const d = el.dataset.toggleDia;
    if (movDiasAbiertos.has(d)) movDiasAbiertos.delete(d); else movDiasAbiertos.add(d);
    renderMovimientos();
  }));

  // Expandir / colapsar el detalle con doble clic en la fila (o clic en la ▸).
  const toggle = (row) => {
    const det = row.nextElementSibling;
    if (det && det.classList.contains('grupo-detalle')) {
      det.hidden = !det.hidden;
      row.classList.toggle('abierto', !det.hidden);
    }
  };
  cuerpo.querySelectorAll('tr.grupo-row').forEach((row) => {
    row.addEventListener('dblclick', (e) => { if (e.target.closest('button')) return; toggle(row); });
    const caret = row.querySelector('.caret');
    if (caret) caret.addEventListener('click', (e) => { e.stopPropagation(); toggle(row); });
  });
  cuerpo.querySelectorAll('[data-print-grupo]').forEach((b) =>
    b.addEventListener('click', (e) => { e.stopPropagation(); imprimirGrupo(mapa[b.dataset.printGrupo]); }));
  cuerpo.querySelectorAll('[data-del-grupo]').forEach((b) =>
    b.addEventListener('click', (e) => { e.stopPropagation(); const g = mapa[b.dataset.delGrupo]; const o = ordenDeGrupo(g); if (o) confirmarEliminarOrden(o); else toast('No se encontro la orden asociada.', 'error'); }));
  cuerpo.querySelectorAll('[data-print-mov]').forEach((b) =>
    b.addEventListener('click', (e) => { e.stopPropagation(); imprimirMovimiento(b.dataset.printMov); }));
  cuerpo.querySelectorAll('[data-del-mov]').forEach((b) =>
    b.addEventListener('click', (e) => { e.stopPropagation(); confirmarEliminarMovimiento(b.dataset.delMov); }));
}

// Devuelve la orden (de estado.ordenes) asociada a un grupo, si aun existe.
function ordenDeGrupo(g) {
  if (!g) return null;
  return estado.ordenes.find((o) => (g.ordenId && o.id === g.ordenId) || (g.ordenNumero && o.numero === g.ordenNumero)) || null;
}
// Imprime el documento de un grupo: la orden completa si existe, o una
// reconstruccion a partir de sus movimientos si la orden ya fue borrada.
function imprimirGrupo(g) {
  if (!g) return;
  if (!g.esOrden) { imprimirMovimiento(g.movimientos[0].id); return; }
  const orden = ordenDeGrupo(g);
  if (orden) { imprimir(docOrden(orden, orden.usuario || nombreUsuario()), (orden.tipo === 'entrada' ? 'Pedido_' : 'Orden_') + orden.numero); return; }
  const pseudo = {
    numero: g.ordenNumero, tipo: g.tipo, frente: g.frente, contrato: g.contrato,
    proveedor: g.proveedor, responsable: g.responsable,
    nota: (g.movimientos[0] || {}).nota, fecha: g.fecha,
    items: g.movimientos.map((m) => ({ materialNombre: m.materialNombre, cantidad: m.cantidad, unidad: m.unidad }))
  };
  imprimir(docOrden(pseudo, g.usuario || nombreUsuario()), 'Orden_' + (g.ordenNumero || 'mov'));
}

// Filtro del tipo de movimiento (agregar devolucion a la lista existente)
function prepararFiltroTipoMov() {
  const sel = $('#filtro-tipo-mov');
  if (sel) sel.innerHTML = `<option value="">Todos</option><option value="entrada">Entradas</option><option value="salida">Salidas</option><option value="devolucion">Devoluciones</option>`;
}

function segTipoHtml(sel) {
  return `<div class="seg" id="seg-tipo">
    <button type="button" data-t="salida" class="${sel === 'salida' ? 'on' : ''}">📤 Salida</button>
    <button type="button" data-t="entrada" class="${sel === 'entrada' ? 'on' : ''}">📥 Entrada</button>
    <button type="button" data-t="devolucion" class="${sel === 'devolucion' ? 'on' : ''}">🔄 Devolucion</button>
  </div>`;
}

function modalMovimiento(materialId) {
  if (!exigirPermisoEdicion()) return;
  if (estado.materiales.length === 0) { toast('Primero agrega materiales al inventario', 'error'); return; }
  let tipoSel = 'salida';
  const opciones = estado.materiales.slice().sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)))
    .map((m) => `<option value="${m.id}" ${m.id === materialId ? 'selected' : ''}>${esc(m.nombre)} (${esc(formatearStockCompacto(m))})</option>`).join('');

  iniciarVentanaTrabajo('⇄');
  abrirModal('Registrar movimiento', `
    <div class="campo full" style="margin-bottom:14px"><label>Tipo de movimiento</label>${segTipoHtml('salida')}</div>
    <div class="campo full" style="margin-bottom:14px"><label>Material</label><select id="mv-material">${opciones}</select></div>
    <div class="form-grid">
      <div class="campo">
        <label>Cantidad *</label>
        <div style="display:flex;gap:6px">
          <input id="mv-cantidad" type="number" step="any" min="0" placeholder="0" style="flex:1" />
          <select id="mv-unidad" style="width:130px;display:none;font-weight:700;border-color:rgba(0,200,255,0.45)"></select>
        </div>
        <div id="mv-rollo-info" style="font-size:11.5px;color:#7dd3fc;margin-top:5px;line-height:1.4"></div>
      </div>
      <div class="campo" id="mv-campo-lugar"></div>
      <div class="campo full"><label>Responsable</label>
        <input id="mv-responsable" list="lista-resp-mov" placeholder="Nombre de quien recibe / entrega" autocomplete="off" />
        <datalist id="lista-resp-mov">${responsablesExistentes().map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      </div>
      ${htmlCampoFecha('mv-fecha')}
      <div class="campo full"><label>Nota</label><input id="mv-nota" placeholder="Opcional" /></div>
    </div>
    <div class="modal-acciones">
      <button class="btn-ghost" id="mv-minimizar" title="Minimizar en la barra inferior">▬ Minimizar</button>
      <button class="btn-ghost" id="mv-cancelar">Cancelar</button>
      <button class="btn-primary" id="mv-guardar">Registrar</button>
    </div>`);
  const vActual = ventanas.activa;
  const selMatEl = $('#mv-material');
  const inpCantEl = $('#mv-cantidad');
  const selUniEl = $('#mv-unidad');
  const infoRolloEl = $('#mv-rollo-info');

  const actualizarSelectorUnidadMov = (cambioMaterial = false) => {
    const mat = estado.materiales.find((x) => x.id === (selMatEl || {}).value);
    if (!mat || !selUniEl || !infoRolloEl) return;
    if (soportaConversionRolloMetro(mat)) {
      const mpr = obtenerMetrosPorRollo(mat);
      const uPrevia = (!cambioMaterial && selUniEl.value) ? selUniEl.value : mat.unidad;
      selUniEl.style.display = 'block';
      selUniEl.innerHTML = `
        <option value="rollo" ${uPrevia === 'rollo' ? 'selected' : ''}>📦 rollos (${fmtNum(mpr)}m)</option>
        <option value="metro" ${uPrevia === 'metro' ? 'selected' : ''}>📏 metros</option>`;
      const cant = parseFloat(inpCantEl.value) || 0;
      const uElegida = selUniEl.value || mat.unidad;
      const cantBase = convertirAUnidadBase(mat, cant, uElegida);
      const delta = tipoSel === 'salida' ? -cantBase : cantBase;
      const restante = desglosarRollosYMetros(mat, (Number(mat.cantidad) || 0) + delta);
      if (cant > 0) {
        const cantM = uElegida === 'metro' ? cant : convertirCantidadEntreUnidades(cant, 'rollo', 'metro', mpr);
        infoRolloEl.textContent = `1 rollo = ${fmtNum(mpr)} m · ${tipoSel === 'salida' ? 'Descontando' : 'Sumando'} ${fmtNum(cantM)} m → Quedarán: ${restante.rollosCompletos} rollo(s) + ${fmtNum(restante.metrosSueltos)} m (${fmtNum(restante.totalMetros)} m)`;
      } else {
        infoRolloEl.textContent = `1 rollo = ${fmtNum(mpr)} m · Disponible: ${formatearStockCompacto(mat)}`;
      }
    } else {
      selUniEl.style.display = 'none';
      selUniEl.innerHTML = '';
      infoRolloEl.textContent = '';
    }
    if (esCategoriaTablerosProtecciones(mat)) {
      const avisoTb = textoAvisoDestinosTablero(mat, (($('#mv-frente') || {}).value || ''), tipoSel === 'salida' ? (parseFloat(inpCantEl.value) || 0) : 0);
      infoRolloEl.textContent = avisoTb;
    }
  };

  const actualizarTitMov = () => {
    if (!vActual) return;
    const matObj = estado.materiales.find((x) => x.id === ($('#mv-material') || {}).value);
    const fVal = (($('#mv-frente') || {}).value || '').trim();
    const suf = fVal ? ` · Fr. ${fVal}` : (matObj ? ` · ${matObj.nombre}` : '');
    vActual.titulo = `Mov. ${(TIPOS[tipoSel] || {}).label || tipoSel}${suf}`;
    if (ventanas.activa === vActual) $('#modal-titulo').textContent = vActual.titulo;
    renderBarraVentanas();
  };

  vincularCampoFecha('mv-fecha');
  const renderLugar = () => {
    const cont = $('#mv-campo-lugar');
    if (tipoSel === 'entrada') {
      cont.innerHTML = `<label>Proveedor</label><input id="mv-proveedor" placeholder="Nombre del proveedor" style="margin-bottom:10px" />`
        + `<label>Frente de obra (opcional)</label>${frenteSelectHtml('mv-frente', '')}`;
    } else {
      cont.innerHTML = `<label>Frente de obra (opcional)</label>${frenteSelectHtml('mv-frente', '')}`;
    }
    if ($('#mv-frente')) $('#mv-frente').addEventListener('change', () => { actualizarTitMov(); actualizarSelectorUnidadMov(false); });
    actualizarTitMov();
    actualizarSelectorUnidadMov(false);
  };
  renderLugar();
  if (selMatEl) selMatEl.addEventListener('change', () => { actualizarTitMov(); actualizarSelectorUnidadMov(true); });
  if (inpCantEl) inpCantEl.addEventListener('input', () => actualizarSelectorUnidadMov(false));
  if (selUniEl) selUniEl.addEventListener('change', () => actualizarSelectorUnidadMov(false));
  $('#seg-tipo').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    tipoSel = b.dataset.t;
    $('#seg-tipo').querySelectorAll('button').forEach((x) => x.classList.remove('on'));
    b.classList.add('on'); renderLugar();
  }));

  if ($('#mv-minimizar')) $('#mv-minimizar').addEventListener('click', minimizarModal);
  $('#mv-cancelar').addEventListener('click', () => cerrarVentana(vActual));
  $('#mv-guardar').addEventListener('click', async () => {
    const mat = estado.materiales.find((x) => x.id === $('#mv-material').value);
    const cantidad = parseFloat($('#mv-cantidad').value);
    if (!mat || !cantidad || cantidad <= 0) { toast('Ingresa una cantidad valida', 'error'); return; }
    const esDual = soportaConversionRolloMetro(mat);
    const unidadElegida = (esDual && selUniEl && selUniEl.value) ? selUniEl.value : mat.unidad;
    const cantBase = convertirAUnidadBase(mat, cantidad, unidadElegida);
    if (tipoSel === 'salida' && cantBase > (Number(mat.cantidad) || 0) + 1e-6) {
      toast('No hay suficiente stock. Disponible: ' + formatearStockCompacto(mat), 'error');
      return;
    }
    const frenteVal = (($('#mv-frente') || {}).value || '').trim();
    const proveedorVal = (($('#mv-proveedor') || {}).value || '').trim();
    if ((tipoSel === 'salida' || tipoSel === 'devolucion') && !frenteVal) {
      if (!confirm('Estas registrando este movimiento SIN frente de obra. Deseas continuar?')) return;
    }
    try {
      await registrarMovimiento({
        tipo: tipoSel,
        materialId: mat.id,
        materialNombre: mat.nombre,
        cantidad,
        unidad: unidadElegida,
        cantidadUnidadBase: cantBase,
        unidadBase: mat.unidad,
        metrosPorRollo: esDual ? obtenerMetrosPorRollo(mat) : null,
        frente: frenteVal,
        contrato: contratoDeFrente(frenteVal),
        proveedor: proveedorVal,
        responsable: $('#mv-responsable').value.trim(),
        nota: $('#mv-nota').value.trim(),
        usuario: nombreUsuario(),
        fecha: ($('#mv-fecha') && $('#mv-fecha').dataset.tocado === '1') ? new Date($('#mv-fecha').value).toISOString() : null,
        materialSnapshot: esCategoriaTablerosProtecciones(mat) ? mat : null
      });
      toast('Movimiento registrado', 'ok'); cerrarVentana(vActual);
    } catch (e) { toast('Error: ' + e.message, 'error'); }
  });
}

/* ==================================================================
   ORDENES (varios materiales)
   ================================================================== */
function esItemReqDevolucion(it) {
  if (!it) return false;
  if (it.reqDevolucion !== undefined) return !!it.reqDevolucion;
  const m = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
  return !!(m && m.esHerramienta);
}

function esItemPendienteDevolucion(it, orden) {
  if (!esItemReqDevolucion(it)) return false;
  if (orden && estadoOrden(orden) === 'devolucion_completada') return false;
  if (it.devuelto) return false;
  const m = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
  if (it.reqDevolucion === undefined && m && m.esHerramienta && m.estadoHerr && m.estadoHerr !== 'en_uso') {
    return false;
  }
  return true;
}

function ordenRequiereDevolucion(o) {
  if (!o || o.tipo !== 'salida') return false;
  return Array.isArray(o.items) && o.items.some((it) => esItemReqDevolucion(it));
}

function ordenTieneDevolucionPendiente(o) {
  if (!ordenRequiereDevolucion(o)) return false;
  if (estadoOrden(o) === 'devolucion_completada') return false;
  return (o.items || []).some((it) => esItemPendienteDevolucion(it, o));
}

function recalcularEstadoDevolucionOrden(o) {
  if (!o || o.tipo !== 'salida') return estadoOrden(o);
  const reqItems = (o.items || []).filter((it) => esItemReqDevolucion(it));
  if (reqItems.length === 0) return 'completado';
  const devueltos = reqItems.filter((it) => {
    if (it.devuelto) return true;
    const m = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
    return (it.reqDevolucion === undefined && m && m.esHerramienta && m.estadoHerr && m.estadoHerr !== 'en_uso');
  }).length;
  if (devueltos >= reqItems.length) return 'devolucion_completada';
  if (devueltos > 0) return 'devolucion_parcial';
  return 'completado';
}

function estadoOrden(o) {
  return o.estado || (o.tipo === 'entrada' ? 'recibido' : 'completado');
}
function etiquetaEstado(est) {
  if (est === 'pendiente') return 'Pendiente';
  if (est === 'recibido') return 'Recibido';
  if (est === 'devolucion_completada') return 'Devolucion completada';
  if (est === 'devolucion_parcial') return 'Devolucion parcial';
  return 'Completado';
}
// Etiqueta y clase del estado, considerando el resumen de recepcion.
function estadoOrdenInfo(o) {
  const est = estadoOrden(o);
  if (est === 'devolucion_completada') return { cls: 'devolucion_completada', label: 'Devolucion completada' };
  if (est === 'devolucion_parcial') return { cls: 'devolucion_parcial', label: 'Devolucion parcial' };
  const r = o.recepcion && o.recepcion.resumen;
  if (r === 'falta') return { cls: 'falta', label: 'Recibido / falta' };
  if (r === 'adicion') return { cls: 'adicion', label: 'Recibido / adicion' };
  if (r === 'mixto') return { cls: 'mixto', label: 'Recibido / falta + adicion' };
  return { cls: est, label: etiquetaEstado(est) };
}
// Contenido del detalle desplegable de una orden.
function detalleOrdenHtml(o) {
  if (o.recepcion) {
    const rec = o.recepcion;
    const filas = (rec.lineas || []).map((l) => {
      const dif = (Number(l.recibido) || 0) - (Number(l.pedido) || 0);
      const badge = dif < 0 ? `<span style="color:#ff9db0">Falta ${fmtNum(-dif)}</span>`
        : dif > 0 ? `<span style="color:#7ee6a8">+${fmtNum(dif)}</span>`
        : '<span style="color:var(--texto-mute)">OK</span>';
      return `<tr><td>${esc(l.materialNombre)}</td><td class="der">${fmtNum(l.pedido)} ${esc(l.unidad || '')}</td><td class="der"><b>${fmtNum(l.recibido)}</b></td><td>${badge}</td></tr>`;
    }).join('');
    const adic = (rec.adiciones || []).map((a) =>
      `<tr><td>${esc(a.materialNombre)}${a.nuevo ? ' <span class="cat-base">nuevo</span>' : ''}</td><td class="der"><b>${fmtNum(a.cantidad)}</b> ${esc(a.unidad || '')}</td></tr>`).join('');
    return `
      <table class="tabla-detalle">
        <thead><tr><th>Material</th><th class="der">Pedido</th><th class="der">Recibido</th><th>Estado</th></tr></thead>
        <tbody>${filas || '<tr><td colspan="4" style="color:var(--texto-mute)">Sin materiales.</td></tr>'}</tbody>
      </table>
      ${adic ? `<div class="rec-adic-tit">Adiciones (llegaron de mas o materiales nuevos)</div>
      <table class="tabla-detalle"><thead><tr><th>Material</th><th class="der">Cantidad</th></tr></thead><tbody>${adic}</tbody></table>` : ''}
      ${o.nota ? `<div style="padding:6px 12px 4px;font-size:12px;color:var(--texto-dim)"><b>Nota:</b> ${esc(o.nota)}</div>` : ''}`;
  }
  const esSalida = o.tipo === 'salida';
  const estOrd = estadoOrden(o);
  const detalle = (o.items || []).map((it, i) => {
    const reqDev = esItemReqDevolucion(it);
    const yaDevuelto = reqDev && (!esItemPendienteDevolucion(it, o) || estOrd === 'devolucion_completada');
    const colDev = esSalida ? `<td class="der" style="width:170px">
      <label class="chk-req-dev ${reqDev ? 'activo' : ''}" title="Marcar si este material o herramienta requiere devolución al almacén" style="padding:3px 7px;font-size:10.5px">
        <input type="checkbox" data-toggle-reqdev-ord="${o.id}" data-item-idx="${i}" ${reqDev ? 'checked' : ''} />
        <span>Req. devolución</span>
      </label>
      ${yaDevuelto ? '<span class="estado-badge disponible" style="margin-left:4px;font-size:10px">✓ Devuelto</span>' : ''}
    </td>` : '';
    return `<tr><td>${i + 1}</td><td>${esc(it.materialNombre)}</td><td class="der"><b>${fmtNum(it.cantidad)}</b> ${esc(it.unidad || '')}</td>${colDev}</tr>`;
  }).join('');
  return `
    <table class="tabla-detalle">
      <thead><tr><th>#</th><th>Material</th><th class="der">Cantidad</th>${esSalida ? '<th class="der">Devolución</th>' : ''}</tr></thead>
      <tbody>${detalle || `<tr><td colspan="${esSalida ? 4 : 3}" style="color:var(--texto-mute)">Sin materiales.</td></tr>`}</tbody>
    </table>
    ${o.nota ? `<div style="padding:6px 12px 4px;font-size:12px;color:var(--texto-dim)"><b>Nota:</b> ${esc(o.nota)}</div>` : ''}`;
}
function diaLocalOrden(f) {
  if (!f) return 'Sin fecha';
  try {
    const d = new Date(f);
    if (isNaN(d.getTime())) return String(f).slice(0, 10) || 'Sin fecha';
    const esMedianocheUTC = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
    const tz = esMedianocheUTC ? 'UTC' : 'America/Bogota';
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const y = (parts.find((p) => p.type === 'year') || {}).value;
    const m = (parts.find((p) => p.type === 'month') || {}).value;
    const day = (parts.find((p) => p.type === 'day') || {}).value;
    return (y && m && day) ? `${y}-${m}-${day}` : (String(f).slice(0, 10) || 'Sin fecha');
  } catch (e) {
    return String(f).slice(0, 10) || 'Sin fecha';
  }
}

function etiquetaDiaElegante(ymd) {
  if (!ymd || ymd === 'Sin fecha') return 'Sin fecha';
  try {
    const [y, m, d] = ymd.split('-').map(Number);
    if (!y || !m || !d) return fmtFechaCorta(ymd);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const txt = dt.toLocaleDateString('es-CO', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' });
    return txt.charAt(0).toUpperCase() + txt.slice(1);
  } catch (e) {
    return fmtFechaCorta(ymd);
  }
}

// Conjunto de grupos/días plegados manualmente por el usuario (vacío por defecto = todas las franjas abiertas).
const diasColapsadosOrdenes = new Set();

// Estado interactivo de la tabla de Órdenes (ordenamiento por clic en títulos, filtros múltiples y selección múltiple)
const estadoTablaOrdenes = {
  busqueda: '',
  modoMultiSort: false,
  // vacío = por defecto (Fecha y N° Orden descendente agrupado por día)
  criteriosOrden: [], // [{ col: 'numero'|'fecha'|'tipo'|'estado'|'responsable'|'lugar'|'items', dir: 'asc'|'desc' }]
  filtros: {
    tipo: new Set(),
    estado: new Set(),
    responsable: new Set(),
    lugar: new Set()
  },
  seleccionadas: new Set()
};

const NOMBRES_COL_ORDEN = {
  numero: 'N° Orden',
  fecha: 'Fecha',
  tipo: 'Tipo',
  estado: 'Estado',
  responsable: 'Responsable',
  lugar: 'Frente / Proveedor',
  items: 'Items'
};

function valorTipoOrden(o) {
  return (TIPOS[o.tipo] || {}).label || o.tipo || 'Salida';
}

function valorEstadoPrincipalOrden(o) {
  const info = estadoOrdenInfo(o);
  const pendDevol = ordenTieneDevolucionPendiente(o);
  if (pendDevol) {
    if (estadoOrden(o) === 'devolucion_parcial') return 'Devolucion parcial (Req. devolución)';
    return '🔧 Requiere devolución';
  }
  return info.label || 'Completado';
}

function etiquetasEstadoFiltroOrden(o) {
  const info = estadoOrdenInfo(o);
  const pendDevol = ordenTieneDevolucionPendiente(o);
  const tags = [info.label || 'Completado'];
  if (pendDevol) tags.push('🔧 Requiere devolución');
  return Array.from(new Set(tags));
}

function listaResponsablesLimpiadaOrden(o) {
  const raw = ordenResponsablesLista(o)
    .map((r) => String(typeof r === 'object' ? (r.nombre || '') : (r || '')).trim())
    .filter(Boolean);
  return raw.length > 0 ? raw : ['(Sin responsable)'];
}

function valorResponsableOrden(o) {
  return listaResponsablesLimpiadaOrden(o).join(', ');
}

function valorLugarOrden(o) {
  if (o.frente) {
    const c = contratoReal(o);
    return `Frente ${o.frente}${c ? ' (' + c + ')' : ''}`;
  }
  if (o.proveedor && String(o.proveedor).trim()) {
    return String(o.proveedor).trim();
  }
  return '(Sin frente / proveedor)';
}

function compararOrdenesPorColumna(a, b, col, dir) {
  const mul = dir === 'desc' ? -1 : 1;
  if (col === 'fecha') {
    const fa = String(a.fecha || '');
    const fb = String(b.fecha || '');
    if (fa !== fb) return fa.localeCompare(fb) * mul;
    return String(a.numero || '').localeCompare(String(b.numero || ''), 'es', { numeric: true }) * mul;
  }
  if (col === 'numero') {
    return String(a.numero || '').localeCompare(String(b.numero || ''), 'es', { numeric: true, sensitivity: 'base' }) * mul;
  }
  if (col === 'items') {
    const ia = (a.items || []).length;
    const ib = (b.items || []).length;
    return (ia - ib) * mul;
  }
  let va = '';
  let vb = '';
  if (col === 'tipo') { va = valorTipoOrden(a); vb = valorTipoOrden(b); }
  else if (col === 'estado') { va = valorEstadoPrincipalOrden(a); vb = valorEstadoPrincipalOrden(b); }
  else if (col === 'responsable') { va = valorResponsableOrden(a); vb = valorResponsableOrden(b); }
  else if (col === 'lugar') { va = valorLugarOrden(a); vb = valorLugarOrden(b); }

  // Dejar los valores vacíos "(Sin ...)" siempre al final
  const vacioA = va.startsWith('(Sin ');
  const vacioB = vb.startsWith('(Sin ');
  if (vacioA !== vacioB) return vacioA ? 1 : -1;

  const cmp = va.localeCompare(vb, 'es', { numeric: true, sensitivity: 'base' });
  return cmp * mul;
}

function claveYEtiquetaGrupoOrden(o) {
  const crits = estadoTablaOrdenes.criteriosOrden;
  if (crits.length === 0 || (crits.length === 1 && (crits[0].col === 'fecha' || crits[0].col === 'numero'))) {
    const dKey = diaLocalOrden(o.fecha);
    return {
      key: 'dia:' + dKey,
      icono: '📅',
      label: etiquetaDiaElegante(dKey)
    };
  }
  // Si está ordenado por Tipo, Estado, Responsable, Frente/Proveedor (uno o varios combinados), agrupar visualmente por esos criterios
  const partesKey = [];
  const partesLbl = [];
  for (const c of crits) {
    if (c.col === 'tipo') {
      const v = valorTipoOrden(o);
      partesKey.push('t:' + v);
      partesLbl.push('🏷 ' + v);
    } else if (c.col === 'estado') {
      const v = valorEstadoPrincipalOrden(o);
      partesKey.push('e:' + v);
      partesLbl.push('📌 ' + v);
    } else if (c.col === 'responsable') {
      const v = valorResponsableOrden(o);
      partesKey.push('r:' + v);
      partesLbl.push('👷 ' + v);
    } else if (c.col === 'lugar') {
      const v = valorLugarOrden(o);
      partesKey.push('l:' + v);
      partesLbl.push((o.frente ? '🏗 ' : '🏢 ') + v);
    } else if (c.col === 'fecha') {
      const dKey = diaLocalOrden(o.fecha);
      partesKey.push('f:' + dKey);
      partesLbl.push('📅 ' + etiquetaDiaElegante(dKey));
    } else if (c.col === 'items') {
      const n = (o.items || []).length;
      partesKey.push('i:' + n);
      partesLbl.push(`📦 ${n} ${n === 1 ? 'ítem' : 'ítems'}`);
    }
  }
  if (partesLbl.length === 0) {
    const dKey = diaLocalOrden(o.fecha);
    return { key: 'dia:' + dKey, icono: '📅', label: etiquetaDiaElegante(dKey) };
  }
  return {
    key: partesKey.join('|'),
    icono: '',
    label: partesLbl.join('  ·  ')
  };
}

function poblarMenusFiltroOrdenes() {
  const tiposMap = new Map();
  const estadosMap = new Map();
  const respMap = new Map();
  const lugarMap = new Map();

  for (const o of estado.ordenes) {
    const t = valorTipoOrden(o);
    tiposMap.set(t, (tiposMap.get(t) || 0) + 1);

    for (const estTag of etiquetasEstadoFiltroOrden(o)) {
      estadosMap.set(estTag, (estadosMap.get(estTag) || 0) + 1);
    }

    for (const r of listaResponsablesLimpiadaOrden(o)) {
      respMap.set(r, (respMap.get(r) || 0) + 1);
    }

    const l = valorLugarOrden(o);
    lugarMap.set(l, (lugarMap.get(l) || 0) + 1);
  }

  const cfg = [
    { key: 'tipo', map: tiposMap, conBuscador: false },
    { key: 'estado', map: estadosMap, conBuscador: false },
    { key: 'responsable', map: respMap, conBuscador: true },
    { key: 'lugar', map: lugarMap, conBuscador: true }
  ];

  for (const { key, map, conBuscador } of cfg) {
    const menu = $(`#ord-dd-menu-${key}`);
    const btn = $(`#ord-dd-btn-${key}`);
    const lbl = $(`#ord-dd-lbl-${key}`);
    const selSet = estadoTablaOrdenes.filtros[key];
    if (lbl && btn) {
      if (selSet.size === 0) {
        lbl.textContent = 'Todos';
        btn.classList.remove('con-filtro');
      } else if (selSet.size === 1) {
        const unico = Array.from(selSet)[0];
        lbl.textContent = unico.length > 16 ? (unico.slice(0, 15) + '…') : unico;
        btn.classList.add('con-filtro');
      } else {
        lbl.textContent = `${selSet.size} escogidos`;
        btn.classList.add('con-filtro');
      }
    }
    if (!menu) continue;
    // Conservar texto de búsqueda interna si el menú está abierto
    const busqPrevia = (menu.querySelector('.ord-dd-search') || {}).value || '';
    const entradas = Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'es', { numeric: true, sensitivity: 'base' }));

    menu.innerHTML = `
      ${conBuscador ? `<input type="search" class="ord-dd-search" placeholder="🔎 Filtrar opciones..." value="${esc(busqPrevia)}" style="font-size:11.5px;padding:4px 8px;border-radius:6px" />` : ''}
      <div class="ord-dd-lista">
        ${entradas.length === 0 ? `<div style="padding:8px;font-size:11.5px;color:var(--texto-mute)">Sin opciones</div>` : entradas.map(([val, cnt]) => {
          const oculto = busqPrevia && !normTxt(val).includes(normTxt(busqPrevia));
          return `<label class="ord-dd-item" data-val-txt="${esc(normTxt(val))}"${oculto ? ' style="display:none"' : ''}>
            <input type="checkbox" value="${esc(val)}" ${selSet.has(val) ? 'checked' : ''} />
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis">${esc(val)}</span>
            <span style="font-size:10.5px;color:var(--texto-mute)">(${cnt})</span>
          </label>`;
        }).join('')}
      </div>
      <div style="display:flex;justify-content:space-between;gap:6px;padding-top:4px;border-top:1px solid rgba(255,255,255,0.08)">
        <button type="button" class="btn-ghost ord-dd-all" style="font-size:10.5px;padding:3px 7px;flex:1">☑ Todos</button>
        <button type="button" class="btn-ghost ord-dd-none" style="font-size:10.5px;padding:3px 7px;flex:1">✕ Limpiar</button>
      </div>
    `;

    const searchEl = menu.querySelector('.ord-dd-search');
    if (searchEl) {
      searchEl.addEventListener('input', (e) => {
        e.stopPropagation();
        const q = normTxt(searchEl.value);
        menu.querySelectorAll('.ord-dd-item').forEach((lblItem) => {
          lblItem.style.display = (!q || (lblItem.dataset.valTxt || '').includes(q)) ? 'flex' : 'none';
        });
      });
      searchEl.addEventListener('click', (e) => e.stopPropagation());
    }

    menu.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        e.stopPropagation();
        if (chk.checked) selSet.add(chk.value);
        else selSet.delete(chk.value);
        renderOrdenes();
      });
    });

    const btnAll = menu.querySelector('.ord-dd-all');
    if (btnAll) {
      btnAll.addEventListener('click', (e) => {
        e.stopPropagation();
        entradas.forEach(([val]) => selSet.add(val));
        renderOrdenes();
      });
    }
    const btnNone = menu.querySelector('.ord-dd-none');
    if (btnNone) {
      btnNone.addEventListener('click', (e) => {
        e.stopPropagation();
        selSet.clear();
        renderOrdenes();
      });
    }
  }
}

function actualizarIndicadoresCabeceraOrdenes() {
  const crits = estadoTablaOrdenes.criteriosOrden;
  const hayFiltros = Object.values(estadoTablaOrdenes.filtros).some((s) => s.size > 0) || !!estadoTablaOrdenes.busqueda;
  const btnReset = $('#ord-btn-reset');
  if (btnReset) btnReset.hidden = (crits.length === 0 && !hayFiltros);

  const btnMulti = $('#ord-btn-multisort');
  if (btnMulti) {
    btnMulti.classList.toggle('con-filtro', estadoTablaOrdenes.modoMultiSort);
    btnMulti.innerHTML = estadoTablaOrdenes.modoMultiSort ? '🔗 Combinar títulos: ACTIVO' : '🔗 Combinar títulos';
  }

  const lblEstadoOrd = $('#ord-estado-ordenamiento');
  if (lblEstadoOrd) {
    if (crits.length === 0) {
      lblEstadoOrd.innerHTML = 'Orden actual: <b>Por defecto (Fecha y N° Orden ▼)</b>';
    } else {
      const desc = crits.map((c, idx) => `${crits.length > 1 ? (idx + 1) + '° ' : ''}${NOMBRES_COL_ORDEN[c.col] || c.col} ${c.dir === 'asc' ? '▲' : '▼'}`).join('  ➔  ');
      lblEstadoOrd.innerHTML = `Ordenado por: <b>${esc(desc)}</b>`;
    }
  }

  $$('#tabla-ordenes th.ord-th-sort').forEach((th) => {
    const col = th.dataset.sort;
    const ic = th.querySelector('.ord-sort-ic');
    const idx = crits.findIndex((c) => c.col === col);
    if (idx === -1) {
      th.classList.remove('activo');
      if (ic) ic.innerHTML = '⇅';
    } else {
      th.classList.add('activo');
      const dirSym = crits[idx].dir === 'asc' ? '▲' : '▼';
      const numBadge = (crits.length > 1 || estadoTablaOrdenes.modoMultiSort) ? `<span class="ord-sort-num">${idx + 1}</span>` : '';
      if (ic) ic.innerHTML = `${numBadge}${dirSym}`;
    }
  });
}

function renderOrdenes() {
  if (!$('#cuerpo-ordenes')) return;
  poblarMenusFiltroOrdenes();
  actualizarIndicadoresCabeceraOrdenes();

  // Limpiar seleccionadas que ya no existan
  const idsExistentes = new Set(estado.ordenes.map((o) => o.id));
  Array.from(estadoTablaOrdenes.seleccionadas).forEach((id) => {
    if (!idsExistentes.has(id)) estadoTablaOrdenes.seleccionadas.delete(id);
  });

  // 1) Filtrar por texto y por selección múltiple de Tipo, Estado, Responsable y Frente/Proveedor
  const q = normTxt(estadoTablaOrdenes.busqueda || '');
  const fTipo = estadoTablaOrdenes.filtros.tipo;
  const fEst = estadoTablaOrdenes.filtros.estado;
  const fResp = estadoTablaOrdenes.filtros.responsable;
  const fLugar = estadoTablaOrdenes.filtros.lugar;

  const listaFiltrada = estado.ordenes.filter((o) => {
    if (fTipo.size > 0 && !fTipo.has(valorTipoOrden(o))) return false;
    if (fEst.size > 0) {
      const tags = etiquetasEstadoFiltroOrden(o);
      if (!tags.some((t) => fEst.has(t))) return false;
    }
    if (fResp.size > 0) {
      const resps = listaResponsablesLimpiadaOrden(o);
      if (!resps.some((r) => fResp.has(r))) return false;
    }
    if (fLugar.size > 0 && !fLugar.has(valorLugarOrden(o))) return false;
    if (q) {
      const textoBase = normTxt([
        o.numero, valorTipoOrden(o), valorEstadoPrincipalOrden(o),
        valorResponsableOrden(o), valorLugarOrden(o), o.nota,
        ...(o.items || []).map((it) => it.materialNombre)
      ].join(' '));
      if (!textoBase.includes(q)) return false;
    }
    return true;
  });

  // 2) Ordenar según los títulos de columna seleccionados (o por defecto Fecha y N° de Orden descendente)
  const crits = estadoTablaOrdenes.criteriosOrden;
  const listaOrdenada = listaFiltrada.slice().sort((a, b) => {
    for (const c of crits) {
      const cmp = compararOrdenesPorColumna(a, b, c.col, c.dir);
      if (cmp !== 0) return cmp;
    }
    // Desempate y orden por defecto: Fecha descendente y N° de orden descendente
    const fCmp = String(b.fecha || '').localeCompare(String(a.fecha || ''));
    if (fCmp !== 0) return fCmp;
    return String(b.numero || '').localeCompare(String(a.numero || ''), 'es', { numeric: true });
  });

  $('#ord-vacio').hidden = listaOrdenada.length !== 0;
  if (listaOrdenada.length === 0 && estado.ordenes.length > 0) {
    $('#ord-vacio').textContent = 'Ninguna orden coincide con los filtros seleccionados.';
  } else {
    $('#ord-vacio').textContent = 'Aun no hay ordenes registradas. Crea una con los botones de arriba.';
  }

  // Contar cuántas órdenes hay por grupo (día o criterio activo)
  const conteoPorGrupo = {};
  const idsPorGrupo = {};
  for (const o of listaOrdenada) {
    const g = claveYEtiquetaGrupoOrden(o);
    conteoPorGrupo[g.key] = (conteoPorGrupo[g.key] || 0) + 1;
    (idsPorGrupo[g.key] = idsPorGrupo[g.key] || []).push(o.id);
  }

  let grupoAnterior = null;
  let html = '';
  for (const o of listaOrdenada) {
    const gInfo = claveYEtiquetaGrupoOrden(o);
    const gKey = gInfo.key;
    const grupoCerrado = diasColapsadosOrdenes.has(gKey);
    if (gKey !== grupoAnterior) {
      grupoAnterior = gKey;
      const cantGrupo = conteoPorGrupo[gKey] || 1;
      const idsGrupo = idsPorGrupo[gKey] || [];
      const todosGrupoSel = idsGrupo.length > 0 && idsGrupo.every((id) => estadoTablaOrdenes.seleccionadas.has(id));
      html += `
      <tr class="ord-dia-sep${grupoCerrado ? ' cerrado' : ''}" data-dia="${esc(gKey)}" title="Clic para plegar o desplegar este grupo">
        <td colspan="9">
          <div class="ord-dia-bar">
            <div class="ord-dia-izq">
              <input type="checkbox" class="ord-chk-grupo" data-grupo-key="${esc(gKey)}" ${todosGrupoSel ? 'checked' : ''} title="Seleccionar todas las órdenes de este grupo" style="width:auto;margin:0 4px 0 0;accent-color:#00c8ff;cursor:pointer" />
              <span class="ord-dia-caret">▾</span>
              <span class="ord-dia-dot"></span>
              <span>${gInfo.icono ? (gInfo.icono + ' ') : ''}${esc(gInfo.label)}</span>
              <span class="ord-dia-cnt">${cantGrupo} ${cantGrupo === 1 ? 'orden' : 'órdenes'}</span>
            </div>
            <div class="ord-dia-linea"></div>
            <span class="ord-dia-grabado">FV INGENIERIA</span>
          </div>
        </td>
      </tr>`;
    }
    const est = estadoOrden(o);
    const pendiente = (o.tipo === 'entrada' && est === 'pendiente');
    const contrato = contratoReal(o);
    const info = estadoOrdenInfo(o);
    const pendDevol = ordenTieneDevolucionPendiente(o);
    const badgeDevol = pendDevol ? '<span class="estado-badge mantenimiento" style="margin-left:4px">🔧 Req. devolución</span>' : '';
    const estaSel = estadoTablaOrdenes.seleccionadas.has(o.id);
    html += `
    <tr class="grupo-row${estaSel ? ' ord-fila-sel' : ''}" data-key="${o.id}" data-dia-ord="${esc(gKey)}" title="Doble clic para ver el detalle"${grupoCerrado ? ' hidden' : ''}>
      <td class="cen" style="width:34px"><input type="checkbox" class="ord-chk-row" data-ord-id="${o.id}" ${estaSel ? 'checked' : ''} style="width:auto;margin:0;accent-color:#00c8ff;cursor:pointer" /></td>
      <td class="codigo-cel"><span class="caret">▸</span> ${esc(o.numero)}</td>
      <td>${fmtFecha(o.fecha)}</td>
      <td><span class="tipo-badge ${o.tipo}">${(TIPOS[o.tipo] || {}).label || o.tipo}</span></td>
      <td><span class="estado-badge ${info.cls}">${info.label}</span>${badgeDevol}</td>
      <td>${ordenResponsablesTexto(o)}</td>
      <td>${o.frente ? (esc(o.frente) + (contrato ? ` <span style="color:var(--texto-mute)">(${esc(contrato)})</span>` : '')) : esc(o.proveedor || '-')}</td>
      <td class="der">${(o.items || []).length}</td>
      <td class="cen"><div class="acciones-cel">
        ${pendiente ? `<button class="btn-icon" title="Recibir / verificar llegada" data-recibir="${o.id}">📥✓</button>` : ''}
        ${pendDevol ? `<button class="btn-icon" title="Devolver materiales / herramientas al almacén" data-devolver-herr="${o.id}" style="color:#f59e0b;border-color:rgba(245,158,11,0.4)">🔁</button>` : ''}
        <button class="btn-icon" title="Repetir esta orden" data-repetir="${o.id}">🔁</button>
        <button class="btn-icon" title="Enviar factura en foto por WhatsApp" data-wa-orden="${o.id}" style="color:#25d366;border-color:rgba(37,211,102,0.35)">📱</button>
        <button class="btn-icon" title="Imprimir / PDF / Opciones" data-print-orden="${o.id}">🖨</button>
        <button class="btn-icon peligro" title="Eliminar orden" data-del-orden="${o.id}">🗑</button>
      </div></td>
    </tr>
    <tr class="grupo-detalle" data-key="${o.id}" data-dia-ord="${esc(gKey)}" hidden>
      <td colspan="9">${detalleOrdenHtml(o)}</td>
    </tr>`;
  }
  $('#cuerpo-ordenes').innerHTML = html;

  // Actualizar barra de órdenes seleccionadas y checkbox general
  const barraSel = $('#ord-barra-seleccion');
  const countSelEl = $('#ord-sel-count');
  const chkAll = $('#ord-chk-all');
  if (barraSel && countSelEl) {
    const nSel = estadoTablaOrdenes.seleccionadas.size;
    barraSel.hidden = nSel === 0;
    countSelEl.textContent = nSel;
  }
  if (chkAll) {
    chkAll.checked = listaOrdenada.length > 0 && listaOrdenada.every((o) => estadoTablaOrdenes.seleccionadas.has(o.id));
  }

  // Checkboxes individuales de fila
  $('#cuerpo-ordenes').querySelectorAll('.ord-chk-row').forEach((chk) => {
    chk.addEventListener('click', (e) => e.stopPropagation());
    chk.addEventListener('change', () => {
      const id = chk.dataset.ordId;
      if (chk.checked) estadoTablaOrdenes.seleccionadas.add(id);
      else estadoTablaOrdenes.seleccionadas.delete(id);
      renderOrdenes();
    });
  });

  // Checkboxes de selección de grupo completo
  $('#cuerpo-ordenes').querySelectorAll('.ord-chk-grupo').forEach((chkG) => {
    chkG.addEventListener('click', (e) => e.stopPropagation());
    chkG.addEventListener('change', () => {
      const gKey = chkG.dataset.grupoKey;
      const ids = idsPorGrupo[gKey] || [];
      ids.forEach((id) => {
        if (chkG.checked) estadoTablaOrdenes.seleccionadas.add(id);
        else estadoTablaOrdenes.seleccionadas.delete(id);
      });
      renderOrdenes();
    });
  });

  // Plegar / desplegar las órdenes de un grupo al hacer clic en su franja azul claro.
  $('#cuerpo-ordenes').querySelectorAll('tr.ord-dia-sep').forEach((sep) => {
    sep.addEventListener('click', (e) => {
      if (e.target.closest('input')) return;
      const diaKey = sep.dataset.dia;
      if (!diaKey) return;
      const ahoraCerrado = !diasColapsadosOrdenes.has(diaKey);
      if (ahoraCerrado) diasColapsadosOrdenes.add(diaKey);
      else diasColapsadosOrdenes.delete(diaKey);
      sep.classList.toggle('cerrado', ahoraCerrado);
      $('#cuerpo-ordenes').querySelectorAll('tr.grupo-row').forEach((r) => {
        if (r.dataset.diaOrd === diaKey) r.hidden = ahoraCerrado;
      });
      $('#cuerpo-ordenes').querySelectorAll('tr.grupo-detalle').forEach((det) => {
        if (det.dataset.diaOrd === diaKey) {
          const filaPadre = det.previousElementSibling;
          det.hidden = ahoraCerrado ? true : !(filaPadre && filaPadre.classList.contains('abierto'));
        }
      });
    });
  });
  // Expandir / colapsar el detalle con doble clic en la fila (o clic en la ▸).
  const toggleOrd = (row) => {
    const det = row.nextElementSibling;
    if (det && det.classList.contains('grupo-detalle')) {
      det.hidden = !det.hidden;
      row.classList.toggle('abierto', !det.hidden);
    }
  };
  $('#cuerpo-ordenes').querySelectorAll('tr.grupo-row').forEach((row) => {
    row.addEventListener('dblclick', (e) => { if (e.target.closest('button, input')) return; toggleOrd(row); });
    const caret = row.querySelector('.caret');
    if (caret) caret.addEventListener('click', (e) => { e.stopPropagation(); toggleOrd(row); });
  });
  $('#cuerpo-ordenes').querySelectorAll('[data-toggle-reqdev-ord]').forEach((chk) => {
    if (!puedeEditar()) chk.disabled = true;
    chk.addEventListener('change', async (e) => {
      e.stopPropagation();
      if (!exigirPermisoEdicion()) {
        chk.checked = !chk.checked;
        return;
      }
      const ordId = chk.dataset.toggleReqdevOrd;
      const idx = Number(chk.dataset.itemIdx);
      const o = estado.ordenes.find((x) => x.id === ordId);
      if (!o || !o.items || !o.items[idx]) return;
      o.items[idx].reqDevolucion = chk.checked;
      if (chk.checked) o.items[idx].devuelto = false;
      const nuevoEst = recalcularEstadoDevolucionOrden(o);
      o.estado = nuevoEst;
      try {
        await actualizarEstadoOrden(o.id, nuevoEst, o.items);
        renderOrdenes();
        renderResponsable();
        toast(chk.checked ? 'Marcado como: Requiere devolución' : 'Desmarcado de devolución', 'ok');
      } catch (err) {
        toast('Error al actualizar: ' + err.message, 'error');
      }
    });
  });
  $('#cuerpo-ordenes').querySelectorAll('[data-wa-orden]').forEach((b) =>
    b.addEventListener('click', () => {
      const o = estado.ordenes.find((x) => x.id === b.dataset.waOrden);
      if (o) {
        const area = $('#print-area');
        if (area) area.innerHTML = docOrden(o, o.usuario || nombreUsuario());
        docNombreActual = ((o.tipo === 'entrada' ? 'Pedido_' : 'Orden_') + o.numero).replace(/[^\w\-]+/g, '_');
        compartirPorWhatsApp(o);
      }
    }));
  $('#cuerpo-ordenes').querySelectorAll('[data-print-orden]').forEach((b) =>
    b.addEventListener('click', () => {
      const o = estado.ordenes.find((x) => x.id === b.dataset.printOrden);
      if (o) imprimir(docOrden(o, o.usuario || nombreUsuario()), (o.tipo === 'entrada' ? 'Pedido_' : 'Orden_') + o.numero);
    }));
  $('#cuerpo-ordenes').querySelectorAll('[data-recibir]').forEach((b) =>
    b.addEventListener('click', () => {
      const o = estado.ordenes.find((x) => x.id === b.dataset.recibir);
      if (o) modalRecibir(o);
    }));
  $('#cuerpo-ordenes').querySelectorAll('[data-del-orden]').forEach((b) =>
    b.addEventListener('click', () => {
      const o = estado.ordenes.find((x) => x.id === b.dataset.delOrden);
      if (o) confirmarEliminarOrden(o);
    }));
  $('#cuerpo-ordenes').querySelectorAll('[data-repetir]').forEach((b) =>
    b.addEventListener('click', () => {
      const o = estado.ordenes.find((x) => x.id === b.dataset.repetir);
      if (o) repetirOrden(o);
    }));
  $('#cuerpo-ordenes').querySelectorAll('[data-devolver-herr]').forEach((b) =>
    b.addEventListener('click', (e) => { e.stopPropagation(); modalDevolverHerramientas(b.dataset.devolverHerr); }));
}

function initControlesOrdenes() {
  // Clic en cualquier título de columna de #tabla-ordenes para ordenar (soporta un título o varios a la vez)
  $$('#tabla-ordenes th.ord-th-sort').forEach((th) => {
    th.addEventListener('click', (e) => {
      const col = th.dataset.sort;
      if (!col) return;
      const dirInicial = (col === 'fecha' || col === 'numero' || col === 'items') ? 'desc' : 'asc';
      const dirOpuesta = dirInicial === 'asc' ? 'desc' : 'asc';
      const combinar = estadoTablaOrdenes.modoMultiSort || e.shiftKey || e.ctrlKey || e.metaKey;
      const crits = estadoTablaOrdenes.criteriosOrden;
      const idx = crits.findIndex((c) => c.col === col);

      if (combinar) {
        if (idx === -1) {
          crits.push({ col, dir: dirInicial });
        } else if (crits[idx].dir === dirInicial) {
          crits[idx].dir = dirOpuesta;
        } else {
          crits.splice(idx, 1);
        }
      } else {
        if (crits.length === 1 && idx === 0) {
          if (crits[0].dir === dirInicial) {
            crits[0].dir = dirOpuesta;
          } else {
            estadoTablaOrdenes.criteriosOrden = [];
          }
        } else {
          estadoTablaOrdenes.criteriosOrden = [{ col, dir: dirInicial }];
        }
      }
      diasColapsadosOrdenes.clear();
      renderOrdenes();
    });
  });

  // Buscador de texto en Órdenes
  const inpBusq = $('#ord-buscar-txt');
  if (inpBusq) {
    inpBusq.addEventListener('input', () => {
      estadoTablaOrdenes.busqueda = inpBusq.value;
      renderOrdenes();
    });
  }

  // Abrir / cerrar menús desplegables de filtro múltiple (Tipo, Estado, Responsable, Frente/Proveedor)
  $$('.ord-dd-wrap').forEach((wrap) => {
    const key = wrap.dataset.dd;
    const btn = $(`#ord-dd-btn-${key}`);
    const menu = $(`#ord-dd-menu-${key}`);
    if (!btn || !menu) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const estabaOculto = menu.hidden;
      $$('.ord-dd-menu').forEach((m) => { m.hidden = true; });
      menu.hidden = !estabaOculto;
      if (!menu.hidden) {
        const inp = menu.querySelector('.ord-dd-search');
        if (inp) inp.focus();
      }
    });
    menu.addEventListener('click', (e) => e.stopPropagation());
  });

  document.addEventListener('click', () => {
    $$('.ord-dd-menu').forEach((m) => { m.hidden = true; });
  });

  // Botón para activar/desactivar combinación de varios títulos de columna a la vez
  const btnMulti = $('#ord-btn-multisort');
  if (btnMulti) {
    btnMulti.addEventListener('click', () => {
      estadoTablaOrdenes.modoMultiSort = !estadoTablaOrdenes.modoMultiSort;
      actualizarIndicadoresCabeceraOrdenes();
      toast(
        estadoTablaOrdenes.modoMultiSort
          ? 'Modo Combinar Títulos ACTIVO: haz clic en varios títulos (ej. Responsable y luego Estado) para ordenar combinado'
          : 'Modo Combinar Títulos desactivado',
        'ok'
      );
    });
  }

  // Botón para volver al orden por defecto (Fecha y N° Orden) y limpiar filtros
  const btnReset = $('#ord-btn-reset');
  if (btnReset) {
    btnReset.addEventListener('click', () => {
      estadoTablaOrdenes.criteriosOrden = [];
      estadoTablaOrdenes.modoMultiSort = false;
      estadoTablaOrdenes.busqueda = '';
      if (inpBusq) inpBusq.value = '';
      Object.values(estadoTablaOrdenes.filtros).forEach((s) => s.clear());
      diasColapsadosOrdenes.clear();
      renderOrdenes();
      toast('Orden restablecido por defecto (Fecha y N° de Orden)', 'ok');
    });
  }

  // Checkbox de seleccionar todas las órdenes visibles
  const chkAll = $('#ord-chk-all');
  if (chkAll) {
    chkAll.addEventListener('change', () => {
      const filas = $$('#cuerpo-ordenes .ord-chk-row');
      filas.forEach((c) => {
        const id = c.dataset.ordId;
        if (chkAll.checked) estadoTablaOrdenes.seleccionadas.add(id);
        else estadoTablaOrdenes.seleccionadas.delete(id);
      });
      renderOrdenes();
    });
  }

  // Acciones en lote para las órdenes seleccionadas
  const btnClearSel = $('#ord-btn-clear-sel');
  if (btnClearSel) {
    btnClearSel.addEventListener('click', () => {
      estadoTablaOrdenes.seleccionadas.clear();
      renderOrdenes();
    });
  }

  const btnPrintSel = $('#ord-btn-print-sel');
  if (btnPrintSel) {
    btnPrintSel.addEventListener('click', () => {
      const ords = estado.ordenes.filter((o) => estadoTablaOrdenes.seleccionadas.has(o.id));
      if (ords.length === 0) return;
      const docsHtml = ords.map((o) => docOrden(o, o.usuario || nombreUsuario())).join('<div style="page-break-after:always;margin:24px 0;border-bottom:2px dashed #ccc"></div>');
      imprimir(docsHtml, `Ordenes_Seleccionadas_${ords.length}`);
    });
  }

  const btnDelSel = $('#ord-btn-del-sel');
  if (btnDelSel) {
    btnDelSel.addEventListener('click', async () => {
      if (!exigirPermisoEdicion()) return;
      const ords = estado.ordenes.filter((o) => estadoTablaOrdenes.seleccionadas.has(o.id));
      if (ords.length === 0) return;
      if (!confirm(`¿Estás seguro de eliminar las ${ords.length} órdenes seleccionadas? Se revertirá su efecto en el stock.`)) return;
      btnDelSel.disabled = true;
      btnDelSel.textContent = 'Eliminando...';
      try {
        for (const o of ords) {
          await eliminarOrden(o);
          estadoTablaOrdenes.seleccionadas.delete(o.id);
        }
        toast(`${ords.length} orden(es) eliminada(s)`, 'ok');
        renderOrdenes();
      } catch (err) {
        toast('Error al eliminar órdenes: ' + err.message, 'error');
      } finally {
        btnDelSel.disabled = false;
        btnDelSel.textContent = '🗑 Eliminar seleccionadas';
      }
    });
  }
}

// Abre un modal para devolver materiales o herramientas de una orden de salida.
function modalDevolverHerramientas(ordenId) {
  if (!exigirPermisoEdicion()) return;
  const orden = estado.ordenes.find((o) => o.id === ordenId);
  if (!orden) { toast('No se encontro la orden', 'error'); return; }
  const pendEntries = (orden.items || [])
    .map((it, origIdx) => ({ it, origIdx }))
    .filter(({ it }) => esItemPendienteDevolucion(it, orden));
  if (pendEntries.length === 0) { toast('Esta orden no tiene materiales ni herramientas pendientes por devolver', 'error'); return; }

  const checkboxes = pendEntries.map(({ it }, i) => {
    const m = estado.materiales.find((x) => x.id === it.materialId);
    const icono = (m && m.esHerramienta) ? '🔧' : '📦';
    return `<label style="display:flex;align-items:center;gap:8px;margin-bottom:8px;color:var(--texto-dim);font-size:13px">
      <input type="checkbox" checked data-devherr-idx="${i}" style="width:auto;flex:none" />
      <span>${icono} ${esc(it.materialNombre)}${m && m.serial ? ' <b>[' + esc(m.serial) + ']</b>' : ''} — <b>${fmtNum(it.cantidad)}</b> ${esc(it.unidad)}</span>
    </label>`;
  }).join('');

  iniciarVentanaTrabajo('🔧');
  abrirModal('Devolver al almacén — ' + (orden.numero || ''), `
    <p style="color:var(--texto-dim);margin-bottom:12px;line-height:1.5">Selecciona los materiales y/o herramientas que se devuelven al almacén. Se reintegrarán al stock / estado <b>disponible</b> y se registrará el movimiento de devolución.</p>
    <div id="devherr-lista" style="margin-bottom:14px">${checkboxes}</div>
    <div class="modal-acciones">
      <button class="btn-ghost" id="devherr-minimizar">▬ Minimizar</button>
      <button class="btn-ghost" id="devherr-cancelar">Cancelar</button>
      <button class="btn-primary" id="devherr-ok">Confirmar devolucion</button>
    </div>`);
  const vActual = ventanas.activa;

  if ($('#devherr-minimizar')) $('#devherr-minimizar').addEventListener('click', minimizarModal);
  $('#devherr-cancelar').addEventListener('click', () => cerrarVentana(vActual));
  $('#devherr-ok').addEventListener('click', async () => {
    const btn = $('#devherr-ok'); btn.disabled = true; btn.textContent = 'Procesando...';
    try {
      const checks = Array.from($('#devherr-lista').querySelectorAll('input[type="checkbox"]'));
      let count = 0;
      const devueltas = [];
      for (let i = 0; i < pendEntries.length; i++) {
        if (!checks[i] || !checks[i].checked) continue;
        const { it, origIdx } = pendEntries[i];
        const mat = estado.materiales.find((x) => x.id === it.materialId) ||
          estado.materiales.find((x) => normTxt(x.nombre) === normTxt(it.materialNombre));
        if (mat && mat.esHerramienta) {
          await actualizarHerramientaDespacho(mat.id, orden.responsable || '', orden.frente || '', 'devolucion');
        }
        if (mat && mat.id) {
          const cantDev = Number(it.cantidad) || 1;
          const uniDev = it.unidad || mat.unidad || 'unidad';
          const cantBaseDev = Number(it.cantidadUnidadBase) > 0
            ? Number(it.cantidadUnidadBase)
            : convertirAUnidadBase(mat, cantDev, uniDev);
          await registrarMovimiento({
            tipo: 'devolucion',
            materialId: mat.id,
            materialNombre: it.materialNombre || mat.nombre,
            cantidad: cantDev,
            unidad: uniDev,
            cantidadUnidadBase: cantBaseDev,
            unidadBase: mat.unidad,
            metrosPorRollo: soportaConversionRolloMetro(mat) ? obtenerMetrosPorRollo(mat) : null,
            frente: orden.frente || '',
            contrato: contratoDeFrente(orden.frente || ''),
            proveedor: '',
            responsable: orden.responsable || '',
            nota: 'Devolución de ' + (mat.esHerramienta ? 'herramienta' : 'material') + ' (orden ' + (orden.numero || '') + ')',
            usuario: nombreUsuario()
          });
        }
        if (orden.items && orden.items[origIdx]) {
          orden.items[origIdx].devuelto = true;
          orden.items[origIdx].fechaDevolucion = new Date().toISOString();
        }
        devueltas.push(it);
        count++;
      }
      if (count === 0) { toast('No seleccionaste ningún ítem para devolver', 'error'); btn.disabled = false; btn.textContent = 'Confirmar devolucion'; return; }
      // Actualizar el estado y los items de la orden segun si se devolvieron todos o quedan pendientes.
      const nuevoEstado = recalcularEstadoDevolucionOrden(orden);
      orden.estado = nuevoEstado;
      await actualizarEstadoOrden(orden.id, nuevoEstado, orden.items);
      cerrarVentana(vActual);
      toast(nuevoEstado === 'devolucion_completada' ? 'Todos los ítems devueltos — orden completada' : 'Devolución parcial — quedan ítems pendientes', 'ok');
      imprimirOrdenDevolucion(orden, devueltas);
    } catch (e) { toast('Error: ' + e.message, 'error'); btn.disabled = false; btn.textContent = 'Confirmar devolucion'; }
  });
}

// Genera e imprime el documento de devolucion de materiales / herramientas.
function imprimirOrdenDevolucion(orden, itemsDevueltos) {
  const contrato = contratoReal(orden);
  const filas = itemsDevueltos.map((it, i) => {
    const m = estado.materiales.find((x) => x.id === it.materialId);
    return `<tr><td>${i + 1}</td><td>${esc(it.materialNombre)}</td><td>${esc(m && m.serial ? m.serial : '-')}</td><td style="text-align:right">${fmtNum(it.cantidad)}</td><td>${esc(it.unidad || '')}</td></tr>`;
  }).join('');
  const html = `<div class="doc">
    ${cabeceraDoc()}
    <h2 class="doc-titulo">ORDEN DE DEVOLUCION AL ALMACEN</h2>
    <div class="doc-meta">
      <div><b>Orden original:</b> ${esc(orden.numero || '-')}</div>
      <div><b>Fecha de devolucion:</b> ${fmtFecha(new Date().toISOString())}</div>
      <div><b>Contrato:</b> ${esc(contrato || '-')}</div>
      <div><b>Frente de obra:</b> ${esc(orden.frente || '-')}</div>
      <div><b>Responsable:</b> ${esc(orden.responsable || '-')}</div>
      <div><b>Items devueltos:</b> ${itemsDevueltos.length}</div>
    </div>
    <table class="doc-tabla">
      <thead><tr><th>#</th><th>Material / Herramienta</th><th>Serial</th><th style="text-align:right">Cantidad</th><th>Unidad</th></tr></thead>
      <tbody>${filas}</tbody>
    </table>
    <div style="border:2px solid #2ecc71;border-radius:10px;padding:14px 18px;margin:18px 0;text-align:center;color:#27ae60;font-size:14px;font-weight:bold;line-height:1.5">
      ✅ MATERIALES / HERRAMIENTAS RECIBIDOS EN ALMACEN<br>
      <span style="font-size:12px;font-weight:normal;color:#333">Stock y estado actualizados a DISPONIBLE en el sistema</span>
    </div>
    ${firmasDoc(nombreUsuario(), orden.responsable)}
  </div>`;
  const waTexto = '✅ *Devolución de la orden (' + (orden.numero || '-') + ')*\n\n'
    + itemsDevueltos.map((it) => '• ' + it.materialNombre).join('\n')
    + '\n\n✅ Devuelto exitosamente';
  window._devolucionWhatsAppTexto = waTexto;
  imprimir(html, 'Devolucion_' + (orden.numero || 'almacen'));
}

// Abre "Nueva orden" precargada con los materiales de una orden existente,
// para volver a despacharla ajustando solo lo necesario.
function repetirOrden(orden) {
  if (!exigirPermisoEdicion()) return;
  if (!orden) return;
  const items = (orden.items || [])
    .filter((it) => estado.materiales.some((m) => m.id === it.materialId))
    .map((it) => ({ materialId: it.materialId, cantidad: it.cantidad, unidad: it.unidad || '', reqDevolucion: esItemReqDevolucion(it) }));
  const faltan = (orden.items || []).length - items.length;
  const precarga = {
    frente: orden.frente || '',
    proveedor: orden.proveedor || '',
    responsable: orden.responsable || '',
    nota: orden.nota || '',
    items: items.length ? items : [{ materialId: '', cantidad: '', unidad: '', reqDevolucion: false }]
  };
  modalOrden(orden.tipo, precarga);
  if (faltan > 0) toast(faltan + ' material(es) de la orden original ya no existen y no se cargaron', 'error');
}

function modalRecibir(orden) {
  if (!exigirPermisoEdicion()) return;
  iniciarVentanaTrabajo('📥');
  const items = orden.items || [];
  estado.itemsAdicion = [];
  abrirModal('Recibir pedido — ' + orden.numero, `
    <p style="color:var(--texto-dim);margin-bottom:12px;line-height:1.5">Ajusta la cantidad <b>recibida</b> de cada material (puede llegar menos o mas de lo pedido). Si llego algo que no estaba en el pedido, agregalo en <b>Adiciones</b>; alli tambien puedes crear un material nuevo.</p>

    <label class="rec-sub">Materiales pedidos</label>
    <div id="recibir-items">
      ${items.map((it, i) => `
        <div class="rec-row" data-i="${i}">
          <div class="rec-mat">${esc(it.materialNombre)} <span style="color:var(--texto-mute)">(pedido: ${fmtNum(it.cantidad)} ${esc(it.unidad)})</span></div>
          <input type="number" step="any" min="0" value="${it.cantidad}" data-recib="${i}" title="Cantidad recibida" />
        </div>`).join('')}
    </div>

    <label class="rec-sub" style="margin-top:16px">Adiciones (llego de mas o material nuevo)</label>
    <div class="orden-items" id="adic-items"></div>
    <button class="btn-ghost orden-add" id="adic-add">＋ Agregar adicion</button>

    <div class="modal-acciones">
      <button class="btn-ghost" id="rec-minimizar">▬ Minimizar</button>
      <button class="btn-ghost" id="rec-cancelar">Cancelar</button>
      <button class="btn-primary" id="rec-ok">Confirmar recepcion</button>
    </div>
    <datalist id="lista-categorias-rec">${categoriasExistentes().map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
    <datalist id="lista-clases-rec">${clasesExistentes().map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>`, '660px');
  const vActual = ventanas.activa;

  const opcionesAdic = (sel, filtro) =>
    '<option value="">— Elige del inventario —</option><option value="__nuevo__"' + (sel === '__nuevo__' ? ' selected' : '') + '>➕ Material nuevo...</option>' +
    opcionesMaterialAgrupadas(sel, filtro, true);

  const renderAdic = () => {
    const cont = $('#adic-items');
    cont.innerHTML = estado.itemsAdicion.map((it) => {
      const nuevo = it.materialId === '__nuevo__';
      return `
      <div class="adic-row" data-row="${it._id}">
        <div class="adic-linea">
          <div class="mat-picker">
            <input type="text" class="mat-filtro" placeholder="🔎 Filtrar inventario" data-campo="filtro" value="${esc(it._filtro || '')}"${nuevo ? ' style="display:none"' : ''} />
            <select data-campo="materialId">${opcionesAdic(it.materialId, it._filtro)}</select>
          </div>
          <input type="number" step="any" min="0" placeholder="Cantidad" data-campo="cantidad" value="${it.cantidad}" />
          <button class="btn-icon peligro" data-quitar="${it._id}" title="Quitar">✕</button>
        </div>
        <div class="adic-nuevo"${nuevo ? '' : ' hidden'}>
          <input type="text" data-campo="nuevoCodigo" placeholder="Código (opcional)" value="${esc(it.nuevoCodigo || '')}" />
          <input type="text" data-campo="nuevoNombre" placeholder="Nombre del material nuevo *" value="${esc(it.nuevoNombre || '')}" />
          <select data-campo="nuevoUnidad">${opcionesSelect(UNIDADES, it.nuevoUnidad || 'unidad')}</select>
          <input type="text" list="lista-categorias-rec" data-campo="nuevoCategoria" placeholder="Tipo (categoria)" value="${esc(it.nuevoCategoria || '')}" />
          <input type="text" list="lista-clases-rec" data-campo="nuevoClase" placeholder="Clase (opcional)" value="${esc(it.nuevoClase || '')}" />
        </div>
      </div>`;
    }).join('');
    cont.querySelectorAll('.adic-row').forEach((row) => {
      const id = Number(row.dataset.row);
      const item = estado.itemsAdicion.find((x) => x._id === id);
      const selEl = row.querySelector('select[data-campo="materialId"]');
      const filtroEl = row.querySelector('.mat-filtro');
      if (filtroEl) filtroEl.addEventListener('input', () => { item._filtro = filtroEl.value; selEl.innerHTML = opcionesAdic(item.materialId, item._filtro); });
      selEl.addEventListener('change', () => { item.materialId = selEl.value; renderAdic(); });
      row.querySelector('input[data-campo="cantidad"]').addEventListener('input', (e) => { item.cantidad = e.target.value; });
      const ncod = row.querySelector('[data-campo="nuevoCodigo"]'); if (ncod) ncod.addEventListener('input', (e) => { item.nuevoCodigo = e.target.value; });
      const nn = row.querySelector('[data-campo="nuevoNombre"]'); if (nn) nn.addEventListener('input', (e) => { item.nuevoNombre = e.target.value; });
      const nu = row.querySelector('[data-campo="nuevoUnidad"]'); if (nu) nu.addEventListener('change', (e) => { item.nuevoUnidad = e.target.value; });
      const nc = row.querySelector('[data-campo="nuevoCategoria"]'); if (nc) nc.addEventListener('input', (e) => { item.nuevoCategoria = e.target.value; });
      const ncl = row.querySelector('[data-campo="nuevoClase"]'); if (ncl) ncl.addEventListener('input', (e) => { item.nuevoClase = e.target.value; });
      row.querySelector('[data-quitar]').addEventListener('click', () => { estado.itemsAdicion = estado.itemsAdicion.filter((x) => x._id !== id); renderAdic(); });
    });
  };
  renderAdic();

  $('#adic-add').addEventListener('click', () => {
    estado.itemsAdicion.push({ _id: Date.now() + Math.random(), materialId: '', cantidad: '', _filtro: '', nuevoCodigo: '', nuevoNombre: '', nuevoUnidad: 'unidad', nuevoCategoria: '', nuevoClase: '' });
    renderAdic();
  });
  if ($('#rec-minimizar')) $('#rec-minimizar').addEventListener('click', minimizarModal);
  $('#rec-cancelar').addEventListener('click', () => cerrarVentana(vActual));
  $('#rec-ok').addEventListener('click', async () => {
    const lineas = items.map((it, i) => {
      const inp = $('#recibir-items [data-recib="' + i + '"]');
      const recibido = parseFloat(inp ? inp.value : 0) || 0;
      const m = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
      const uniPedido = it.unidad || (m ? m.unidad : 'unidad');
      const recibidoUnidadBase = m ? convertirAUnidadBase(m, recibido, uniPedido) : recibido;
      return {
        materialId: it.materialId,
        materialNombre: it.materialNombre,
        unidad: uniPedido,
        unidadBase: m ? m.unidad : uniPedido,
        metrosPorRollo: (m && soportaConversionRolloMetro(m)) ? obtenerMetrosPorRollo(m) : null,
        pedido: Number(it.cantidad) || 0,
        recibido,
        recibidoUnidadBase
      };
    });
    const adiciones = [];
    for (const it of estado.itemsAdicion) {
      const cantidad = parseFloat(it.cantidad) || 0;
      if (cantidad <= 0) continue;
      if (it.materialId === '__nuevo__') {
        const nombre = (it.nuevoNombre || '').trim();
        if (!nombre) { toast('Ponle nombre al material nuevo de las adiciones', 'error'); return; }
        adiciones.push({ nuevo: true, codigo: (it.nuevoCodigo || '').trim(), materialNombre: nombre, unidad: it.nuevoUnidad || 'unidad', cantidad, categoria: (it.nuevoCategoria || '').trim() || 'Sin clasificar', clase: (it.nuevoClase || '').trim() });
      } else if (it.materialId) {
        const m = estado.materiales.find((x) => x.id === it.materialId);
        const uniAdic = it.unidad || (m ? m.unidad : 'unidad');
        const cantBase = m ? convertirAUnidadBase(m, cantidad, uniAdic) : cantidad;
        adiciones.push({
          nuevo: false,
          materialId: it.materialId,
          materialNombre: m ? m.nombre : '',
          unidad: uniAdic,
          unidadBase: m ? m.unidad : uniAdic,
          metrosPorRollo: (m && soportaConversionRolloMetro(m)) ? obtenerMetrosPorRollo(m) : null,
          cantidad,
          cantidadUnidadBase: cantBase
        });
      }
    }
    const total = lineas.reduce((s, l) => s + l.recibido, 0) + adiciones.reduce((s, a) => s + a.cantidad, 0);
    if (total <= 0) { toast('Ingresa al menos una cantidad recibida', 'error'); return; }
    const btn = $('#rec-ok'); btn.disabled = true; btn.textContent = 'Guardando...';
    try {
      await recibirOrden(orden, { lineas, adiciones }, nombreUsuario());
      toast('Recepcion registrada y stock actualizado', 'ok');
      cerrarVentana(vActual);
    } catch (e) { toast('Error: ' + e.message, 'error'); btn.disabled = false; btn.textContent = 'Confirmar recepcion'; }
  });
}

/* ---- Borrador de orden (autoguardado en el equipo) + opciones agrupadas ---- */
function normTxt(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
function claveBorradorOrden(tipo) { return 'fviecom_borrador_orden_' + tipo; }
function guardarBorradorEnClave(clave, itemsRef) {
  if (!clave) return;
  try {
    const respRows = Array.from(document.querySelectorAll('#o-responsables-list .resp-row'));
    const responsables = respRows.map((row) => ({
      nombre: (row.querySelector('.resp-nombre') || {}).value || '',
      whatsapp: (row.querySelector('.resp-whatsapp') || {}).value || ''
    })).filter((r) => r.nombre || r.whatsapp);
    const d = {
      frente: (($('#o-frente') || {}).value) || '',
      proveedor: (($('#o-proveedor') || {}).value) || '',
      responsable: responsables.length > 0 ? responsables[0].nombre : '',
      responsables: responsables,
      nota: (($('#o-nota') || {}).value) || '',
      items: (itemsRef || estado.itemsOrden || []).map((it) => ({ materialId: it.materialId || '', cantidad: it.cantidad || '', unidad: it.unidad || '', reqDevolucion: !!it.reqDevolucion })),
      ts: Date.now()
    };
    const hayAlgo = d.frente || d.proveedor || d.responsable || d.nota ||
      d.items.some((it) => it.materialId || (it.cantidad !== '' && it.cantidad != null));
    if (hayAlgo) localStorage.setItem(clave, JSON.stringify(d));
    else localStorage.removeItem(clave);
  } catch (e) { /* localStorage no disponible: se ignora */ }
}
function guardarBorradorOrden(tipo) { guardarBorradorEnClave(claveBorradorOrden(tipo)); }
function leerBorradorOrden(tipo) {
  try { return JSON.parse(localStorage.getItem(claveBorradorOrden(tipo)) || 'null'); }
  catch (e) { return null; }
}
function limpiarBorradorOrden(tipo) {
  try { localStorage.removeItem(claveBorradorOrden(tipo)); } catch (e) { /* ignore */ }
}
function limpiarBorradorClave(clave) {
  if (!clave) return;
  try { localStorage.removeItem(clave); } catch (e) { /* ignore */ }
}
// Busqueda inteligente flexible por palabras independientes (sin importar orden, tildes, #, ni jerga intermedia).
function coincideBusquedaFlexible(m, consulta) {
  if (!consulta || !String(consulta).trim()) return true;
  if (!m) return false;
  const qRaw = normTxt(consulta);
  const textoBase = [m.nombre, m.codigo, m.categoria, m.clase, m.ubicacion, m.serial].join(' ');
  const textoRaw = normTxt(textoBase);
  if (!/\d/.test(qRaw) && textoRaw.includes(qRaw)) return true;

  const textoJerga = normalizarJergaElectrica(textoBase);
  const combinado = `${textoRaw} ${textoRaw.replace(/#/g, ' ')} ${textoJerga} ${textoJerga.replace(/#/g, ' ')}`;

  const qPrep = qRaw
    .replace(/\b(\d{1,2})\s+por\s+(\d{1,2})\b/g, '$1x$2')
    .replace(/\b(?:tres|3)\s+cuartos\b/g, '3/4')
    .replace(/\b(?:un|1)\s+cuarto\b/g, '1/4')
    .replace(/\b(?:tres|3)\s+octavos\b/g, '3/8')
    .replace(/\b(?:cinco|5)\s+octavos\b/g, '5/8')
    .replace(/\bmedia\s+pulgada\b/g, '1/2')
    .replace(/\bde\s+media\b/g, '1/2')
    .replace(/[#",;()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const stopWords = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'para', 'con']);
  const tokens = qPrep.split(' ').filter((tk) => tk && !stopWords.has(tk));
  if (tokens.length === 0) return true;

  return tokens.every((tk) => {
    if (tk === 'media' && combinado.includes('1/2')) return true;
    if (/^\d{1,2}$/.test(tk)) {
      const reNum = new RegExp(`(?:^|[\\s#/x\\-])${tk}(?:$|[\\s"x/a-z\\-])`, 'i');
      return reNum.test(combinado);
    }
    if (combinado.includes(tk)) return true;
    if (tk.endsWith('ces') && tk.length >= 4 && combinado.includes(tk.slice(0, -3) + 'z')) return true;
    if (tk.endsWith('z') && tk.length >= 3 && combinado.includes(tk.slice(0, -1) + 'ces')) return true;
    const tkJerga = normalizarJergaElectrica(tk);
    if (tkJerga && tkJerga.length >= 2 && tkJerga !== tk && combinado.includes(tkJerga)) return true;
    if (tk.length >= 4) {
      const raiz = tk.replace(/(?:es|s)$/, '');
      if (raiz.length >= 3 && combinado.includes(raiz)) return true;
    }
    return false;
  });
}

// Fusiona un lote de nuevos items dentro de una lista (orden o kit).
// Si un material ya existe con la misma unidad, suma su cantidad en lugar de duplicar el renglon.
function fusionarItemsEnLista(listaActual, nuevosItems, catalogoOverride = null) {
  const catalogo = catalogoOverride || estado.materiales || [];
  const lista = (Array.isArray(listaActual) ? listaActual : [])
    .filter((it) => it && (it.materialId || (it.cantidad !== '' && it.cantidad != null)))
    .map((it) => ({ ...it }));
  let agregados = 0;
  let sumados = 0;

  for (const nv of (Array.isArray(nuevosItems) ? nuevosItems : [])) {
    if (!nv || !nv.materialId) continue;
    const cantNum = Number(nv.cantidad);
    if (!(cantNum > 0)) continue;
    const mat = catalogo.find((x) => x.id === nv.materialId) || null;
    const esDual = !!(mat && soportaConversionRolloMetro(mat));
    const uniFinal = (esDual && (nv.unidad === 'metro' || nv.unidad === 'rollo'))
      ? nv.unidad
      : ((mat && mat.unidad) || nv.unidad || 'unidad');
    const reqDev = nv.reqDevolucion !== undefined ? !!nv.reqDevolucion : !!(mat && mat.esHerramienta);

    const existente = lista.find((ex) => {
      if (ex.materialId !== nv.materialId) return false;
      const exUni = ex.unidad || (mat && mat.unidad) || 'unidad';
      return exUni === uniFinal;
    });

    if (existente) {
      existente.cantidad = roundPrec((Number(existente.cantidad) || 0) + cantNum, 4);
      existente.unidad = uniFinal;
      if (reqDev) existente.reqDevolucion = true;
      existente._editandoMat = false;
      sumados++;
    } else {
      lista.push({
        _id: Date.now() + Math.random(),
        materialId: nv.materialId,
        cantidad: roundPrec(cantNum, 4),
        unidad: uniFinal,
        reqDevolucion: reqDev,
        _filtro: '',
        _editandoMat: false
      });
      agregados++;
    }
  }

  return { lista, agregados, sumados };
}

// Interpreta una lista de texto libre pegada desde WhatsApp o notas (1 o varios renglones).
// Usa exclusivamente el emparejador local en memoria (instantaneo, sin llamadas externas).
function interpretarListaTextoRapida(textoLibre) {
  const raw = String(textoLibre || '').trim();
  if (!raw) return { items: [], noReconocidos: [] };

  const numPalabras = {
    un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
    seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
    quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100
  };
  const patPalabras = Object.keys(numPalabras).join('|');
  const patUnidadPura = '(?:metros?|mts?|ml|m|unidades?|unds?|und|rollos?|rll|piezas?|pzas?)';
  const patContenedorDe = '(?:tarros?|galon(?:es)?|bolsas?|paquetes?|bultos?|tramos?|juegos?|pares?)';
  const patUnidad = '(?:metros?|mts?|ml|m|unidades?|unds?|und|rollos?|rll|cajas?|tramos?|juegos?|pares?|tarros?|galon(?:es)?|bolsas?|paquetes?|bultos?|piezas?|pzas?)';
  const reConteoPalabras = new RegExp(`\\b(?:\\d+|${patPalabras})\\b`, 'gi');
  const reYCantidad = new RegExp(`\\s+y\\s+(?:\\d+|${patPalabras})\\b`, 'i');

  const lineasRaw = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const itemsCrudos = [];

  for (const lineaOrig of lineasRaw) {
    let limpia = lineaOrig
      .replace(/^[\s•*⚡▪▸\-–—]+/, '')
      .replace(/^\d+[.)]\s+(?=\d+\s|[a-zA-ZáéíóúÁÉÍÓÚñÑ])/, '')
      .replace(/^(?:agrega(?:r|me)?|a[ñn]ad(?:e|ir)|pon(?:er|me)?|met(?:e|er)|dame|necesito|lleva(?:r)?)\s+(?:a\s+(?:esta|la)\s+orden(?:\s+de\s+\w+)?\s*)?(?:los\s+siguientes\s+materiales|estos\s+materiales|los\s+materiales|materiales)?\s*[:,-]?\s*/i, '')
      .trim();
    if (!limpia || limpia.length < 2) continue;

    // Si una sola linea contiene comas, "y <cantidad>" o varios bloques dictados, desglosarla
    const segmentos = (
      limpia.includes(',')
      || reYCantidad.test(limpia)
      || (limpia.split(/\s+/).length >= 5 && (limpia.match(reConteoPalabras) || []).length >= 2)
    )
      ? desglosarTextoEnItemsLocal(limpia)
      : [limpia];

    for (const segOrig of segmentos) {
      let seg = String(segOrig || '').trim()
        .replace(/^(?:y|e|m[aá]s|tambi[eé]n|adem[aá]s)\s+/i, '')
        .replace(/^(?:agrega(?:r|me)?|a[ñn]ad(?:e|ir)|pon(?:er|me)?|met(?:e|er)|dame|necesito|lleva(?:r)?)\s+/i, '')
        .replace(/\b(\d{1,2})\s+por\s+(\d{1,2})\b/gi, '$1x$2')
        .replace(/\b(?:tres|3)\s+cuartos\b/gi, '3/4')
        .replace(/\b(?:un|1)\s+cuarto\b/gi, '1/4')
        .replace(/\b(?:tres|3)\s+octavos\b/gi, '3/8')
        .replace(/\b(?:cinco|5)\s+octavos\b/gi, '5/8')
        .replace(/\bde\s+media\b/gi, 'de 1/2')
        .replace(/\bmedia\s+pulgada\b/gi, '1/2 pulgada')
        .replace(/\s+(?:y|e|con|m[aá]s)$/i, '')
        .replace(/[.]+$/, '')
        .trim();
      if (!seg || seg.length < 2) continue;

      let cant = 1;
      let resto = seg;
      let unidadSeg = 'unidad';
      if (/\brollos?\b|\brll\b/i.test(seg)) unidadSeg = 'rollo';
      else if (/\b(?:metros?|mts?|ml)\b/i.test(seg) || /\b\d+(?:[.,]\d+)?\s*m\b/i.test(seg)) unidadSeg = 'metro';

      const reInicioNum = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s+(?:${patUnidadPura}\\s+|${patContenedorDe}\\s+de\\s+)?(?:de\\s+)?(.+)$`, 'i');
      const reInicioPal = new RegExp(`^(${patPalabras})\\s+(?:${patUnidadPura}\\s+|${patContenedorDe}\\s+de\\s+)?(?:de\\s+)?(.+)$`, 'i');
      const reFinal = new RegExp(`^(.+?[^\\s:\\-–—xX*])(?:\\s*[:\\-–—xX*]\\s*|\\s+)(\\d+(?:[.,]\\d+)?)\\s*(?:${patUnidad})?$`, 'i');

      const mIniNum = seg.match(reInicioNum);
      const mIniPal = !mIniNum ? seg.match(reInicioPal) : null;
      const mFin = (!mIniNum && !mIniPal) ? seg.match(reFinal) : null;

      if (mIniNum && !/^(?:pulgadas?|pelda[ñn]os?|awg|v|voltios?|mm|cm|cuartos?|octavos?|circuitos?|amperios?|amp|polos?|watts?|salidas?|huecos?)\b/i.test(mIniNum[2].trim())) {
        cant = Number(mIniNum[1].replace(',', '.')) || 1;
        resto = mIniNum[2].trim();
      } else if (mIniPal && !/^(?:pulgadas?|pelda[ñn]os?|cuarto|octavo|amperios?|circuitos?|polos?|watts?|salidas?|huecos?)\b/i.test(mIniPal[2].trim())) {
        cant = numPalabras[mIniPal[1].toLowerCase()] || 1;
        resto = mIniPal[2].trim();
      } else if (mFin && mFin[1].trim().length >= 3 && !/(?:\b(?:cable|calibre|cal|caja|tubo|de|x|cto|circuito|tablero)|#)$/i.test(mFin[1].trim())) {
        cant = Number(mFin[2].replace(',', '.')) || 1;
        resto = mFin[1].trim();
      }

      resto = resto.replace(/\bl[ií]nea\s+(amarilla|roja|verde|blanca|azul|negra)\b/gi, (_, col) => {
        const mapaCol = { amarilla: 'Amarillo', roja: 'Rojo', verde: 'Verde', blanca: 'Blanco', azul: 'Azul', negra: 'Negro' };
        return 'Cable ' + (mapaCol[col.toLowerCase()] || col);
      });

      itemsCrudos.push({
        nombre: resto,
        textoOriginal: seg,
        cantidad: cant,
        unidad: unidadSeg
      });
    }
  }

  const desglosados = desglosarCircuitosIA(itemsCrudos);
  const items = [];
  const noReconocidos = [];

  for (const it of desglosados) {
    let match = buscarMaterialInteligente(it.nombre, it.nombre);
    if ((!match || !match.material) && /^cajas?\s+de\s+(.+)$/i.test(it.nombre)) {
      const sinCajaDe = it.nombre.replace(/^cajas?\s+de\s+/i, '').trim();
      match = buscarMaterialInteligente(sinCajaDe, sinCajaDe);
    }
    if (match && match.material) {
      items.push({
        materialId: match.material.id,
        cantidad: Number(it.cantidad) > 0 ? Number(it.cantidad) : 1,
        unidad: resolverUnidadSolicitadaIA(it, match.material),
        reqDevolucion: !!match.material.esHerramienta,
        textoOriginal: it.textoOriginal || it.nombre
      });
    } else {
      noReconocidos.push(it.textoOriginal || it.nombre);
    }
  }

  return { items, noReconocidos };
}

// Opciones del <select> de material, agrupadas por categoria (optgroup) y
// filtradas por busqueda flexible. El material ya seleccionado se conserva
// visible aunque no coincida con el filtro.
function opcionesMaterialAgrupadas(sel, filtro, sinPlaceholder) {
  const q = String(filtro || '').trim();
  const grupos = {};
  for (const m of estado.materiales) {
    if (q && m.id !== sel && !coincideBusquedaFlexible(m, q)) continue;
    const c = m.categoria || 'Sin clasificar';
    (grupos[c] = grupos[c] || []).push(m);
  }
  const cats = Object.keys(grupos).sort((a, b) => a.localeCompare(b));
  let html = sinPlaceholder ? '' : '<option value="">— Elige material —</option>';
  for (const c of cats) {
    html += `<optgroup label="${esc(c)}">`;
    grupos[c].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
    for (const m of grupos[c]) {
      html += `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.nombre)} (${esc(formatearStockCompacto(m))})</option>`;
    }
    html += `</optgroup>`;
  }
  if (cats.length === 0) html += '<option value="" disabled>(sin coincidencias)</option>';
  return html;
}

// Panel reutilizable de seleccion multiple rapida + pegado de listas de texto (Ordenes y Kits).
function montarPanelDespachoRapido(hostEl, cfg) {
  if (!hostEl) return { refrescarBadgesEnLista: () => {}, enfocarBuscador: () => {}, buscar: () => ({ total: 0, termino: '' }), volcarSeleccionados: () => 0 };
  const etiquetaDest = cfg.etiquetaDestino || 'la orden';
  const obtenerItems = cfg.obtenerItemsActuales || (() => []);
  const alAgregar = cfg.alAgregarItems || (() => {});
  const canasta = new Map(); // materialId -> { cantidad, unidad }
  let tabActiva = 'catalogo';
  let plegado = false;
  let catSel = '';
  let soloDisp = false;
  let busqueda = '';
  let avisosPaste = [];

  const categorias = categoriasExistentes();

  hostEl.innerHTML = `
    <div class="despacho-rapido-panel">
      <div class="oq-head">
        <div class="oq-tabs">
          <button type="button" class="oq-tab-btn activa" data-oq-tab="catalogo">⚡ Catálogo Multi-Selección</button>
          <button type="button" class="oq-tab-btn" data-oq-tab="pegar">📋 Pegar lista de texto (WhatsApp)</button>
        </div>
        <button type="button" class="btn-ghost" data-oq-plegar style="font-size:11px;padding:4px 9px">▴ Ocultar buscador</button>
      </div>
      <div data-oq-cuerpo>
        <div data-oq-pane="catalogo">
          <div class="oq-filtros-bar">
            <input type="search" data-oq-buscar placeholder="🔎 Buscar varios materiales (ej: cable 12, pvc 1/2, caja 4x4, cinta)..." autocomplete="off" />
            <label class="chk" style="white-space:nowrap;font-size:11.5px;cursor:pointer">
              <input type="checkbox" data-oq-solodisp /> Solo con stock
            </label>
          </div>
          <div class="oq-cat-chips" data-oq-chips>
            <button type="button" class="oq-chip activo" data-oq-cat="">Todas (${estado.materiales.length})</button>
            ${categorias.filter((c) => estado.materiales.some((m) => (m.categoria || 'Sin clasificar') === c)).map((c) => {
              const cnt = estado.materiales.filter((m) => (m.categoria || 'Sin clasificar') === c).length;
              return `<button type="button" class="oq-chip" data-oq-cat="${esc(c)}">${esc(c)} (${cnt})</button>`;
            }).join('')}
          </div>
          <div class="oq-resultados" data-oq-resultados></div>
          <div class="oq-footer-canasta" data-oq-footer>
            <div class="oq-canasta-chips" data-oq-canasta-chips></div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
              <button type="button" class="btn-ghost" data-oq-limpiar-canasta hidden style="font-size:11px;padding:5px 9px;color:#fda4af;border-color:rgba(244,63,94,0.35)">Limpiar</button>
              <button type="button" class="btn-primary" data-oq-volcar disabled style="font-size:12px;padding:6px 13px">➕ Marca materiales arriba</button>
            </div>
          </div>
        </div>
        <div data-oq-pane="pegar" hidden>
          <p style="font-size:11.5px;color:var(--texto-dim);margin:0 0 6px;line-height:1.45">
            Pega o escribe un material por línea (tal como te llega por WhatsApp). Se empareja al instante sin esperar IA externa:
          </p>
          <textarea class="oq-paste-area" data-oq-paste placeholder="Ejemplo:&#10;8 cajas pvc 4x4&#10;10 entradas 1/2 pvc&#10;25 metros cable 12 amarillo&#10;25 metros cable 12 verde&#10;2 cintas aislantes negras"></textarea>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px">
            <span style="font-size:11px;color:var(--texto-mute)">💡 Acepta cantidad al inicio o al final (ej: "cable 12 rojo x 30 m").</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${cfg.abrirEscanerIA ? `<button type="button" class="btn-ghost btn-ia-scan" data-oq-ir-ia style="font-size:11.5px;padding:6px 10px">📷 Tengo una foto</button>` : ''}
              <button type="button" class="btn-primary" data-oq-interpretar style="font-size:12px;padding:6px 13px">⚡ Interpretar y cargar materiales</button>
            </div>
          </div>
          <div data-oq-paste-aviso hidden class="oq-paste-aviso"></div>
        </div>
      </div>
    </div>`;

  const q = (s) => hostEl.querySelector(s);
  const resEl = q('[data-oq-resultados]');
  const inpBuscar = q('[data-oq-buscar]');
  const chkSoloDisp = q('[data-oq-solodisp]');
  const footerChipsEl = q('[data-oq-canasta-chips]');
  const btnVolcar = q('[data-oq-volcar]');
  const btnLimpiarCanasta = q('[data-oq-limpiar-canasta]');
  const cuerpoEl = q('[data-oq-cuerpo]');
  const btnPlegar = q('[data-oq-plegar]');
  const pasteArea = q('[data-oq-paste]');
  const pasteAviso = q('[data-oq-paste-aviso]');

  const mapaEnLista = () => {
    const map = new Map();
    for (const it of (obtenerItems() || [])) {
      if (!it || !it.materialId || !(Number(it.cantidad) > 0)) continue;
      const m = estado.materiales.find((x) => x.id === it.materialId);
      const u = it.unidad || (m ? m.unidad : 'unidad');
      const prev = map.get(it.materialId) || [];
      prev.push(`${fmtNum(it.cantidad)} ${u}`);
      map.set(it.materialId, prev);
    }
    return map;
  };

  const actualizarFooterCanasta = () => {
    const n = canasta.size;
    if (n === 0) {
      footerChipsEl.innerHTML = `<span style="font-size:11px;color:var(--texto-mute)">💡 Marca varios materiales o digita sus cantidades; puedes cambiar de búsqueda sin perderlos.</span>`;
      btnVolcar.disabled = true;
      btnVolcar.textContent = '➕ Marca materiales arriba';
      btnLimpiarCanasta.hidden = true;
    } else {
      footerChipsEl.innerHTML = Array.from(canasta.entries()).map(([matId, info]) => {
        const m = estado.materiales.find((x) => x.id === matId);
        const nomCorto = m ? m.nombre : 'Material';
        return `<span class="oq-canasta-chip" title="${esc(nomCorto)}">
          <span><b>${fmtNum(info.cantidad)}</b> ${esc(info.unidad === 'metro' ? 'm' : (info.unidad === 'rollo' ? 'rll' : ''))} ${esc(nomCorto)}</span>
          <button type="button" data-oq-quitar-chip="${esc(matId)}" title="Quitar de la selección">✕</button>
        </span>`;
      }).join('');
      btnVolcar.disabled = false;
      btnVolcar.textContent = `➕ Agregar ${n} material${n === 1 ? '' : 'es'} a ${etiquetaDest}`;
      btnLimpiarCanasta.hidden = false;
      footerChipsEl.querySelectorAll('[data-oq-quitar-chip]').forEach((b) => {
        b.addEventListener('click', () => {
          const mid = b.dataset.oqQuitarChip;
          canasta.delete(mid);
          sincronizarFilaEstado(mid);
          actualizarFooterCanasta();
        });
      });
    }
  };

  const sincronizarFilaEstado = (matId) => {
    const row = resEl.querySelector(`.oq-row[data-oq-mid="${CSS.escape ? CSS.escape(matId) : matId}"]`);
    if (!row) return;
    const entry = canasta.get(matId);
    row.classList.toggle('seleccionado', !!entry);
    const chk = row.querySelector('.oq-chk');
    if (chk) chk.checked = !!entry;
    const inp = row.querySelector('.oq-cant');
    if (inp && document.activeElement !== inp) {
      inp.value = entry ? entry.cantidad : '';
    }
    const selU = row.querySelector('.oq-uni');
    if (selU && entry && entry.unidad) selU.value = entry.unidad;
  };

  const volcarCanasta = () => {
    if (canasta.size === 0) return;
    const lote = Array.from(canasta.entries()).map(([materialId, info]) => {
      const m = estado.materiales.find((x) => x.id === materialId);
      return {
        materialId,
        cantidad: Number(info.cantidad) || 1,
        unidad: info.unidad || (m ? m.unidad : 'unidad'),
        reqDevolucion: !!(m && m.esHerramienta)
      };
    });
    canasta.clear();
    alAgregar(lote);
    actualizarFooterCanasta();
    renderResultados();
    if (inpBuscar) {
      inpBuscar.focus();
      inpBuscar.select();
    }
  };

  const refrescarBadgesEnLista = () => {
    const enLista = mapaEnLista();
    resEl.querySelectorAll('.oq-row').forEach((row) => {
      const mid = row.dataset.oqMid;
      const badgeWrap = row.querySelector('[data-oq-badge-wrap]');
      if (!badgeWrap) return;
      const arr = enLista.get(mid);
      badgeWrap.innerHTML = arr && arr.length
        ? `<span class="oq-badge-enlista">✓ En lista (${esc(arr.join(' + '))})</span>`
        : '';
    });
  };

  const renderResultados = () => {
    const enLista = mapaEnLista();
    const filtrados = estado.materiales.filter((m) => {
      if (catSel && (m.categoria || 'Sin clasificar') !== catSel) return false;
      if (soloDisp && (Number(m.cantidad) || 0) <= 0) return false;
      if (busqueda && !coincideBusquedaFlexible(m, busqueda)) return false;
      return true;
    }).sort((a, b) => {
      const sa = canasta.has(a.id) ? 0 : 1;
      const sb = canasta.has(b.id) ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
    });

    const LIMITE_VISIBLE = 60;
    const visibles = filtrados.slice(0, LIMITE_VISIBLE);

    if (visibles.length === 0) {
      resEl.innerHTML = `<div style="padding:14px;text-align:center;color:var(--texto-mute);font-size:12px">Sin materiales que coincidan con "${esc(busqueda)}".</div>`;
      return;
    }

    resEl.innerHTML = visibles.map((m) => {
      const entry = canasta.get(m.id);
      const esDual = soportaConversionRolloMetro(m);
      const mpr = esDual ? obtenerMetrosPorRollo(m) : 0;
      const uniActual = entry ? entry.unidad : (m.unidad || 'unidad');
      const arrLista = enLista.get(m.id);
      const stockBajo = (Number(m.cantidad) || 0) <= 0;
      return `
        <div class="oq-row ${entry ? 'seleccionado' : ''}" data-oq-mid="${esc(m.id)}">
          <input type="checkbox" class="oq-chk" ${entry ? 'checked' : ''} title="Marcar para agregar" />
          <div class="oq-row-info" data-oq-toggle-row>
            <div class="oq-row-nom">${esc(m.nombre || '')}</div>
            <div class="oq-row-meta">
              ${m.codigo ? `<span>#${esc(m.codigo)}</span>` : ''}
              <span style="color:${stockBajo ? '#fda4af' : '#7dd3fc'};font-weight:600">Disp: ${esc(formatearStockCompacto(m))}</span>
              <span>${esc(m.categoria || 'Sin clasificar')}</span>
              <span data-oq-badge-wrap>${arrLista && arrLista.length ? `<span class="oq-badge-enlista">✓ En lista (${esc(arrLista.join(' + '))})</span>` : ''}</span>
            </div>
          </div>
          <div class="oq-row-ctrl">
            ${esDual ? `
              <select class="oq-uni" title="Unidad de despacho">
                <option value="rollo" ${uniActual === 'rollo' ? 'selected' : ''}>📦 rollo (${fmtNum(mpr)}m)</option>
                <option value="metro" ${uniActual === 'metro' ? 'selected' : ''}>📏 metro</option>
              </select>` : ''}
            <div class="cant-stepper">
              <button type="button" data-oq-dec title="Restar 1">−</button>
              <input type="number" class="oq-cant" step="any" min="0" placeholder="Cant." value="${entry ? entry.cantidad : ''}" />
              <button type="button" data-oq-inc title="Sumar 1">＋</button>
            </div>
            <button type="button" class="oq-btn-uno" data-oq-add-uno title="Agregar este material de una vez a ${esc(etiquetaDest)}">＋</button>
          </div>
        </div>`;
    }).join('') + (filtrados.length > LIMITE_VISIBLE
      ? `<div style="text-align:center;font-size:11px;color:var(--texto-mute);padding:4px">Mostrando ${LIMITE_VISIBLE} de ${filtrados.length} materiales. Escribe una palabra o elige una categoría para filtrar más.</div>`
      : '');

    const rows = Array.from(resEl.querySelectorAll('.oq-row'));
    rows.forEach((row, idx) => {
      const mid = row.dataset.oqMid;
      const mat = estado.materiales.find((x) => x.id === mid);
      const chk = row.querySelector('.oq-chk');
      const inp = row.querySelector('.oq-cant');
      const selU = row.querySelector('.oq-uni');
      const btnDec = row.querySelector('[data-oq-dec]');
      const btnInc = row.querySelector('[data-oq-inc]');
      const btnUno = row.querySelector('[data-oq-add-uno]');
      const infoDiv = row.querySelector('[data-oq-toggle-row]');

      const leerUnidad = () => (selU ? selU.value : ((mat && mat.unidad) || 'unidad'));

      const setEnCanasta = (cantVal) => {
        const n = Number(cantVal);
        if (n > 0) {
          canasta.set(mid, { cantidad: roundPrec(n, 4), unidad: leerUnidad() });
          row.classList.add('seleccionado');
          chk.checked = true;
        } else {
          canasta.delete(mid);
          row.classList.remove('seleccionado');
          chk.checked = false;
        }
        actualizarFooterCanasta();
      };

      chk.addEventListener('change', () => {
        if (chk.checked) {
          const v = Number(inp.value) > 0 ? Number(inp.value) : 1;
          inp.value = v;
          setEnCanasta(v);
          inp.focus();
          inp.select();
        } else {
          inp.value = '';
          setEnCanasta(0);
        }
      });

      infoDiv.addEventListener('click', () => {
        chk.checked = !chk.checked;
        chk.dispatchEvent(new Event('change'));
      });

      inp.addEventListener('input', () => {
        setEnCanasta(inp.value);
      });

      inp.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const sigIdx = e.key === 'ArrowDown' ? idx + 1 : idx - 1;
          if (rows[sigIdx]) {
            const sigInp = rows[sigIdx].querySelector('.oq-cant');
            if (sigInp) { sigInp.focus(); sigInp.select(); }
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (canasta.size === 0) {
            const v = Number(inp.value) > 0 ? Number(inp.value) : 1;
            setEnCanasta(v);
          }
          volcarCanasta();
        }
      });

      if (selU) {
        selU.addEventListener('change', () => {
          if (canasta.has(mid)) {
            canasta.get(mid).unidad = selU.value;
            actualizarFooterCanasta();
          }
        });
      }

      btnDec.addEventListener('click', () => {
        const cur = Number(inp.value) || 0;
        const nuevo = Math.max(0, roundPrec(cur - 1, 4));
        inp.value = nuevo > 0 ? nuevo : '';
        setEnCanasta(nuevo);
      });

      btnInc.addEventListener('click', () => {
        const cur = Number(inp.value) || 0;
        const nuevo = roundPrec(cur + 1, 4);
        inp.value = nuevo;
        setEnCanasta(nuevo);
      });

      btnUno.addEventListener('click', () => {
        const v = Number(inp.value) > 0 ? Number(inp.value) : 1;
        const uni = leerUnidad();
        canasta.delete(mid);
        inp.value = '';
        row.classList.remove('seleccionado');
        chk.checked = false;
        alAgregar([{
          materialId: mid,
          cantidad: roundPrec(v, 4),
          unidad: uni,
          reqDevolucion: !!(mat && mat.esHerramienta)
        }]);
        actualizarFooterCanasta();
        refrescarBadgesEnLista();
      });
    });
  };

  // Tabs
  hostEl.querySelectorAll('[data-oq-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      tabActiva = b.dataset.oqTab;
      hostEl.querySelectorAll('[data-oq-tab]').forEach((x) => x.classList.toggle('activa', x === b));
      hostEl.querySelectorAll('[data-oq-pane]').forEach((p) => { p.hidden = p.dataset.oqPane !== tabActiva; });
      if (plegado) {
        plegado = false;
        cuerpoEl.hidden = false;
        btnPlegar.textContent = '▴ Ocultar buscador';
      }
      if (tabActiva === 'catalogo' && inpBuscar) inpBuscar.focus();
      if (tabActiva === 'pegar' && pasteArea) pasteArea.focus();
    });
  });

  // Plegar / desplegar
  btnPlegar.addEventListener('click', () => {
    plegado = !plegado;
    cuerpoEl.hidden = plegado;
    btnPlegar.textContent = plegado ? '▾ Mostrar buscador rápido' : '▴ Ocultar buscador';
  });

  // Buscar + Enter / Ctrl+Enter
  inpBuscar.addEventListener('input', () => {
    busqueda = inpBuscar.value;
    renderResultados();
  });
  inpBuscar.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      volcarCanasta();
    } else if (e.key === 'ArrowDown') {
      const primera = resEl.querySelector('.oq-cant');
      if (primera) { e.preventDefault(); primera.focus(); primera.select(); }
    }
  });
  hostEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      if (tabActiva === 'catalogo') volcarCanasta();
      else q('[data-oq-interpretar]')?.click();
    }
  });

  chkSoloDisp.addEventListener('change', () => {
    soloDisp = chkSoloDisp.checked;
    renderResultados();
  });

  hostEl.querySelectorAll('[data-oq-cat]').forEach((ch) => {
    ch.addEventListener('click', () => {
      catSel = ch.dataset.oqCat;
      hostEl.querySelectorAll('[data-oq-cat]').forEach((x) => x.classList.toggle('activo', x === ch));
      renderResultados();
    });
  });

  btnVolcar.addEventListener('click', volcarCanasta);
  btnLimpiarCanasta.addEventListener('click', () => {
    canasta.clear();
    actualizarFooterCanasta();
    renderResultados();
  });

  // Interpretar lista pegada de texto
  q('[data-oq-interpretar]').addEventListener('click', () => {
    const txt = (pasteArea.value || '').trim();
    if (!txt) { toast('Pega o escribe al menos una línea de materiales', 'error'); pasteArea.focus(); return; }
    const res = interpretarListaTextoRapida(txt);
    avisosPaste = res.noReconocidos || [];
    if (res.items.length > 0) {
      alAgregar(res.items);
    }
    if (avisosPaste.length > 0) {
      pasteArea.value = avisosPaste.join('\n');
      pasteAviso.hidden = false;
      pasteAviso.innerHTML = `⚠️ <b>${avisosPaste.length} línea(s) no coincidieron exactamente</b> y se dejaron arriba para que las revises o las busques en <b>⚡ Catálogo Multi-Selección</b>.`;
    } else {
      pasteArea.value = '';
      pasteAviso.hidden = true;
      pasteAviso.innerHTML = '';
    }
    if (res.items.length === 0 && avisosPaste.length > 0) {
      toast('No se encontró coincidencia automática. Revisa el texto o búscalos en el catálogo.', 'error');
    }
  });

  if (cfg.abrirEscanerIA && q('[data-oq-ir-ia]')) {
    q('[data-oq-ir-ia]').addEventListener('click', cfg.abrirEscanerIA);
  }

  actualizarFooterCanasta();
  renderResultados();

  const buscar = (terminoNuevo) => {
    const limpio = String(terminoNuevo || '').trim();
    if (plegado) {
      plegado = false;
      cuerpoEl.hidden = false;
      btnPlegar.textContent = '▴ Ocultar buscador';
    }
    if (tabActiva !== 'catalogo') {
      tabActiva = 'catalogo';
      hostEl.querySelectorAll('[data-oq-tab]').forEach((x) => x.classList.toggle('activa', x.dataset.oqTab === 'catalogo'));
      hostEl.querySelectorAll('[data-oq-pane]').forEach((p) => { p.hidden = p.dataset.oqPane !== 'catalogo'; });
    }
    if (catSel !== '') {
      catSel = '';
      hostEl.querySelectorAll('[data-oq-cat]').forEach((x) => x.classList.toggle('activo', x.dataset.oqCat === ''));
    }
    busqueda = limpio;
    if (inpBuscar) {
      inpBuscar.value = limpio;
      inpBuscar.classList.remove('voz-flash');
      void inpBuscar.offsetWidth;
      inpBuscar.classList.add('voz-flash');
    }
    renderResultados();
    if (hostEl.scrollIntoView) {
      hostEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    if (inpBuscar && !(typeof asistente !== 'undefined' && asistente.escuchando)) {
      inpBuscar.focus();
    }
    const total = estado.materiales.filter((m) => (!soloDisp || (Number(m.cantidad) || 0) > 0) && (!busqueda || coincideBusquedaFlexible(m, busqueda))).length;
    return { total, termino: limpio };
  };

  const volcarSeleccionados = () => {
    const n = canasta.size;
    if (n > 0) volcarCanasta();
    return n;
  };

  return {
    refrescarBadgesEnLista,
    enfocarBuscador: () => { if (!plegado && tabActiva === 'catalogo' && inpBuscar) inpBuscar.focus(); },
    buscar,
    volcarSeleccionados
  };
}

// Puente entre modalOrden y el motor de voz continuo inicializado en initAsistente().
const controlVoz = {
  iniciar: null,
  detener: null,
  alternar: null,
  aplicarAhora: null,
  feedbackOrden: null,
  sincronizarUI: null
};

function modalOrden(tipoInicial, precarga) {
  if (!exigirPermisoEdicion()) return;
  if (estado.materiales.length === 0) { toast('Primero agrega materiales al inventario', 'error'); return; }
  let tipo = TIPOS[tipoInicial] ? tipoInicial : 'salida';
  let t = TIPOS[tipo] || TIPOS.salida;
  const esProveedor = t.campo === 'proveedor';
  const iconoOrden = tipo === 'entrada' ? '📥' : tipo === 'devolucion' ? '🔄' : '📤';

  // IMPORTANTE: estacionar cualquier ventana activa ANTES de modificar estado.itemsOrden
  iniciarVentanaTrabajo(iconoOrden);

  // Determinar clave de borrador: si la clave principal ya está en uso por otra ventana abierta,
  // asignamos una clave propia para esta nueva ventana paralela y abrimos limpia.
  const claveBase = claveBorradorOrden(tipo);
  let claveEnUso = ventanas.lista.some((w) => w.draftKey === claveBase);
  if (!claveEnUso) {
    try {
      const vivas = JSON.parse(localStorage.getItem(CLAVE_VIVAS) || '{}');
      if (vivas[claveBase] && (Date.now() - vivas[claveBase] < 60000)) claveEnUso = true;
    } catch (_e) { /* ignore */ }
  }
  const clavePropia = (!precarga && !claveEnUso)
    ? claveBase
    : `${claveBase}_${TAB_ID}_${ventanas.seq + 1}`;

  // Fuente de datos: 'precarga' tiene prioridad; si no y es la primera ventana de este tipo, recupera borrador.
  const borrador = (precarga || claveEnUso) ? null : leerBorradorOrden(tipo);
  const base = precarga || borrador;
  if (base && Array.isArray(base.items) && base.items.length) {
    estado.itemsOrden = base.items.map((it, i) => {
      const m = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
      const reqDev = it.reqDevolucion !== undefined ? !!it.reqDevolucion : !!(m && m.esHerramienta);
      const uni = it.unidad || (m ? m.unidad : '');
      return { _id: Date.now() + i, materialId: it.materialId || '', cantidad: it.cantidad || '', unidad: uni, reqDevolucion: reqDev, _filtro: '', _editandoMat: !it.materialId };
    });
  } else {
    estado.itemsOrden = [];
  }
  const misItemsOrden = estado.itemsOrden;

  const numAbiertasMismoTipo = ventanas.lista.filter((w) => w.multitarea && w.ordenTipo === tipo).length + 1;
  const sufijoNum = numAbiertasMismoTipo > 1 ? ` #${numAbiertasMismoTipo}` : '';
  let tituloBase = `Orden ${t.label}${sufijoNum}`;
  const tieneEscanerPrevio = !!(estado.ultimoEscaneoIA && Array.isArray(estado.ultimoEscaneoIA.renglonesIA) && estado.ultimoEscaneoIA.renglonesIA.length > 0);

  abrirModal(tituloBase, `
    ${borrador ? `<div class="orden-aviso">📝 Recuperamos una orden sin terminar. <button type="button" id="o-nuevo" class="link-btn">Empezar de nuevo</button></div>` : ''}
    ${(precarga && (!precarga.vacia || precarga.aviso || precarga.desdeEscanerIA)) ? `<div class="orden-aviso" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <span>${esc(precarga.aviso || '🔁 Orden copiada. Ajusta lo que necesites y genera una nueva.')}</span>
      ${(precarga.desdeEscanerIA || tieneEscanerPrevio) ? `<button type="button" class="btn-ghost" id="o-regresar-ia-top" style="padding:4px 10px;font-size:12px;border-color:rgba(0,200,255,0.45);color:#7dd3fc">⬅️ Regresar al Lector IA (con lista precargada)</button>` : ''}
    </div>` : ''}
    <div class="o-dictado-bar" id="o-dictado-bar">
      <button type="button" class="o-dictado-btn" id="o-btn-dictar" title="Activar o detener dictado de voz continuo en esta orden">🎤 Dictar en vivo</button>
      <div class="o-dictado-estado">
        <div class="o-dictado-live" id="o-dictado-live">Di "buscar uniones", "frente 3A", "responsable Pedro", "8 cajas pvc 4x4" o "generar orden"</div>
        <div class="o-dictado-feedback" id="o-dictado-feedback" hidden></div>
      </div>
      <button type="button" class="btn-primary" id="o-btn-aplicar-voz" hidden style="padding:5px 11px;font-size:11.5px;border-radius:16px">✈️ Aplicar ya</button>
    </div>
    <div class="form-grid">
      <div class="campo">
        <label style="font-weight:700;color:#7dd3fc">Tipo de Orden</label>
        <select id="o-tipo-orden" style="font-weight:700;border-color:rgba(0,200,255,0.4)">
          <option value="salida" ${tipo === 'salida' ? 'selected' : ''}>📤 Salida de almacén</option>
          <option value="entrada" ${tipo === 'entrada' ? 'selected' : ''}>📥 Entrada / Pedido</option>
          <option value="devolucion" ${tipo === 'devolucion' ? 'selected' : ''}>🔄 Devolución</option>
        </select>
      </div>
      <div class="campo" id="o-proveedor-wrap" style="${esProveedor ? '' : 'display:none'}"><label>Proveedor</label><input id="o-proveedor" placeholder="Nombre del proveedor" /></div>
      <div class="campo"><label>Frente de obra (opcional)</label>${frenteSelectHtml('o-frente', base ? (base.frente || '') : '')}</div>
      <div class="campo full"><label style="font-weight:600">Responsable(s)</label>
        <div id="o-responsables-list"></div>
        <button type="button" class="btn-ghost" id="o-add-resp" style="margin-top:6px;font-size:12px">＋ Agregar responsable</button>
        <datalist id="lista-resp-ord">${responsablesExistentes().map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      </div>
      <div class="campo full"><label>Nota (opcional)</label><input id="o-nota" placeholder="Observaciones de la orden" /></div>
      ${htmlCampoFecha('o-fecha')}
    </div>
    <label style="display:block;font-size:12px;color:var(--texto-dim);margin:14px 0 6px;font-weight:600">Materiales / Herramientas</label>
    ${estado.kits.length ? `<div class="kit-cargar">
      <select id="o-kit"><option value="">— Elegir un kit —</option>${estado.kits.map((k) => `<option value="${k.id}">${esc(k.nombre)} (${(k.items || []).length})</option>`).join('')}</select>
      <button type="button" class="btn-ghost" id="o-cargar-kit">📦 Cargar kit</button>
    </div>` : ''}
    <div id="o-panel-rapido"></div>
    <div class="orden-items" id="orden-items"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn-ghost orden-add" id="o-add" style="flex:1;min-width:150px">＋ Renglón manual</button>
      <button type="button" class="btn-ghost orden-add btn-ia-scan" id="o-scan-ia" style="flex:1;min-width:200px" title="Toma o sube una foto de la lista (incluso escrita a mano) y la IA llena los renglones">📷 Escanear lista (foto / letra a mano)</button>
    </div>
    <div style="font-size:11px;color:var(--texto-dim);margin-top:4px;text-align:right">💡 También puedes <b>pegar (Ctrl+V)</b> o <b>arrastrar</b> una foto de la lista sobre esta ventana.</div>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px">
      <div class="orden-total" id="o-total" style="margin-top:0"></div>
      <button type="button" class="btn-ghost" id="o-vaciar-lista" hidden style="font-size:11px;padding:4px 9px;color:#fda4af;border-color:rgba(244,63,94,0.35)">🗑 Vaciar materiales</button>
    </div>
    <div class="modal-acciones" style="flex-wrap:wrap">
      <button type="button" class="btn-ghost" id="o-otra-paralela" title="Estacionar esta orden en la barra inferior y abrir otra orden nueva simultáneamente" style="margin-right:auto;color:#00c8ff;border-color:rgba(0,200,255,0.3)">🗂 ＋ Otra orden paralela</button>
      ${(precarga && precarga.desdeEscanerIA) || tieneEscanerPrevio ? `<button type="button" class="btn-ghost" id="o-regresar-ia" title="Volver al Lector IA con la misma lista precargada sin volver a leer" style="border-color:rgba(0,200,255,0.45);color:#7dd3fc">⬅️ Regresar al Lector IA</button>` : ''}
      <button class="btn-ghost" id="o-minimizar" title="Minimizar en la barra inferior">▬ Minimizar</button>
      <button class="btn-ghost" id="o-cancelar">Cancelar</button>
      <button class="btn-primary" id="o-guardar">Generar e imprimir</button>
    </div>`, '840px');

  const vActual = ventanas.activa;
  if (vActual) {
    vActual.draftKey = clavePropia;
    vActual.ordenTipo = tipo;
  }
  marcarVentanasVivas();

  // --- Multi-responsables: estado local para filas de responsable ---
  let responsablesOrden = [];
  if (base && Array.isArray(base.responsables) && base.responsables.length) {
    responsablesOrden = base.responsables.map((r, i) => ({ _id: Date.now() + i, nombre: r.nombre || '', whatsapp: r.whatsapp || '' }));
  } else if (base && base.responsable) {
    responsablesOrden = [{ _id: Date.now(), nombre: base.responsable, whatsapp: base.whatsappResponsable || '' }];
  } else {
    responsablesOrden = [{ _id: Date.now(), nombre: '', whatsapp: '' }];
  }

  const actualizarTituloOrden = () => {
    if (!vActual) return;
    const fVal = (($('#o-frente') || {}).value || '').trim();
    const pVal = (($('#o-proveedor') || {}).value || '').trim();
    const rNom = (responsablesOrden[0] && responsablesOrden[0].nombre || '').trim();
    const partes = [tituloBase];
    if (fVal) partes.push('Fr. ' + fVal);
    else if (pVal) partes.push(pVal);
    if (rNom) partes.push(rNom);
    vActual.titulo = partes.join(' · ');
    if (ventanas.activa === vActual) $('#modal-titulo').textContent = vActual.titulo;
    renderBarraVentanas();
  };

  const persistir = () => {
    guardarBorradorEnClave(clavePropia, estado.itemsOrden);
    actualizarTituloOrden();
  };

  const renderResponsables = () => {
    const cont = $('#o-responsables-list');
    const listaWa = Object.entries(leerDirectorioResp()).map(([n, w]) => w ? `<option value="${esc(w)}" label="${esc(n)}"></option>` : '').join('');
    cont.innerHTML = responsablesOrden.map((r) => `
      <div class="resp-row" data-resp="${r._id}" style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
        <input type="text" class="resp-nombre" list="lista-resp-ord" placeholder="Nombre del responsable" value="${esc(r.nombre)}" style="flex:2" />
        <input type="text" class="resp-whatsapp" list="lista-wa-ord" placeholder="WhatsApp (ej: 573001234567)" value="${esc(r.whatsapp)}" style="flex:1.2" />
        <button type="button" class="btn-icon peligro resp-quitar" title="Quitar" style="flex:none">✕</button>
      </div>`).join('');
    // Datalist de numeros de WhatsApp conocidos
    if (!$('#lista-wa-ord')) {
      const dl = document.createElement('datalist'); dl.id = 'lista-wa-ord'; dl.innerHTML = listaWa; document.body.appendChild(dl);
    } else { $('#lista-wa-ord').innerHTML = listaWa; }
    cont.querySelectorAll('.resp-row').forEach((row) => {
      const id = Number(row.dataset.resp);
      const item = responsablesOrden.find((x) => x._id === id);
      const nomEl = row.querySelector('.resp-nombre');
      const waEl = row.querySelector('.resp-whatsapp');
      const autocompletarWa = () => {
        const waGuardado = buscarWhatsappResp(nomEl.value);
        if (waGuardado && !waEl.value) { waEl.value = waGuardado; item.whatsapp = waGuardado; }
      };
      nomEl.addEventListener('input', () => { item.nombre = nomEl.value; autocompletarWa(); persistir(); });
      nomEl.addEventListener('change', () => { item.nombre = nomEl.value; autocompletarWa(); persistir(); });
      nomEl.addEventListener('blur', () => { item.nombre = nomEl.value; autocompletarWa(); persistir(); });
      waEl.addEventListener('input', () => { item.whatsapp = waEl.value; persistir(); });
      row.querySelector('.resp-quitar').addEventListener('click', () => {
        responsablesOrden = responsablesOrden.filter((x) => x._id !== id);
        if (responsablesOrden.length === 0) responsablesOrden.push({ _id: Date.now(), nombre: '', whatsapp: '' });
        renderResponsables(); persistir();
      });
    });
  };
  renderResponsables();
  vincularCampoFecha('o-fecha');
  $('#o-add-resp').addEventListener('click', () => { responsablesOrden.push({ _id: Date.now() + Math.random(), nombre: '', whatsapp: '' }); renderResponsables(); persistir(); });

  // Restaurar los textos (del borrador o de la orden copiada).
  if (base) {
    if ($('#o-proveedor')) $('#o-proveedor').value = base.proveedor || '';
    if ($('#o-nota')) $('#o-nota').value = base.nota || '';
  }
  actualizarTituloOrden();

  const textoHintRolloItem = (it) => {
    const m = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
    if (m && esCategoriaTablerosProtecciones(m)) {
      return textoAvisoDestinosTablero(m, (($('#o-frente') || {}).value || ''), tipo === 'salida' ? (parseFloat(it.cantidad) || 0) : 0);
    }
    if (!m || !soportaConversionRolloMetro(m)) return '';
    const mpr = obtenerMetrosPorRollo(m);
    const uElegida = (it.unidad === 'metro' || it.unidad === 'rollo') ? it.unidad : m.unidad;
    const cant = parseFloat(it.cantidad) || 0;
    if (cant > 0) {
      const cantM = uElegida === 'metro' ? cant : convertirCantidadEntreUnidades(cant, 'rollo', 'metro', mpr);
      const cantR = uElegida === 'rollo' ? cant : roundPrec(cant / mpr, 4);
      return `📏 1 rollo = ${fmtNum(mpr)} m · Disp: ${formatearStockCompacto(m)} · Esta línea: ${fmtNum(cantM)} m (${fmtNum(cantR)} rollo)`;
    }
    return `📏 1 rollo = ${fmtNum(mpr)} m · Disp: ${formatearStockCompacto(m)} (puedes elegir rollos o metros →)`;
  };

  let panelRapidoOrd = null;

  const render = () => {
    const cont = $('#orden-items');
    const mostrarChkDev = (tipo === 'salida');
    if (estado.itemsOrden.length === 0) {
      cont.innerHTML = `<div style="padding:12px;border:1px dashed rgba(255,255,255,0.14);border-radius:9px;text-align:center;color:var(--texto-mute);font-size:12px">Aún no hay materiales en esta orden. Usa el <b>Catálogo Multi-Selección</b> o <b>Pegar lista de texto</b> arriba para agregar varios de una vez.</div>`;
      actualizarTotal();
      if (panelRapidoOrd) panelRapidoOrd.refrescarBadgesEnLista();
      return;
    }

    cont.innerHTML = estado.itemsOrden.map((it, idx) => {
      const matRow = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
      const esDual = !!(matRow && soportaConversionRolloMetro(matRow));
      const mprRow = esDual ? obtenerMetrosPorRollo(matRow) : 0;
      const uSel = esDual
        ? ((it.unidad === 'metro' || it.unidad === 'rollo') ? it.unidad : matRow.unidad)
        : (matRow ? matRow.unidad : '');
      const hintTxt = textoHintRolloItem(it);
      const usarCompacto = !!(matRow && !it._editandoMat);

      if (usarCompacto) {
        return `
        <div class="orden-item-compacto${mostrarChkDev ? '' : ' sin-reqdev'}" data-row="${it._id}">
          <div class="ord-item-idx">#${idx + 1}</div>
          <div class="ord-item-info">
            <div class="ord-item-nom-wrap">
              <span class="ord-item-nom">${esc(matRow.nombre)}</span>
              <span class="ord-item-stock">(Disp: ${esc(formatearStockCompacto(matRow))})</span>
              <button type="button" class="ord-item-edit-btn" data-cambiar-mat="${it._id}" title="Cambiar este material por otro">✎</button>
            </div>
            <div class="mat-rollo-hint" style="${hintTxt ? '' : 'display:none'}">${esc(hintTxt)}</div>
          </div>
          <div class="orden-cant-box">
            <div class="cant-stepper">
              <button type="button" data-step-dec="${it._id}" title="Restar 1">−</button>
              <input type="number" step="any" min="0" placeholder="Cant." data-campo="cantidad" value="${it.cantidad}" />
              <button type="button" data-step-inc="${it._id}" title="Sumar 1">＋</button>
            </div>
            ${esDual ? `
              <select data-campo="unidad" title="Elegir si despachas o ingresas por rollos o por metros">
                <option value="rollo" ${uSel === 'rollo' ? 'selected' : ''}>📦 rollos (${fmtNum(mprRow)}m)</option>
                <option value="metro" ${uSel === 'metro' ? 'selected' : ''}>📏 metros</option>
              </select>` : `<span class="ord-item-uni-tag">${esc(matRow.unidad || 'und')}</span>`}
          </div>
          ${mostrarChkDev ? `
          <label class="chk-req-dev ${it.reqDevolucion ? 'activo' : ''}" title="Marcar si este material o herramienta requiere devolución al almacén">
            <input type="checkbox" data-campo="reqDevolucion" ${it.reqDevolucion ? 'checked' : ''} />
            <span>Req. dev.</span>
          </label>` : ''}
          <button type="button" class="btn-icon peligro" data-quitar="${it._id}" title="Quitar">✕</button>
        </div>`;
      }

      return `
      <div class="orden-item-row${mostrarChkDev ? ' con-req-dev' : ''}" data-row="${it._id}">
        <div class="mat-picker">
          <input type="text" class="mat-filtro" placeholder="🔎 Escribe para filtrar (ej: cable 12, pvc 1/2)" data-campo="filtro" value="${esc(it._filtro || '')}" />
          <select data-campo="materialId">${opcionesMaterialAgrupadas(it.materialId, it._filtro)}</select>
          <div class="mat-rollo-hint" style="${hintTxt ? '' : 'display:none'}">${esc(hintTxt)}</div>
        </div>
        <div class="orden-cant-box">
          <input type="number" step="any" min="0" placeholder="Cantidad" data-campo="cantidad" value="${it.cantidad}" />
          <select data-campo="unidad" title="Elegir si despachas o ingresas por rollos o por metros" style="${esDual ? '' : 'display:none'}">
            ${esDual ? `
              <option value="rollo" ${uSel === 'rollo' ? 'selected' : ''}>📦 rollos (${fmtNum(mprRow)}m)</option>
              <option value="metro" ${uSel === 'metro' ? 'selected' : ''}>📏 metros</option>
            ` : ''}
          </select>
        </div>
        ${mostrarChkDev ? `
        <label class="chk-req-dev ${it.reqDevolucion ? 'activo' : ''}" title="Marcar si este material o herramienta requiere devolución al almacén">
          <input type="checkbox" data-campo="reqDevolucion" ${it.reqDevolucion ? 'checked' : ''} />
          <span>Req. dev.</span>
        </label>` : ''}
        <button type="button" class="btn-icon peligro" data-quitar="${it._id}" title="Quitar">✕</button>
      </div>`;
    }).join('');

    const filasDom = Array.from(cont.querySelectorAll('[data-row]'));
    filasDom.forEach((row, rIdx) => {
      const id = Number(row.dataset.row);
      const item = estado.itemsOrden.find((x) => x._id === id);
      if (!item) return;
      const selEl = row.querySelector('select[data-campo="materialId"]');
      const filtroEl = row.querySelector('.mat-filtro');
      const cantEl = row.querySelector('input[data-campo="cantidad"]');
      const uniEl = row.querySelector('select[data-campo="unidad"]');
      const hintEl = row.querySelector('.mat-rollo-hint');
      const chkDevEl = row.querySelector('input[data-campo="reqDevolucion"]');
      const lblDevEl = row.querySelector('.chk-req-dev');
      const btnEditMat = row.querySelector('[data-cambiar-mat]');
      const btnStepDec = row.querySelector('[data-step-dec]');
      const btnStepInc = row.querySelector('[data-step-inc]');

      const refrescarHintFila = () => {
        if (!hintEl) return;
        const txt = textoHintRolloItem(item);
        hintEl.textContent = txt;
        hintEl.style.display = txt ? '' : 'none';
      };

      if (btnEditMat) {
        btnEditMat.addEventListener('click', () => {
          item._editandoMat = true;
          render();
        });
      }

      if (filtroEl && selEl) {
        filtroEl.addEventListener('input', () => {
          item._filtro = filtroEl.value;
          selEl.innerHTML = opcionesMaterialAgrupadas(item.materialId, item._filtro);
        });
      }
      if (selEl) {
        selEl.addEventListener('change', () => {
          item.materialId = selEl.value;
          const matSel = estado.materiales.find((x) => x.id === item.materialId);
          if (matSel) {
            if (!soportaConversionRolloMetro(matSel) || (item.unidad !== 'metro' && item.unidad !== 'rollo')) {
              item.unidad = matSel.unidad || 'unidad';
            }
            if (!(Number(item.cantidad) > 0)) item.cantidad = 1;
            if (matSel.esHerramienta) item.reqDevolucion = true;
            item._editandoMat = false;
            item._filtro = '';
            render();
            persistir();
            const filaNueva = cont.querySelector(`[data-row="${item._id}"] input[data-campo="cantidad"]`);
            if (filaNueva) { filaNueva.focus(); filaNueva.select(); }
          } else {
            item.unidad = '';
            refrescarHintFila();
            actualizarTotal();
            persistir();
          }
        });
      }
      if (cantEl) {
        cantEl.addEventListener('input', () => {
          item.cantidad = cantEl.value;
          refrescarHintFila();
          actualizarTotal();
          if (panelRapidoOrd) panelRapidoOrd.refrescarBadgesEnLista();
          persistir();
        });
        cantEl.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter') {
            e.preventDefault();
            const nextInp = filasDom[rIdx + 1] && filasDom[rIdx + 1].querySelector('input[data-campo="cantidad"]');
            if (nextInp) { nextInp.focus(); nextInp.select(); }
            else if (panelRapidoOrd) panelRapidoOrd.enfocarBuscador();
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const prevInp = filasDom[rIdx - 1] && filasDom[rIdx - 1].querySelector('input[data-campo="cantidad"]');
            if (prevInp) { prevInp.focus(); prevInp.select(); }
          }
        });
      }
      if (btnStepDec && cantEl) {
        btnStepDec.addEventListener('click', () => {
          const nuevo = Math.max(0, roundPrec((Number(item.cantidad) || 0) - 1, 4));
          item.cantidad = nuevo > 0 ? nuevo : '';
          cantEl.value = item.cantidad;
          refrescarHintFila();
          actualizarTotal();
          if (panelRapidoOrd) panelRapidoOrd.refrescarBadgesEnLista();
          persistir();
        });
      }
      if (btnStepInc && cantEl) {
        btnStepInc.addEventListener('click', () => {
          const nuevo = roundPrec((Number(item.cantidad) || 0) + 1, 4);
          item.cantidad = nuevo;
          cantEl.value = nuevo;
          refrescarHintFila();
          actualizarTotal();
          if (panelRapidoOrd) panelRapidoOrd.refrescarBadgesEnLista();
          persistir();
        });
      }
      if (uniEl) {
        uniEl.addEventListener('change', () => {
          item.unidad = uniEl.value;
          refrescarHintFila();
          actualizarTotal();
          if (panelRapidoOrd) panelRapidoOrd.refrescarBadgesEnLista();
          persistir();
        });
      }
      if (chkDevEl) {
        chkDevEl.addEventListener('change', () => {
          item.reqDevolucion = chkDevEl.checked;
          if (lblDevEl) lblDevEl.classList.toggle('activo', chkDevEl.checked);
          actualizarTotal();
          persistir();
        });
      }
      row.querySelector('[data-quitar]').addEventListener('click', () => {
        estado.itemsOrden = estado.itemsOrden.filter((x) => x._id !== id);
        render();
        persistir();
      });
    });
    actualizarTotal();
    if (panelRapidoOrd) panelRapidoOrd.refrescarBadgesEnLista();
  };
  const actualizarTotal = () => {
    const validos = estado.itemsOrden.filter((it) => it.materialId && Number(it.cantidad) > 0);
    const n = validos.length;
    const nDev = validos.filter((it) => it.reqDevolucion).length;
    const txtDev = (tipo === 'salida' && nDev > 0) ? ` · 🔧 ${nDev} requiere(n) devolución` : '';
    $('#o-total').textContent = n > 0 ? `${n} material(es) en la orden${txtDev}.` : 'Agrega al menos un material con cantidad.';
    const btnVaciar = $('#o-vaciar-lista');
    if (btnVaciar) btnVaciar.hidden = estado.itemsOrden.length < 2;
  };

  const agregarItemsAOrden = (lote, msgPersonalizado) => {
    const res = fusionarItemsEnLista(estado.itemsOrden, lote);
    estado.itemsOrden = res.lista;
    render();
    persistir();
    if (msgPersonalizado) {
      toast(msgPersonalizado, 'ok');
    } else if (res.agregados > 0 || res.sumados > 0) {
      const partes = [];
      if (res.agregados > 0) partes.push(`${res.agregados} agregado${res.agregados === 1 ? '' : 's'}`);
      if (res.sumados > 0) partes.push(`${res.sumados} sumado${res.sumados === 1 ? '' : 's'}`);
      toast(`✅ Lista actualizada: ${partes.join(' · ')}`, 'ok');
    }
  };

  if ($('#o-vaciar-lista')) {
    $('#o-vaciar-lista').addEventListener('click', () => {
      if (!confirm('¿Quitar todos los materiales cargados en esta orden?')) return;
      estado.itemsOrden = [];
      render();
      persistir();
    });
  }

  panelRapidoOrd = montarPanelDespachoRapido($('#o-panel-rapido'), {
    etiquetaDestino: 'la orden',
    obtenerItemsActuales: () => estado.itemsOrden,
    alAgregarItems: (lote) => agregarItemsAOrden(lote),
    abrirEscanerIA: () => modalEscanearListaIA({
      enOrdenActiva: true,
      tipoOrden: tipo,
      alConfirmarEnOrden: aplicarDatosIAEnOrden
    })
  });
  render();
  if ((!base || (precarga && precarga.vacia)) && panelRapidoOrd && !asistente.escuchando) {
    setTimeout(() => panelRapidoOrd.enfocarBuscador(), 80);
  }
  if ($('#o-btn-dictar')) {
    $('#o-btn-dictar').addEventListener('click', () => {
      if (controlVoz.alternar) controlVoz.alternar({ desdeOrden: true });
    });
  }
  if ($('#o-btn-aplicar-voz')) {
    $('#o-btn-aplicar-voz').addEventListener('click', () => {
      if (controlVoz.aplicarAhora) controlVoz.aplicarAhora();
    });
  }
  if (controlVoz.sincronizarUI) controlVoz.sincronizarUI();

  const cambiarTipoOrdenInterno = (nuevoTipo) => {
    if (!TIPOS[nuevoTipo] || nuevoTipo === tipo) return;
    tipo = nuevoTipo;
    t = TIPOS[tipo] || TIPOS.salida;
    tituloBase = `Orden ${t.label}${sufijoNum}`;
    const provWrap = $('#o-proveedor-wrap');
    if (provWrap) provWrap.style.display = (t.campo === 'proveedor') ? '' : 'none';
    if (vActual) {
      vActual.ordenTipo = tipo;
      vActual.icono = tipo === 'entrada' ? '📥' : tipo === 'devolucion' ? '🔄' : '📤';
    }
    if ($('#o-tipo-orden') && $('#o-tipo-orden').value !== tipo) {
      $('#o-tipo-orden').value = tipo;
    }
    render();
    persistir();
  };

  if ($('#o-tipo-orden')) {
    $('#o-tipo-orden').addEventListener('change', (ev) => {
      cambiarTipoOrdenInterno(ev.target.value);
      toast(`Tipo de orden cambiado a: ${(TIPOS[tipo] || {}).label || tipo}`, 'ok');
    });
  }

  // Guardar el borrador cuando cambian los campos de cabecera.
  ['o-frente', 'o-proveedor', 'o-nota'].forEach((cid) => {
    const el = $('#' + cid);
    if (el) { el.addEventListener('change', persistir); el.addEventListener('input', persistir); }
  });
  // Al cambiar el frente, refrescar los avisos de destinos reservados (Tableros y Protecciones).
  if ($('#o-frente')) {
    $('#o-frente').addEventListener('change', () => {
      $$('#orden-items [data-row]').forEach((row) => {
        const item = estado.itemsOrden.find((x) => x._id === Number(row.dataset.row));
        const hintEl = row.querySelector('.mat-rollo-hint');
        if (!item || !hintEl) return;
        const txt = textoHintRolloItem(item);
        hintEl.textContent = txt;
        hintEl.style.display = txt ? '' : 'none';
      });
    });
  }

  // "Empezar de nuevo": descarta el borrador y reabre limpio.
  if ($('#o-nuevo')) $('#o-nuevo').addEventListener('click', () => { limpiarBorradorClave(clavePropia); cerrarVentana(vActual); modalOrden(tipo); });

  // Cargar un kit: agrega sus materiales a la orden (sumando cantidades si ya existen).
  if ($('#o-cargar-kit')) $('#o-cargar-kit').addEventListener('click', () => {
    const kit = estado.kits.find((k) => k.id === $('#o-kit').value);
    if (!kit) { toast('Elige un kit de la lista', 'error'); return; }
    const nuevos = (kit.items || [])
      .filter((it) => estado.materiales.some((m) => m.id === it.materialId))
      .map((it) => {
        const m = estado.materiales.find((x) => x.id === it.materialId);
        return { materialId: it.materialId, cantidad: it.cantidad, unidad: it.unidad || (m ? m.unidad : ''), reqDevolucion: !!(it.reqDevolucion || (m && m.esHerramienta)) };
      });
    if (nuevos.length === 0) { toast('Los materiales de este kit ya no existen en el inventario', 'error'); return; }
    agregarItemsAOrden(nuevos, 'Kit "' + kit.nombre + '" cargado');
  });

  const aplicarDatosIAEnOrden = (datosIA) => {
    if (vActual && ventanas.activa !== vActual) {
      restaurarVentana(vActual);
    }
    if (datosIA.tipo && TIPOS[datosIA.tipo] && datosIA.tipo !== tipo) {
      cambiarTipoOrdenInterno(datosIA.tipo);
    }
    const nuevos = (datosIA.items || [])
      .filter((it) => it.materialId)
      .map((it) => {
        const m = estado.materiales.find((x) => x.id === it.materialId);
        const esDual = !!(m && soportaConversionRolloMetro(m));
        const uniIA = (esDual && (it.unidad === 'metro' || it.unidad === 'rollo'))
          ? it.unidad
          : (m ? m.unidad : (it.unidad || 'unidad'));
        return {
          _id: Date.now() + Math.random(),
          materialId: it.materialId,
          cantidad: it.cantidad || 1,
          unidad: uniIA,
          reqDevolucion: it.reqDevolucion !== undefined ? !!it.reqDevolucion : !!(m && m.esHerramienta),
          _filtro: ''
        };
      });
    if (nuevos.length > 0) {
      const resFus = fusionarItemsEnLista(estado.itemsOrden, nuevos);
      estado.itemsOrden = resFus.lista;
    }
    if (datosIA.frente && $('#o-frente') && !$('#o-frente').value) {
      $('#o-frente').value = datosIA.frente;
    }
    if (datosIA.proveedor && $('#o-proveedor') && !$('#o-proveedor').value) {
      $('#o-proveedor').value = datosIA.proveedor;
    }
    if (datosIA.nota && $('#o-nota') && !$('#o-nota').value) {
      $('#o-nota').value = datosIA.nota;
    }
    if (Array.isArray(datosIA.responsables) && datosIA.responsables.length > 0) {
      const vacio = responsablesOrden.length === 1 && !responsablesOrden[0].nombre.trim();
      const nuevosResp = datosIA.responsables.filter(Boolean).map((nom, idx) => ({
        _id: Date.now() + idx + Math.random(),
        nombre: typeof nom === 'string' ? nom : (nom.nombre || ''),
        whatsapp: typeof nom === 'string' ? buscarWhatsappResp(nom) : (nom.whatsapp || buscarWhatsappResp(nom.nombre || ''))
      })).filter((r) => r.nombre);
      if (nuevosResp.length > 0) {
        if (vacio) responsablesOrden = nuevosResp;
        else {
          for (const nr of nuevosResp) {
            if (!responsablesOrden.some((r) => normTxt(r.nombre) === normTxt(nr.nombre))) {
              responsablesOrden.push(nr);
            }
          }
        }
        renderResponsables();
      }
    }
    render();
    persistir();
    toast(`✨ ${nuevos.length} renglón(es) agregados desde IA a la orden`, 'ok');
  };

  const destellarFilasPorMaterial = (materialIds) => {
    const ids = new Set((materialIds || []).filter(Boolean));
    if (ids.size === 0) return;
    let ultimoRow = null;
    estado.itemsOrden.forEach((it) => {
      if (!ids.has(it.materialId)) return;
      const row = document.querySelector(`#orden-items [data-row="${it._id}"]`);
      if (!row) return;
      row.classList.remove('voz-flash');
      void row.offsetWidth;
      row.classList.add('voz-flash');
      ultimoRow = row;
    });
    if (ultimoRow && ultimoRow.scrollIntoView) {
      ultimoRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const aplicarResponsableVoz = (nombre, modo = 'reemplazar') => {
    if (modo === 'limpiar') {
      responsablesOrden = [{ _id: Date.now() + Math.random(), nombre: '', whatsapp: '' }];
      renderResponsables();
      return '';
    }
    const nomLimpio = String(nombre || '').trim();
    if (!nomLimpio) return '';
    const wa = buscarWhatsappResp(nomLimpio);
    const vacio = responsablesOrden.length === 1 && !responsablesOrden[0].nombre.trim();
    if (modo === 'agregar') {
      if (vacio) {
        responsablesOrden = [{ _id: Date.now() + Math.random(), nombre: nomLimpio, whatsapp: wa }];
      } else if (!responsablesOrden.some((r) => normTxt(r.nombre) === normTxt(nomLimpio))) {
        responsablesOrden.push({ _id: Date.now() + Math.random(), nombre: nomLimpio, whatsapp: wa });
      }
    } else if (responsablesOrden.length === 0 || vacio) {
      responsablesOrden = [{ _id: Date.now() + Math.random(), nombre: nomLimpio, whatsapp: wa }];
    } else {
      responsablesOrden[0].nombre = nomLimpio;
      responsablesOrden[0].whatsapp = wa;
    }
    renderResponsables();
    return nomLimpio;
  };

  const comandoVozEnOrden = (cmd) => {
    if (!cmd || !cmd.accion) return { ok: false, mensaje: 'Comando no reconocido', tipoMsg: 'warn' };
    if (vActual && ventanas.activa !== vActual) restaurarVentana(vActual);

    switch (cmd.accion) {
      case 'tipo': {
        if (!TIPOS[cmd.tipo]) return { ok: false, mensaje: `Tipo de orden inválido: ${cmd.tipo}`, tipoMsg: 'warn' };
        cambiarTipoOrdenInterno(cmd.tipo);
        return { ok: true, mensaje: `✅ Tipo cambiado a ${(TIPOS[tipo] || {}).label || tipo}` };
      }
      case 'frente': {
        const sel = $('#o-frente');
        if (!sel) return { ok: false, mensaje: 'No se encontró el campo de frente', tipoMsg: 'warn' };
        if (cmd.valor === '') {
          sel.value = '';
          sel.dispatchEvent(new Event('change'));
          persistir();
          return { ok: true, mensaje: '✅ Frente quitado (sin frente)' };
        }
        if (!cmd.valor) {
          return { ok: false, mensaje: `No encontré el frente "${cmd.crudo || ''}" en la lista`, tipoMsg: 'warn' };
        }
        sel.value = cmd.valor;
        sel.dispatchEvent(new Event('change'));
        persistir();
        return { ok: true, mensaje: `✅ Frente: ${cmd.valor}` };
      }
      case 'responsable': {
        if (cmd.modo === 'limpiar') {
          aplicarResponsableVoz('', 'limpiar');
          persistir();
          return { ok: true, mensaje: '✅ Responsable limpiado' };
        }
        const nom = aplicarResponsableVoz(cmd.nombre, cmd.modo || 'reemplazar');
        if (!nom) return { ok: false, mensaje: 'No escuché el nombre del responsable', tipoMsg: 'warn' };
        persistir();
        return { ok: true, mensaje: `✅ Responsable${cmd.modo === 'agregar' ? ' agregado' : ''}: ${nom}` };
      }
      case 'proveedor': {
        if (tipo !== 'entrada') cambiarTipoOrdenInterno('entrada');
        const inp = $('#o-proveedor');
        if (inp) inp.value = String(cmd.valor || '').trim();
        persistir();
        return { ok: true, mensaje: `✅ Proveedor: ${cmd.valor || ''}` };
      }
      case 'nota': {
        const inp = $('#o-nota');
        if (!inp) return { ok: false, mensaje: 'No se encontró el campo de nota', tipoMsg: 'warn' };
        const nuevoTxt = String(cmd.valor || '').trim();
        if (cmd.modo === 'agregar' && inp.value.trim()) {
          inp.value = `${inp.value.trim()} · ${nuevoTxt}`;
        } else {
          inp.value = nuevoTxt;
        }
        persistir();
        return { ok: true, mensaje: `✅ Nota actualizada` };
      }
      case 'aplicarLote': {
        const partesMsg = [];
        const partesWarn = [];
        if (cmd.tipo && TIPOS[cmd.tipo] && cmd.tipo !== tipo) {
          cambiarTipoOrdenInterno(cmd.tipo);
          partesMsg.push(`Tipo: ${TIPOS[tipo].label}`);
        }
        if (cmd.frente && $('#o-frente')) {
          $('#o-frente').value = cmd.frente;
          $('#o-frente').dispatchEvent(new Event('change'));
          partesMsg.push(`Frente ${cmd.frente}`);
        }
        if (cmd.proveedor) {
          if (tipo !== 'entrada') cambiarTipoOrdenInterno('entrada');
          if ($('#o-proveedor')) $('#o-proveedor').value = cmd.proveedor;
          partesMsg.push(`Proveedor ${cmd.proveedor}`);
        }
        if (cmd.nota && $('#o-nota')) {
          $('#o-nota').value = $('#o-nota').value.trim() ? `${$('#o-nota').value.trim()} · ${cmd.nota}` : cmd.nota;
          partesMsg.push('Nota');
        }
        if (Array.isArray(cmd.responsables) && cmd.responsables.length > 0) {
          cmd.responsables.forEach((nom, i) => aplicarResponsableVoz(nom, i === 0 ? 'reemplazar' : 'agregar'));
          partesMsg.push(`Resp: ${cmd.responsables.join(', ')}`);
        }
        const itemsValidos = Array.isArray(cmd.items) ? cmd.items.filter((it) => it && it.materialId) : [];
        if (itemsValidos.length > 0) {
          const resFus = fusionarItemsEnLista(estado.itemsOrden, itemsValidos);
          estado.itemsOrden = resFus.lista;
          render();
          destellarFilasPorMaterial(itemsValidos.map((it) => it.materialId));
          const resumenItems = itemsValidos.slice(0, 4).map((it) => {
            const m = estado.materiales.find((x) => x.id === it.materialId);
            return `${fmtNum(it.cantidad)}${it.unidad === 'metro' ? 'm' : (it.unidad === 'rollo' ? ' rll' : '')} ${m ? m.nombre : 'item'}`;
          }).join(', ') + (itemsValidos.length > 4 ? ` (+${itemsValidos.length - 4} más)` : '');
          partesMsg.push(`+${itemsValidos.length} material(es): ${resumenItems}`);
        }
        persistir();
        if (Array.isArray(cmd.noReconocidos) && cmd.noReconocidos.length > 0) {
          partesWarn.push(`No reconocido: ${cmd.noReconocidos.slice(0, 3).join(', ')}${cmd.noReconocidos.length > 3 ? '...' : ''}`);
        }
        if (partesMsg.length === 0 && partesWarn.length > 0) {
          return { ok: false, mensaje: `⚠️ ${partesWarn.join(' · ')}`, tipoMsg: 'warn' };
        }
        const textoFinal = `✅ ${partesMsg.join(' · ')}${partesWarn.length ? ' · ⚠️ ' + partesWarn.join(' · ') : ''}`;
        return { ok: true, mensaje: textoFinal, tipoMsg: partesWarn.length ? 'warn' : 'ok' };
      }
      case 'quitarUltimo': {
        if (estado.itemsOrden.length === 0) return { ok: false, mensaje: 'La lista ya está vacía', tipoMsg: 'warn' };
        const quitado = estado.itemsOrden.pop();
        const mat = quitado && quitado.materialId ? estado.materiales.find((x) => x.id === quitado.materialId) : null;
        render();
        persistir();
        return { ok: true, mensaje: `↩️ Quitado: ${mat ? mat.nombre : 'último renglón'}` };
      }
      case 'quitarPorNombre': {
        if (estado.itemsOrden.length === 0) return { ok: false, mensaje: 'La lista está vacía', tipoMsg: 'warn' };
        const qNorm = normTxt(cmd.consulta || '');
        let idxQuitar = -1;
        for (let i = estado.itemsOrden.length - 1; i >= 0; i--) {
          const it = estado.itemsOrden[i];
          const mat = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
          if (!mat) continue;
          if (coincideBusquedaFlexible(mat, cmd.consulta) || (qNorm && normTxt(mat.nombre).includes(qNorm))) {
            idxQuitar = i;
            break;
          }
        }
        if (idxQuitar < 0) return { ok: false, mensaje: `No encontré "${cmd.consulta}" en esta orden`, tipoMsg: 'warn' };
        const [rem] = estado.itemsOrden.splice(idxQuitar, 1);
        const matRem = rem && rem.materialId ? estado.materiales.find((x) => x.id === rem.materialId) : null;
        render();
        persistir();
        return { ok: true, mensaje: `🗑 Quitado: ${matRem ? matRem.nombre : cmd.consulta}` };
      }
      case 'vaciarLista': {
        estado.itemsOrden = [];
        render();
        persistir();
        return { ok: true, mensaje: '🗑 Lista de materiales vaciada' };
      }
      case 'cambiarCantidadUltimo': {
        if (estado.itemsOrden.length === 0) return { ok: false, mensaje: 'No hay materiales para modificar', tipoMsg: 'warn' };
        const ult = estado.itemsOrden[estado.itemsOrden.length - 1];
        const cant = Number(cmd.cantidad);
        if (!(cant > 0)) return { ok: false, mensaje: 'Cantidad inválida', tipoMsg: 'warn' };
        const mat = ult.materialId ? estado.materiales.find((x) => x.id === ult.materialId) : null;
        ult.cantidad = roundPrec(cant, 4);
        if (mat && soportaConversionRolloMetro(mat) && (cmd.unidad === 'metro' || cmd.unidad === 'rollo')) {
          ult.unidad = cmd.unidad;
        }
        render();
        persistir();
        if (ult.materialId) destellarFilasPorMaterial([ult.materialId]);
        return { ok: true, mensaje: `✏️ ${mat ? mat.nombre : 'Último renglón'}: ${fmtNum(ult.cantidad)} ${ult.unidad || (mat ? mat.unidad : '')}` };
      }
      case 'reqDevolucionUltimo': {
        if (tipo !== 'salida') return { ok: false, mensaje: 'La devolución solo aplica en órdenes de salida', tipoMsg: 'warn' };
        if (estado.itemsOrden.length === 0) return { ok: false, mensaje: 'No hay materiales en la lista', tipoMsg: 'warn' };
        const ult = estado.itemsOrden[estado.itemsOrden.length - 1];
        const mat = ult.materialId ? estado.materiales.find((x) => x.id === ult.materialId) : null;
        ult.reqDevolucion = !!cmd.valor;
        render();
        persistir();
        if (ult.materialId) destellarFilasPorMaterial([ult.materialId]);
        return { ok: true, mensaje: `🔧 ${mat ? mat.nombre : 'Último renglón'}: ${ult.reqDevolucion ? 'Requiere devolución' : 'Sin devolución'}` };
      }
      case 'generarOrden': {
        const validos = estado.itemsOrden.filter((it) => it.materialId && Number(it.cantidad) > 0);
        if (validos.length === 0) return { ok: false, mensaje: 'Agrega al menos un material antes de generar la orden', tipoMsg: 'warn' };
        if (controlVoz.detener) controlVoz.detener(false);
        setTimeout(() => { const b = $('#o-guardar'); if (b) b.click(); }, 60);
        return { ok: true, mensaje: '📄 Generando orden...' };
      }
      case 'buscarCatalogo': {
        if (!panelRapidoOrd || !panelRapidoOrd.buscar) {
          return { ok: false, mensaje: 'Buscador no disponible', tipoMsg: 'warn' };
        }
        const r = panelRapidoOrd.buscar(cmd.termino);
        if (r.total === 0) {
          return { ok: true, mensaje: `🔎 Buscador: "${r.termino}" (sin coincidencias)`, tipoMsg: 'warn' };
        }
        return { ok: true, mensaje: `🔎 Buscador: "${r.termino}" (${r.total} coincidencia${r.total === 1 ? '' : 's'})` };
      }
      case 'limpiarBuscador': {
        if (panelRapidoOrd && panelRapidoOrd.buscar) panelRapidoOrd.buscar('');
        return { ok: true, mensaje: '🔎 Buscador limpio (mostrando todos)' };
      }
      case 'volcarSeleccionados': {
        const n = (panelRapidoOrd && panelRapidoOrd.volcarSeleccionados) ? panelRapidoOrd.volcarSeleccionados() : 0;
        if (n === 0) {
          return { ok: false, mensaje: 'Marca primero uno o varios materiales en el buscador', tipoMsg: 'warn' };
        }
        return { ok: true, mensaje: `✅ ${n} material${n === 1 ? '' : 'es'} seleccionado${n === 1 ? '' : 's'} agregado${n === 1 ? '' : 's'} a la orden` };
      }
      case 'cancelarOrden': {
        limpiarBorradorClave(clavePropia);
        cerrarVentana(vActual);
        return { ok: true, mensaje: '✖ Orden cerrada' };
      }
      default:
        return { ok: false, mensaje: 'Comando no soportado en la orden', tipoMsg: 'warn' };
    }
  };

  if (vActual) {
    vActual.aplicarDatosIA = aplicarDatosIAEnOrden;
    vActual.comandoVozEnOrden = comandoVozEnOrden;
    vActual.agregarItemsExternos = (lote) => {
      if (vActual && ventanas.activa !== vActual) {
        restaurarVentana(vActual);
      }
      agregarItemsAOrden(lote);
    };
  }

  const regresarAlLectorIA = () => {
    const frenteActual = (($('#o-frente') || {}).value || '').trim();
    const provActual = (($('#o-proveedor') || {}).value || '').trim();
    const notaActual = (($('#o-nota') || {}).value || '').trim();
    const respActual = responsablesOrden.map((r) => (r.nombre || '').trim()).filter(Boolean).join(', ');
    const itemsActuales = (estado.itemsOrden || []).filter((it) => it.materialId);

    let estadoPrev = estado.ultimoEscaneoIA ? { ...estado.ultimoEscaneoIA } : null;
    if (!estadoPrev) {
      estadoPrev = {
        tipoSeleccionado: tipo,
        metaIA: { frente: frenteActual, proveedor: provActual, responsable: respActual, nota: notaActual, mensajeIA: '' },
        renglonesIA: itemsActuales.map((it, idx) => {
          const m = estado.materiales.find((x) => x.id === it.materialId);
          return {
            _id: Date.now() + idx + Math.random(),
            codigo: m ? (m.codigo || '') : '',
            textoOriginal: m ? m.nombre : 'Renglón de orden',
            nombreDetectado: m ? m.nombre : '',
            categoria: m ? (m.categoria || 'Sin clasificar') : 'Sin clasificar',
            clase: m ? (m.clase || '') : '',
            materialId: it.materialId,
            cantidad: Number(it.cantidad) > 0 ? Number(it.cantidad) : 1,
            unidad: m ? (m.unidad || 'unidad') : 'unidad',
            esHerramienta: !!(m && m.esHerramienta),
            reqDevolucion: !!it.reqDevolucion,
            confianza: 'alta',
            _filtro: '',
            _editado: false
          };
        })
      };
    } else {
      estadoPrev.tipoSeleccionado = tipo;
      estadoPrev.metaIA = {
        ...(estadoPrev.metaIA || {}),
        frente: frenteActual || (estadoPrev.metaIA && estadoPrev.metaIA.frente) || '',
        proveedor: provActual || (estadoPrev.metaIA && estadoPrev.metaIA.proveedor) || '',
        responsable: respActual || (estadoPrev.metaIA && estadoPrev.metaIA.responsable) || '',
        nota: notaActual || (estadoPrev.metaIA && estadoPrev.metaIA.nota) || ''
      };
      if (itemsActuales.length > 0) {
        const prevRenglones = Array.isArray(estadoPrev.renglonesIA) ? estadoPrev.renglonesIA : [];
        estadoPrev.renglonesIA = itemsActuales.map((it, idx) => {
          const m = estado.materiales.find((x) => x.id === it.materialId);
          const existente = prevRenglones.find((r) => r.materialId === it.materialId) || prevRenglones[idx] || null;
          return {
            _id: (existente && existente._id) || (Date.now() + idx + Math.random()),
            codigo: m ? (m.codigo || '') : ((existente && existente.codigo) || ''),
            textoOriginal: (existente && existente.textoOriginal) || (m ? m.nombre : 'Renglón de orden'),
            nombreDetectado: m ? m.nombre : ((existente && existente.nombreDetectado) || ''),
            categoria: m ? (m.categoria || 'Sin clasificar') : ((existente && existente.categoria) || 'Sin clasificar'),
            clase: m ? (m.clase || '') : ((existente && existente.clase) || ''),
            materialId: it.materialId,
            cantidad: Number(it.cantidad) > 0 ? Number(it.cantidad) : 1,
            unidad: m ? (m.unidad || 'unidad') : ((existente && existente.unidad) || 'unidad'),
            esHerramienta: !!(m && m.esHerramienta),
            reqDevolucion: !!it.reqDevolucion,
            confianza: (existente && existente.confianza) || 'alta',
            _filtro: '',
            _editado: false
          };
        });
      }
    }
    estado.ultimoEscaneoIA = estadoPrev;
    limpiarBorradorClave(clavePropia);
    cerrarVentana(vActual);
    modalEscanearListaIA({
      tipoOrden: tipo,
      estadoPrecargado: estadoPrev,
      ordenGeneradaPrevia: (precarga && precarga.ordenGeneradaPrevia) || null
    });
  };

  if ($('#o-regresar-ia')) $('#o-regresar-ia').addEventListener('click', regresarAlLectorIA);
  if ($('#o-regresar-ia-top')) $('#o-regresar-ia-top').addEventListener('click', regresarAlLectorIA);

  $('#o-add').addEventListener('click', () => {
    estado.itemsOrden.push({ _id: Date.now() + Math.random(), materialId: '', cantidad: '', unidad: '', reqDevolucion: false, _filtro: '', _editandoMat: true });
    render();
    persistir();
    const ultFiltro = Array.from($$('#orden-items .mat-filtro')).pop();
    if (ultFiltro) ultFiltro.focus();
  });
  if ($('#o-scan-ia')) {
    $('#o-scan-ia').addEventListener('click', () => {
      modalEscanearListaIA({
        enOrdenActiva: true,
        tipoOrden: tipo,
        alConfirmarEnOrden: aplicarDatosIAEnOrden
      });
    });
  }
  const cuerpoModalOrd = $('#modal-body');
  if (cuerpoModalOrd) {
    cuerpoModalOrd.addEventListener('dragover', (ev) => { ev.preventDefault(); });
    cuerpoModalOrd.addEventListener('drop', (ev) => {
      const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      if (f && f.type && f.type.startsWith('image/')) {
        ev.preventDefault();
        modalEscanearListaIA({
          enOrdenActiva: true,
          tipoOrden: tipo,
          archivoInicial: f,
          alConfirmarEnOrden: aplicarDatosIAEnOrden
        });
      }
    });
  }
  if ($('#o-otra-paralela')) $('#o-otra-paralela').addEventListener('click', () => {
    modalOrden(tipo);
    toast('Nueva orden abierta en paralelo. La anterior quedo en la barra inferior.', 'ok');
  });
  if ($('#o-minimizar')) $('#o-minimizar').addEventListener('click', minimizarModal);
  $('#o-cancelar').addEventListener('click', () => { limpiarBorradorClave(clavePropia); cerrarVentana(vActual); });
  $('#o-guardar').addEventListener('click', async () => {
    if (asistente.escuchando && controlVoz.detener) controlVoz.detener(false);
    const listaItemsActual = (vActual && vActual.snapshot && vActual.snapshot.itemsOrden) ? vActual.snapshot.itemsOrden : (estado.itemsOrden || misItemsOrden);
    const items = listaItemsActual
      .filter((it) => it.materialId && Number(it.cantidad) > 0)
      .map((it) => {
        const m = estado.materiales.find((x) => x.id === it.materialId);
        const esDual = !!(m && soportaConversionRolloMetro(m));
        const uniElegida = (esDual && (it.unidad === 'metro' || it.unidad === 'rollo'))
          ? it.unidad
          : (m ? m.unidad : 'unidad');
        const cantNum = Number(it.cantidad);
        const cantBase = m ? convertirAUnidadBase(m, cantNum, uniElegida) : cantNum;
        return {
          materialId: it.materialId,
          materialNombre: m ? m.nombre : '',
          cantidad: cantNum,
          unidad: uniElegida,
          cantidadUnidadBase: cantBase,
          unidadBase: m ? m.unidad : uniElegida,
          metrosPorRollo: esDual ? obtenerMetrosPorRollo(m) : null,
          reqDevolucion: !!(it.reqDevolucion || (m && m.esHerramienta)),
          devuelto: false
        };
      });
    if (items.length === 0) { toast('Agrega al menos un material con cantidad', 'error'); return; }
    // Validar stock en salidas (agrupando en unidad base por si hay varios renglones del mismo cable en rollos + metros)
    if (tipo === 'salida') {
      const requeridoPorMat = {};
      for (const it of items) {
        requeridoPorMat[it.materialId] = roundPrec((requeridoPorMat[it.materialId] || 0) + (Number(it.cantidadUnidadBase) || 0), 8);
      }
      for (const matId of Object.keys(requeridoPorMat)) {
        const m = estado.materiales.find((x) => x.id === matId);
        if (!m) continue;
        // Si venimos de editar una orden de salida previa, considerar el stock ya descontado por esa orden
        let cantPreviaEnOrden = 0;
        if (precarga && precarga.ordenGeneradaPrevia && precarga.ordenGeneradaPrevia.tipo === 'salida') {
          (precarga.ordenGeneradaPrevia.items || [])
            .filter((x) => x.materialId === matId)
            .forEach((itemPrev) => {
              const basePrev = Number(itemPrev.cantidadUnidadBase) > 0
                ? Number(itemPrev.cantidadUnidadBase)
                : convertirAUnidadBase(m, Number(itemPrev.cantidad) || 0, itemPrev.unidad || m.unidad);
              cantPreviaEnOrden = roundPrec(cantPreviaEnOrden + basePrev, 8);
            });
        }
        const stockDisponibleReal = roundPrec((Number(m.cantidad) || 0) + cantPreviaEnOrden, 8);
        if (requeridoPorMat[matId] > stockDisponibleReal + 1e-6) {
          const matDispTemp = { ...m, cantidad: stockDisponibleReal };
          toast(`Stock insuficiente de "${m.nombre}" (disp: ${formatearStockCompacto(matDispTemp)})`, 'error');
          return;
        }
      }
    }
    const raizDom = (vActual && vActual.nodo) ? vActual.nodo : document;
    const qDom = (sel) => raizDom.querySelector(sel);
    const frenteVal = ((qDom('#o-frente') || {}).value || '').trim();
    const proveedorVal = ((qDom('#o-proveedor') || {}).value || '').trim();
    const notaVal = ((qDom('#o-nota') || {}).value || '').trim();
    const fechaEl = qDom('#o-fecha');
    const fechaVal = (fechaEl && fechaEl.dataset.tocado === '1') ? new Date(fechaEl.value).toISOString() : null;
    if ((tipo === 'salida' || tipo === 'devolucion') && !frenteVal) {
      if (!confirm('Estas generando esta orden SIN frente de obra. Deseas continuar?')) return;
    }
    // Obtener responsables del formulario
    const respFinales = responsablesOrden.filter((r) => r.nombre.trim());
    const responsablePrincipal = respFinales.length > 0 ? respFinales[0].nombre.trim() : '';
    const responsablesArr = respFinales.map((r) => ({ nombre: r.nombre.trim(), whatsapp: r.whatsapp.trim() }));
    const btn = qDom('#o-guardar'); if (btn) { btn.disabled = true; btn.textContent = 'Generando...'; }
    try {
      // Si el usuario regresó desde "Documento generado" y vuelve a pulsar "Generar e imprimir",
      // revertimos primero la orden anterior para no duplicar órdenes ni movimientos de inventario.
      if (precarga && precarga.ordenGeneradaPrevia && precarga.ordenGeneradaPrevia.id) {
        const ordPrev = estado.ordenes.find((x) => x.id === precarga.ordenGeneradaPrevia.id) || precarga.ordenGeneradaPrevia;
        const ligadosPrev = estado.movimientos.filter((m) => m.ordenId === ordPrev.id);
        const idsExistentes = estado.materiales.map((m) => m.id);
        try {
          await eliminarOrden(ordPrev, ligadosPrev, idsExistentes);
        } catch (_errPrev) { /* ignore if already removed */ }
      }
      const orden = await registrarOrden({
        tipo,
        frente: frenteVal,
        contrato: contratoDeFrente(frenteVal),
        proveedor: proveedorVal,
        responsable: responsablePrincipal,
        responsables: responsablesArr,
        nota: notaVal,
        usuario: nombreUsuario(), items,
        fecha: fechaVal,
        catalogoMaterialesMap: mapaCatalogoTableros(items)
      });
      // Actualizar estado de herramientas despachadas
      if (tipo === 'salida') {
        for (const it of items) {
          const mat = estado.materiales.find((x) => x.id === it.materialId);
          if (mat && mat.esHerramienta) {
            await actualizarHerramientaDespacho(it.materialId, responsablePrincipal, frenteVal, 'salida');
          }
        }
      }
      limpiarBorradorClave(clavePropia);
      guardarDirectorioResp(responsablesOrden);
      cerrarVentana(vActual);
      toast(tipo === 'entrada' ? ('Pedido generado (pendiente de recibir): ' + orden.numero) : ('Orden generada: ' + orden.numero), 'ok');
      const datosParaRegresar = {
        tipo,
        precarga: {
          aviso: `✏️ Editando la orden ${orden.numero}. Ajusta lo que necesites y vuelve a pulsar "Generar e imprimir" para actualizarla.`,
          frente: frenteVal,
          proveedor: proveedorVal,
          responsable: responsablePrincipal,
          responsables: responsablesArr,
          nota: notaVal,
          items: items.map((it) => ({
            materialId: it.materialId,
            cantidad: it.cantidad,
            unidad: it.unidad,
            reqDevolucion: !!it.reqDevolucion
          })),
          desdeEscanerIA: !!(precarga && precarga.desdeEscanerIA),
          ordenGeneradaPrevia: orden
        }
      };
      imprimir(
        docOrden(orden, orden.usuario || nombreUsuario()),
        (tipo === 'entrada' ? 'Pedido_' : 'Orden_') + orden.numero,
        { regresarAOrden: datosParaRegresar, orden }
      );
    } catch (e) { toast('Error: ' + e.message, 'error'); if (btn) { btn.disabled = false; btn.textContent = 'Generar e imprimir'; } }
  });
}

/* ==================================================================
   ELIMINAR (limpieza de datos de prueba)
   ================================================================== */
function confirmarEliminarMovimiento(id) {
  if (!exigirPermisoEdicion()) return;
  const mv = estado.movimientos.find((x) => x.id === id);
  if (!mv) return;
  const mat = estado.materiales.find((x) => x.id === mv.materialId);
  const existeMat = !!mat;
  const esSalida = mv.tipo === 'salida';
  const accionStock = esSalida
    ? `se <b>devolveran ${fmtNum(mv.cantidad)} ${esc(mv.unidad || '')}</b> al stock`
    : `se <b>descontaran ${fmtNum(mv.cantidad)} ${esc(mv.unidad || '')}</b> del stock`;
  const bloqueStock = existeMat
    ? `<label style="display:flex;align-items:center;gap:8px;margin-top:14px;color:var(--texto-dim);font-size:13px;line-height:1.5">
         <input type="checkbox" id="del-ajustar" checked style="width:auto;flex:none" />
         <span>Ajustar el stock de "<b style="color:#fff">${esc(mat.nombre)}</b>" (${accionStock})</span>
       </label>`
    : `<p style="color:var(--texto-mute);font-size:12.5px;margin-top:12px">El material de este movimiento ya no existe en el inventario, asi que el stock no cambiara.</p>`;
  abrirModal('Eliminar movimiento', `
    <p style="color:var(--texto-dim);line-height:1.6">Vas a eliminar este movimiento:</p>
    <div style="background:rgba(255,255,255,0.04);border-radius:10px;padding:12px 14px;margin:10px 0;font-size:13px;line-height:1.7">
      <div><b>Tipo:</b> ${(TIPOS[mv.tipo] || {}).label || mv.tipo}</div>
      <div><b>Material:</b> ${esc(mv.materialNombre)}</div>
      <div><b>Cantidad:</b> ${fmtNum(mv.cantidad)} ${esc(mv.unidad || '')}</div>
      <div><b>Fecha:</b> ${fmtFecha(mv.fecha)}</div>
      ${mv.responsable ? `<div><b>Responsable:</b> ${esc(mv.responsable)}</div>` : ''}
    </div>
    ${bloqueStock}
    <p style="color:#ff9db0;font-size:12px;margin-top:12px">Esta accion no se puede deshacer.</p>
    <div class="modal-acciones">
      <button class="btn-ghost" id="delmv-cancelar">Cancelar</button>
      <button class="btn-primary" id="delmv-ok" style="background:linear-gradient(135deg,#ff5470,#c0392b);color:#fff">Si, eliminar</button>
    </div>`);
  $('#delmv-cancelar').addEventListener('click', cerrarModal);
  $('#delmv-ok').addEventListener('click', async () => {
    const ajustar = existeMat && !!(($('#del-ajustar') || {}).checked);
    const btn = $('#delmv-ok'); btn.disabled = true; btn.textContent = 'Eliminando...';
    try {
      await eliminarMovimiento(mv, ajustar);
      toast('Movimiento eliminado', 'ok');
      cerrarModal();
    } catch (e) { toast('Error: ' + e.message, 'error'); btn.disabled = false; btn.textContent = 'Si, eliminar'; }
  });
}

function confirmarEliminarOrden(orden) {
  if (!exigirPermisoEdicion()) return;
  const ligados = estado.movimientos.filter((m) => m.ordenId === orden.id);
  const idsExistentes = estado.materiales.map((m) => m.id);
  const nItems = (orden.items || []).length;
  const hayMovs = ligados.length > 0;
  abrirModal('Eliminar orden — ' + esc(orden.numero || ''), `
    <p style="color:var(--texto-dim);line-height:1.6">Vas a eliminar la orden <b style="color:#fff">${esc(orden.numero || '')}</b>
      (${(TIPOS[orden.tipo] || {}).label || orden.tipo}) con ${nItems} material(es).</p>
    ${hayMovs
      ? `<p style="color:var(--texto-dim);font-size:13px;margin-top:10px;line-height:1.5">Se eliminaran tambien sus <b>${ligados.length}</b> movimiento(s) asociado(s).</p>`
      : `<p style="color:var(--texto-dim);font-size:13px;margin-top:10px;line-height:1.5">Esta orden no tiene movimientos que afecten el stock (pedido pendiente), asi que el inventario no cambia.</p>`}
    <label style="display:flex;align-items:center;gap:8px;margin-top:12px;color:var(--texto-dim);font-size:13px;line-height:1.5">
      <input type="checkbox" id="delord-ajustar" ${hayMovs ? 'checked' : 'disabled'} style="width:auto;flex:none" />
      <span>Ajustar el stock automaticamente (revertir el efecto de la orden)</span>
    </label>
    <p style="color:#ff9db0;font-size:12px;margin-top:12px">Esta accion no se puede deshacer.</p>
    <div class="modal-acciones">
      <button class="btn-ghost" id="delord-cancelar">Cancelar</button>
      <button class="btn-primary" id="delord-ok" style="background:linear-gradient(135deg,#ff5470,#c0392b);color:#fff">Si, eliminar</button>
    </div>`);
  $('#delord-cancelar').addEventListener('click', cerrarModal);
  $('#delord-ok').addEventListener('click', async () => {
    const ajustar = hayMovs && !!(($('#delord-ajustar') || {}).checked);
    const btn = $('#delord-ok'); btn.disabled = true; btn.textContent = 'Eliminando...';
    try {
      await eliminarOrden(orden, ligados, ajustar ? idsExistentes : []);
      toast('Orden eliminada', 'ok');
      cerrarModal();
    } catch (e) { toast('Error: ' + e.message, 'error'); btn.disabled = false; btn.textContent = 'Si, eliminar'; }
  });
}

/* ==================================================================
   HERRAMIENTAS (vista separada con trazabilidad)
   ================================================================== */
function renderHerramientas() {
  const tbody = $('#cuerpo-herramientas');
  if (!tbody) return;
  const buscar = ($('#buscar-herr') && $('#buscar-herr').value || '').toLowerCase().trim();
  const filtroEstado = ($('#filtro-estado-herr') && $('#filtro-estado-herr').value) || '';
  let herramientas = estado.materiales.filter((m) => m.esHerramienta);
  if (buscar) {
    herramientas = herramientas.filter((h) =>
      (h.serial || '').toLowerCase().includes(buscar) ||
      (h.nombre || '').toLowerCase().includes(buscar) ||
      (h.marca || '').toLowerCase().includes(buscar) ||
      (h.modelo || '').toLowerCase().includes(buscar)
    );
  }
  if (filtroEstado) herramientas = herramientas.filter((h) => h.estadoHerr === filtroEstado);

  const vacio = $('#herr-vacio');
  if (vacio) vacio.hidden = herramientas.length > 0;
  if (herramientas.length === 0) { tbody.innerHTML = ''; return; }

  const estadoLabel = (e) => {
    const labels = { disponible: 'Disponible', en_uso: 'En uso', mantenimiento: 'Mantenimiento', baja: 'Baja' };
    return labels[e] || e || 'Disponible';
  };

  // Agrupar por categoria (tipo de herramienta), luego por clase
  const porTipo = {};
  for (const h of herramientas) {
    const tipo = h.categoria || 'Sin clasificar';
    const clase = (h.clase || '').trim() || 'Sin clase';
    porTipo[tipo] = porTipo[tipo] || {};
    (porTipo[tipo][clase] = porTipo[tipo][clase] || []).push(h);
  }
  const tipos = Object.keys(porTipo).sort((a, b) => a.localeCompare(b));

  let html = '';
  for (const tipo of tipos) {
    const clases = Object.keys(porTipo[tipo]).sort((a, b) => a.localeCompare(b));
    const totalTipo = clases.reduce((s, c) => s + porTipo[tipo][c].length, 0);
    const tipoCerrado = !herrGruposAbiertos.tipos.has(tipo);
    html += `<tr class="inv-tipo ${tipoCerrado ? '' : 'abierto'}" data-toggle-herr-cat="${esc(tipo)}"><td colspan="7"><span class="caret">\u25B8</span> \uD83D\uDD27 ${esc(tipo)} <span class="conteo">(${totalTipo})</span></td></tr>`;
    for (const clase of clases) {
      const items = porTipo[tipo][clase].slice().sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
      const cKey = tipo + '||' + clase;
      const claseCerrada = !herrGruposAbiertos.clases.has(cKey);
      html += `<tr class="inv-clase ${claseCerrada ? '' : 'abierto'}" data-toggle-herr-clase="${esc(cKey)}"${tipoCerrado ? ' hidden' : ''}><td colspan="7"><span class="caret">\u25B8</span> ${esc(clase)} <span class="conteo">(${items.length})</span></td></tr>`;
      const filasOcultas = tipoCerrado || claseCerrada;
      for (const h of items) {
        html += `<tr data-herr-id="${h.id}" style="cursor:pointer"${filasOcultas ? ' hidden' : ''}>
      <td><b>${esc(h.serial || '-')}</b></td>
      <td>${esc(h.nombre)}</td>
      <td>${esc(h.marca || '')}${h.modelo ? ' / ' + esc(h.modelo) : ''}</td>
      <td><span class="estado-badge ${esc(h.estadoHerr || 'disponible')}">${estadoLabel(h.estadoHerr)}</span></td>
      <td>${esc(h.responsableActual || '-')}</td>
      <td>${h.frenteActual ? 'Frente ' + esc(h.frenteActual) : '-'}</td>
      <td class="cen">
        <button class="btn-ghost btn-sm" data-herr-editar="${h.id}" title="Editar">\u270E</button>
        <button class="btn-ghost btn-sm" data-herr-traza="${h.id}" title="Ver trazabilidad">\uD83D\uDCCD</button>
      </td>
    </tr>`;
      }
    }
  }

  tbody.innerHTML = html;

  // Toggle eventos para categorias
  tbody.querySelectorAll('[data-toggle-herr-cat]').forEach((el) => el.addEventListener('click', () => {
    const t = el.dataset.toggleHerrCat;
    if (herrGruposAbiertos.tipos.has(t)) herrGruposAbiertos.tipos.delete(t); else herrGruposAbiertos.tipos.add(t);
    renderHerramientas();
  }));
  tbody.querySelectorAll('[data-toggle-herr-clase]').forEach((el) => el.addEventListener('click', () => {
    const c = el.dataset.toggleHerrClase;
    if (herrGruposAbiertos.clases.has(c)) herrGruposAbiertos.clases.delete(c); else herrGruposAbiertos.clases.add(c);
    renderHerramientas();
  }));
  // Eventos de acciones
  tbody.querySelectorAll('[data-herr-traza]').forEach((btn) => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); modalTrazabilidad(btn.dataset.herrTraza); });
  });
  tbody.querySelectorAll('[data-herr-editar]').forEach((btn) => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); modalMaterial(btn.dataset.herrEditar); });
  });
  tbody.querySelectorAll('[data-herr-id]').forEach((tr) => {
    tr.addEventListener('dblclick', () => modalTrazabilidad(tr.dataset.herrId));
  });
}

function modalTrazabilidad(id) {
  const h = estado.materiales.find((x) => x.id === id);
  if (!h) return;
  const historial = h.historial || [];
  const filas = historial.length > 0
    ? historial.map((ev, i) => `<tr>
        <td>${i + 1}</td>
        <td>${esc(ev.fecha || '-')}</td>
        <td>${esc(ev.accion || '-')}</td>
        <td>${esc(ev.responsable || '-')}</td>
        <td>${ev.frente ? 'Frente ' + esc(ev.frente) : '-'}</td>
        <td>${esc(ev.nota || '')}</td>
      </tr>`).join('')
    : '<tr><td colspan="6" style="text-align:center;color:var(--texto-mute)">Sin historial registrado</td></tr>';

  abrirModal('Trazabilidad: ' + (h.nombre || ''), `
    <div style="margin-bottom:12px">
      <p style="color:var(--texto-dim);margin:0 0 4px"><b>Serial:</b> ${esc(h.serial || '-')} &nbsp; <b>Marca:</b> ${esc(h.marca || '-')} &nbsp; <b>Modelo:</b> ${esc(h.modelo || '-')}</p>
      <p style="color:var(--texto-dim);margin:0"><b>Estado:</b> <span class="estado-badge ${esc(h.estadoHerr || 'disponible')}">${esc(h.estadoHerr || 'disponible')}</span>
        &nbsp; <b>Responsable:</b> ${esc(h.responsableActual || '-')} &nbsp; <b>Frente:</b> ${h.frenteActual ? 'Frente ' + esc(h.frenteActual) : '-'}</p>
    </div>
    <div class="panel sin-pad" style="max-height:320px;overflow:auto">
      <table class="tabla tabla-detalle">
        <thead><tr><th>#</th><th>Fecha</th><th>Accion</th><th>Responsable</th><th>Frente</th><th>Nota</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <div class="modal-acciones" style="margin-top:14px">
      <button class="btn-ghost" id="traza-cerrar">Cerrar</button>
    </div>`);
  $('#traza-cerrar').addEventListener('click', cerrarModal);
}

/* ==================================================================
   KITS (plantillas de materiales, editables por el usuario)
   ================================================================== */
function renderKits() {
  if (!$('#cuerpo-kits')) return;
  $('#kits-vacio').hidden = estado.kits.length !== 0;
  $('#cuerpo-kits').innerHTML = estado.kits.map((k) => {
    const detalle = (k.items || []).map((it) => `<tr><td>${esc(it.materialNombre)}</td><td class="der"><b>${fmtNum(it.cantidad)}</b> ${esc(it.unidad || '')}</td></tr>`).join('');
    return `
    <tr class="grupo-row" data-key="${k.id}" title="Doble clic para ver el contenido">
      <td><span class="caret">▸</span> <b>${esc(k.nombre)}</b></td>
      <td class="der">${(k.items || []).length}</td>
      <td class="cen"><div class="acciones-cel">
        <button class="btn-icon" title="Usar en una salida" data-usar-kit="${k.id}">📤</button>
        <button class="btn-icon" title="Duplicar" data-duplicar-kit="${k.id}">⧉</button>
        <button class="btn-icon" title="Editar" data-editar-kit="${k.id}">✎</button>
        <button class="btn-icon peligro" title="Eliminar" data-del-kit="${k.id}">🗑</button>
      </div></td>
    </tr>
    <tr class="grupo-detalle" data-key="${k.id}" hidden>
      <td colspan="3">
        <table class="tabla-detalle">
          <thead><tr><th>Material / Herramienta</th><th class="der">Cantidad</th></tr></thead>
          <tbody>${detalle || '<tr><td colspan="2" style="color:var(--texto-mute)">Sin materiales.</td></tr>'}</tbody>
        </table>
      </td>
    </tr>`;
  }).join('');
  const cuerpo = $('#cuerpo-kits');
  const toggleKit = (row) => {
    const det = row.nextElementSibling;
    if (det && det.classList.contains('grupo-detalle')) { det.hidden = !det.hidden; row.classList.toggle('abierto', !det.hidden); }
  };
  cuerpo.querySelectorAll('tr.grupo-row').forEach((row) => {
    row.addEventListener('dblclick', (e) => { if (e.target.closest('button')) return; toggleKit(row); });
    const caret = row.querySelector('.caret');
    if (caret) caret.addEventListener('click', (e) => { e.stopPropagation(); toggleKit(row); });
  });
  cuerpo.querySelectorAll('[data-editar-kit]').forEach((b) => b.addEventListener('click', () => modalKit(b.dataset.editarKit)));
  cuerpo.querySelectorAll('[data-del-kit]').forEach((b) => b.addEventListener('click', () => confirmarEliminarKit(b.dataset.delKit)));
  cuerpo.querySelectorAll('[data-usar-kit]').forEach((b) => b.addEventListener('click', () => usarKitEnSalida(b.dataset.usarKit)));
  cuerpo.querySelectorAll('[data-duplicar-kit]').forEach((b) => b.addEventListener('click', () => duplicarKit(b.dataset.duplicarKit)));
}

// Abre el modal de kit como NUEVO, precargado con el contenido de otro kit.
function duplicarKit(id) {
  if (!exigirPermisoEdicion()) return;
  const k = estado.kits.find((x) => x.id === id);
  if (!k) return;
  modalKit(null, {
    nombre: (k.nombre || '') + ' (copia)',
    items: (k.items || []).map((it) => ({ materialId: it.materialId, cantidad: it.cantidad }))
  });
}

// Abre una nueva orden de salida precargada con los materiales del kit.
function usarKitEnSalida(kitId) {
  if (!exigirPermisoEdicion()) return;
  const kit = estado.kits.find((k) => k.id === kitId);
  if (!kit) return;
  const items = (kit.items || [])
    .filter((it) => estado.materiales.some((m) => m.id === it.materialId))
    .map((it) => ({ materialId: it.materialId, cantidad: it.cantidad }));
  if (items.length === 0) { toast('Los materiales de este kit ya no existen en el inventario', 'error'); return; }
  modalOrden('salida', { frente: '', proveedor: '', responsable: '', nota: '', items });
}

function modalKit(id, prefill) {
  if (!exigirPermisoEdicion()) return;
  if (estado.materiales.length === 0) { toast('Primero agrega materiales al inventario', 'error'); return; }
  iniciarVentanaTrabajo('🧰');
  const kit = id ? estado.kits.find((k) => k.id === id) : null;
  const base = kit || prefill || null;
  estado.itemsKit = (base && base.items && base.items.length)
    ? base.items.map((it, i) => ({ _id: Date.now() + i, materialId: it.materialId || '', cantidad: it.cantidad || '', unidad: it.unidad || '', _filtro: '', _editandoMat: !it.materialId }))
    : [];

  const tituloBase = kit ? 'Editar kit' : (prefill ? 'Duplicar kit' : 'Nuevo kit');
  abrirModal(tituloBase, `
    <div class="campo full" style="margin-bottom:12px"><label>Nombre del kit *</label>
      <input id="k-nombre" value="${esc(base ? base.nombre : '')}" placeholder="Ej: Kit herramientas basico" /></div>
    <label style="display:block;font-size:12px;color:var(--texto-dim);margin:6px 0 6px;font-weight:600">Materiales / Herramientas del kit</label>
    <div id="k-panel-rapido"></div>
    <div class="orden-items" id="kit-items"></div>
    <button class="btn-ghost orden-add" id="k-add">＋ Renglón manual</button>
    <div class="modal-acciones">
      <button class="btn-ghost" id="k-minimizar">▬ Minimizar</button>
      <button class="btn-ghost" id="k-cancelar">Cancelar</button>
      <button class="btn-primary" id="k-guardar">${kit ? 'Guardar cambios' : 'Crear kit'}</button>
    </div>`, '780px');
  const vActual = ventanas.activa;
  const actualizarTitKit = () => {
    if (!vActual) return;
    const nom = (($('#k-nombre') || {}).value || '').trim();
    vActual.titulo = nom ? `Kit: ${nom}` : tituloBase;
    if (ventanas.activa === vActual) $('#modal-titulo').textContent = vActual.titulo;
    renderBarraVentanas();
  };
  if ($('#k-nombre')) $('#k-nombre').addEventListener('input', actualizarTitKit);
  if (base && base.nombre) actualizarTitKit();

  let panelRapidoKit = null;

  const render = () => {
    const contK = $('#kit-items');
    if (estado.itemsKit.length === 0) {
      contK.innerHTML = `<div style="padding:12px;border:1px dashed rgba(255,255,255,0.14);border-radius:9px;text-align:center;color:var(--texto-mute);font-size:12px">Aún no hay materiales en este kit. Usa el <b>Catálogo Multi-Selección</b> o <b>Pegar lista de texto</b> arriba para agregar varios de una vez.</div>`;
      if (panelRapidoKit) panelRapidoKit.refrescarBadgesEnLista();
      return;
    }
    contK.innerHTML = estado.itemsKit.map((it, idx) => {
      const matRow = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
      const usarCompacto = !!(matRow && !it._editandoMat);
      if (usarCompacto) {
        return `
        <div class="orden-item-compacto sin-reqdev" data-row="${it._id}">
          <div class="ord-item-idx">#${idx + 1}</div>
          <div class="ord-item-info">
            <div class="ord-item-nom-wrap">
              <span class="ord-item-nom">${esc(matRow.nombre)}</span>
              <span class="ord-item-stock">(Disp: ${esc(formatearStockCompacto(matRow))})</span>
              <button type="button" class="ord-item-edit-btn" data-cambiar-mat="${it._id}" title="Cambiar este material por otro">✎</button>
            </div>
          </div>
          <div class="orden-cant-box">
            <div class="cant-stepper">
              <button type="button" data-step-dec="${it._id}" title="Restar 1">−</button>
              <input type="number" step="any" min="0" placeholder="Cant." data-campo="cantidad" value="${it.cantidad}" />
              <button type="button" data-step-inc="${it._id}" title="Sumar 1">＋</button>
            </div>
            <span class="ord-item-uni-tag">${esc(it.unidad || matRow.unidad || 'und')}</span>
          </div>
          <button type="button" class="btn-icon peligro" data-quitar="${it._id}" title="Quitar">✕</button>
        </div>`;
      }
      return `
      <div class="orden-item-row" data-row="${it._id}">
        <div class="mat-picker">
          <input type="text" class="mat-filtro" placeholder="🔎 Escribe para filtrar (ej: cable 12, pvc 1/2)" data-campo="filtro" value="${esc(it._filtro || '')}" />
          <select data-campo="materialId">${opcionesMaterialAgrupadas(it.materialId, it._filtro)}</select>
        </div>
        <input type="number" step="any" min="0" placeholder="Cantidad" data-campo="cantidad" value="${it.cantidad}" />
        <button type="button" class="btn-icon peligro" data-quitar="${it._id}" title="Quitar">✕</button>
      </div>`;
    }).join('');
    contK.querySelectorAll('[data-row]').forEach((row) => {
      const rid = Number(row.dataset.row);
      const item = estado.itemsKit.find((x) => x._id === rid);
      if (!item) return;
      const selEl = row.querySelector('select[data-campo="materialId"]');
      const filtroEl = row.querySelector('.mat-filtro');
      const cantEl = row.querySelector('input[data-campo="cantidad"]');
      const btnEditMat = row.querySelector('[data-cambiar-mat]');
      const btnStepDec = row.querySelector('[data-step-dec]');
      const btnStepInc = row.querySelector('[data-step-inc]');

      if (btnEditMat) {
        btnEditMat.addEventListener('click', () => { item._editandoMat = true; render(); });
      }
      if (filtroEl && selEl) {
        filtroEl.addEventListener('input', () => { item._filtro = filtroEl.value; selEl.innerHTML = opcionesMaterialAgrupadas(item.materialId, item._filtro); });
      }
      if (selEl) {
        selEl.addEventListener('change', () => {
          item.materialId = selEl.value;
          const m = estado.materiales.find((x) => x.id === item.materialId);
          if (m) {
            item.unidad = m.unidad || 'unidad';
            if (!(Number(item.cantidad) > 0)) item.cantidad = 1;
            item._editandoMat = false;
            item._filtro = '';
            render();
          }
        });
      }
      if (cantEl) {
        cantEl.addEventListener('input', () => {
          item.cantidad = cantEl.value;
          if (panelRapidoKit) panelRapidoKit.refrescarBadgesEnLista();
        });
      }
      if (btnStepDec && cantEl) {
        btnStepDec.addEventListener('click', () => {
          const nuevo = Math.max(0, roundPrec((Number(item.cantidad) || 0) - 1, 4));
          item.cantidad = nuevo > 0 ? nuevo : '';
          cantEl.value = item.cantidad;
          if (panelRapidoKit) panelRapidoKit.refrescarBadgesEnLista();
        });
      }
      if (btnStepInc && cantEl) {
        btnStepInc.addEventListener('click', () => {
          const nuevo = roundPrec((Number(item.cantidad) || 0) + 1, 4);
          item.cantidad = nuevo;
          cantEl.value = nuevo;
          if (panelRapidoKit) panelRapidoKit.refrescarBadgesEnLista();
        });
      }
      row.querySelector('[data-quitar]').addEventListener('click', () => {
        estado.itemsKit = estado.itemsKit.filter((x) => x._id !== rid);
        render();
      });
    });
    if (panelRapidoKit) panelRapidoKit.refrescarBadgesEnLista();
  };

  panelRapidoKit = montarPanelDespachoRapido($('#k-panel-rapido'), {
    etiquetaDestino: 'el kit',
    obtenerItemsActuales: () => estado.itemsKit,
    alAgregarItems: (lote) => {
      const res = fusionarItemsEnLista(estado.itemsKit, lote);
      estado.itemsKit = res.lista;
      render();
      if (res.agregados > 0 || res.sumados > 0) {
        const partes = [];
        if (res.agregados > 0) partes.push(`${res.agregados} agregado${res.agregados === 1 ? '' : 's'}`);
        if (res.sumados > 0) partes.push(`${res.sumados} sumado${res.sumados === 1 ? '' : 's'}`);
        toast(`✅ Kit actualizado: ${partes.join(' · ')}`, 'ok');
      }
    }
  });
  render();
  if (vActual) {
    vActual.buscarEnCatalogo = (termino) => panelRapidoKit ? panelRapidoKit.buscar(termino) : { total: 0, termino };
  }
  if (!base && panelRapidoKit) {
    setTimeout(() => panelRapidoKit.enfocarBuscador(), 80);
  }

  $('#k-add').addEventListener('click', () => {
    estado.itemsKit.push({ _id: Date.now() + Math.random(), materialId: '', cantidad: '', unidad: '', _filtro: '', _editandoMat: true });
    render();
    const ultFiltro = Array.from($$('#kit-items .mat-filtro')).pop();
    if (ultFiltro) ultFiltro.focus();
  });
  if ($('#k-minimizar')) $('#k-minimizar').addEventListener('click', minimizarModal);
  $('#k-cancelar').addEventListener('click', () => cerrarVentana(vActual));
  $('#k-guardar').addEventListener('click', async () => {
    const nombre = $('#k-nombre').value.trim();
    if (!nombre) { toast('Ponle un nombre al kit', 'error'); return; }
    const items = estado.itemsKit
      .filter((it) => it.materialId && Number(it.cantidad) > 0)
      .map((it) => { const m = estado.materiales.find((x) => x.id === it.materialId); return { materialId: it.materialId, materialNombre: m ? m.nombre : '', cantidad: Number(it.cantidad), unidad: m ? m.unidad : 'unidad' }; });
    if (items.length === 0) { toast('Agrega al menos un material con cantidad', 'error'); return; }
    const btn = $('#k-guardar'); btn.disabled = true; btn.textContent = 'Guardando...';
    try {
      if (kit) { await actualizarKit(kit.id, { nombre, items }); toast('Kit actualizado', 'ok'); }
      else { await agregarKit({ nombre, items }); toast('Kit creado', 'ok'); }
      cerrarVentana(vActual);
    } catch (e) { toast('Error: ' + e.message, 'error'); btn.disabled = false; btn.textContent = kit ? 'Guardar cambios' : 'Crear kit'; }
  });
}

function confirmarEliminarKit(id) {
  if (!exigirPermisoEdicion()) return;
  const k = estado.kits.find((x) => x.id === id);
  if (!k) return;
  abrirModal('Eliminar kit', `
    <p style="color:var(--texto-dim);line-height:1.6">Vas a eliminar el kit <b style="color:#fff">${esc(k.nombre)}</b>. Esto NO afecta el inventario ni las ordenes ya generadas.</p>
    <div class="modal-acciones">
      <button class="btn-ghost" id="dk-cancelar">Cancelar</button>
      <button class="btn-primary" id="dk-ok" style="background:linear-gradient(135deg,#ff5470,#c0392b);color:#fff">Si, eliminar</button>
    </div>`);
  $('#dk-cancelar').addEventListener('click', cerrarModal);
  $('#dk-ok').addEventListener('click', async () => {
    try { await eliminarKit(id); toast('Kit eliminado', 'ok'); cerrarModal(); }
    catch (e) { toast('Error: ' + e.message, 'error'); }
  });
}

/* ==================================================================
   RESPONSABLES (historial por persona)
   ================================================================== */
function llenarResponsables() {
  const sel = $('#sel-responsable');
  if (!sel) return;
  const actual = sel.value;
  const nombres = Array.from(new Set(estado.movimientos.map((m) => (m.responsable || '').trim()).filter(Boolean))).sort();
  sel.innerHTML = '<option value="">— Elige un responsable —</option>' + nombres.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  if (nombres.includes(actual)) sel.value = actual;
  renderResponsable();
}
function movimientosDeResponsable(nombre) {
  return estado.movimientos.filter((m) => (m.responsable || '').trim() === nombre);
}
// Nombres de responsables ya usados (para autocompletar y evitar duplicados).
// Directorio de responsables con memoria (localStorage): nombre → whatsapp.
// Se actualiza cada vez que se guarda una orden con responsables.
const CLAVE_DIR_RESP = 'fviecom_directorio_responsables';
function leerDirectorioResp() {
  try { return JSON.parse(localStorage.getItem(CLAVE_DIR_RESP) || '{}'); } catch (e) { return {}; }
}
function guardarDirectorioResp(responsables) {
  const dir = leerDirectorioResp();
  (responsables || []).forEach((r) => {
    const nom = (r.nombre || '').trim();
    const wa = (r.whatsapp || '').trim();
    if (nom) { if (wa) dir[nom] = wa; else if (!dir[nom]) dir[nom] = ''; }
  });
  try { localStorage.setItem(CLAVE_DIR_RESP, JSON.stringify(dir)); } catch (e) { /* ignore */ }
}
function buscarWhatsappResp(nombre) {
  const dir = leerDirectorioResp();
  const nom = (nombre || '').trim();
  return dir[nom] || '';
}
function responsablesExistentes() {
  const fromMov = estado.movimientos.map((m) => (m.responsable || '').trim()).filter(Boolean);
  const fromDir = Object.keys(leerDirectorioResp());
  return Array.from(new Set([...fromMov, ...fromDir])).sort((a, b) => a.localeCompare(b));
}
function renderResponsable() {
  const cuerpo = $('#cuerpo-responsable');
  if (!cuerpo) return;
  const nombre = $('#sel-responsable').value;
  const buscarEl = $('#buscar-resp');
  if (buscarEl) buscarEl.disabled = !nombre;
  if (!nombre) { cuerpo.innerHTML = ''; $('#resp-vacio').hidden = false; $('#resp-vacio').textContent = 'Elige un responsable para ver su historial completo.'; if (buscarEl) buscarEl.value = ''; return; }
  const lista = movimientosDeResponsable(nombre);
  const qResp = normTxt(buscarEl ? buscarEl.value : '');
  $('#resp-vacio').hidden = lista.length !== 0;
  if (lista.length === 0) { $('#resp-vacio').textContent = 'Este responsable no tiene movimientos.'; cuerpo.innerHTML = ''; return; }

  // Filtro de tipo de material (herramientas / materiales / todos)
  const filtroTipo = (($('#filtro-tipo-resp') || {}).value) || '';
  const vistaResp = (($('#vista-resp') || {}).value) || 'pedido';

  // --- VISTA POR TOTALES ---
  if (vistaResp === 'totales') {
    const matDe = (mv) => estado.materiales.find((x) => x.id === mv.materialId);
    const pasaTexto = (mv) => !qResp || normTxt((mv.materialNombre || '') + ' ' + (mv.nota || '')).includes(qResp);
    const movsFiltr = lista.filter((mv) => {
      const m = matDe(mv);
      if (filtroTipo === 'herramientas' && (!m || !m.esHerramienta)) return false;
      if (filtroTipo === 'materiales' && m && m.esHerramienta) return false;
      return pasaTexto(mv);
    });
    // Agrupar por material: sumar salidas, restar devoluciones
    const totales = {};
    for (const mv of movsFiltr) {
      const k = mv.materialId || mv.materialNombre;
      if (!totales[k]) {
        const m = matDe(mv);
        totales[k] = { nombre: mv.materialNombre, unidad: mv.unidad || (m ? m.unidad : ''), esHerr: m ? m.esHerramienta : false, serial: m ? m.serial : '', salidas: 0, devoluciones: 0, entradas: 0 };
      }
      if (mv.tipo === 'salida') totales[k].salidas += Number(mv.cantidad) || 0;
      else if (mv.tipo === 'devolucion') totales[k].devoluciones += Number(mv.cantidad) || 0;
      else totales[k].entradas += Number(mv.cantidad) || 0;
    }
    const filas = Object.values(totales).sort((a, b) => a.nombre.localeCompare(b.nombre));
    const herrTotales = filas.filter((r) => r.esHerr);
    const matTotales = filas.filter((r) => !r.esHerr);
    let html = '';
    if (herrTotales.length > 0) {
      html += `<tr class="inv-tipo abierto"><td colspan="6"><b>🔧 HERRAMIENTAS (${herrTotales.length})</b></td></tr>`;
      html += herrTotales.map((r) => {
        const neto = r.salidas - r.devoluciones;
        return `<tr><td>${esc(r.nombre)}${r.serial ? ' <span style="color:var(--texto-mute)">[' + esc(r.serial) + ']</span>' : ''}</td><td class="der">${fmtNum(r.salidas)}</td><td class="der">${fmtNum(r.devoluciones)}</td><td class="der"><b>${fmtNum(neto)}</b></td><td>${esc(r.unidad)}</td><td>${neto > 0 ? '<span class="estado-badge en_uso">Pendiente</span>' : '<span class="estado-badge disponible">Devuelto</span>'}</td></tr>`;
      }).join('');
    }
    if (matTotales.length > 0) {
      html += `<tr class="inv-tipo abierto"><td colspan="6"><b>📦 MATERIALES (${matTotales.length})</b></td></tr>`;
      html += matTotales.map((r) => {
        const neto = r.salidas - r.devoluciones;
        return `<tr><td>${esc(r.nombre)}</td><td class="der">${fmtNum(r.salidas)}</td><td class="der">${fmtNum(r.devoluciones)}</td><td class="der"><b>${fmtNum(neto)}</b></td><td>${esc(r.unidad)}</td><td></td></tr>`;
      }).join('');
    }
    if (!html) html = '<tr><td colspan="6" class="cen" style="padding:20px;color:var(--texto-mute)">Sin resultados para este filtro.</td></tr>';
    // Cambiar encabezado de tabla para vista totales
    const thead = cuerpo.closest('table') && cuerpo.closest('table').querySelector('thead tr');
    if (thead) thead.innerHTML = '<th>Material / Herramienta</th><th class="der">Salidas</th><th class="der">Devoluciones</th><th class="der">Neto</th><th>Unidad</th><th>Estado</th>';
    cuerpo.innerHTML = html;
    return;
  }

  // --- VISTA POR PEDIDO (la existente) ---
  // Restaurar encabezado de tabla si cambio de vista
  const thead = cuerpo.closest('table') && cuerpo.closest('table').querySelector('thead tr');
  if (thead) thead.innerHTML = '<th>Estado / Tipo</th><th>Material / Herramienta</th><th>Detalle</th><th>Orden / Frente</th><th>Info</th><th></th>';

  // Helper para estado de herramienta
  const estadoHerramientaLabel = (e) => {
    const labels = { disponible: '✅ Disponible', en_uso: '🔧 En uso', mantenimiento: '⚠️ Mantenimiento', baja: '❌ Baja' };
    return labels[e] || e || '✅ Disponible';
  };

  // Separar movimientos en materiales y herramientas (filtrados por texto del buscador)
  const matDe = (mv) => estado.materiales.find((x) => x.id === mv.materialId);
  const pasaTexto = (mv) => !qResp || normTxt((mv.materialNombre || '') + ' ' + (mv.nota || '') + ' ' + (mv.ordenNumero || '')).includes(qResp);
  const movsMat = filtroTipo === 'herramientas' ? [] : lista.filter((mv) => { const m = matDe(mv); return (!m || !m.esHerramienta) && pasaTexto(mv); });
  const movsHerr = filtroTipo === 'materiales' ? [] : lista.filter((mv) => { const m = matDe(mv); return m && m.esHerramienta && pasaTexto(mv); });

  // Agrupar por fecha (YYYY-MM-DD)
  const agruparPorFecha = (movs) => {
    const porFecha = {};
    for (const mv of movs) {
      const dia = (mv.fecha || '').slice(0, 10) || 'Sin fecha';
      if (!porFecha[dia]) porFecha[dia] = [];
      porFecha[dia].push(mv);
    }
    return Object.keys(porFecha).sort((a, b) => b.localeCompare(a)).map((dia) => ({ dia, movs: porFecha[dia] }));
  };

  // Herramientas actualmente en posesion (en_uso asignadas a este responsable)
  const herrEnPosesion = filtroTipo === 'materiales' ? [] : estado.materiales.filter((m) => m.esHerramienta && (m.responsableActual || '').trim() === nombre && m.estadoHerr === 'en_uso');

  // Materiales (no herramientas) marcados con reqDevolucion pendientes de devolver en ordenes de este responsable
  const matPendDevolucion = [];
  if (filtroTipo !== 'herramientas') {
    for (const o of estado.ordenes) {
      if (o.tipo !== 'salida' || estadoOrden(o) === 'devolucion_completada') continue;
      const esDeResp = (o.responsable || '').trim() === nombre ||
        (Array.isArray(o.responsables) && o.responsables.some((r) => ((typeof r === 'object' ? r.nombre : r) || '').trim() === nombre));
      if (!esDeResp) continue;
      (o.items || []).forEach((it, idx) => {
        if (!esItemPendienteDevolucion(it, o)) return;
        const m = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
        if (m && m.esHerramienta && herrEnPosesion.some((h) => h.id === m.id)) return;
        matPendDevolucion.push({ orden: o, item: it, itemIdx: idx, mat: m });
      });
    }
  }

  // Construir HTML
  let html = '';

  // --- Seccion: Herramientas y Materiales con devolucion pendiente en posesion actualmente ---
  const totalPendPosesion = herrEnPosesion.length + matPendDevolucion.length;
  if (totalPendPosesion > 0) {
    html += `<tr><td colspan="6" style="padding:14px 12px 8px;background:rgba(255,84,112,0.08);border-left:4px solid #ff5470">
      <b style="font-size:14px;color:#ff9db0">🔧 PENDIENTES DE DEVOLUCIÓN EN POSESIÓN ACTUAL (${totalPendPosesion})</b>
      <span style="font-size:11px;color:var(--texto-mute);margin-left:8px">Requieren devolución al almacén</span>
    </td></tr>`;
    html += herrEnPosesion.map((h) => `<tr style="background:rgba(255,84,112,0.04)">
      <td style="padding-left:18px"><span class="estado-badge ${esc(h.estadoHerr || 'disponible')}">${estadoHerramientaLabel(h.estadoHerr)}</span></td>
      <td><b>${esc(h.nombre)}</b></td>
      <td>${esc(h.serial || '-')}${h.marca ? ' · ' + esc(h.marca) : ''}${h.modelo ? ' / ' + esc(h.modelo) : ''}</td>
      <td>${h.frenteActual ? 'Frente ' + esc(h.frenteActual) : '-'}</td>
      <td style="font-size:11px;color:var(--texto-mute)">${esc(h.ubicacion || '')}</td>
      <td><button class="btn-ghost btn-devolver-directa" data-devolver-id="${h.id}" data-devolver-nombre="${esc(nombre)}" data-devolver-frente="${esc(h.frenteActual || '')}" style="font-size:11px;padding:3px 8px;white-space:nowrap">↩ Devolver</button></td>
    </tr>`).join('');
    html += matPendDevolucion.map(({ orden, item, itemIdx }) => `<tr style="background:rgba(245,158,11,0.06)">
      <td style="padding-left:18px"><span class="estado-badge mantenimiento">📦 Req. devolución</span></td>
      <td><b>${esc(item.materialNombre)}</b></td>
      <td><b>${fmtNum(item.cantidad)}</b> ${esc(item.unidad || '')}</td>
      <td>${esc(orden.numero || '-')}${orden.frente ? ' · Frente ' + esc(orden.frente) : ''}</td>
      <td style="font-size:11px;color:var(--texto-mute)">${fmtFechaCorta(orden.fecha)}</td>
      <td><button class="btn-ghost btn-devolver-item-orden" data-ord-id="${orden.id}" data-item-idx="${itemIdx}" style="font-size:11px;padding:3px 8px;white-space:nowrap">↩ Devolver</button></td>
    </tr>`).join('');
    html += `<tr><td colspan="6" style="padding:4px"></td></tr>`;
  }

  // --- Seccion: Historial de Herramientas (por fecha) ---
  if (movsHerr.length > 0) {
    html += `<tr><td colspan="5" style="padding:14px 12px 8px;background:rgba(77,163,255,0.08);border-left:4px solid #4da3ff">
      <b style="font-size:14px;color:#9fc2ef">🔧 HISTORIAL DE HERRAMIENTAS (${movsHerr.length} movimientos)</b>
    </td></tr>`;
    const gruposFecha = agruparPorFecha(movsHerr);
    for (const gf of gruposFecha) {
      html += `<tr><td colspan="5" style="padding:8px 12px 4px;font-size:12px;font-weight:700;color:var(--texto-dim);background:rgba(77,163,255,0.04)">📅 ${fmtFechaCorta(gf.dia)}</td></tr>`;
      for (const mv of gf.movs) {
        const m = matDe(mv);
        const estadoBadge = m ? `<span class="estado-badge ${esc(m.estadoHerr || 'disponible')}">${estadoHerramientaLabel(m.estadoHerr)}</span>` : '';
        html += `<tr>
          <td style="padding-left:18px"><span class="tipo-badge ${mv.tipo}">${(TIPOS[mv.tipo] || {}).label || mv.tipo}</span></td>
          <td><b>${esc(mv.materialNombre)}</b>${m && m.serial ? ' <span style="color:var(--texto-mute)">[' + esc(m.serial) + ']</span>' : ''}</td>
          <td style="text-align:right"><b>${fmtNum(mv.cantidad)}</b> ${esc(mv.unidad || '')}</td>
          <td>${esc(mv.ordenNumero || '-')}</td>
          <td>${estadoBadge}</td>
        </tr>`;
      }
    }
    html += `<tr><td colspan="5" style="padding:4px"></td></tr>`;
  }

  // --- Seccion: Historial de Materiales (por fecha) ---
  if (movsMat.length > 0) {
    html += `<tr><td colspan="5" style="padding:14px 12px 8px;background:rgba(46,204,113,0.08);border-left:4px solid #2ecc71">
      <b style="font-size:14px;color:#7ee6a8">📦 HISTORIAL DE MATERIALES (${movsMat.length} movimientos)</b>
    </td></tr>`;
    const gruposFecha = agruparPorFecha(movsMat);
    for (const gf of gruposFecha) {
      html += `<tr><td colspan="5" style="padding:8px 12px 4px;font-size:12px;font-weight:700;color:var(--texto-dim);background:rgba(46,204,113,0.04)">📅 ${fmtFechaCorta(gf.dia)}</td></tr>`;
      for (const mv of gf.movs) {
        const lugar = mv.frente ? esc(mv.frente) : esc(mv.proveedor || '-');
        html += `<tr>
          <td style="padding-left:18px"><span class="tipo-badge ${mv.tipo}">${(TIPOS[mv.tipo] || {}).label || mv.tipo}</span></td>
          <td><b>${esc(mv.materialNombre)}</b></td>
          <td style="text-align:right"><b>${fmtNum(mv.cantidad)}</b> ${esc(mv.unidad || '')}</td>
          <td>${esc(mv.ordenNumero || '-')}</td>
          <td>${lugar}</td>
        </tr>`;
      }
    }
  }

  cuerpo.innerHTML = html;

  // Evento para devolucion directa de herramienta desde la vista de responsable
  cuerpo.querySelectorAll('.btn-devolver-directa').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const materialId = btn.dataset.devolverId;
      const responsable = btn.dataset.devolverNombre;
      const frente = btn.dataset.devolverFrente;
      const mat = estado.materiales.find((m) => m.id === materialId);
      if (!mat) { toast('Herramienta no encontrada', 'error'); return; }
      if (!confirm('Devolver "' + (mat.nombre || '') + '" al almacen?')) return;
      btn.disabled = true; btn.textContent = 'Procesando...';
      try {
        await actualizarHerramientaDespacho(materialId, responsable, frente, 'devolucion');
        await registrarMovimiento({
          tipo: 'devolucion',
          materialId: materialId,
          materialNombre: mat.nombre || '',
          cantidad: 1,
          unidad: mat.unidad || 'unidad',
          frente: frente,
          contrato: contratoDeFrente(frente),
          proveedor: '',
          responsable: responsable,
          nota: 'Devolucion directa desde vista de responsable',
          usuario: nombreUsuario()
        });
        const ordenAsociada = estado.ordenes.find((o) => o.tipo === 'salida' && estadoOrden(o) !== 'devolucion_completada' && (o.items || []).some((it) => it.materialId === materialId && !it.devuelto));
        if (ordenAsociada) {
          ordenAsociada.items.forEach((it) => { if (it.materialId === materialId) it.devuelto = true; });
          const nuevoEst = recalcularEstadoDevolucionOrden(ordenAsociada);
          ordenAsociada.estado = nuevoEst;
          await actualizarEstadoOrden(ordenAsociada.id, nuevoEst, ordenAsociada.items);
        }
        toast('Herramienta "' + (mat.nombre || '') + '" devuelta al almacen', 'ok');
        renderResponsable();
        const pseudoOrden = { numero: ordenAsociada ? ordenAsociada.numero : 'DEV-' + Date.now().toString(36), frente: frente, responsable: responsable };
        const itemsDevueltos = [{ materialId, materialNombre: mat.nombre, cantidad: 1, unidad: mat.unidad || 'unidad' }];
        imprimirOrdenDevolucionWhatsApp(pseudoOrden, itemsDevueltos);
      } catch (err) { toast('Error: ' + err.message, 'error'); btn.disabled = false; btn.textContent = '↩ Devolver'; }
    });
  });

  // Evento para devolucion directa de material marcado con reqDevolucion desde la vista de responsable
  cuerpo.querySelectorAll('.btn-devolver-item-orden').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ordId = btn.dataset.ordId;
      if (ordId) modalDevolverHerramientas(ordId);
    });
  });
}

// Genera el doc de devolucion y abre el modal de imprimir/compartir.
// El texto de WhatsApp es un resumen corto con emoji ✅.
function imprimirOrdenDevolucionWhatsApp(orden, itemsDevueltos) {
  const contrato = contratoReal(orden);
  const filas = itemsDevueltos.map((it, i) => {
    const m = estado.materiales.find((x) => x.id === it.materialId);
    return `<tr><td>${i + 1}</td><td>${esc(it.materialNombre)}</td><td>${esc(m && m.serial ? m.serial : '-')}</td><td style="text-align:right">${fmtNum(it.cantidad)}</td><td>${esc(it.unidad || '')}</td></tr>`;
  }).join('');
  const html = `<div class="doc">
    ${cabeceraDoc()}
    <h2 class="doc-titulo">ORDEN DE DEVOLUCION DE HERRAMIENTAS</h2>
    <div class="doc-meta">
      <div><b>Orden original:</b> ${esc(orden.numero || '-')}</div>
      <div><b>Fecha de devolucion:</b> ${fmtFecha(new Date().toISOString())}</div>
      <div><b>Contrato:</b> ${esc(contrato || '-')}</div>
      <div><b>Frente de obra:</b> ${esc(orden.frente || '-')}</div>
      <div><b>Responsable:</b> ${esc(orden.responsable || '-')}</div>
    </div>
    <table class="doc-tabla">
      <thead><tr><th>#</th><th>Herramienta</th><th>Serial</th><th style="text-align:right">Cantidad</th><th>Unidad</th></tr></thead>
      <tbody>${filas}</tbody>
    </table>
    <div style="border:2px solid #2ecc71;border-radius:10px;padding:14px 18px;margin:18px 0;text-align:center;color:#27ae60;font-size:14px;font-weight:bold;line-height:1.5">
      ✅ HERRAMIENTAS RECIBIDAS EN ALMACEN
    </div>
    ${firmasDoc(nombreUsuario(), orden.responsable)}
  </div>`;
  // Guardar texto especial para WhatsApp de devoluciones
  const waTexto = '✅ *Devolución de la orden (' + (orden.numero || '-') + ')*\n\n'
    + itemsDevueltos.map((it) => '• ' + it.materialNombre).join('\n')
    + '\n\n✅ Devuelto exitosamente';
  window._devolucionWhatsAppTexto = waTexto;
  imprimir(html, 'Devolucion_' + (orden.numero || 'herramienta'));
}

/* ==================================================================
   CONSUMO POR CONTRATO / FRENTE
   ================================================================== */
function llenarConsumo() {
  const selC = $('#cons-contrato');
  const selF = $('#cons-frente');
  if (!selC || !selF) return;
  const cActual = selC.value;
  const contratos = obtenerContratos();
  selC.innerHTML = '<option value="">Todos los contratos</option>' + Object.keys(contratos).map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  if (Object.keys(contratos).includes(cActual)) selC.value = cActual;
  llenarFrentesConsumo();
  aplicarPeriodoConsumo();
  renderConsumo();
}
function llenarFrentesConsumo() {
  const selC = $('#cons-contrato');
  const selF = $('#cons-frente');
  if (!selC || !selF) return;
  const c = selC.value;
  const fActual = selF.value;
  const contratos = obtenerContratos();
  let frentes = [];
  if (c) frentes = contratos[c] || [];
  else Object.keys(contratos).forEach((k) => { frentes = frentes.concat(contratos[k] || []); });
  frentes = Array.from(new Set(frentes));
  selF.innerHTML = '<option value="">Todos los frentes</option>' + frentes.map((f) => `<option value="${esc(f)}">Frente ${esc(f)}</option>`).join('');
  if (frentes.includes(fActual)) selF.value = fActual;
}
// Una "herramienta" es un material cuya categoria contiene "herramient".
function esHerramienta(categoria) { return /herramient/i.test(String(categoria || '')); }
function fmtFechaCorta(iso) {
  const p = String(iso || '').slice(0, 10).split('-');
  return p.length === 3 ? (p[2] + '/' + p[1] + '/' + p[0]) : (iso || '');
}
function rangoDePeriodo(periodo) {
  const hoy = new Date();
  const z = (n) => String(n).padStart(2, '0');
  const iso = (dt) => dt.getFullYear() + '-' + z(dt.getMonth() + 1) + '-' + z(dt.getDate());
  const y = hoy.getFullYear(), m = hoy.getMonth(), d = hoy.getDate();
  const hasta = iso(hoy);
  if (periodo === 'hoy') return { desde: iso(hoy), hasta };
  if (periodo === 'semana') return { desde: iso(new Date(y, m, d - 6)), hasta };
  if (periodo === 'mes') return { desde: iso(new Date(y, m, 1)), hasta };
  if (periodo === 'trimestre') return { desde: iso(new Date(y, Math.floor(m / 3) * 3, 1)), hasta };
  if (periodo === 'anio') return { desde: iso(new Date(y, 0, 1)), hasta };
  return null;
}
function aplicarPeriodoConsumo() {
  const per = (($('#cons-periodo') || {}).value) || 'todo';
  const dEl = $('#cons-desde'), hEl = $('#cons-hasta');
  if (!dEl || !hEl) return;
  if (per === 'personalizado') { dEl.disabled = false; hEl.disabled = false; }
  else if (per === 'todo') { dEl.value = ''; hEl.value = ''; dEl.disabled = true; hEl.disabled = true; }
  else { const r = rangoDePeriodo(per); if (r) { dEl.value = r.desde; hEl.value = r.hasta; } dEl.disabled = true; hEl.disabled = true; }
}
function rangoTextoConsumo(desde, hasta) {
  if (!desde && !hasta) return 'Historico completo';
  return 'Del ' + (desde ? fmtFechaCorta(desde) : 'el inicio') + ' al ' + (hasta ? fmtFechaCorta(hasta) : 'hoy');
}
function graficoConsumoHtml(filas) {
  const datos = filas.map((r) => ({ nombre: r.nombre, neto: (r.salidas - r.devoluciones) }))
    .filter((x) => x.neto > 0).sort((a, b) => b.neto - a.neto).slice(0, 20);
  if (datos.length === 0) return '';
  const max = Math.max.apply(null, datos.map((x) => x.neto).concat([1]));
  // Grafico de barras horizontales en SVG (se imprime como vector, siempre
  // visible completo). Texto en currentColor: claro en la app, oscuro en PDF.
  const W = 720, labelW = 200, valW = 56, gap = 6;
  const barMaxW = W - labelW - valW - gap;
  const rowH = 22, padY = 8;
  const H = padY * 2 + datos.length * rowH;
  const barras = datos.map((x, i) => {
    const y = padY + i * rowH;
    const bw = Math.max(2, (x.neto / max) * barMaxW);
    const nom = x.nombre.length > 32 ? (x.nombre.slice(0, 31) + '…') : x.nombre;
    return `<text x="0" y="${y + 14}" font-size="11" fill="currentColor">${esc(nom)}</text>`
      + `<rect x="${labelW}" y="${y + 4}" width="${bw.toFixed(1)}" height="${rowH - 8}" rx="3" fill="#0d6efd"></rect>`
      + `<text x="${(labelW + bw + 5).toFixed(1)}" y="${y + 14}" font-size="11" font-weight="bold" fill="currentColor">${fmtNum(x.neto)}</text>`;
  }).join('');
  return `<div class="grafico-barras">
    <div class="gb-eje">Grafico: material (Y) · consumo neto (X)</div>
    <svg class="gb-svg" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMinYMin meet" role="img" aria-label="Grafico de consumo por material">${barras}</svg>
  </div>`;
}
function seccionConsumoHtml(titulo, filas, rangoTxt, conGrafico) {
  if (filas.length === 0) return '';
  const filasHtml = filas.map((r) => `<tr><td>${esc(r.nombre)}</td><td style="text-align:right">${fmtNum(r.salidas)}</td><td style="text-align:right">${fmtNum(r.devoluciones)}</td><td style="text-align:right">${fmtNum(r.salidas - r.devoluciones)}</td><td>${esc(r.unidad || '')}</td></tr>`).join('');
  const totalNeto = filas.reduce((s, r) => s + (r.salidas - r.devoluciones), 0);
  return `
    <h3 class="doc-sub">${esc(titulo)}</h3>
    <div class="doc-rango">${esc(rangoTxt)} · ${filas.length} item(s) · Consumo neto total: <b>${fmtNum(totalNeto)}</b></div>
    ${conGrafico ? graficoConsumoHtml(filas) : ''}
    <table class="doc-tabla">
      <thead><tr><th>Material</th><th style="text-align:right">Salidas</th><th style="text-align:right">Devoluciones</th><th style="text-align:right">Consumo neto</th><th>Unidad</th></tr></thead>
      <tbody>${filasHtml}</tbody>
    </table>`;
}
function datosConsumo() {
  const c = ($('#cons-contrato') || {}).value || '';
  const f = ($('#cons-frente') || {}).value || '';
  const desde = (($('#cons-desde') || {}).value) || '';
  const hasta = (($('#cons-hasta') || {}).value) || '';
  const movs = estado.movimientos.filter((mv) => {
    if (mv.tipo !== 'salida' && mv.tipo !== 'devolucion') return false;
    if (!mv.frente) return false;
    const dia = (mv.fecha || '').slice(0, 10);
    if (desde && (!dia || dia < desde)) return false;
    if (hasta && dia && dia > hasta) return false;
    if (f) return String(mv.frente).toUpperCase().trim() === String(f).toUpperCase().trim();
    if (c) return contratoDeFrente(mv.frente) === c;
    return true;
  });
  const mapa = {};
  for (const mv of movs) {
    const k = mv.materialId || mv.materialNombre;
    const mat = estado.materiales.find((x) => x.id === mv.materialId);
    const esDual = !!(mat && soportaConversionRolloMetro(mat));
    const mpr = esDual ? obtenerMetrosPorRollo(mat) : (Number(mv.metrosPorRollo) || 0);
    if (!mapa[k]) {
      const unidadMostrar = (esDual || (mpr > 0 && (mv.unidad === 'rollo' || mv.unidad === 'metro')))
        ? `metro (${fmtNum(mpr)}m/rollo)`
        : (mv.unidad || (mat ? mat.unidad : ''));
      mapa[k] = {
        nombre: mv.materialNombre,
        unidad: unidadMostrar,
        categoria: mat ? mat.categoria : 'Sin clasificar',
        salidas: 0,
        devoluciones: 0
      };
    }
    let cantNorm = Number(mv.cantidad) || 0;
    if (mpr > 0) {
      const uMov = String(mv.unidad || (mat ? mat.unidad : '')).toLowerCase().trim();
      if (uMov === 'rollo') {
        cantNorm = convertirCantidadEntreUnidades(cantNorm, 'rollo', 'metro', mpr);
      } else if (uMov !== 'metro' && Number(mv.cantidadUnidadBase) > 0 && mat && mat.unidad === 'rollo') {
        cantNorm = convertirCantidadEntreUnidades(Number(mv.cantidadUnidadBase), 'rollo', 'metro', mpr);
      }
    }
    if (mv.tipo === 'salida') mapa[k].salidas = roundPrec(mapa[k].salidas + cantNorm, 4);
    else mapa[k].devoluciones = roundPrec(mapa[k].devoluciones + cantNorm, 4);
  }
  const filas = Object.keys(mapa).map((k) => mapa[k]).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
  const alcance = f ? ('Frente ' + f + (contratoDeFrente(f) ? ' (' + contratoDeFrente(f) + ')' : '')) : (c || 'Todos los contratos');
  return { filas, alcance, desde, hasta };
}
function filasPorTipoItem(filas, tipoItem) {
  if (tipoItem === 'materiales') return filas.filter((r) => !esHerramienta(r.categoria));
  if (tipoItem === 'herramientas') return filas.filter((r) => esHerramienta(r.categoria));
  return filas;
}
function renderConsumo() {
  const cuerpo = $('#cuerpo-consumo');
  if (!cuerpo) return;
  const { filas } = datosConsumo();
  const tipoItem = (($('#cons-tipo-item') || {}).value) || 'todo';
  const fil = filasPorTipoItem(filas, tipoItem);
  $('#cons-vacio').hidden = fil.length !== 0;
  if (fil.length === 0) $('#cons-vacio').textContent = 'No hay consumo para esa seleccion.';
  const totalNeto = fil.reduce((s, r) => s + (r.salidas - r.devoluciones), 0);
  const nMat = fil.filter((r) => !esHerramienta(r.categoria)).length;
  const nHer = fil.filter((r) => esHerramienta(r.categoria)).length;
  $('#cons-cards').innerHTML = fil.length === 0 ? '' :
    `${cardHtml('Items', fil.length, '▦')}${cardHtml('Materiales', nMat, '▦')}${cardHtml('Herramientas', nHer, '🛠')}${cardHtml('Consumo neto', fmtNum(totalNeto), '∑')}`;
  const gcont = $('#cons-grafico-cont');
  if (gcont) gcont.innerHTML = ((($('#cons-grafico') || {}).checked) && fil.length) ? `<div class="panel">${graficoConsumoHtml(fil)}</div>` : '';
  cuerpo.innerHTML = fil.map((r) => {
    const neto = r.salidas - r.devoluciones;
    const tag = esHerramienta(r.categoria) ? '🛠' : '▦';
    return `<tr>
      <td>${tag} ${esc(r.nombre)}</td>
      <td><span class="chip">${esc(r.categoria || 'Sin clasificar')}</span></td>
      <td class="der">${fmtNum(r.salidas)}</td>
      <td class="der">${fmtNum(r.devoluciones)}</td>
      <td class="der"><b>${fmtNum(neto)}</b></td>
      <td>${esc(r.unidad || '')}</td>
    </tr>`;
  }).join('');
}
function imprimirConsumo() {
  const { filas, alcance, desde, hasta } = datosConsumo();
  const tipoItem = (($('#cons-tipo-item') || {}).value) || 'todo';
  const conGrafico = !!(($('#cons-grafico') || {}).checked);
  const rangoTxt = rangoTextoConsumo(desde, hasta);
  const mats = filas.filter((r) => !esHerramienta(r.categoria));
  const herr = filas.filter((r) => esHerramienta(r.categoria));
  let secciones = '';
  if (tipoItem === 'materiales') secciones = seccionConsumoHtml('Consumo de materiales', mats, rangoTxt, conGrafico);
  else if (tipoItem === 'herramientas') secciones = seccionConsumoHtml('Consumo de herramientas', herr, rangoTxt, conGrafico);
  else secciones = seccionConsumoHtml('Consumo de materiales', mats, rangoTxt, conGrafico) + seccionConsumoHtml('Consumo de herramientas', herr, rangoTxt, conGrafico);
  if (!secciones) { toast('No hay consumo para imprimir en esa seleccion', 'error'); return; }
  const html = `<div class="doc">
    ${cabeceraDoc()}
    <h2 class="doc-titulo">REPORTE DE CONSUMO</h2>
    <div class="doc-meta">
      <div><b>Alcance:</b> ${esc(alcance)}</div>
      <div><b>Periodo:</b> ${esc(rangoTxt)}</div>
      <div><b>Emitido:</b> ${fmtFecha(new Date().toISOString())}</div>
      <div><b>Almacenista:</b> ${esc(nombreUsuario())}</div>
    </div>
    ${secciones}
    ${firmasDoc(nombreUsuario(), '')}
  </div>`;
  imprimir(html, 'Consumo_' + (alcance.replace(/\s+/g, '_')));
}

/* ==================================================================
   IMPRESION ULTRALIGERA (MODO SPOOLER RÁPIDO)
   ================================================================== */
let docNombreActual = 'Documento_FVIECOM';
let _logoImpresionLigeroCache = null;

// Emblema vectorial plano (sin <filter>/feGaussianBlur ni degradados) para no forzar rasterización 600 DPI en el spooler
function svgEmblemaFviecomPlano() {
  return `<div class="doc-emblema-wrap">
    <svg width="22" height="24" viewBox="0 0 48 56" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block">
      <polygon points="24,3 44,15 44,41 24,53 4,41 4,15" fill="none" stroke="#0d6efd" stroke-width="3.2"/>
      <polygon points="25,10 19,29 26,29 20,46 34,24 26,24 30,10" fill="#0d6efd"/>
    </svg>
    <span style="font-weight:800;font-size:11px;color:#0a1a3a;letter-spacing:0.4px">FVIECOM S.A.S</span>
  </div>`;
}

// Convierte logo-fviecom.png (originalmente 2000x2000 RGBA de 742 KB) en un JPEG ligero (~8 KB) sobre fondo blanco sólido
// sin canal alfa (transparencia), evitando que el Print Spooler de Windows genere trabajos gigantes de 50-150 MB.
async function obtenerLogoImpresionLigero() {
  if (_logoImpresionLigeroCache) return _logoImpresionLigeroCache;
  try {
    const img = await cargarLogoFactura();
    if (!img || !img.naturalWidth) return 'assets/logo-fviecom.png';

    // 1. Escaneo rápido en baja resolución para recortar el margen transparente sobrante del PNG 2000x2000
    const scanW = 250;
    const scanH = Math.max(1, Math.round((img.naturalHeight * scanW) / img.naturalWidth));
    const scanCv = document.createElement('canvas');
    scanCv.width = scanW;
    scanCv.height = scanH;
    const scanCtx = scanCv.getContext('2d', { willReadFrequently: true });
    scanCtx.drawImage(img, 0, 0, scanW, scanH);
    const data = scanCtx.getImageData(0, 0, scanW, scanH).data;
    let minX = scanW, minY = scanH, maxX = 0, maxY = 0, hayPixeles = false;
    for (let y = 0; y < scanH; y++) {
      for (let x = 0; x < scanW; x++) {
        const alpha = data[(y * scanW + x) * 4 + 3];
        if (alpha > 15) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          hayPixeles = true;
        }
      }
    }

    const scaleX = img.naturalWidth / scanW;
    const scaleY = img.naturalHeight / scanH;
    const sx = hayPixeles ? Math.max(0, Math.floor((minX - 4) * scaleX)) : 0;
    const sy = hayPixeles ? Math.max(0, Math.floor((minY - 4) * scaleY)) : 0;
    const sw = hayPixeles ? Math.min(img.naturalWidth - sx, Math.ceil((maxX - minX + 8) * scaleX)) : img.naturalWidth;
    const sh = hayPixeles ? Math.min(img.naturalHeight - sy, Math.ceil((maxY - minY + 8) * scaleY)) : img.naturalHeight;

    // 2. Renderizar sobre fondo blanco puro (#ffffff) a 300px de ancho máximo y exportar como JPEG compacto sin alfa
    const outW = 300;
    const outH = Math.max(1, Math.round((sh * outW) / sw));
    const outCv = document.createElement('canvas');
    outCv.width = outW;
    outCv.height = outH;
    const outCtx = outCv.getContext('2d');
    outCtx.fillStyle = '#ffffff';
    outCtx.fillRect(0, 0, outW, outH);
    outCtx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

    _logoImpresionLigeroCache = outCv.toDataURL('image/jpeg', 0.88);
    return _logoImpresionLigeroCache;
  } catch (_e) {
    return 'assets/logo-fviecom.png';
  }
}

// Pre-calentar el logo ligero en segundo plano apenas arranca la aplicación
setTimeout(() => { obtenerLogoImpresionLigero(); }, 1000);

// Lanza la impresión en un iframe limpio y aislado (sin el DOM pesado de la app, ni animaciones ni filtros blur),
// logrando que el trabajo pese pocos kilobytes en la cola de la impresora y empiece a imprimir de inmediato.
async function ejecutarImpresionRapida() {
  const area = $('#print-area');
  if (!area || !area.innerHTML.trim()) {
    toast('No hay documento listo para imprimir', 'error');
    return;
  }

  const btnImp = $('#doc-imprimir');
  const txtOriginalBtn = btnImp ? btnImp.textContent : '';
  if (btnImp) {
    btnImp.disabled = true;
    btnImp.textContent = '⏳ Enviando a la impresora...';
  }

  try {
    const logoJpeg = await obtenerLogoImpresionLigero();
    // Actualizar también las imágenes en #print-area para que no tengan el PNG pesado de 2000x2000
    area.querySelectorAll('img').forEach((im) => {
      const srcAttr = im.getAttribute('src') || '';
      if (srcAttr.includes('logo-fviecom.png')) {
        im.src = logoJpeg;
      } else if (srcAttr.includes('logo.svg')) {
        const span = document.createElement('div');
        span.innerHTML = svgEmblemaFviecomPlano();
        im.replaceWith(span.firstElementChild);
      }
    });

    const htmlLimpio = area.innerHTML;
    const tituloPrevio = document.title;
    document.title = docNombreActual || 'Documento_FVIECOM';

    // En la app de escritorio Electron usamos window.print() directo sobre el #print-area ya optimizado
    if (window.nativo) {
      window.print();
      setTimeout(() => { document.title = tituloPrevio; }, 1200);
      return;
    }

    // En navegador web usamos un iframe dedicado 100% limpio para que el spooler reciba solo texto y el logo JPEG de 8 KB
    let frame = document.getElementById('print-frame');
    if (frame) frame.remove();
    frame = document.createElement('iframe');
    frame.id = 'print-frame';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:816px;height:1056px;border:0;pointer-events:none;';
    document.body.appendChild(frame);

    const docFrame = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
    if (!docFrame || !frame.contentWindow) {
      window.print();
      document.title = tituloPrevio;
      return;
    }

    docFrame.open();
    docFrame.write(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <base href="${esc(window.location.href)}" />
  <title>${esc(docNombreActual || 'Documento_FVIECOM')}</title>
  <style>${CSS_DOC_IMPRESION_LIGERA}</style>
</head>
<body>${htmlLimpio}</body>
</html>`);
    docFrame.close();

    // Esperar a que las imágenes dentro del iframe estén completamente decodificadas (máx 350ms)
    const imgs = Array.from(docFrame.images || []);
    if (imgs.length > 0) {
      await Promise.race([
        Promise.all(imgs.map((im) => (im.decode ? im.decode().catch(() => {}) : Promise.resolve()))),
        new Promise((res) => setTimeout(res, 350))
      ]);
    }

    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));

    frame.contentWindow.onafterprint = () => {
      document.title = tituloPrevio;
    };
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => { document.title = tituloPrevio; }, 2000);
  } catch (_err) {
    window.print();
  } finally {
    if (btnImp) {
      btnImp.disabled = false;
      btnImp.textContent = txtOriginalBtn || '🖨️ Imprimir';
    }
  }
}

// Muestra el documento y ofrece: Imprimir, Guardar como PDF, Compartir por Gmail, WhatsApp (en foto tipo factura).
function imprimir(html, nombre, opciones = {}) {
  const area = $('#print-area');
  if (!area) return;
  area.innerHTML = html;
  docNombreActual = String(nombre || 'Documento_FVIECOM').replace(/[^\w\-]+/g, '_');

  // Reemplazar en segundo plano el logo de 2000x2000 por el JPEG ligero de 8 KB apenas se abre el modal
  obtenerLogoImpresionLigero().then((logoLigero) => {
    if (!area) return;
    area.querySelectorAll('img[src*="logo-fviecom.png"]').forEach((im) => { im.src = logoLigero; });
  });

  let datosRegreso = opciones.regresarAOrden || null;
  if (!datosRegreso) {
    const numMatch = docNombreActual.match(/(?:Orden|Pedido)_(.+)$/i);
    if (numMatch) {
      const ordEncontrada = (estado.ordenes || []).find((o) => String(o.numero || '').replace(/[^\w\-]+/g, '_') === numMatch[1]);
      if (ordEncontrada) {
        datosRegreso = {
          tipo: ordEncontrada.tipo || 'salida',
          precarga: {
            aviso: `✏️ Editando la orden ${ordEncontrada.numero}. Ajusta lo que necesites y pulsa "Generar e imprimir" para actualizarla.`,
            frente: ordEncontrada.frente || '',
            proveedor: ordEncontrada.proveedor || '',
            responsable: ordEncontrada.responsable || '',
            responsables: Array.isArray(ordEncontrada.responsables) && ordEncontrada.responsables.length
              ? ordEncontrada.responsables
              : (ordEncontrada.responsable ? [{ nombre: ordEncontrada.responsable, whatsapp: buscarWhatsappResp(ordEncontrada.responsable) }] : []),
            nota: ordEncontrada.nota || '',
            items: (ordEncontrada.items || []).map((it) => ({
              materialId: it.materialId,
              cantidad: it.cantidad,
              unidad: it.unidad || '',
              reqDevolucion: !!it.reqDevolucion
            })),
            desdeEscanerIA: !!(estado.ultimoEscaneoIA && Array.isArray(estado.ultimoEscaneoIA.renglonesIA) && estado.ultimoEscaneoIA.renglonesIA.length > 0),
            ordenGeneradaPrevia: ordEncontrada
          }
        };
      }
    }
  }

  abrirModal('Documento generado', `
    <p style="color:var(--texto-dim);margin-bottom:16px;line-height:1.5">El documento está listo (optimizado en modo rápido para impresora). Elige qué deseas hacer:</p>
    <div style="display:flex;flex-direction:column;gap:10px">
      <button class="btn-primary" id="doc-whatsapp" style="background:linear-gradient(135deg,#25d366,#128c7e);border-color:#25d366;color:#fff;font-size:14.5px">📱 Enviar Factura en Foto por WhatsApp</button>
      <button class="btn-primary" id="doc-imprimir">🖨️ Imprimir</button>
      <button class="btn-primary" id="doc-guardar">💾 Guardar como PDF</button>
      <button class="btn-primary" id="doc-compartir">📧 Compartir por Gmail</button>
    </div>
    <p style="color:var(--texto-mute);font-size:11.5px;margin-top:14px;line-height:1.6">
      💡 <b>Impresión rápida</b>: documento liviano de texto nativo para que la impresora empiece de inmediato sin atascar la cola.<br>
      💡 <b>Guardar como PDF</b>: se abre la ventana de impresión; en <b>Destino</b> elige <b>"Guardar como PDF"</b>.<br>
      💡 <b>Compartir</b>: se abre Gmail con el destinatario ya puesto (${esc(CORREO_COMPARTIR)}); adjunta el PDF y lo envías tú.
    </p>
    <div class="modal-acciones" style="flex-wrap:wrap;gap:8px">
      ${datosRegreso ? `<button class="btn-ghost" id="doc-regresar-orden">⬅️ Regresar al formulario de orden</button>` : ''}
      <button class="btn-ghost" id="doc-cerrar">Cerrar</button>
    </div>
  `);
  $('#doc-imprimir').addEventListener('click', () => ejecutarImpresionRapida());
  $('#doc-guardar').addEventListener('click', () => { toast('En "Destino" elige "Guardar como PDF"', 'ok'); setTimeout(() => ejecutarImpresionRapida(), 250); });
  $('#doc-compartir').addEventListener('click', compartirPorGmail);
  $('#doc-whatsapp').addEventListener('click', () => compartirPorWhatsApp());
  if ($('#doc-regresar-orden') && datosRegreso) {
    $('#doc-regresar-orden').addEventListener('click', () => {
      cerrarModal({ sinRestaurar: true });
      modalOrden(datosRegreso.tipo, datosRegreso.precarga);
    });
  }
  $('#doc-cerrar').addEventListener('click', cerrarModal);
}

// Abre Gmail (compose) con el destinatario, asunto y cuerpo ya escritos. No envia.
function compartirPorGmail() {
  const salto = String.fromCharCode(10) + String.fromCharCode(10);
  const asunto = 'FVIECOM - ' + docNombreActual.replace(/_/g, ' ');
  const cuerpo = 'Buenas,' + salto +
    'Adjunto el documento "' + docNombreActual + '" del proyecto Aeropuerto Internacional Jose Maria Cordova (Rionegro).' + salto +
    '(Recuerda adjuntar el PDF antes de enviar.)' + salto + 'Gracias.';
  const url = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(CORREO_COMPARTIR) +
    '&su=' + encodeURIComponent(asunto) + '&body=' + encodeURIComponent(cuerpo);
  window.open(url, '_blank');
  toast('Abriendo Gmail... adjunta el PDF y envialo tu', 'ok');
}

// Cache del logo para dibujar el canvas rapido
let _logoImgCache = null;
function cargarLogoFactura() {
  if (_logoImgCache && _logoImgCache.complete && _logoImgCache.naturalWidth > 0) {
    return Promise.resolve(_logoImgCache);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { _logoImgCache = img; resolve(img); };
    img.onerror = () => resolve(null);
    img.src = 'assets/logo-fviecom.png';
  });
}

// Parte un texto en lineas que quepan en maxWidth dentro del contexto 2D
function partirLineasCanvas(ctx, texto, maxWidth) {
  const str = String(texto == null ? '' : texto).trim() || '-';
  const palabras = str.split(/\s+/);
  const lineas = [];
  let actual = '';
  for (const p of palabras) {
    const prueba = actual ? (actual + ' ' + p) : p;
    if (ctx.measureText(prueba).width <= maxWidth) {
      actual = prueba;
    } else {
      if (actual) lineas.push(actual);
      // Si una sola palabra es mas larga que maxWidth, cortarla por caracteres
      if (ctx.measureText(p).width > maxWidth) {
        let sub = '';
        for (const ch of p) {
          if (ctx.measureText(sub + ch).width > maxWidth && sub) {
            lineas.push(sub);
            sub = ch;
          } else {
            sub += ch;
          }
        }
        actual = sub;
      } else {
        actual = p;
      }
    }
  }
  if (actual) lineas.push(actual);
  return lineas.length ? lineas : ['-'];
}

function rectRedondeadoCanvas(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// Extrae todos los datos estructurados desde #print-area para dibujar y editar la factura en imagen
function extraerDatosFacturaDesdeArea(area, ordenDirecta) {
  const titulo = (area.querySelector('.doc-titulo') || {}).textContent?.trim() || 'COMPROBANTE DE ALMACÉN';
  const metaItems = [];
  let numeroDoc = '';
  const responsNombres = [];

  const metaEl = area.querySelector('.doc-meta');
  if (metaEl) {
    metaEl.querySelectorAll('div').forEach((d) => {
      const txt = d.textContent.trim();
      if (!txt) return;
      const idx = txt.indexOf(':');
      if (idx > -1) {
        const k = txt.slice(0, idx).trim();
        const v = txt.slice(idx + 1).trim();
        metaItems.push({ label: k, value: v || '-' });
        if (/orden|pedido/i.test(k) && v && v !== '-') numeroDoc = v;
        if (/responsable/i.test(k) && v && v !== '-') {
          v.split(',').map((s) => s.trim()).filter(Boolean).forEach((n) => {
            if (!responsNombres.includes(n)) responsNombres.push(n);
          });
        }
      } else {
        metaItems.push({ label: 'Detalle', value: txt });
      }
    });
  }
  if (!numeroDoc && ordenDirecta && ordenDirecta.numero) numeroDoc = ordenDirecta.numero;
  if (!numeroDoc) numeroDoc = docNombreActual.replace(/_/g, ' ');

  // Buscar orden en estado.ordenes si no se paso directamente
  const ordenObj = ordenDirecta || estado.ordenes.find((o) => o.numero === numeroDoc);

  // Recopilar destinatarios de WhatsApp conocidos
  const destinatarios = [];
  const agregarDest = (nombre, wa) => {
    const nom = (nombre || '').trim();
    const num = (wa || buscarWhatsappResp(nom) || '').replace(/[^\d+]/g, '');
    if (!nom && !num) return;
    const ya = destinatarios.find((d) => d.nombre.toLowerCase() === nom.toLowerCase());
    if (ya) {
      if (!ya.whatsapp && num) ya.whatsapp = num;
    } else {
      destinatarios.push({ nombre: nom || 'Responsable', whatsapp: num });
    }
  };
  if (ordenObj && Array.isArray(ordenObj.responsables)) {
    ordenObj.responsables.forEach((r) => {
      if (typeof r === 'object') agregarDest(r.nombre, r.whatsapp);
      else agregarDest(r, '');
    });
  }
  if (ordenObj && ordenObj.responsable) agregarDest(ordenObj.responsable, '');
  responsNombres.forEach((n) => agregarDest(n, ''));

  // Extraer tablas y sus subtitulos
  const tablas = [];
  const tablasDom = Array.from(area.querySelectorAll('table.doc-tabla'));
  tablasDom.forEach((tb, idx) => {
    let subtitulo = '';
    let prev = tb.previousElementSibling;
    while (prev) {
      if (prev.classList.contains('doc-sub') || prev.tagName === 'H3') {
        subtitulo = prev.textContent.trim();
        break;
      }
      if (prev.tagName === 'TABLE' || prev.classList.contains('doc-meta')) break;
      prev = prev.previousElementSibling;
    }
    if (!subtitulo) subtitulo = tablasDom.length > 1 ? `SECCIÓN ${idx + 1}` : 'DETALLE DE MATERIALES / HERRAMIENTAS';

    const esTablaHerr = /herramienta/i.test(subtitulo);
    const headers = Array.from(tb.querySelectorAll('thead th')).map((th) => ({
      texto: th.textContent.trim(),
      align: (th.style.textAlign === 'right' || th.classList.contains('der')) ? 'right' : 'left'
    }));
    const filas = Array.from(tb.querySelectorAll('tbody tr')).map((tr, rIdx) => {
      const celdas = Array.from(tr.querySelectorAll('td')).map((td, cIdx) => ({
        texto: td.textContent.trim(),
        align: (td.style.textAlign === 'right' || td.classList.contains('der') || (headers[cIdx] && headers[cIdx].align === 'right')) ? 'right' : 'left'
      }));
      const attrIdx = tr.getAttribute('data-item-idx');
      const origIdx = (attrIdx !== null && attrIdx !== '') ? Number(attrIdx) : (ordenObj && ordenObj.items && ordenObj.items[rIdx] ? rIdx : null);
      let reqDev = tr.getAttribute('data-req-dev') === '1' || esTablaHerr;
      if (origIdx !== null && ordenObj && ordenObj.items && ordenObj.items[origIdx]) {
        reqDev = esItemReqDevolucion(ordenObj.items[origIdx]);
      }
      celdas.reqDevolucion = !!reqDev;
      celdas.itemOrigIdx = origIdx;
      return celdas;
    });
    tablas.push({ subtitulo, headers, filas });
  });

  // Avisos especiales (devolucion requerida o devolucion completada)
  const avisoRojoEl = area.querySelector('[style*="c0392b"]');
  const avisoVerdeEl = area.querySelector('[style*="2ecc71"]');
  const avisoRojo = avisoRojoEl ? avisoRojoEl.textContent.trim().replace(/\s+/g, ' ') : '';
  const avisoVerde = avisoVerdeEl ? avisoVerdeEl.textContent.trim().replace(/\s+/g, ' ') : '';

  // Herramientas y materiales pendientes de devolución del responsable (si no es ya una orden de devolucion)
  let herrPendientes = [];
  const lineasHerrPend = [];
  if (!avisoVerde && responsNombres.length > 0) {
    herrPendientes = estado.materiales.filter((m) =>
      m.esHerramienta &&
      m.estadoHerr === 'en_uso' &&
      responsNombres.some((rn) => rn.toLowerCase() === (m.responsableActual || '').trim().toLowerCase())
    );
    herrPendientes.forEach((h) => {
      lineasHerrPend.push(`${lineasHerrPend.length + 1}. 🔧 ${h.nombre} — Serial: ${h.serial || '-'}${h.frenteActual ? ' (Frente ' + h.frenteActual + ')' : ''}`);
    });
    // Incluir tambien materiales con reqDevolucion pendiente en ordenes de este responsable
    for (const o of estado.ordenes) {
      if (o.tipo !== 'salida' || estadoOrden(o) === 'devolucion_completada') continue;
      const coincideResp = responsNombres.some((rn) =>
        rn.toLowerCase() === (o.responsable || '').trim().toLowerCase() ||
        (Array.isArray(o.responsables) && o.responsables.some((r) => rn.toLowerCase() === ((typeof r === 'object' ? r.nombre : r) || '').trim().toLowerCase()))
      );
      if (!coincideResp) continue;
      (o.items || []).forEach((it) => {
        if (!esItemPendienteDevolucion(it, o)) return;
        const m = it.materialId ? estado.materiales.find((x) => x.id === it.materialId) : null;
        if (m && m.esHerramienta && herrPendientes.some((h) => h.id === m.id)) return;
        lineasHerrPend.push(`${lineasHerrPend.length + 1}. 📦 ${it.materialNombre} (${fmtNum(it.cantidad)} ${it.unidad || ''}) — Orden ${o.numero || '-'}`);
      });
    }
  }
  const tituloHerrPend = lineasHerrPend.length > 0
    ? `⚠️ RECORDATORIO — ÍTEMS PENDIENTES DE DEVOLUCIÓN DEL RESPONSABLE (${lineasHerrPend.length}):`
    : '⚠️ RECORDATORIO / HERRAMIENTAS PENDIENTES:';

  // Nota
  const notaEl = area.querySelector('.doc-nota');
  const nota = notaEl ? notaEl.textContent.replace(/^Nota:\s*/i, '').trim() : '';

  // Firmas
  const firmas = Array.from(area.querySelectorAll('.doc-firmas .doc-firma')).map((f) => ({
    rol: (f.querySelector('.rol') || {}).textContent?.trim() || 'Firma',
    nombre: (f.querySelector('.nombre') || {}).textContent?.trim() || '-'
  }));

  const fechaEmision = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });

  return {
    ordenObj,
    empresaNombre: 'FVIECOM S.A.S',
    empresaSub: 'FV Ingeniería Eléctrica y Telecomunicaciones',
    empresaProy: 'Proyecto: Aeropuerto Intl. José María Córdova — Rionegro',
    empresaSello: 'F V   I N G E N I E R I A   ·   A L M A C É N   T É C N I C O',
    etiquetaComprobante: 'COMPROBANTE DE ALMACÉN',
    subComprobante: 'DOCUMENTO OFICIAL',
    titulo,
    numeroDoc,
    metaItems,
    tablas,
    avisoRojo,
    avisoVerde,
    tituloHerrPend,
    lineasHerrPend,
    nota,
    firmas,
    pieIzq: `📅 Emitido: ${fechaEmision}   ·   👤 Almacenista: ${nombreUsuario()}`,
    pieDer: 'FV INGENIERIA   ·   FVIECOM S.A.S',
    destinatarios
  };
}

// Genera el <canvas> en alta resolucion (2x) con estilo de factura corporativa FVIECOM S.A.S
async function generarFacturaCanvas(datos) {
  const logoImg = await cargarLogoFactura();
  const W = 860;
  const SCALE = 2;
  const PAD = 24;
  const INNER_W = W - PAD * 2;
  const CONTENT_X = PAD + 26;
  const CONTENT_W = INNER_W - 52;

  // Canvas temporal para medir textos
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');

  // Calculamos las geometrias de cada tabla (anchos de columna y lineas envueltas)
  const tablasLayout = (datos.tablas || []).map((tb) => {
    const numCols = Math.max(1, (tb.headers || []).length);
    let colWidths = [];
    if (numCols === 4 && tb.headers[0] && tb.headers[0].texto === '#') {
      colWidths = [46, CONTENT_W - 46 - 115 - 110, 115, 110];
    } else if (numCols === 5 && tb.headers[0] && tb.headers[0].texto === '#') {
      colWidths = [44, CONTENT_W - 44 - 140 - 105 - 95, 140, 105, 95];
    } else if (numCols === 6 && tb.headers[0] && tb.headers[0].texto === '#') {
      colWidths = [40, CONTENT_W - 40 - 85 - 85 - 85 - 110, 85, 85, 85, 110];
    } else {
      const w = Math.floor(CONTENT_W / numCols);
      colWidths = Array(numCols).fill(w);
      colWidths[numCols - 1] += CONTENT_W - w * numCols;
    }

    const filasMedidas = (tb.filas || []).map((fila) => {
      const reqDev = !!fila.reqDevolucion;
      let maxLineas = 1;
      const celdasLineas = fila.map((celda, cIdx) => {
        const cw = (colWidths[cIdx] || 100) - 18;
        const textoCelda = (cIdx === 1 && reqDev && !/req\.\s*devol/i.test(String(celda.texto || '')))
          ? `${celda.texto}  ⚠️ [REQ. DEVOLUCIÓN]`
          : celda.texto;
        mctx.font = (celda.align === 'right' || cIdx === 0 || (cIdx === 1 && reqDev)) ? 'bold 13px "Segoe UI", Arial, sans-serif' : '13px "Segoe UI", Arial, sans-serif';
        const lns = partirLineasCanvas(mctx, textoCelda, Math.max(40, cw));
        if (lns.length > maxLineas) maxLineas = lns.length;
        return { lineas: lns, align: celda.align, bold: celda.align === 'right' || cIdx === 0, reqDev: cIdx === 1 && reqDev };
      });
      const rowH = Math.max(32, maxLineas * 18 + 14);
      return { celdasLineas, rowH, reqDev };
    });

    const totalTablaH = 38 + 34 + filasMedidas.reduce((s, r) => s + r.rowH, 0) + 18;
    return { ...tb, colWidths, filasMedidas, totalTablaH };
  });

  // Medir alto de metadatos (2 columnas)
  const metaActivos = (datos.metaItems || []).filter((m) => (m.label || '').trim() || (m.value || '').trim());
  const metaRowsCount = Math.ceil(metaActivos.length / 2);
  const metaBoxH = metaActivos.length > 0 ? Math.max(54, metaRowsCount * 28 + 24) : 0;

  // Medir avisos y notas
  mctx.font = 'bold 13.5px "Segoe UI", Arial, sans-serif';
  const txtRojo = (datos.avisoRojo || '').trim();
  const lineasAvisoRojo = txtRojo ? partirLineasCanvas(mctx, txtRojo, CONTENT_W - 40) : [];
  const avisoRojoH = lineasAvisoRojo.length ? (lineasAvisoRojo.length * 20 + 28) : 0;

  const txtVerde = (datos.avisoVerde || '').trim();
  const lineasAvisoVerde = txtVerde ? partirLineasCanvas(mctx, txtVerde, CONTENT_W - 40) : [];
  const avisoVerdeH = lineasAvisoVerde.length ? (lineasAvisoVerde.length * 20 + 28) : 0;

  // Medir recuadro ambar de recordatorio / herramientas pendientes
  const lineasAmbarRaw = (datos.lineasHerrPend || []).map((s) => String(s || '').trim()).filter(Boolean);
  mctx.font = '12.5px "Segoe UI", Arial, sans-serif';
  const lineasAmbarEnvueltas = [];
  lineasAmbarRaw.forEach((ln) => {
    partirLineasCanvas(mctx, ln, CONTENT_W - 36).forEach((sub) => lineasAmbarEnvueltas.push(sub));
  });
  const herrPendH = lineasAmbarEnvueltas.length > 0 ? (42 + lineasAmbarEnvueltas.length * 21 + 14) : 0;

  mctx.font = '13px "Segoe UI", Arial, sans-serif';
  const txtNota = (datos.nota || '').trim();
  const notaConPrefijo = txtNota ? (/^nota\s*:/i.test(txtNota) ? txtNota : ('Nota: ' + txtNota)) : '';
  const lineasNota = notaConPrefijo ? partirLineasCanvas(mctx, notaConPrefijo, CONTENT_W - 36) : [];
  const notaH = lineasNota.length ? (lineasNota.length * 19 + 24) : 0;

  const firmasActivas = (datos.firmas || []).filter((f) => (f.rol || '').trim() || (f.nombre || '').trim());
  const firmasH = firmasActivas.length > 0 ? 105 : 0;
  const headerH = 128;
  const titleBarH = 54;
  const footerH = 48;

  const totalTablasH = tablasLayout.reduce((s, t) => s + t.totalTablaH, 0);
  const totalH = PAD * 2 + headerH + titleBarH + (metaBoxH ? metaBoxH + 18 : 12) + totalTablasH +
    (avisoRojoH ? avisoRojoH + 14 : 0) +
    (avisoVerdeH ? avisoVerdeH + 14 : 0) +
    (herrPendH ? herrPendH + 14 : 0) +
    (notaH ? notaH + 14 : 0) +
    firmasH + footerH + 20;

  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = totalH * SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);

  // 1. Fondo exterior gris azulado muy sutil
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(0, 0, W, totalH);

  // 2. Hoja de factura blanca con bordes redondeados y sombra
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 6;
  rectRedondeadoCanvas(ctx, PAD, PAD, INNER_W, totalH - PAD * 2, 16);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Recortar todo al interior de la tarjeta de factura
  ctx.save();
  rectRedondeadoCanvas(ctx, PAD, PAD, INNER_W, totalH - PAD * 2, 16);
  ctx.clip();

  // Marca de agua diagonal sutil en el fondo de la factura
  ctx.save();
  ctx.translate(W / 2, totalH / 2);
  ctx.rotate(-Math.PI / 7);
  ctx.font = '900 68px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = 'rgba(14, 165, 233, 0.035)';
  ctx.textAlign = 'center';
  ctx.fillText(datos.empresaNombre || 'FVIECOM S.A.S', 0, 0);
  ctx.font = '800 28px "Segoe UI", Arial, sans-serif';
  ctx.fillText('FV INGENIERIA · ALMACÉN RIONEGRO', 0, 42);
  ctx.restore();

  // 3. Encabezado Corporativo Azul Marino + Cian
  let y = PAD;
  const gradHead = ctx.createLinearGradient(PAD, y, PAD + INNER_W, y + headerH);
  gradHead.addColorStop(0, '#061229');
  gradHead.addColorStop(0.55, '#0b254e');
  gradHead.addColorStop(1, '#081b3a');
  ctx.fillStyle = gradHead;
  ctx.fillRect(PAD, y, INNER_W, headerH);

  // Franja inferior luminosa azul claro en el header
  const gradLine = ctx.createLinearGradient(PAD, 0, PAD + INNER_W, 0);
  gradLine.addColorStop(0, '#0d6efd');
  gradLine.addColorStop(0.5, '#38bdf8');
  gradLine.addColorStop(1, '#0d6efd');
  ctx.fillStyle = gradLine;
  ctx.fillRect(PAD, y + headerH - 4, INNER_W, 4);

  // Logo en recuadro blanco
  const logoX = CONTENT_X;
  const logoY = y + 20;
  const logoSize = 84;
  rectRedondeadoCanvas(ctx, logoX, logoY, logoSize, logoSize, 14);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  if (logoImg) {
    ctx.drawImage(logoImg, logoX + 6, logoY + 6, logoSize - 12, logoSize - 12);
  } else {
    ctx.fillStyle = '#0a1a3a';
    ctx.font = '900 20px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('FV', logoX + logoSize / 2, logoY + 50);
  }

  // Textos de empresa
  const empX = logoX + logoSize + 18;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 24px "Segoe UI", Arial, sans-serif';
  ctx.fillText(datos.empresaNombre || 'FVIECOM S.A.S', empX, y + 44);

  ctx.fillStyle = '#7dd3fc';
  ctx.font = '600 13px "Segoe UI", Arial, sans-serif';
  ctx.fillText(datos.empresaSub || 'FV Ingeniería Eléctrica y Telecomunicaciones', empX, y + 66);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '12px "Segoe UI", Arial, sans-serif';
  ctx.fillText(datos.empresaProy || 'Proyecto: Aeropuerto Intl. José María Córdova — Rionegro', empX, y + 86);

  ctx.fillStyle = 'rgba(186, 230, 253, 0.45)';
  ctx.font = '800 10px "Segoe UI", Arial, sans-serif';
  ctx.fillText(datos.empresaSello || 'F V   I N G E N I E R I A   ·   A L M A C É N   T É C N I C O', empX, y + 105);

  // Recuadro derecho estilo Factura (N° Comprobante)
  const boxW = 235;
  const boxH = 84;
  const boxX = PAD + INNER_W - boxW - 24;
  const boxY = y + 20;
  rectRedondeadoCanvas(ctx, boxX, boxY, boxW, boxH, 12);
  ctx.fillStyle = 'rgba(14, 165, 233, 0.14)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#7dd3fc';
  ctx.font = '800 10.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText((datos.etiquetaComprobante || 'COMPROBANTE DE ALMACÉN').toUpperCase(), boxX + boxW / 2, boxY + 24);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 15.5px Consolas, "Courier New", monospace';
  const numStr = String(datos.numeroDoc || '-');
  const numCorto = numStr.length > 21 ? numStr.slice(0, 21) : numStr;
  ctx.fillText(numCorto, boxX + boxW / 2, boxY + 50);

  ctx.fillStyle = '#bae6fd';
  ctx.font = '600 11px "Segoe UI", Arial, sans-serif';
  ctx.fillText((datos.subComprobante || 'DOCUMENTO OFICIAL').toUpperCase(), boxX + boxW / 2, boxY + 70);

  y += headerH;

  // 4. Barra de Titulo del Documento
  ctx.fillStyle = '#f0f7ff';
  ctx.fillRect(PAD, y, INNER_W, titleBarH);
  ctx.strokeStyle = '#bae6fd';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAD, y + titleBarH);
  ctx.lineTo(PAD + INNER_W, y + titleBarH);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0a1a3a';
  ctx.font = '800 17px "Segoe UI", Arial, sans-serif';
  ctx.fillText((datos.titulo || 'COMPROBANTE').toUpperCase(), W / 2, y + 33);

  y += titleBarH + 16;

  // 5. Tarjeta de Metadatos (2 columnas)
  if (metaBoxH > 0) {
    rectRedondeadoCanvas(ctx, CONTENT_X, y, CONTENT_W, metaBoxH, 10);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Borde izquierdo azul en la tarjeta de metadatos
    ctx.fillStyle = '#0d6efd';
    ctx.fillRect(CONTENT_X, y + 6, 4, metaBoxH - 12);

    const colMetaW = (CONTENT_W - 36) / 2;
    metaActivos.forEach((m, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const mx = CONTENT_X + 18 + col * colMetaW;
      const my = y + 26 + row * 28;
      ctx.textAlign = 'left';
      ctx.font = 'bold 12.5px "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#0f172a';
      const lbl = (m.label ? m.label + ': ' : '');
      ctx.fillText(lbl, mx, my);
      const lblW = ctx.measureText(lbl).width;
      ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#334155';
      const maxValW = colMetaW - lblW - 12;
      let valTxt = String(m.value || '');
      while (valTxt.length > 3 && ctx.measureText(valTxt).width > maxValW) {
        valTxt = valTxt.slice(0, -2) + '…';
      }
      ctx.fillText(valTxt, mx + lblW, my);
    });

    y += metaBoxH + 18;
  }

  // 6. Tablas de Materiales / Herramientas
  for (const tb of tablasLayout) {
    const esHerr = /herramienta/i.test(tb.subtitulo);
    // Franja de subtitulo de seccion
    rectRedondeadoCanvas(ctx, CONTENT_X, y, CONTENT_W, 32, 8);
    ctx.fillStyle = esHerr ? '#fff7ed' : '#eff6ff';
    ctx.fill();
    ctx.strokeStyle = esHerr ? '#fed7aa' : '#bfdbfe';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = '800 13px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = esHerr ? '#9a3412' : '#1e3a8a';
    ctx.fillText((esHerr ? '🔧 ' : '📦 ') + (tb.subtitulo || '').toUpperCase(), CONTENT_X + 12, y + 21);

    ctx.textAlign = 'right';
    ctx.font = '700 11.5px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = esHerr ? '#c2410c' : '#0284c7';
    ctx.fillText(`${tb.filas.length} ${tb.filas.length === 1 ? 'ítem' : 'ítems'}`, CONTENT_X + CONTENT_W - 12, y + 21);

    y += 38;

    // Cabecera de la tabla
    const thH = 34;
    rectRedondeadoCanvas(ctx, CONTENT_X, y, CONTENT_W, thH, 6);
    ctx.fillStyle = esHerr ? '#0f172a' : '#0a2558';
    ctx.fill();

    let cx = CONTENT_X;
    tb.headers.forEach((h, cIdx) => {
      const cw = tb.colWidths[cIdx];
      ctx.font = 'bold 12px "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#ffffff';
      if (h.align === 'right') {
        ctx.textAlign = 'right';
        ctx.fillText(h.texto.toUpperCase(), cx + cw - 10, y + 21);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(h.texto.toUpperCase(), cx + 10, y + 21);
      }
      cx += cw;
    });
    y += thH;

    // Filas de la tabla
    tb.filasMedidas.forEach((fm, rIdx) => {
      const rowH = fm.rowH;
      ctx.fillStyle = fm.reqDev ? '#fffbeb' : (rIdx % 2 === 0 ? '#ffffff' : '#f8fafc');
      ctx.fillRect(CONTENT_X, y, CONTENT_W, rowH);

      if (fm.reqDev) {
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(CONTENT_X, y, 4, rowH);
      }

      // Borde inferior e izquierdo/derecho de fila
      ctx.strokeStyle = fm.reqDev ? '#fde68a' : '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.strokeRect(CONTENT_X, y, CONTENT_W, rowH);

      let cellX = CONTENT_X;
      fm.celdasLineas.forEach((cl, cIdx) => {
        const cw = tb.colWidths[cIdx];
        ctx.font = (cl.bold || cl.reqDev) ? 'bold 13px "Segoe UI", Arial, sans-serif' : '13px "Segoe UI", Arial, sans-serif';
        ctx.fillStyle = cl.reqDev ? '#9a3412' : (cl.bold ? '#0f172a' : '#1e293b');
        const blockH = cl.lineas.length * 18;
        let textY = y + (rowH - blockH) / 2 + 14;
        cl.lineas.forEach((ln) => {
          if (cl.align === 'right') {
            ctx.textAlign = 'right';
            ctx.fillText(ln, cellX + cw - 10, textY);
          } else {
            ctx.textAlign = 'left';
            ctx.fillText(ln, cellX + 10, textY);
          }
          textY += 18;
        });
        // Linea divisoria vertical entre columnas
        if (cIdx > 0) {
          ctx.beginPath();
          ctx.moveTo(cellX, y);
          ctx.lineTo(cellX, y + rowH);
          ctx.strokeStyle = '#e2e8f0';
          ctx.stroke();
        }
        cellX += cw;
      });
      y += rowH;
    });

    y += 18;
  }

  // 7. Aviso Rojo (Recordatorio importante / Devolucion de herramientas)
  if (avisoRojoH > 0) {
    rectRedondeadoCanvas(ctx, CONTENT_X, y, CONTENT_W, avisoRojoH, 10);
    ctx.fillStyle = '#fef2f2';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#dc2626';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = 'bold 13.5px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#b91c1c';
    let ay = y + 24;
    lineasAvisoRojo.forEach((ln) => {
      ctx.fillText(ln, W / 2, ay);
      ay += 20;
    });
    y += avisoRojoH + 14;
  }

  // 8. Aviso Verde (Confirmacion / Devolucion recibida)
  if (avisoVerdeH > 0) {
    rectRedondeadoCanvas(ctx, CONTENT_X, y, CONTENT_W, avisoVerdeH, 10);
    ctx.fillStyle = '#f0fdf4';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#16a34a';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#15803d';
    let ay = y + 24;
    lineasAvisoVerde.forEach((ln) => {
      ctx.fillText(ln, W / 2, ay);
      ay += 20;
    });
    y += avisoVerdeH + 14;
  }

  // 9. Recuadro Ambar (Recordatorio de herramientas pendientes u otros recordatorios)
  if (herrPendH > 0) {
    rectRedondeadoCanvas(ctx, CONTENT_X, y, CONTENT_W, herrPendH, 10);
    ctx.fillStyle = '#fffbeb';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#f59e0b';
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = 'bold 12.5px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#b45309';
    ctx.fillText(datos.tituloHerrPend || '⚠️ RECORDATORIO:', CONTENT_X + 14, y + 24);

    ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#78350f';
    let hy = y + 46;
    lineasAmbarEnvueltas.forEach((ln) => {
      ctx.fillText(ln, CONTENT_X + 18, hy);
      hy += 21;
    });
    y += herrPendH + 14;
  }

  // 10. Nota / Observaciones
  if (notaH > 0) {
    rectRedondeadoCanvas(ctx, CONTENT_X, y, CONTENT_W, notaH, 8);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#0d6efd';
    ctx.fillRect(CONTENT_X, y + 4, 4, notaH - 8);

    ctx.textAlign = 'left';
    ctx.font = '13px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#1e293b';
    let ny = y + 22;
    lineasNota.forEach((ln) => {
      ctx.fillText(ln, CONTENT_X + 16, ny);
      ny += 19;
    });
    y += notaH + 14;
  }

  // 11. Bloques de Firma
  if (firmasH > 0) {
    const numF = firmasActivas.length;
    const fWidth = Math.min(260, (CONTENT_W - (numF - 1) * 40) / numF);
    const totalFWidth = numF * fWidth + (numF - 1) * 40;
    let fx = CONTENT_X + (CONTENT_W - totalFWidth) / 2;
    const fy = y + 58;

    firmasActivas.forEach((f) => {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + fWidth, fy);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.font = '11px "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#64748b';
      ctx.fillText((f.rol || '').toUpperCase(), fx + fWidth / 2, fy + 18);

      ctx.font = 'bold 13px "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.fillText(f.nombre || '-', fx + fWidth / 2, fy + 36);

      fx += fWidth + 40;
    });
    y += firmasH;
  }

  // 12. Pie de pagina corporativo (al fondo de la tarjeta)
  const footY = totalH - PAD - footerH;
  const gradFoot = ctx.createLinearGradient(PAD, footY, PAD + INNER_W, footY);
  gradFoot.addColorStop(0, '#eff6ff');
  gradFoot.addColorStop(0.5, '#e0f2fe');
  gradFoot.addColorStop(1, '#eff6ff');
  ctx.fillStyle = gradFoot;
  ctx.fillRect(PAD, footY, INNER_W, footerH);

  ctx.strokeStyle = '#bae6fd';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAD, footY);
  ctx.lineTo(PAD + INNER_W, footY);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = '600 11.5px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#0369a1';
  ctx.fillText(datos.pieIzq || '', CONTENT_X, footY + 29);

  ctx.textAlign = 'right';
  ctx.font = '800 11px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#0284c7';
  ctx.fillText(datos.pieDer || 'FV INGENIERIA   ·   FVIECOM S.A.S', CONTENT_X + CONTENT_W, footY + 29);

  ctx.restore();
  return canvas;
}

// Abre un modal con la Factura / Comprobante editable en vivo y lista para enviar en una sola foto por WhatsApp
async function compartirPorWhatsApp(ordenDirecta) {
  const area = $('#print-area');
  if (!area || !area.innerHTML.trim()) {
    toast('No hay documento para compartir', 'error');
    return;
  }

  const textoEspecialDev = window._devolucionWhatsAppTexto || '';
  window._devolucionWhatsAppTexto = null;

  toast('Preparando editor y factura en imagen HD...', 'ok');
  const datos = extraerDatosFacturaDesdeArea(area, ordenDirecta);
  let canvas = await generarFacturaCanvas(datos);
  let dataUrl = canvas.toDataURL('image/png');
  let blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  const getNombreArchivo = () => `${docNombreActual || ('Factura_' + datos.numeroDoc)}.png`.replace(/[^\w\-.]+/g, '_');

  // Opciones de telefono del responsable
  const listaDir = Object.entries(leerDirectorioResp()).filter(([, w]) => w);
  const destPrincipal = datos.destinatarios.find((d) => d.whatsapp) || datos.destinatarios[0] || { nombre: '', whatsapp: '' };

  const chipsDest = datos.destinatarios.length > 0
    ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">
        ${datos.destinatarios.map((d, idx) => `
          <button type="button" class="btn-ghost wa-chip-dest" data-wa-num="${esc(d.whatsapp)}" data-wa-nom="${esc(d.nombre)}" style="font-size:12px;padding:4px 10px;border-color:${idx === 0 ? 'var(--cian)' : 'var(--linea)'}">
            👤 ${esc(d.nombre)}${d.whatsapp ? ` (${esc(d.whatsapp)})` : ' (sin número)'}
          </button>`).join('')}
      </div>`
    : '';

  const msgWaInicial = textoEspecialDev
    ? `📋 *FVIECOM S.A.S* — ✅ *Devolución de orden (${datos.numeroDoc})*\nAdjunto comprobante oficial de devolución en imagen.`
    : (datos.avisoRojo || datos.lineasHerrPend.length > 0)
      ? `📋 *FVIECOM S.A.S* — *${datos.titulo}* (${datos.numeroDoc})\n⚠️ *Recordatorio:* Por favor verificar los materiales/herramientas en la factura adjunta y recordar devolver los ítems marcados al almacén al finalizar la labor.`
      : `📋 *FVIECOM S.A.S* — *${datos.titulo}* (${datos.numeroDoc})\nAdjunto comprobante oficial de almacén en imagen.`;

  abrirModal('📱 Editar y Enviar Factura por WhatsApp — ' + datos.numeroDoc, `
    <div style="display:flex;flex-direction:column;gap:12px">
      <div id="wa-copy-banner" style="background:rgba(37,211,102,0.12);border:1px solid rgba(37,211,102,0.4);border-radius:10px;padding:10px 14px;font-size:12.5px;color:#bbf7d0;line-height:1.5">
        ✨ <b>Edita todo lo que necesites antes de enviar:</b> Cualquier cambio abajo actualiza la foto de la factura en tiempo real. Al pulsar <b>"Copiar foto y abrir WhatsApp"</b>, solo presionas <b>Ctrl + V (Pegar)</b> en el chat.
      </div>

      <!-- Destinatario y Mensaje de texto / recordatorio de WhatsApp -->
      <div style="display:grid;grid-template-columns:1fr 1.3fr;gap:12px;background:rgba(255,255,255,0.03);border:1px solid var(--linea);border-radius:12px;padding:12px">
        <div class="campo" style="margin:0">
          <label style="font-size:12px;color:var(--texto-dim);margin-bottom:4px;display:block">📱 Teléfono WhatsApp del destinatario</label>
          ${chipsDest}
          <input id="wa-input-telefono" list="wa-dl-numeros" value="${esc(destPrincipal.whatsapp || '')}" placeholder="Ej: 573001234567 (o vacío para elegir en WhatsApp)" style="width:100%" />
          <datalist id="wa-dl-numeros">
            ${listaDir.map(([n, w]) => `<option value="${esc(w)}" label="${esc(n)}"></option>`).join('')}
          </datalist>
        </div>
        <div class="campo" style="margin:0">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;flex-wrap:wrap;gap:4px">
            <label style="font-size:12px;color:var(--texto-dim);margin:0">💬 Mensaje / Recordatorio que irá escrito en el chat de WhatsApp</label>
            <div style="display:flex;gap:4px;flex-wrap:wrap">
              <button type="button" class="btn-ghost" data-wa-preset="devolucion" style="font-size:10.5px;padding:2px 7px" title="Poner recordatorio de devolución de herramientas">🔔 Recordar devolución</button>
              <button type="button" class="btn-ghost" data-wa-preset="confirmar" style="font-size:10.5px;padding:2px 7px" title="Pedir confirmación de recibido">✅ Confirmar recibido</button>
              <button type="button" class="btn-ghost" data-wa-preset="corto" style="font-size:10.5px;padding:2px 7px" title="Mensaje corto estándar">📄 Corto</button>
            </div>
          </div>
          <textarea id="wa-input-mensaje" rows="3" style="width:100%;font-size:12.5px;line-height:1.4" placeholder="Escribe el mensaje o recordatorio que acompañará la foto en WhatsApp...">${esc(msgWaInicial)}</textarea>
        </div>
      </div>

      <!-- Panel Editor de la Factura (Pestañas) -->
      <div style="background:rgba(13,110,253,0.06);border:1px solid rgba(56,189,248,0.28);border-radius:12px;padding:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <div style="font-size:13px;font-weight:700;color:#7dd3fc">✏️ Personalizar contenido de la Factura antes de enviar (se actualiza en vivo)</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap" id="wa-edit-tabs">
            <button type="button" class="btn-ghost wa-tab-btn activo" data-wtab="recordatorios" style="font-size:11.5px;padding:4px 10px;border-color:var(--cian);color:#fff">🔔 Recordatorios y Nota</button>
            <button type="button" class="btn-ghost wa-tab-btn" data-wtab="cabecera" style="font-size:11.5px;padding:4px 10px">📋 Cabecera y Datos</button>
            <button type="button" class="btn-ghost wa-tab-btn" data-wtab="items" style="font-size:11.5px;padding:4px 10px">📦 Materiales / Tabla</button>
            <button type="button" class="btn-ghost wa-tab-btn" data-wtab="firmas" style="font-size:11.5px;padding:4px 10px">✍️ Firmas y Pie</button>
          </div>
        </div>

        <!-- TAB 1: Recordatorios, Alertas y Nota dentro de la Factura -->
        <div class="wa-tab-pane" data-wpane="recordatorios" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <div class="campo" style="margin:0">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
              <label style="font-size:11.5px;color:#fca5a5;margin:0">🚨 Recuadro Rojo (Recordatorio / Alerta de Devolución en la factura)</label>
              <div style="display:flex;gap:4px">
                <button type="button" class="btn-ghost" id="wa-preset-rojo-herr" style="font-size:10px;padding:1px 6px">＋ Devolución herr.</button>
                <button type="button" class="btn-ghost" id="wa-clear-rojo" style="font-size:10px;padding:1px 6px">Limpiar</button>
              </div>
            </div>
            <textarea id="wa-ed-aviso-rojo" rows="2" placeholder="Vacío = no se muestra. Escribe aquí un recordatorio destacado en rojo..." style="width:100%;font-size:12px">${esc(datos.avisoRojo)}</textarea>
          </div>

          <div class="campo" style="margin:0">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
              <label style="font-size:11.5px;color:#93c5fd;margin:0">📝 Nota / Observaciones en la factura</label>
              <button type="button" class="btn-ghost" id="wa-clear-nota" style="font-size:10px;padding:1px 6px">Limpiar</button>
            </div>
            <textarea id="wa-ed-nota" rows="2" placeholder="Vacío = sin nota. Escribe observaciones o notas para la factura..." style="width:100%;font-size:12px">${esc(datos.nota)}</textarea>
          </div>

          <div class="campo" style="margin:0;grid-column:1 / -1">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;flex-wrap:wrap;gap:6px">
              <label style="font-size:11.5px;color:#fcd34d;margin:0">⚠️ Recuadro Ámbar de Recordatorio / Herramientas Pendientes (1 renglón por línea)</label>
              <div style="display:flex;gap:6px;align-items:center">
                <input id="wa-ed-tit-ambar" value="${esc(datos.tituloHerrPend)}" placeholder="Título del recuadro ámbar" style="font-size:11.5px;padding:3px 8px;width:330px;max-width:55vw" />
                <button type="button" class="btn-ghost" id="wa-add-ambar-ejemplo" style="font-size:10px;padding:2px 7px">＋ Ejemplo recordatorio</button>
                <button type="button" class="btn-ghost" id="wa-clear-ambar" style="font-size:10px;padding:2px 7px">Ocultar recuadro</button>
              </div>
            </div>
            <textarea id="wa-ed-lineas-ambar" rows="2" placeholder="Vacío = no se muestra este recuadro. Escribe aquí herramientas pendientes o puntos de recordatorio (uno por línea)..." style="width:100%;font-size:12px">${esc(datos.lineasHerrPend.join('\n'))}</textarea>
          </div>

          <div class="campo" style="margin:0;grid-column:1 / -1">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
              <label style="font-size:11.5px;color:#86efac;margin:0">✅ Recuadro Verde de Confirmación (opcional)</label>
              <div style="display:flex;gap:4px">
                <button type="button" class="btn-ghost" id="wa-preset-verde" style="font-size:10px;padding:1px 6px">＋ Recibido conforme</button>
                <button type="button" class="btn-ghost" id="wa-clear-verde" style="font-size:10px;padding:1px 6px">Limpiar</button>
              </div>
            </div>
            <input id="wa-ed-aviso-verde" value="${esc(datos.avisoVerde)}" placeholder="Vacío = no se muestra (ej: ✅ HERRAMIENTAS RECIBIDAS EN ALMACÉN)" style="width:100%;font-size:12px" />
          </div>
        </div>

        <!-- TAB 2: Cabecera y Metadatos -->
        <div class="wa-tab-pane" data-wpane="cabecera" hidden style="display:flex;flex-direction:column;gap:10px">
          <div style="display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:8px">
            <div class="campo" style="margin:0"><label style="font-size:11px">Título principal del documento</label><input id="wa-ed-titulo" value="${esc(datos.titulo)}" style="font-size:12px" /></div>
            <div class="campo" style="margin:0"><label style="font-size:11px">N° Comprobante / Orden</label><input id="wa-ed-numdoc" value="${esc(datos.numeroDoc)}" style="font-size:12px" /></div>
            <div class="campo" style="margin:0"><label style="font-size:11px">Etiqueta recuadro derecho</label><input id="wa-ed-etqcomp" value="${esc(datos.etiquetaComprobante)}" style="font-size:12px" /></div>
          </div>
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <span style="font-size:11.5px;color:var(--texto-dim);font-weight:600">Datos de la Orden (Etiqueta : Valor)</span>
              <button type="button" class="btn-ghost" id="wa-add-meta" style="font-size:11px;padding:2px 8px">＋ Agregar dato</button>
            </div>
            <div id="wa-meta-list" style="display:grid;grid-template-columns:1fr 1fr;gap:6px"></div>
          </div>
        </div>

        <!-- TAB 3: Materiales / Herramientas (Tablas) -->
        <div class="wa-tab-pane" data-wpane="items" hidden style="display:flex;flex-direction:column;gap:10px;max-height:220px;overflow-y:auto;padding-right:4px">
          <div id="wa-tablas-editor"></div>
        </div>

        <!-- TAB 4: Firmas y Pie de pagina -->
        <div class="wa-tab-pane" data-wpane="firmas" hidden style="display:flex;flex-direction:column;gap:10px">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <span style="font-size:11.5px;color:var(--texto-dim);font-weight:600">Bloques de Firma</span>
              <button type="button" class="btn-ghost" id="wa-add-firma" style="font-size:11px;padding:2px 8px">＋ Agregar firma</button>
            </div>
            <div id="wa-firmas-list" style="display:grid;grid-template-columns:1fr 1fr;gap:8px"></div>
          </div>
          <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:8px">
            <div class="campo" style="margin:0"><label style="font-size:11px">Texto pie de página izquierdo</label><input id="wa-ed-pie-izq" value="${esc(datos.pieIzq)}" style="font-size:12px" /></div>
            <div class="campo" style="margin:0"><label style="font-size:11px">Texto pie de página derecho</label><input id="wa-ed-pie-der" value="${esc(datos.pieDer)}" style="font-size:12px" /></div>
          </div>
        </div>
      </div>

      <!-- Vista previa en vivo de la Factura -->
      <div style="background:#071124;border:1px solid var(--linea);border-radius:12px;padding:10px;max-height:46vh;overflow-y:auto;text-align:center;position:relative">
        <div style="font-size:11px;color:var(--texto-mute);margin-bottom:6px">👁️ Vista previa en vivo de la foto que se enviará por WhatsApp:</div>
        <img id="wa-factura-preview" src="${dataUrl}" alt="Factura FVIECOM" style="max-width:100%;height:auto;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,0.45)" />
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center">
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-ghost" id="wa-btn-descargar">⬇️ Descargar PNG</button>
          <button type="button" class="btn-ghost" id="wa-btn-solo-copiar">📋 Solo copiar foto</button>
          <button type="button" class="btn-ghost" id="wa-btn-share-nativo" hidden>📲 Compartir directo</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-ghost" id="wa-btn-volver">🖨️ Opciones de impresión</button>
          <button type="button" class="btn-primary" id="wa-btn-enviar" style="background:linear-gradient(135deg,#25d366,#128c7e);color:#fff;font-size:14px;padding:10px 18px">📋📱 Copiar foto y abrir WhatsApp</button>
        </div>
      </div>
    </div>
  `, '820px');

  // Re-renderizar el canvas en vivo cuando el usuario edita cualquier campo
  let renderTimer = null;
  const regenerarFacturaEnVivo = () => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(async () => {
      canvas = await generarFacturaCanvas(datos);
      dataUrl = canvas.toDataURL('image/png');
      blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      const imgEl = $('#wa-factura-preview');
      if (imgEl) imgEl.src = dataUrl;
    }, 90);
  };

  // Pestañas del editor
  document.querySelectorAll('.wa-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.wtab;
      document.querySelectorAll('.wa-tab-btn').forEach((b) => {
        const on = b.dataset.wtab === tab;
        b.classList.toggle('activo', on);
        b.style.borderColor = on ? 'var(--cian)' : 'var(--linea)';
        b.style.color = on ? '#fff' : '';
      });
      document.querySelectorAll('.wa-tab-pane').forEach((p) => {
        p.hidden = p.dataset.wpane !== tab;
      });
    });
  });

  // Eventos de Presets del mensaje de texto de WhatsApp
  document.querySelectorAll('[data-wa-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tipoP = btn.dataset.waPreset;
      const inpMsg = $('#wa-input-mensaje');
      if (!inpMsg) return;
      if (tipoP === 'devolucion') {
        inpMsg.value = `📋 *FVIECOM S.A.S* — *${datos.titulo}* (${datos.numeroDoc})\n🔔 *Recordatorio importante:* Por favor recuerda devolver al almacén los materiales y herramientas marcados con devolución tan pronto finalices la labor. Adjunto comprobante en foto.`;
      } else if (tipoP === 'confirmar') {
        inpMsg.value = `📋 *FVIECOM S.A.S* — *${datos.titulo}* (${datos.numeroDoc})\n✅ Adjunto comprobante de despacho en foto. Por favor confirmar de recibido por este medio.`;
      } else {
        inpMsg.value = `📋 *FVIECOM S.A.S* — *${datos.titulo}* (${datos.numeroDoc})`;
      }
      inpMsg.focus();
    });
  });

  // Eventos TAB 1: Recordatorios, Alertas y Nota
  const inpRojo = $('#wa-ed-aviso-rojo');
  const inpNota = $('#wa-ed-nota');
  const inpTitAmbar = $('#wa-ed-tit-ambar');
  const inpLineasAmbar = $('#wa-ed-lineas-ambar');
  const inpVerde = $('#wa-ed-aviso-verde');

  if (inpRojo) inpRojo.addEventListener('input', () => { datos.avisoRojo = inpRojo.value; regenerarFacturaEnVivo(); });
  if (inpNota) inpNota.addEventListener('input', () => { datos.nota = inpNota.value; regenerarFacturaEnVivo(); });
  if (inpTitAmbar) inpTitAmbar.addEventListener('input', () => { datos.tituloHerrPend = inpTitAmbar.value; regenerarFacturaEnVivo(); });
  if (inpLineasAmbar) inpLineasAmbar.addEventListener('input', () => {
    datos.lineasHerrPend = inpLineasAmbar.value.split('\n').map((s) => s.trim()).filter(Boolean);
    regenerarFacturaEnVivo();
  });
  if (inpVerde) inpVerde.addEventListener('input', () => { datos.avisoVerde = inpVerde.value; regenerarFacturaEnVivo(); });

  $('#wa-preset-rojo-herr')?.addEventListener('click', () => {
    datos.avisoRojo = '⚠️ LOS MATERIALES / HERRAMIENTAS MARCADOS REQUIEREN DEVOLUCIÓN — POR FAVOR ENTREGAR EN ALMACÉN AL FINALIZAR LA LABOR';
    if (inpRojo) inpRojo.value = datos.avisoRojo;
    regenerarFacturaEnVivo();
  });
  $('#wa-clear-rojo')?.addEventListener('click', () => {
    datos.avisoRojo = '';
    if (inpRojo) inpRojo.value = '';
    regenerarFacturaEnVivo();
  });
  $('#wa-clear-nota')?.addEventListener('click', () => {
    datos.nota = '';
    if (inpNota) inpNota.value = '';
    regenerarFacturaEnVivo();
  });
  $('#wa-add-ambar-ejemplo')?.addEventListener('click', () => {
    const nuevaLinea = '• Por favor verificar el estado de los materiales y reportar cualquier novedad al almacén.';
    datos.lineasHerrPend.push(nuevaLinea);
    if (inpLineasAmbar) inpLineasAmbar.value = datos.lineasHerrPend.join('\n');
    regenerarFacturaEnVivo();
  });
  $('#wa-clear-ambar')?.addEventListener('click', () => {
    datos.lineasHerrPend = [];
    if (inpLineasAmbar) inpLineasAmbar.value = '';
    regenerarFacturaEnVivo();
  });
  $('#wa-preset-verde')?.addEventListener('click', () => {
    datos.avisoVerde = '✅ MATERIALES Y HERRAMIENTAS VERIFICADOS EN ALMACÉN';
    if (inpVerde) inpVerde.value = datos.avisoVerde;
    regenerarFacturaEnVivo();
  });
  $('#wa-clear-verde')?.addEventListener('click', () => {
    datos.avisoVerde = '';
    if (inpVerde) inpVerde.value = '';
    regenerarFacturaEnVivo();
  });

  // Eventos TAB 2: Cabecera y Metadatos
  $('#wa-ed-titulo')?.addEventListener('input', (e) => { datos.titulo = e.target.value; regenerarFacturaEnVivo(); });
  $('#wa-ed-numdoc')?.addEventListener('input', (e) => { datos.numeroDoc = e.target.value; regenerarFacturaEnVivo(); });
  $('#wa-ed-etqcomp')?.addEventListener('input', (e) => { datos.etiquetaComprobante = e.target.value; regenerarFacturaEnVivo(); });

  const renderMetaEditor = () => {
    const cont = $('#wa-meta-list');
    if (!cont) return;
    cont.innerHTML = datos.metaItems.map((m, i) => `
      <div style="display:flex;gap:4px;align-items:center">
        <input data-meta-lbl="${i}" value="${esc(m.label)}" placeholder="Campo" style="width:110px;font-size:11.5px;padding:5px 7px" />
        <input data-meta-val="${i}" value="${esc(m.value)}" placeholder="Valor" style="flex:1;font-size:11.5px;padding:5px 7px" />
        <button type="button" class="btn-icon peligro" data-meta-del="${i}" title="Quitar campo" style="padding:3px 7px">✕</button>
      </div>
    `).join('');
    cont.querySelectorAll('[data-meta-lbl]').forEach((inp) => inp.addEventListener('input', () => {
      datos.metaItems[Number(inp.dataset.metaLbl)].label = inp.value;
      regenerarFacturaEnVivo();
    }));
    cont.querySelectorAll('[data-meta-val]').forEach((inp) => inp.addEventListener('input', () => {
      datos.metaItems[Number(inp.dataset.metaVal)].value = inp.value;
      regenerarFacturaEnVivo();
    }));
    cont.querySelectorAll('[data-meta-del]').forEach((btn) => btn.addEventListener('click', () => {
      datos.metaItems.splice(Number(btn.dataset.metaDel), 1);
      renderMetaEditor();
      regenerarFacturaEnVivo();
    }));
  };
  renderMetaEditor();
  $('#wa-add-meta')?.addEventListener('click', () => {
    datos.metaItems.push({ label: 'Recordatorio', value: 'Revisar entrega' });
    renderMetaEditor();
    regenerarFacturaEnVivo();
  });

  // Sincroniza las casillas de "Requiere devolucion" y renglones con la orden en Firestore y la vista de Ordenes
  const AVISO_ROJO_AUTO = '⚠️ LOS MATERIALES / HERRAMIENTAS MARCADOS REQUIEREN DEVOLUCIÓN — POR FAVOR ENTREGAR EN ALMACÉN AL FINALIZAR LA LABOR';
  const sincronizarReqDevConOrden = async () => {
    const hayAlgunReqDev = datos.tablas.some((t) => (t.filas || []).some((f) => f.reqDevolucion));
    if (hayAlgunReqDev && !(datos.avisoRojo || '').trim()) {
      datos.avisoRojo = AVISO_ROJO_AUTO;
      if (inpRojo) inpRojo.value = datos.avisoRojo;
    } else if (!hayAlgunReqDev && datos.avisoRojo === AVISO_ROJO_AUTO) {
      datos.avisoRojo = '';
      if (inpRojo) inpRojo.value = '';
    }

    const ord = datos.ordenObj;
    if (!ord || !ord.id) return;
    ord.items = Array.isArray(ord.items) ? ord.items : [];

    // Recorrer todas las filas de las tablas para actualizar o agregar items en la orden
    datos.tablas.forEach((tb) => {
      (tb.filas || []).forEach((fila) => {
        const nomTxt = (fila[1] && fila[1].texto || '').trim();
        const cantIndex = tb.headers.findIndex((h) => /cantidad/i.test(h.texto));
        const unidIndex = tb.headers.findIndex((h) => /unidad/i.test(h.texto));
        const cantVal = Number((fila[cantIndex > -1 ? cantIndex : 2] || {}).texto) || 1;
        const unidVal = ((fila[unidIndex > -1 ? unidIndex : 3] || {}).texto || 'unidad').trim();

        if (fila.itemOrigIdx != null && ord.items[fila.itemOrigIdx]) {
          const it = ord.items[fila.itemOrigIdx];
          it.reqDevolucion = !!fila.reqDevolucion;
          if (fila.reqDevolucion && ord.estado === 'devolucion_completada') it.devuelto = false;
          if (nomTxt) it.materialNombre = nomTxt;
          if (cantVal > 0) it.cantidad = cantVal;
          if (unidIndex > -1 && unidVal) it.unidad = unidVal;
        } else if (nomTxt && fila.reqDevolucion) {
          // Si es un renglon nuevo agregado en esta pantalla y marcado con reqDevolucion, vincularlo a la orden
          const matMatch = estado.materiales.find((m) => normTxt(m.nombre) === normTxt(nomTxt));
          const nuevoItem = {
            materialId: matMatch ? matMatch.id : '',
            materialNombre: nomTxt,
            cantidad: cantVal,
            unidad: unidVal || (matMatch ? matMatch.unidad : 'unidad'),
            reqDevolucion: true,
            devuelto: false
          };
          ord.items.push(nuevoItem);
          fila.itemOrigIdx = ord.items.length - 1;
        }
      });
    });

    const nuevoEst = recalcularEstadoDevolucionOrden(ord);
    ord.estado = nuevoEst;
    try {
      await actualizarEstadoOrden(ord.id, nuevoEst, ord.items);
      renderOrdenes();
      renderResponsable();
    } catch (e) {
      console.warn('Error sincronizando reqDevolucion en orden:', e);
    }
  };

  // Eventos TAB 3: Editor de Tablas (Materiales / Herramientas)
  const renderTablasEditor = () => {
    const cont = $('#wa-tablas-editor');
    if (!cont) return;
    cont.innerHTML = datos.tablas.map((tb, tIdx) => `
      <div style="background:rgba(255,255,255,0.03);border:1px solid var(--linea);border-radius:8px;padding:8px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap">
          <input data-tb-sub="${tIdx}" value="${esc(tb.subtitulo)}" placeholder="Título de sección" style="font-size:12px;font-weight:700;padding:4px 8px;flex:1;min-width:140px" />
          <span style="font-size:10.5px;color:#fcd34d">☑️ Marca la casilla al final del renglón si requiere devolución</span>
          <button type="button" class="btn-ghost" data-tb-addrow="${tIdx}" style="font-size:11px;padding:3px 8px;flex:none">＋ Agregar renglón</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px">
          ${tb.filas.map((fila, rIdx) => `
            <div style="display:flex;gap:5px;align-items:center;width:100%">
              ${fila.map((cel, cIdx) => `
                <input data-tb-cell="${tIdx}-${rIdx}-${cIdx}" value="${esc(cel.texto)}" placeholder="${esc((tb.headers[cIdx] || {}).texto || '')}" style="flex:${cIdx === 1 ? '2.4 1 0%' : (cIdx === 0 ? '0.45 1 0%' : '0.9 1 0%')};min-width:0;width:0;font-size:11.5px;padding:4px 6px;text-align:${cel.align}" />
              `).join('')}
              <label class="chk-req-dev ${fila.reqDevolucion ? 'activo' : ''}" title="Marcar si este material o herramienta requiere devolución al almacén" style="padding:4px 7px;font-size:11px">
                <input type="checkbox" data-tb-reqdev="${tIdx}-${rIdx}" ${fila.reqDevolucion ? 'checked' : ''} />
                <span>Req. dev.</span>
              </label>
              <button type="button" class="btn-icon peligro" data-tb-delrow="${tIdx}-${rIdx}" title="Quitar renglón" style="padding:2px 6px;flex:none">✕</button>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');

    cont.querySelectorAll('[data-tb-sub]').forEach((inp) => inp.addEventListener('input', () => {
      datos.tablas[Number(inp.dataset.tbSub)].subtitulo = inp.value;
      regenerarFacturaEnVivo();
    }));
    cont.querySelectorAll('[data-tb-cell]').forEach((inp) => inp.addEventListener('input', () => {
      const [tIdx, rIdx, cIdx] = inp.dataset.tbCell.split('-').map(Number);
      if (datos.tablas[tIdx] && datos.tablas[tIdx].filas[rIdx] && datos.tablas[tIdx].filas[rIdx][cIdx]) {
        datos.tablas[tIdx].filas[rIdx][cIdx].texto = inp.value;
        regenerarFacturaEnVivo();
        if (datos.tablas[tIdx].filas[rIdx].reqDevolucion) {
          sincronizarReqDevConOrden();
        }
      }
    }));
    cont.querySelectorAll('[data-tb-reqdev]').forEach((chk) => chk.addEventListener('change', async () => {
      const [tIdx, rIdx] = chk.dataset.tbReqdev.split('-').map(Number);
      const fila = datos.tablas[tIdx] && datos.tablas[tIdx].filas[rIdx];
      if (!fila) return;
      fila.reqDevolucion = chk.checked;
      const lbl = chk.closest('.chk-req-dev');
      if (lbl) lbl.classList.toggle('activo', chk.checked);
      await sincronizarReqDevConOrden();
      regenerarFacturaEnVivo();
      toast(chk.checked ? 'Marcado: Requiere devolución al almacén' : 'Desmarcado de devolución', 'ok');
    }));
    cont.querySelectorAll('[data-tb-delrow]').forEach((btn) => btn.addEventListener('click', async () => {
      const [tIdx, rIdx] = btn.dataset.tbDelrow.split('-').map(Number);
      if (datos.tablas[tIdx]) {
        const filaElim = datos.tablas[tIdx].filas[rIdx];
        if (filaElim && filaElim.itemOrigIdx != null && datos.ordenObj && datos.ordenObj.items && datos.ordenObj.items[filaElim.itemOrigIdx]) {
          datos.ordenObj.items[filaElim.itemOrigIdx].reqDevolucion = false;
        }
        datos.tablas[tIdx].filas.splice(rIdx, 1);
        renderTablasEditor();
        await sincronizarReqDevConOrden();
        regenerarFacturaEnVivo();
      }
    }));
    cont.querySelectorAll('[data-tb-addrow]').forEach((btn) => btn.addEventListener('click', () => {
      const tIdx = Number(btn.dataset.tbAddrow);
      const tb = datos.tablas[tIdx];
      if (!tb) return;
      const nuevaFila = tb.headers.map((h, cIdx) => ({
        texto: cIdx === 0 ? String(tb.filas.length + 1) : (h.align === 'right' ? '1' : 'unidad'),
        align: h.align
      }));
      if (nuevaFila[1]) nuevaFila[1].texto = 'Nuevo ítem';
      nuevaFila.reqDevolucion = /herramienta/i.test(tb.subtitulo);
      nuevaFila.itemOrigIdx = null;
      tb.filas.push(nuevaFila);
      renderTablasEditor();
      if (nuevaFila.reqDevolucion) sincronizarReqDevConOrden();
      regenerarFacturaEnVivo();
    }));
  };
  renderTablasEditor();

  // Eventos TAB 4: Firmas y Pie de pagina
  const renderFirmasEditor = () => {
    const cont = $('#wa-firmas-list');
    if (!cont) return;
    cont.innerHTML = datos.firmas.map((f, i) => `
      <div style="display:flex;gap:4px;align-items:center">
        <input data-firma-rol="${i}" value="${esc(f.rol)}" placeholder="Rol (ej: Responsable)" style="width:120px;font-size:11.5px;padding:5px 7px" />
        <input data-firma-nom="${i}" value="${esc(f.nombre)}" placeholder="Nombre" style="flex:1;font-size:11.5px;padding:5px 7px" />
        <button type="button" class="btn-icon peligro" data-firma-del="${i}" title="Quitar firma" style="padding:3px 7px">✕</button>
      </div>
    `).join('');
    cont.querySelectorAll('[data-firma-rol]').forEach((inp) => inp.addEventListener('input', () => {
      datos.firmas[Number(inp.dataset.firmaRol)].rol = inp.value;
      regenerarFacturaEnVivo();
    }));
    cont.querySelectorAll('[data-firma-nom]').forEach((inp) => inp.addEventListener('input', () => {
      datos.firmas[Number(inp.dataset.firmaNom)].nombre = inp.value;
      regenerarFacturaEnVivo();
    }));
    cont.querySelectorAll('[data-firma-del]').forEach((btn) => btn.addEventListener('click', () => {
      datos.firmas.splice(Number(btn.dataset.firmaDel), 1);
      renderFirmasEditor();
      regenerarFacturaEnVivo();
    }));
  };
  renderFirmasEditor();
  $('#wa-add-firma')?.addEventListener('click', () => {
    datos.firmas.push({ rol: 'Vo. Bo. / Testigo', nombre: '' });
    renderFirmasEditor();
    regenerarFacturaEnVivo();
  });
  $('#wa-ed-pie-izq')?.addEventListener('input', (e) => { datos.pieIzq = e.target.value; regenerarFacturaEnVivo(); });
  $('#wa-ed-pie-der')?.addEventListener('input', (e) => { datos.pieDer = e.target.value; regenerarFacturaEnVivo(); });

  // Seleccionar chip de responsable
  document.querySelectorAll('.wa-chip-dest').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.wa-chip-dest').forEach((b) => { b.style.borderColor = 'var(--linea)'; });
      btn.style.borderColor = 'var(--cian)';
      const inp = $('#wa-input-telefono');
      if (inp) inp.value = btn.dataset.waNum || '';
    });
  });

  // Asegura que el canvas/blob refleje el ultimo cambio antes de copiar o descargar
  const asegurarImagenActualizada = async () => {
    if (renderTimer) {
      clearTimeout(renderTimer);
      renderTimer = null;
      canvas = await generarFacturaCanvas(datos);
      dataUrl = canvas.toDataURL('image/png');
      blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      const imgEl = $('#wa-factura-preview');
      if (imgEl) imgEl.src = dataUrl;
    }
  };

  // Funcion auxiliar para copiar el PNG al portapapeles
  const copiarFotoAlPortapapeles = async () => {
    await asegurarImagenActualizada();
    if (!blob || !navigator.clipboard || !window.ClipboardItem) return false;
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
      const banner = $('#wa-copy-banner');
      if (banner) {
        banner.style.background = 'rgba(46, 204, 113, 0.22)';
        banner.style.borderColor = '#2ecc71';
        banner.innerHTML = '✅ <b>¡FOTO DE LA FACTURA COPIADA AL PORTAPAPELES!</b><br>Ahora en la ventana de WhatsApp solo presiona <b>Ctrl + V</b> (Pegar) y <b>Enter</b> para enviarla.';
      }
      return true;
    } catch (_e) {
      return false;
    }
  };

  // Mostrar boton de compartir nativo si el navegador soporta compartir archivos (celulares/tablets)
  const btnShareNativo = $('#wa-btn-share-nativo');
  if (btnShareNativo && blob && navigator.canShare) {
    const testFile = new File([blob], getNombreArchivo(), { type: 'image/png' });
    if (navigator.canShare({ files: [testFile] })) {
      btnShareNativo.hidden = false;
      btnShareNativo.addEventListener('click', async () => {
        await asegurarImagenActualizada();
        const archivoActual = new File([blob], getNombreArchivo(), { type: 'image/png' });
        const msgTexto = (($('#wa-input-mensaje') || {}).value || '').trim();
        try {
          await navigator.share({
            files: [archivoActual],
            title: `Comprobante FVIECOM — ${datos.numeroDoc}`,
            text: msgTexto || `📋 FVIECOM S.A.S — ${datos.titulo} (${datos.numeroDoc})`
          });
        } catch (_e) { /* usuario cancelo share */ }
      });
    }
  }

  // Descargar PNG
  $('#wa-btn-descargar').addEventListener('click', async () => {
    await asegurarImagenActualizada();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = getNombreArchivo();
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('Factura descargada como imagen PNG', 'ok');
  });

  // Solo copiar foto al portapapeles
  $('#wa-btn-solo-copiar').addEventListener('click', async () => {
    const ok = await copiarFotoAlPortapapeles();
    if (ok) toast('✅ Foto actualizada y copiada al portapapeles. Pégala con Ctrl + V en WhatsApp.', 'ok');
    else toast('Tu navegador no permitió copiar directo; usa "Descargar PNG".', 'error');
  });

  // Volver al modal de impresion
  $('#wa-btn-volver').addEventListener('click', () => {
    imprimir(area.innerHTML, docNombreActual);
  });

  // Copiar foto + abrir WhatsApp
  $('#wa-btn-enviar').addEventListener('click', async () => {
    const copiado = await copiarFotoAlPortapapeles();
    if (!copiado) {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = getNombreArchivo();
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    let numRaw = (($('#wa-input-telefono') || {}).value || '').replace(/[^\d]/g, '');
    if (numRaw.length === 10 && numRaw.startsWith('3')) {
      numRaw = '57' + numRaw; // Prefijo Colombia automatico para celulares de 10 digitos
    }

    const caption = (($('#wa-input-mensaje') || {}).value || '').trim() ||
      `📋 *FVIECOM S.A.S* — *${datos.titulo}* (${datos.numeroDoc})`;

    const url = `https://wa.me/${numRaw}?text=${encodeURIComponent(caption)}`;
    window.open(url, '_blank');
    toast(copiado ? '✅ Foto copiada. En WhatsApp presiona Ctrl + V para pegar la factura.' : 'Abriendo WhatsApp... adjunta la imagen descargada.', 'ok');
  });

  // Copiar automaticamente la version inicial al abrir el modal
  copiarFotoAlPortapapeles();
}

function cabeceraDoc() {
  return `<div class="doc-head">
    <img src="assets/logo-fviecom.png" class="doc-logo" alt="FVIECOM" />
    <div class="doc-emp">
      <h1>FVIECOM S.A.S</h1>
      <p>FV Ingenieria Electrica y Telecomunicaciones</p>
      <p>Proyecto: Aeropuerto Internacional Jose Maria Cordova - Rionegro</p>
    </div>
  </div>`;
}
function firmasDoc(almacenista, responsable) {
  // Soporta multiples responsables: si se pasa un array, genera una firma por cada uno.
  const resps = Array.isArray(responsable) ? responsable : (responsable ? [responsable] : ['-']);
  const firmasResp = resps.map((r) => {
    const nombre = typeof r === 'object' ? (r.nombre || '-') : (r || '-');
    return `<div class="doc-firma"><div class="linea"></div><div class="rol">Responsable</div><div class="nombre">${esc(nombre)}</div></div>`;
  }).join('');
  return `<div class="doc-firmas">
    <div class="doc-firma"><div class="linea"></div><div class="rol">Almacenista</div><div class="nombre">${esc(almacenista || '-')}</div></div>
    ${firmasResp}
  </div>`;
}
// Helpers para mostrar responsables (retrocompatible con ordenes antiguas que solo tienen string).
function ordenResponsablesLista(o) {
  if (Array.isArray(o.responsables) && o.responsables.length > 0) return o.responsables;
  return o.responsable ? [o.responsable] : [];
}
function ordenResponsablesTexto(o) {
  const lista = ordenResponsablesLista(o);
  if (lista.length === 0) return esc('-');
  return lista.map((r) => esc(typeof r === 'object' ? r.nombre : r)).join(', ');
}
function docOrden(o, almacenista) {
  const t = TIPOS[o.tipo] || TIPOS.salida;
  const esProv = t.campo === 'proveedor';
  const contrato = contratoReal(o);

  // Acta de recepcion: cuando el pedido ya fue recibido (pedido vs recibido).
  if (o.recepcion) {
    const rec = o.recepcion;
    const filas = (rec.lineas || []).map((l, i) => {
      const dif = (Number(l.recibido) || 0) - (Number(l.pedido) || 0);
      const est = dif < 0 ? ('Falta ' + fmtNum(-dif)) : dif > 0 ? ('Llego +' + fmtNum(dif)) : 'Completo';
      return `<tr><td>${i + 1}</td><td>${esc(l.materialNombre)}</td><td style="text-align:right">${fmtNum(l.pedido)}</td><td style="text-align:right">${fmtNum(l.recibido)}</td><td>${esc(l.unidad || '')}</td><td>${est}</td></tr>`;
    }).join('');
    const adic = (rec.adiciones || []).map((a, i) => `<tr><td>${i + 1}</td><td>${esc(a.materialNombre)}${a.nuevo ? ' (nuevo)' : ''}</td><td style="text-align:right">${fmtNum(a.cantidad)}</td><td>${esc(a.unidad || '')}</td></tr>`).join('');
    const resumenTxt = { exacto: 'Recibido completo', falta: 'Recibido con faltantes', adicion: 'Recibido con adiciones', mixto: 'Recibido con faltantes y adiciones' }[rec.resumen || 'exacto'];
    return `<div class="doc">
      ${cabeceraDoc()}
      <h2 class="doc-titulo">ACTA DE RECEPCION DE PEDIDO</h2>
      <div class="doc-meta">
        <div><b>N° Pedido:</b> ${esc(o.numero || '-')}</div>
        <div><b>Fecha del pedido:</b> ${fmtFecha(o.fecha)}</div>
        <div><b>Proveedor:</b> ${esc(o.proveedor || '-')}</div>
        <div><b>Resultado:</b> ${esc(resumenTxt)}</div>
        <div><b>Responsable(s):</b> ${ordenResponsablesTexto(o)}</div>
      </div>
      <table class="doc-tabla">
        <thead><tr><th>#</th><th>Material</th><th style="text-align:right">Pedido</th><th style="text-align:right">Recibido</th><th>Unidad</th><th>Estado</th></tr></thead>
        <tbody>${filas || '<tr><td colspan="6">Sin materiales.</td></tr>'}</tbody>
      </table>
      ${adic ? `<h3 style="font-size:13px;margin:16px 0 6px;color:#0a1a3a">Adiciones (llegaron de mas o materiales nuevos)</h3>
      <table class="doc-tabla"><thead><tr><th>#</th><th>Material</th><th style="text-align:right">Cantidad</th><th>Unidad</th></tr></thead><tbody>${adic}</tbody></table>` : ''}
      ${o.nota ? `<p class="doc-nota"><b>Nota:</b> ${esc(o.nota)}</p>` : ''}
      ${firmasDoc(almacenista, ordenResponsablesLista(o))}
    </div>`;
  }
  const metaLugar = esProv
    ? (`<div><b>Proveedor:</b> ${esc(o.proveedor || '-')}</div>` + (o.frente ? `<div><b>Contrato:</b> ${esc(contrato || '-')}</div><div><b>Frente:</b> ${esc(o.frente)}</div>` : ''))
    : `<div><b>Contrato:</b> ${esc(contrato || '-')}</div><div><b>Frente de obra:</b> ${esc(o.frente || '-')}</div>`;
  const itemsConIdx = (o.items || []).map((it, origIdx) => ({ it, origIdx }));
  const itemsMat = itemsConIdx.filter(({ it }) => { const m = estado.materiales.find((x) => x.id === it.materialId); return !m || !m.esHerramienta; });
  const itemsHerr = itemsConIdx.filter(({ it }) => { const m = estado.materiales.find((x) => x.id === it.materialId); return m && m.esHerramienta; });
  const filasMat = itemsMat.map(({ it, origIdx }, i) => {
    const req = esItemReqDevolucion(it);
    return `<tr data-item-idx="${origIdx}"${req ? ' data-req-dev="1"' : ''}><td>${i + 1}</td><td>${esc(it.materialNombre)}</td><td style="text-align:right">${fmtNum(it.cantidad)}</td><td>${esc(it.unidad)}</td></tr>`;
  }).join('');
  const filasHerr = itemsHerr.map(({ it, origIdx }, i) => {
    const m = estado.materiales.find((x) => x.id === it.materialId);
    const req = esItemReqDevolucion(it);
    return `<tr data-item-idx="${origIdx}"${req ? ' data-req-dev="1"' : ''}><td>${i + 1}</td><td>${esc(it.materialNombre)}</td><td>${esc(m ? m.serial || '' : '')}</td><td style="text-align:right">${fmtNum(it.cantidad)}</td></tr>`;
  }).join('');
  const algunReqDev = (o.items || []).some((it) => esItemReqDevolucion(it));
  const tablaMateriales = itemsMat.length > 0 ? `
    <h3 class="doc-sub">MATERIALES</h3>
    <table class="doc-tabla">
      <thead><tr><th>#</th><th>Material</th><th style="text-align:right">Cantidad</th><th>Unidad</th></tr></thead>
      <tbody>${filasMat}</tbody>
    </table>` : '';
  const tablaHerramientas = itemsHerr.length > 0 ? `
    <h3 class="doc-sub">HERRAMIENTAS${o.tipo !== 'entrada' ? ' — ⚠️ REQUIERE DEVOLUCIÓN' : ''}</h3>
    <table class="doc-tabla">
      <thead><tr><th>#</th><th>Herramienta</th><th>Serial</th><th style="text-align:right">Cantidad</th></tr></thead>
      <tbody>${filasHerr}</tbody>
    </table>` : '';
  const bloqueAvisoDevolucion = (algunReqDev && o.tipo !== 'entrada') ? `<div style="border:3px solid #c0392b;border-radius:10px;padding:16px 20px;margin:14px 0;text-align:center;color:#c0392b;font-size:16px;font-weight:bold;line-height:1.5">
      ⚠️ LOS MATERIALES / HERRAMIENTAS MARCADOS REQUIEREN DEVOLUCIÓN<br>
      <span style="font-size:13px;font-weight:normal">POR FAVOR ENTREGAR EN ALMACÉN AL FINALIZAR LA LABOR</span>
    </div>` : '';
  return `<div class="doc">
    ${cabeceraDoc()}
    <h2 class="doc-titulo">${t.titulo}</h2>
    <div class="doc-meta">
      <div><b>N° Orden:</b> ${esc(o.numero || '-')}</div>
      <div><b>Fecha:</b> ${fmtFecha(o.fecha)}</div>
      ${metaLugar}
      <div><b>Responsable(s):</b> ${ordenResponsablesTexto(o)}</div>
    </div>
    ${tablaMateriales}
    ${tablaHerramientas}
    ${bloqueAvisoDevolucion}
    ${o.nota ? `<p class="doc-nota"><b>Nota:</b> ${esc(o.nota)}</p>` : ''}
    ${firmasDoc(almacenista, ordenResponsablesLista(o))}
  </div>`;
}
function imprimirMovimiento(id) {
  const mv = estado.movimientos.find((x) => x.id === id);
  if (!mv) return;
  const orden = {
    numero: mv.ordenNumero || ('MOV-' + (mv.id || '').slice(-6)),
    tipo: mv.tipo, frente: mv.frente, proveedor: mv.proveedor, responsable: mv.responsable,
    nota: mv.nota, fecha: mv.fecha,
    items: [{ materialNombre: mv.materialNombre, cantidad: mv.cantidad, unidad: mv.unidad }]
  };
  imprimir(docOrden(orden, mv.usuario || nombreUsuario()), (orden.numero || 'Movimiento'));
}
function imprimirHistorialResponsable() {
  const nombre = $('#sel-responsable').value;
  if (!nombre) { toast('Elige un responsable primero', 'error'); return; }
  const lista = movimientosDeResponsable(nombre);
  if (lista.length === 0) { toast('Este responsable no tiene movimientos', 'error'); return; }
  const catDe = (mv) => { const m = estado.materiales.find((x) => x.id === mv.materialId); return m ? m.categoria : ''; };
  const mats = lista.filter((mv) => !esHerramienta(catDe(mv)));
  const herr = lista.filter((mv) => esHerramienta(catDe(mv)));
  const seccion = (titulo, arr) => {
    if (arr.length === 0) return '';
    const filas = arr.map((m) => `<tr><td>${fmtFecha(m.fecha)}</td><td>${(TIPOS[m.tipo] || {}).label || m.tipo}</td><td>${esc(m.materialNombre)}</td><td style="text-align:right">${fmtNum(m.cantidad)} ${esc(m.unidad || '')}</td><td>${esc(m.ordenNumero || '-')}</td><td>${esc(m.frente || m.proveedor || '-')}</td></tr>`).join('');
    return `
      <h3 class="doc-sub">${esc(titulo)}</h3>
      <div class="doc-rango">${arr.length} movimiento(s)</div>
      <table class="doc-tabla">
        <thead><tr><th>Fecha</th><th>Tipo</th><th>Material</th><th style="text-align:right">Cantidad</th><th>Orden</th><th>Frente/Prov.</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>`;
  };
  const html = `<div class="doc">
    ${cabeceraDoc()}
    <h2 class="doc-titulo">HISTORIAL DEL RESPONSABLE</h2>
    <div class="doc-meta">
      <div><b>Responsable:</b> ${esc(nombre)}</div>
      <div><b>Fecha de emision:</b> ${fmtFecha(new Date().toISOString())}</div>
      <div><b>Total de movimientos:</b> ${lista.length}</div>
      <div><b>Materiales:</b> ${mats.length} · <b>Herramientas:</b> ${herr.length}</div>
    </div>
    ${seccion('Materiales', mats)}
    ${seccion('Herramientas', herr)}
    ${firmasDoc(nombreUsuario(), nombre)}
  </div>`;
  imprimir(html, 'Historial_' + nombre);
}

/* ==================================================================
   IMPORTAR PDF
   ================================================================== */
function initImportar() {
  const btn = $('#btn-elegir-pdf');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    if (!window.nativo) { toast('La importacion de PDF funciona en la app de escritorio', 'error'); return; }
    const res = await window.nativo.importarPdf();
    if (!res || res.canceled) return;
    if (res.error) { toast(res.error, 'error'); return; }
    $('#pdf-nombre').textContent = res.fileName || '';
    estado.itemsImportados = (res.items || []).map((it, i) => ({ ...it, _id: i }));
    if (estado.itemsImportados.length === 0) { toast('No se detectaron materiales. Revisa el formato del PDF.', 'error'); $('#panel-preview').hidden = true; return; }
    renderPreview(); $('#panel-preview').hidden = false;
  });
  $('#btn-cancelar-import').addEventListener('click', () => { estado.itemsImportados = []; $('#panel-preview').hidden = true; $('#pdf-nombre').textContent = ''; });
  $('#btn-confirmar-import').addEventListener('click', async () => {
    if (estado.itemsImportados.length === 0) return;
    const b = $('#btn-confirmar-import'); b.disabled = true; b.textContent = 'Agregando...';
    try {
      const limpio = estado.itemsImportados.map((it) => ({ codigo: it.codigo, nombre: it.nombre, categoria: it.categoria, cantidad: it.cantidad, unidad: it.unidad })).filter((it) => it.nombre && it.nombre.trim());
      const r = await importarMateriales(limpio, estado.materiales);
      toast(`Importados: ${r.creados} nuevos, ${r.actualizados} actualizados`, 'ok');
      estado.itemsImportados = []; $('#panel-preview').hidden = true; $('#pdf-nombre').textContent = '';
      $('.menu-item[data-vista="inventario"]').click();
    } catch (e) { toast('Error al importar: ' + e.message, 'error'); }
    finally { b.disabled = false; b.textContent = 'Agregar al inventario'; }
  });
}
function renderPreview() {
  $('#preview-count').textContent = estado.itemsImportados.length;
  const cuerpo = $('#cuerpo-preview');
  cuerpo.innerHTML = estado.itemsImportados.map((it) => `
    <tr data-row="${it._id}">
      <td><input value="${esc(it.codigo || '')}" data-campo="codigo" /></td>
      <td><input value="${esc(it.nombre || '')}" data-campo="nombre" /></td>
      <td><select data-campo="categoria">${opcionesSelect(CATEGORIAS, it.categoria || 'Sin clasificar')}</select></td>
      <td class="der"><input type="number" step="any" min="0" value="${it.cantidad || 0}" data-campo="cantidad" style="text-align:right" /></td>
      <td><select data-campo="unidad">${opcionesSelect(UNIDADES, it.unidad || 'unidad')}</select></td>
      <td class="cen"><button class="btn-icon peligro" data-quitar="${it._id}">✕</button></td>
    </tr>`).join('');
  cuerpo.querySelectorAll('input, select').forEach((inp) => inp.addEventListener('change', (e) => {
    const row = parseInt(e.target.closest('tr').dataset.row, 10);
    const item = estado.itemsImportados.find((x) => x._id === row);
    if (item) item[e.target.dataset.campo] = e.target.value;
  }));
  cuerpo.querySelectorAll('[data-quitar]').forEach((b) => b.addEventListener('click', () => {
    estado.itemsImportados = estado.itemsImportados.filter((x) => x._id !== parseInt(b.dataset.quitar, 10));
    renderPreview(); if (estado.itemsImportados.length === 0) $('#panel-preview').hidden = true;
  }));
}

/* ==================================================================
   IMPRESION Y REPORTES PDF DE INVENTARIO (Web + Escritorio)
   ================================================================== */
function docInventario(listaMateriales, opciones = {}) {
  const ahora = new Date();
  const fechaIso = ahora.toISOString();
  const ymd = `${ahora.getFullYear()}${String(ahora.getMonth() + 1).padStart(2, '0')}${String(ahora.getDate()).padStart(2, '0')}`;
  const codDoc = opciones.codigoDoc || `INF-INV-${ymd}`;
  const titulo = opciones.titulo || 'INFORME GENERAL DE INVENTARIO DE ALMACÉN';
  const alcance = opciones.alcance || 'Inventario completo de almacén';
  const incluirResumenCat = opciones.incluirResumenCat !== false;
  const incluirFirmas = opciones.incluirFirmas !== false;
  const incluirMovimientos = !!opciones.incluirMovimientos;
  const observacion = (opciones.observacion || '').trim();
  const almacenista = opciones.almacenista || nombreUsuario();

  const lista = (listaMateriales || []).slice();
  const totalRefs = lista.length;
  let conStock = 0;
  let stockBajo = 0;
  let agotados = 0;
  let totalHerr = 0;

  const porCat = {};
  for (const m of lista) {
    const cant = Number(m.cantidad) || 0;
    const cat = (m.categoria || 'Sin clasificar').trim() || 'Sin clasificar';
    if (!porCat[cat]) porCat[cat] = [];
    porCat[cat].push(m);
    if (m.esHerramienta) totalHerr++;
    if (cant <= 0) agotados++;
    else if (esBajoStock(m)) stockBajo++;
    else conStock++;
  }
  const categoriasOrd = Object.keys(porCat).sort((a, b) => a.localeCompare(b, 'es'));

  const resumenCatHtml = (incluirResumenCat && categoriasOrd.length > 0) ? `
    <h3 class="doc-sub">RESUMEN POR CATEGORÍA</h3>
    <table class="doc-tabla doc-tabla-inv">
      <thead>
        <tr>
          <th>#</th>
          <th>Categoría / Tipo</th>
          <th class="num">Referencias</th>
          <th class="num">Stock OK</th>
          <th class="num">Stock Bajo</th>
          <th class="num">Agotados</th>
        </tr>
      </thead>
      <tbody>
        ${categoriasOrd.map((cat, idx) => {
          const arr = porCat[cat];
          let okC = 0, bajoC = 0, ceroC = 0;
          for (const it of arr) {
            const c = Number(it.cantidad) || 0;
            if (c <= 0) ceroC++;
            else if (esBajoStock(it)) bajoC++;
            else okC++;
          }
          return `<tr>
            <td class="cen">${idx + 1}</td>
            <td><b>${esc(cat)}</b></td>
            <td class="num">${arr.length}</td>
            <td class="num">${okC}</td>
            <td class="num">${bajoC > 0 ? `<b style="color:#92400e">${bajoC}</b>` : '0'}</td>
            <td class="num">${ceroC > 0 ? `<b style="color:#991b1b">${ceroC}</b>` : '0'}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>` : '';

  let consecutivo = 0;
  const seccionesHtml = categoriasOrd.map((cat) => {
    const itemsCat = porCat[cat].slice().sort((a, b) => {
      const ca = (a.clase || '').trim();
      const cb = (b.clase || '').trim();
      const cmpC = ca.localeCompare(cb, 'es');
      if (cmpC !== 0) return cmpC;
      return String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
    });
    const filas = itemsCat.map((m) => {
      consecutivo++;
      const cant = Number(m.cantidad) || 0;
      const min = Number(m.minimo) || 0;
      let badgeEst = '<span class="doc-badge-est doc-badge-ok">OK</span>';
      if (cant <= 0) badgeEst = '<span class="doc-badge-est doc-badge-cero">AGOTADO</span>';
      else if (esBajoStock(m)) badgeEst = '<span class="doc-badge-est doc-badge-bajo">BAJO</span>';
      const extraHerr = m.esHerramienta && m.serial ? `<div style="font-size:9px;color:#475569">Serial: ${esc(m.serial)}</div>` : '';
      let extraDestinos = '';
      if (esCategoriaTablerosProtecciones(m)) {
        const resD = resumenAsignacionesFrente(m, contratoDeFrente);
        if (resD.marcados > 0) {
          const partes = resD.porFrente.map((pf) => `Fr. ${esc(pf.frente)} (${pf.cantidad})`);
          if (resD.libres > 0) partes.push(`Libre (${resD.libres})`);
          extraDestinos = `<div style="font-size:9px;color:#0c4a6e;font-weight:bold">Destinos: ${partes.join(', ')}</div>`;
        }
      }
      let cantCelda = `<b>${fmtNum(cant)}</b>`;
      let uniCelda = esc(m.unidad || 'unidad');
      if (m.unidad === 'rollo' && soportaConversionRolloMetro(m)) {
        const d = desglosarRollosYMetros(m);
        const princ = d.totalMetros === 0
          ? '0'
          : (d.metrosSueltos === 0
            ? `${fmtNum(d.rollosCompletos)} ${Math.abs(d.rollosCompletos) === 1 ? 'rollo' : 'rollos'}`
            : (Math.abs(d.rollosCompletos) >= 1
              ? `${fmtNum(d.rollosCompletos)}r + ${fmtNum(d.metrosSueltos)}m`
              : `${fmtNum(d.metrosSueltos)} m`));
        cantCelda = `<b>${princ}</b><div style="font-size:8.5px;color:#334155">(${fmtNum(d.totalMetros)} m tot.)</div>`;
        uniCelda = `rollo<div style="font-size:8.5px;color:#475569">(${fmtNum(d.metrosPorRollo)}m c/u)</div>`;
      }
      const minCelda = min > 0
        ? (fmtNum(min) + (soportaConversionRolloMetro(m) && m.unidadMinimo && m.unidadMinimo !== m.unidad ? ' ' + esc(m.unidadMinimo) : ''))
        : '-';
      return `<tr>
        <td class="cen">${consecutivo}</td>
        <td style="white-space:nowrap">${esc(m.codigo || '-')}</td>
        <td><b>${esc(m.nombre || '')}</b>${extraHerr}${extraDestinos}</td>
        <td>${esc((m.clase || '').trim() || '-')}</td>
        <td class="num">${cantCelda}</td>
        <td>${uniCelda}</td>
        <td class="num">${minCelda}</td>
        <td>${esc(m.ubicacion || '-')}</td>
        <td class="cen">${badgeEst}</td>
      </tr>`;
    }).join('');
    return `
      <div class="doc-inv-cat">
        <div class="doc-inv-cat-head">
          <span>▦ ${esc(cat)}</span>
          <span class="sub">${itemsCat.length} referencia(s)</span>
        </div>
        <table class="doc-tabla doc-tabla-inv">
          <thead>
            <tr>
              <th class="cen" style="width:28px">#</th>
              <th style="width:74px">Código</th>
              <th>Material / Descripción</th>
              <th style="width:105px">Clase</th>
              <th class="num" style="width:58px">Cant.</th>
              <th style="width:58px">Unidad</th>
              <th class="num" style="width:42px">Mín.</th>
              <th style="width:82px">Ubicación</th>
              <th class="cen" style="width:62px">Estado</th>
            </tr>
          </thead>
          <tbody>${filas}</tbody>
        </table>
      </div>`;
  }).join('');

  let seccionMovsHtml = '';
  if (incluirMovimientos && Array.isArray(opciones.movimientos) && opciones.movimientos.length > 0) {
    const movs = opciones.movimientos.slice(0, 120);
    const filasMov = movs.map((mv, i) => `
      <tr>
        <td class="cen">${i + 1}</td>
        <td style="white-space:nowrap">${fmtFecha(mv.fecha)}</td>
        <td>${esc((TIPOS[mv.tipo] || {}).label || mv.tipo || '')}</td>
        <td>${esc(mv.materialNombre || '')}</td>
        <td class="num">${fmtNum(mv.cantidad)} ${esc(mv.unidad || '')}</td>
        <td>${esc(mv.frente || mv.proveedor || '-')}</td>
        <td>${esc(mv.responsable || mv.usuario || '-')}</td>
      </tr>`).join('');
    seccionMovsHtml = `
      <h3 class="doc-sub" style="margin-top:22px">HISTORIAL RECIENTE DE MOVIMIENTOS (${movs.length})</h3>
      <table class="doc-tabla doc-tabla-inv">
        <thead>
          <tr>
            <th class="cen" style="width:28px">#</th>
            <th>Fecha</th>
            <th>Tipo</th>
            <th>Material</th>
            <th class="num">Cantidad</th>
            <th>Frente / Prov.</th>
            <th>Responsable</th>
          </tr>
        </thead>
        <tbody>${filasMov}</tbody>
      </table>`;
  }

  const firmasHtml = incluirFirmas ? `
    <div class="doc-firmas" style="margin-top:46px;gap:32px">
      <div class="doc-firma">
        <div class="linea"></div>
        <div class="rol">Elaboró · Almacenista</div>
        <div class="nombre">${esc(almacenista || '-')}</div>
      </div>
      <div class="doc-firma">
        <div class="linea"></div>
        <div class="rol">Revisó · Coordinación de Obra</div>
        <div class="nombre">&nbsp;</div>
      </div>
      <div class="doc-firma">
        <div class="linea"></div>
        <div class="rol">V°B° · Dirección / Interventoría</div>
        <div class="nombre">&nbsp;</div>
      </div>
    </div>` : '';

  return `<div class="doc">
    <div class="doc-head-inv">
      <div class="doc-head-inv-izq">
        <img src="assets/logo-fviecom.png" class="doc-logo" alt="FVIECOM S.A.S" />
        <div class="doc-emp">
          <h1>FVIECOM S.A.S</h1>
          <p><b>FV Ingeniería Eléctrica y Telecomunicaciones S.A.S</b></p>
          <p>Proyecto: Aeropuerto Internacional José María Córdova — Rionegro, Antioquia</p>
          <p>Gestión y Control de Almacén de Obra</p>
        </div>
      </div>
      <div class="doc-head-inv-der">
        ${svgEmblemaFviecomPlano()}
        <div><b>Documento:</b> ${esc(codDoc)}</div>
        <div><b>Corte:</b> ${fmtFecha(fechaIso)}</div>
        <div><b>Emitido por:</b> ${esc(almacenista)}</div>
      </div>
    </div>

    <h2 class="doc-titulo" style="margin:10px 0 12px">${esc(titulo)}</h2>

    <div class="doc-meta-box">
      <div><b>Sede / Bodega:</b> Almacén Obra — Aeropuerto JMC (Rionegro)</div>
      <div><b>Fecha y hora de corte:</b> ${fmtFecha(fechaIso)}</div>
      <div><b>Alcance del informe:</b> ${esc(alcance)}</div>
      <div><b>Responsable de emisión:</b> ${esc(almacenista)}</div>
    </div>

    <div class="doc-kpi-grid">
      <div class="doc-kpi-card"><div class="doc-kpi-val">${totalRefs}</div><div class="doc-kpi-lbl">Referencias</div></div>
      <div class="doc-kpi-card"><div class="doc-kpi-val">${categoriasOrd.length}</div><div class="doc-kpi-lbl">Categorías</div></div>
      <div class="doc-kpi-card ok"><div class="doc-kpi-val">${conStock}</div><div class="doc-kpi-lbl">Stock OK</div></div>
      <div class="doc-kpi-card alerta"><div class="doc-kpi-val">${stockBajo}</div><div class="doc-kpi-lbl">Stock Bajo</div></div>
      <div class="doc-kpi-card peligro"><div class="doc-kpi-val">${agotados}</div><div class="doc-kpi-lbl">Agotados</div></div>
      <div class="doc-kpi-card"><div class="doc-kpi-val">${totalHerr}</div><div class="doc-kpi-lbl">Herramientas</div></div>
    </div>

    ${resumenCatHtml}

    <h3 class="doc-sub" style="margin-top:16px">DETALLE ORDENADO DE INVENTARIO (${totalRefs} ÍTEMS)</h3>
    ${seccionesHtml || '<p style="font-size:12px;color:#64748b">No hay materiales que coincidan con el filtro seleccionado.</p>'}

    ${seccionMovsHtml}

    ${observacion ? `<p class="doc-nota"><b>Observaciones:</b> ${esc(observacion)}</p>` : ''}

    ${firmasHtml}

    <div class="doc-pie-control">
      <span>FVIECOM S.A.S · Sistema de Control de Inventario de Obra — Aeropuerto JMC Rionegro</span>
      <span>Generado el ${fmtFecha(fechaIso)} · ${esc(codDoc)}</span>
    </div>
  </div>`;
}

function modalImprimirInventario() {
  if (estado.materiales.length === 0) {
    toast('No hay materiales en el inventario para imprimir', 'error');
    return;
  }
  const hayFiltroActivo = !!((($('#buscar-material') || {}).value || '').trim() || (($('#filtro-categoria') || {}).value || '').trim());
  const cats = categoriasExistentes();
  abrirModal('🖨️ Imprimir Inventario (PDF / Papel)', `
    <p style="color:var(--texto-dim);font-size:12.5px;line-height:1.5;margin-bottom:14px">
      Genera un informe oficial ordenado por categoría, clase y nombre, con los logos de <b>FVIECOM S.A.S</b>, resumen ejecutivo, estado de stock y márgenes seguros al final de cada página.
    </p>
    <div class="form-grid">
      <div class="campo full">
        <label>¿Qué deseas incluir en el informe?</label>
        <select id="imp-inv-alcance">
          <option value="todo">📦 Todo el inventario completo (${estado.materiales.length} referencias)</option>
          ${hayFiltroActivo ? `<option value="filtrado">🔎 Solo la vista filtrada actual (${materialesFiltrados().length} referencias)</option>` : ''}
          <option value="categoria">📂 Solo una categoría específica</option>
          <option value="bajo">⚠️ Solo materiales con stock bajo o agotados</option>
          <option value="herramientas">🔧 Solo herramientas</option>
        </select>
      </div>
      <div class="campo full" id="imp-inv-cat-wrap" style="display:none">
        <label>Selecciona la categoría</label>
        <select id="imp-inv-cat">
          ${cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
        </select>
      </div>
      <div class="campo full" style="display:flex;flex-direction:column;gap:8px;margin-top:4px">
        <label class="chk"><input type="checkbox" id="imp-inv-ceros" checked /> Incluir materiales con cantidad en 0 (agotados)</label>
        <label class="chk"><input type="checkbox" id="imp-inv-resumen" checked /> Incluir cuadro resumen por categoría</label>
        <label class="chk"><input type="checkbox" id="imp-inv-firmas" checked /> Incluir espacio de firmas al final (Almacenista / Revisó / V°B°)</label>
      </div>
      <div class="campo full">
        <label>Observaciones del informe (opcional)</label>
        <input id="imp-inv-obs" placeholder="Ej: Corte mensual de almacén — Contrato 1 y 2" />
      </div>
    </div>
    <div class="modal-acciones">
      <button type="button" class="btn-ghost" id="imp-inv-cancelar">Cancelar</button>
      <button type="button" class="btn-primary" id="imp-inv-generar">🖨️ Generar informe imprimible</button>
    </div>`, '540px');

  const selAlcance = $('#imp-inv-alcance');
  const catWrap = $('#imp-inv-cat-wrap');
  selAlcance.addEventListener('change', () => {
    catWrap.style.display = selAlcance.value === 'categoria' ? '' : 'none';
  });
  $('#imp-inv-cancelar').addEventListener('click', cerrarModal);
  $('#imp-inv-generar').addEventListener('click', () => {
    const modo = selAlcance.value;
    const incluirCeros = !!$('#imp-inv-ceros').checked;
    const incluirResumenCat = !!$('#imp-inv-resumen').checked;
    const incluirFirmas = !!$('#imp-inv-firmas').checked;
    const observacion = ($('#imp-inv-obs').value || '').trim();

    let lista = estado.materiales.slice();
    let alcanceTxt = 'Inventario completo de almacén';
    let tituloDoc = 'INFORME GENERAL DE INVENTARIO DE ALMACÉN';
    let sufijo = 'General';

    if (modo === 'filtrado') {
      lista = materialesFiltrados();
      const q = (($('#buscar-material') || {}).value || '').trim();
      const c = (($('#filtro-categoria') || {}).value || '').trim();
      alcanceTxt = `Vista filtrada${c ? ' · Categoría: ' + c : ''}${q ? ' · Búsqueda: "' + q + '"' : ''}`;
      sufijo = c ? c.replace(/\s+/g, '_') : 'Filtrado';
    } else if (modo === 'categoria') {
      const catSel = $('#imp-inv-cat').value;
      lista = lista.filter((m) => (m.categoria || 'Sin clasificar') === catSel);
      alcanceTxt = `Categoría: ${catSel}`;
      tituloDoc = `INVENTARIO DE ALMACÉN — ${catSel.toUpperCase()}`;
      sufijo = catSel.replace(/\s+/g, '_');
    } else if (modo === 'bajo') {
      lista = lista.filter((m) => (Number(m.cantidad) || 0) <= 0 || esBajoStock(m));
      alcanceTxt = 'Materiales con stock bajo o agotados';
      tituloDoc = 'INFORME DE ALERTAS — STOCK BAJO Y AGOTADOS';
      sufijo = 'Stock_Bajo';
    } else if (modo === 'herramientas') {
      lista = lista.filter((m) => !!m.esHerramienta);
      alcanceTxt = 'Herramientas y equipos registrados';
      tituloDoc = 'INFORME DE INVENTARIO DE HERRAMIENTAS';
      sufijo = 'Herramientas';
    }

    if (!incluirCeros && modo !== 'bajo') {
      lista = lista.filter((m) => (Number(m.cantidad) || 0) > 0);
      alcanceTxt += ' (solo con stock disponible)';
    }

    if (lista.length === 0) {
      toast('No hay materiales que coincidan con los criterios elegidos', 'error');
      return;
    }

    const html = docInventario(lista, {
      titulo: tituloDoc,
      alcance: alcanceTxt,
      incluirResumenCat,
      incluirFirmas,
      observacion
    });
    const fechaArch = new Date().toISOString().slice(0, 10);
    cerrarModal({ sinRestaurar: true });
    imprimir(html, `Inventario_FVIECOM_${sufijo}_${fechaArch}`);
  });
}

function initReportes() {
  const g = $('#btn-rep-general'); const d = $('#btn-rep-detallado');
  if (g) g.addEventListener('click', () => generarReporte('general'));
  if (d) d.addEventListener('click', () => generarReporte('detallado'));
}
async function generarReporte(tipo) {
  if (estado.materiales.length === 0) { toast('No hay materiales para exportar', 'error'); return; }
  // Versión web: genera el informe profesional imprimible / PDF directamente desde el navegador
  if (!window.nativo) {
    let movimientos = estado.movimientos || [];
    if (tipo === 'detallado') {
      try { movimientos = await obtenerMovimientos(); } catch (_e) {}
    }
    const fechaArch = new Date().toISOString().slice(0, 10);
    const esDet = tipo === 'detallado';
    const html = docInventario(estado.materiales, {
      titulo: esDet ? 'INFORME DETALLADO DE INVENTARIO Y MOVIMIENTOS' : 'INFORME GENERAL DE INVENTARIO DE ALMACÉN',
      alcance: esDet ? 'Inventario completo + historial reciente de movimientos' : 'Inventario completo de almacén agrupado por categoría',
      incluirResumenCat: true,
      incluirFirmas: true,
      incluirMovimientos: esDet,
      movimientos
    });
    imprimir(html, `Inventario_FVIECOM_${esDet ? 'Detallado' : 'General'}_${fechaArch}`);
    return;
  }
  const box = $('#rep-estado'); box.hidden = false; box.textContent = 'Generando reporte...';
  try {
    let movimientos = estado.movimientos;
    if (tipo === 'detallado') { try { movimientos = await obtenerMovimientos(); } catch (e) {} }
    const res = await window.nativo.exportarPdf({
      tipo,
      materiales: estado.materiales.map((m) => ({ codigo: m.codigo, nombre: m.nombre, categoria: m.categoria, cantidad: m.cantidad, unidad: m.unidad, minimo: m.minimo, ubicacion: m.ubicacion })),
      movimientos: movimientos.map((mv) => ({ tipo: mv.tipo, materialNombre: mv.materialNombre, cantidad: mv.cantidad, unidad: mv.unidad, frente: mv.frente, nota: mv.nota, fecha: mv.fecha })),
      meta: { fecha: new Date().toLocaleString('es-CO'), usuario: nombreUsuario() }
    });
    if (res.canceled) { box.hidden = true; return; }
    if (res.error) { box.textContent = res.error; toast(res.error, 'error'); return; }
    box.innerHTML = `✓ Reporte generado: <b>${esc(res.filePath)}</b>`; toast('Reporte PDF generado', 'ok');
    window.nativo.abrirArchivo(res.filePath);
  } catch (e) { box.textContent = 'Error: ' + e.message; toast('Error al generar el PDF', 'error'); }
}

/* ==================================================================
   ACERCA
   ================================================================== */
async function cargarInfoApp() {
  if (!window.nativo || !$('#acerca-info')) return;
  try { const info = await window.nativo.infoApp(); $('#acerca-info').textContent = `Version ${info.version} · Electron ${info.electron} · Node ${info.node} · ${info.plataforma}`; }
  catch (e) {}
}

/* ==================================================================
   CONTRATOS Y FRENTES - MODAL DE ADMINISTRACION
   ================================================================== */
function modalGestionarContratos() {
  if (!exigirPermisoEdicion()) return;
  const renderContenido = () => {
    const contratos = obtenerContratos();
    let listaHtml = '';
    for (const c in contratos) {
      const frentes = contratos[c] || [];
      const chips = frentes.map((f) => `
        <span class="tipo-badge" style="display:inline-flex;align-items:center;gap:5px;padding:5px 9px;background:rgba(0,200,255,0.12);color:#00c8ff;border-radius:6px;font-size:12px;margin:2px">
          Frente ${esc(f)}
          <button type="button" class="btn-quitar-frente" data-contrato="${esc(c)}" data-frente="${esc(f)}" title="Eliminar frente" style="background:none;border:none;color:#ff5470;cursor:pointer;font-size:13px;padding:0 2px;line-height:1">✕</button>
        </span>
      `).join('');

      listaHtml += `
        <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:12px;margin-bottom:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <span style="font-weight:700;color:#e8edf5;font-size:13.5px">📁 ${esc(c)}</span>
            <span style="font-size:11.5px;color:var(--texto-dim)">${frentes.length} frente(s)</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:4px">
            ${chips || '<span style="color:var(--texto-dim);font-style:italic;font-size:12px">Sin frentes</span>'}
          </div>
        </div>
      `;
    }

    return `
      <p style="color:var(--texto-dim);line-height:1.5;margin-bottom:14px;font-size:12.5px">
        Administra los contratos y frentes de obra. Estarán disponibles automáticamente en órdenes, movimientos y reportes de consumo.
      </p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;background:rgba(0,200,255,0.04);border:1px solid rgba(0,200,255,0.18);border-radius:10px;padding:12px;margin-bottom:16px">
        <div>
          <label style="display:block;font-size:11.5px;color:var(--texto-dim);margin-bottom:4px">Contrato</label>
          <select id="m-contrato-sel" class="select" style="width:100%;font-size:12px;padding:7px 8px"></select>
          <input type="text" id="m-nuevo-contrato-inp" placeholder="Nombre nuevo contrato..." style="width:100%;font-size:12px;margin-top:6px;display:none;padding:7px 8px" />
        </div>
        <div>
          <label style="display:block;font-size:11.5px;color:var(--texto-dim);margin-bottom:4px">Nuevo frente</label>
          <div style="display:flex;gap:6px">
            <input type="text" id="m-nuevo-frente-inp" placeholder="Ej: B, 6, Pista..." style="flex:1;font-size:12px;padding:7px 8px" />
            <button class="btn-primary" id="m-btn-add-frente" style="white-space:nowrap;padding:7px 12px">+ Agregar</button>
          </div>
        </div>
      </div>
      <label style="display:block;font-size:12px;color:var(--texto-dim);margin-bottom:8px;font-weight:700">Contratos y frentes configurados</label>
      <div id="m-lista-contratos" style="max-height:260px;overflow-y:auto">${listaHtml}</div>
      <div class="modal-acciones" style="margin-top:14px">
        <button class="btn-ghost" id="m-cerrar-contratos">Cerrar</button>
      </div>
    `;
  };

  abrirModal('Gestión de Contratos y Frentes', renderContenido(), '580px');

  const setupContratosModal = () => {
    const sel = $('#m-contrato-sel');
    const inpNuevoC = $('#m-nuevo-contrato-inp');
    const inpNuevoF = $('#m-nuevo-frente-inp');
    const btnAdd = $('#m-btn-add-frente');
    const btnCerrar = $('#m-cerrar-contratos');
    const contLista = $('#m-lista-contratos');

    if (!sel || !btnAdd) return;

    const contratos = obtenerContratos();
    let optC = '';
    for (const c in contratos) optC += `<option value="${esc(c)}">${esc(c)}</option>`;
    optC += `<option value="__NUEVO__">+ Crear nuevo contrato...</option>`;
    sel.innerHTML = optC;

    sel.onchange = () => {
      if (sel.value === '__NUEVO__') {
        inpNuevoC.style.display = 'block';
        inpNuevoC.focus();
      } else {
        inpNuevoC.style.display = 'none';
      }
    };

    btnAdd.onclick = () => {
      let c = sel.value;
      if (c === '__NUEVO__') {
        c = (inpNuevoC.value || '').trim();
        if (!c) { toast('Escribe el nombre del nuevo contrato', 'error'); inpNuevoC.focus(); return; }
      }
      const f = (inpNuevoF.value || '').trim();
      if (!f) { toast('Escribe el nombre del nuevo frente', 'error'); inpNuevoF.focus(); return; }
      try {
        agregarFrenteAContrato(c, f);
        toast(`Frente "${f}" agregado a ${c}`, 'ok');
        inpNuevoF.value = '';
        if (inpNuevoC) { inpNuevoC.value = ''; inpNuevoC.style.display = 'none'; }
        $('#modal-body').innerHTML = renderContenido();
        setupContratosModal();
      } catch (err) { toast(err.message, 'error'); }
    };

    if (contLista) {
      contLista.onclick = (e) => {
        const btnQ = e.target.closest('.btn-quitar-frente');
        if (btnQ) {
          const c = btnQ.dataset.contrato;
          const f = btnQ.dataset.frente;
          if (confirm(`¿Deseas quitar el Frente ${f} de ${c}? (Los movimientos históricos se conservarán intactos)`)) {
            eliminarFrenteDeContrato(c, f);
            toast(`Frente "${f}" eliminado de ${c}`, 'ok');
            $('#modal-body').innerHTML = renderContenido();
            setupContratosModal();
          }
        }
      };
    }

    if (btnCerrar) btnCerrar.onclick = cerrarModal;
  };

  setupContratosModal();
}

// Delegacion global para abrir/cerrar/guardar frentes inline
document.addEventListener('click', (e) => {
  const btnToggle = e.target.closest('.btn-toggle-frente');
  if (btnToggle) {
    const fid = btnToggle.dataset.frenteId;
    const box = document.getElementById(`${fid}-creador`);
    if (box) {
      const oculto = box.style.display === 'none' || !box.style.display;
      box.style.display = oculto ? 'block' : 'none';
      if (oculto) poblarSelectorContratosInline(fid);
    }
    return;
  }
  const btnCerrar = e.target.closest('.btn-cerrar-frente-box, .btn-cancelar-frente');
  if (btnCerrar) {
    const fid = btnCerrar.dataset.frenteId;
    const box = document.getElementById(`${fid}-creador`);
    if (box) box.style.display = 'none';
    return;
  }
  const btnGuardar = e.target.closest('.btn-guardar-frente');
  if (btnGuardar) {
    const fid = btnGuardar.dataset.frenteId;
    ejecutarGuardarFrenteInline(fid);
    return;
  }
});

/* ==================================================================
   ARRANQUE
   ================================================================== */
inyectarExtras();
initControlesOrdenes();
activarNavegacion();
prepararFiltroTipoMov();
initImportar();
initReportes();

$('#buscar-material').addEventListener('input', renderInventario);
$('#filtro-categoria').addEventListener('change', renderInventario);
$('#btn-nuevo-material').addEventListener('click', () => modalMaterial(null));
if ($('#btn-imprimir-inventario')) $('#btn-imprimir-inventario').addEventListener('click', modalImprimirInventario);
if ($('#btn-escanear-ia-inv')) $('#btn-escanear-ia-inv').addEventListener('click', () => modalEscanearListaIA({ destinoInicial: 'inventario' }));
if ($('#btn-escanear-ia-imp')) $('#btn-escanear-ia-imp').addEventListener('click', () => modalEscanearListaIA({ destinoInicial: 'inventario' }));
if ($('#btn-escanear-ia-ord')) $('#btn-escanear-ia-ord').addEventListener('click', () => modalEscanearListaIA({ destinoInicial: 'orden', tipoOrden: 'salida' }));
$('#buscar-mov').addEventListener('input', renderMovimientos);
$('#filtro-tipo-mov').addEventListener('change', renderMovimientos);
$('#btn-nuevo-mov').addEventListener('click', () => modalMovimiento(null));
if ($('#btn-nuevo-kit')) $('#btn-nuevo-kit').addEventListener('click', () => modalKit(null));
if ($('#btn-nueva-categoria')) $('#btn-nueva-categoria').addEventListener('click', modalCategorias);
if ($('#btn-nueva-herr')) $('#btn-nueva-herr').addEventListener('click', () => modalMaterial(null, { esHerramienta: true }));

$$('[data-nueva-orden]').forEach((b) => b.addEventListener('click', () => modalOrden(b.dataset.nuevaOrden)));
$('#sel-responsable').addEventListener('change', renderResponsable);
$('#filtro-tipo-resp').addEventListener('change', renderResponsable);
if ($('#buscar-resp')) $('#buscar-resp').addEventListener('input', renderResponsable);
if ($('#vista-resp')) $('#vista-resp').addEventListener('change', renderResponsable);
$('#btn-imprimir-historial').addEventListener('click', imprimirHistorialResponsable);
$('#cons-contrato').addEventListener('change', () => { llenarFrentesConsumo(); renderConsumo(); });
$('#cons-frente').addEventListener('change', renderConsumo);
if ($('#cons-periodo')) $('#cons-periodo').addEventListener('change', () => { aplicarPeriodoConsumo(); renderConsumo(); });
if ($('#cons-desde')) $('#cons-desde').addEventListener('change', renderConsumo);
if ($('#cons-hasta')) $('#cons-hasta').addEventListener('change', renderConsumo);
if ($('#cons-tipo-item')) $('#cons-tipo-item').addEventListener('change', renderConsumo);
if ($('#cons-grafico')) $('#cons-grafico').addEventListener('change', renderConsumo);
$('#btn-imprimir-consumo').addEventListener('click', imprimirConsumo);
if ($('#btn-gestionar-contratos')) $('#btn-gestionar-contratos').addEventListener('click', modalGestionarContratos);
if ($('#buscar-usuario-acc')) $('#buscar-usuario-acc').addEventListener('input', renderUsuarios);
if ($('#btn-copiar-invitacion')) $('#btn-copiar-invitacion').addEventListener('click', copiarInvitacionEmpresa);
llenarConsumo();


/* ==================================================================
   INTELIGENCIA ARTIFICIAL APLICADA:
   1. Emparejamiento difuso inteligente con el inventario
   2. Preprocesamiento y mejora de contraste para fotos de letra a mano
   3. Escáner interactivo de listas manuscritas / fotos / texto
   4. Asistente fluido (Voz + Chat escrito + Fotos + Contexto en vivo)
   ================================================================== */
const CLOUD_FUNCTION_URL = 'https://asistente-5lyachxl4a-uc.a.run.app';

// Sinónimos y normalización de jerga eléctrica para emparejar manuscritos y voz con inventario
function normalizarJergaElectrica(str) {
  let s = normTxt(str || '');
  s = s
    .replace(/\b(\d{1,2})\s+por\s+(\d{1,2})\b/g, '$1x$2')
    .replace(/\b(?:tres|3)\s+cuartos\b/g, '3/4')
    .replace(/\b(?:un|1)\s+cuarto\b/g, '1/4')
    .replace(/\b(?:tres|3)\s+octavos\b/g, '3/8')
    .replace(/\b(?:cinco|5)\s+octavos\b/g, '5/8')
    .replace(/\bde\s+media\b/g, '1/2')
    .replace(/\bmedia\s+pulgada\b/g, '1/2')
    .replace(/\bl[ií]nea\s+(amarill[oa]|roj[oa]|verde|blanc[oa]|azul|negr[oa])\b/g, 'cable $1')
    .replace(/\bamarilla\b/g, 'amarillo')
    .replace(/\broja\b/g, 'rojo')
    .replace(/\bblanca\b/g, 'blanco')
    .replace(/\bnegra\b/g, 'negro')
    .replace(/\bradwell\b|\brawel\b|\brabel\b|\brauel\b/g, 'rawelt')
    .replace(/\b(?:calibre|cal|no\.?|nro\.?|num\.?)\s*(\d+)\b/g, '#$1')
    .replace(/\b(?:cto|ctos|circuito|circuitos)\.?\s*(?:\d+\s*)?(?=(?:rojo|blanco|verde|amarillo|azul|negro|gris|naranja|tierra|#?\d+)\b)/g, 'cable ')
    .replace(/\b(?:cto|ctos)\.?\b/g, 'cable')
    .replace(/\bcable\s+(\d+)\b/g, 'cable #$1')
    .replace(/\b5800\b/g, '2x4')
    .replace(/\b2400\b/g, '4x4')
    .replace(/\btuberia\b/g, 'tubo')
    .replace(/\bcoraza\b/g, 'flexible')
    .replace(/\bminibreaker\b|\btacos?\b|\bdisyuntor\b/g, 'breaker')
    .replace(/\bprensa\s*estopa\b/g, 'prensacable')
    .replace(/\bregleta\b/g, 'bornera')
    .replace(/\bgrapas?\b/g, 'abrazadera')
    .replace(/\bsonda\b|\bpasacables\b/g, 'pesca')
    .replace(/\bdobladora\b/g, 'curvador')
    .replace(/\bunds?\b|\bunid(?:ades|ad)?\b|\bmts?\b|\bmetros?\b|\brollos?\b/g, ' ')
    .replace(/[",.;:()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

// Busca el mejor material del inventario para un renglón leído por IA o voz
function buscarMaterialInteligente(nombreBuscado, nombreInvSugerido = '') {
  if (!estado.materiales || estado.materiales.length === 0) {
    return { material: null, score: 0, confianza: 'baja' };
  }
  const candidatosTexto = [nombreInvSugerido, nombreBuscado].map((x) => (x || '').trim()).filter(Boolean);
  if (candidatosTexto.length === 0) return { material: null, score: 0, confianza: 'baja' };

  // 1. Coincidencia exacta por nombre normalizado o código
  for (const cand of candidatosTexto) {
    const cn = normTxt(cand);
    const exacto = estado.materiales.find((m) => normTxt(m.nombre) === cn || (m.codigo && normTxt(m.codigo) === cn));
    if (exacto) return { material: exacto, score: 1, confianza: 'alta' };
  }

  // 2. Puntaje difuso por tokens, calibres, medidas y colores
  const stopWords = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'para', 'con', 'en', 'por', 'tipo', 'awg', 'thhn']);
  const colores = ['rojo', 'blanco', 'verde', 'amarillo', 'azul', 'negro', 'gris', 'naranja', 'tierra'];
  const qNorm = normalizarJergaElectrica(candidatosTexto.join(' '));
  const qRaw = normTxt(candidatosTexto[0]);
  const tokensQ = Array.from(new Set(qNorm.split(' ').filter((w) => w.length >= 2 && !stopWords.has(w))));

  // Extraer especificaciones críticas (calibres #12, fracciones 3/4, medidas 2x4, colores)
  const specsCriticas = tokensQ.filter((w) =>
    /^#?\d+$/.test(w) || /^\d+\/\d+$/.test(w) || /^\d+x\d+$/.test(w) || colores.includes(w)
  );

  let mejorMat = null;
  let mejorScore = 0;

  for (const m of estado.materiales) {
    const mNorm = normalizarJergaElectrica((m.nombre || '') + ' ' + (m.codigo || '') + ' ' + (m.serial || ''));
    const mRaw = normTxt(m.nombre || '');
    const tokensM = new Set(mNorm.split(' ').filter((w) => w.length >= 2 && !stopWords.has(w)));

    let score = 0;
    if (mRaw.includes(qRaw) || qRaw.includes(mRaw)) {
      score += 0.45;
    }

    let coincidencias = 0;
    for (const tk of tokensQ) {
      if (tokensM.has(tk)) {
        coincidencias += 1;
      } else {
        // Coincidencia parcial de raíz (ej. "curvadora" vs "curvador", "cajas" vs "caja")
        const raiz = tk.replace(/(?:es|s|a|o)$/, '');
        if (raiz.length >= 3 && Array.from(tokensM).some((tm) => tm.startsWith(raiz) || raiz.startsWith(tm.replace(/(?:es|s|a|o)$/, '')))) {
          coincidencias += 0.8;
        }
      }
    }

    if (tokensQ.length > 0) {
      score += (coincidencias / tokensQ.length) * 0.65;
    }

    // Penalizar si una especificación crítica (color, calibre, fracción) está en la búsqueda pero NO en el material
    let penalizacionSpec = 0;
    for (const sp of specsCriticas) {
      const spSinHash = sp.replace(/^#/, '');
      const tieneSpec = tokensM.has(sp) || tokensM.has('#' + spSinHash) || tokensM.has(spSinHash) || mNorm.includes(sp);
      if (!tieneSpec) penalizacionSpec += 0.28;
      else score += 0.12;
    }
    score -= penalizacionSpec;

    if (score > mejorScore) {
      mejorScore = score;
      mejorMat = m;
    }
  }

  if (!mejorMat || mejorScore < 0.32) {
    return { material: null, score: mejorScore, confianza: 'baja' };
  }
  const confianza = mejorScore >= 0.72 ? 'alta' : mejorScore >= 0.48 ? 'media' : 'baja';
  return { material: mejorMat, score: mejorScore, confianza };
}

// Preprocesa una imagen (File, Blob o DataURL): redimensiona a máx 1800px, aplica rotación
// y opcionalmente mejora nitidez/contraste para que Gemini lea letra escrita a mano con máxima precisión.
function optimizarImagenParaIA(fuente, realzarManuscrito = true, rotacionGrados = 0) {
  return new Promise((resolve, reject) => {
    const cargarDataUrl = (f) => new Promise((res, rej) => {
      if (typeof f === 'string' && f.startsWith('data:')) { res(f); return; }
      if (f instanceof Blob) {
        const reader = new FileReader();
        reader.onload = () => res(reader.result);
        reader.onerror = () => rej(new Error('No se pudo leer el archivo de imagen'));
        reader.readAsDataURL(f);
        return;
      }
      rej(new Error('Formato de imagen no soportado'));
    });

    cargarDataUrl(fuente).then((dataUrlOrig) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1800;
          let w = img.naturalWidth || img.width || 1000;
          let h = img.naturalHeight || img.height || 1000;
          if (w > maxDim || h > maxDim) {
            if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
            else { w = Math.round((w * maxDim) / h); h = maxDim; }
          }
          const rot = ((rotacionGrados % 360) + 360) % 360;
          const intercambiar = rot === 90 || rot === 270;
          const canvas = document.createElement('canvas');
          canvas.width = intercambiar ? h : w;
          canvas.height = intercambiar ? w : h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          ctx.save();
          if (realzarManuscrito) {
            ctx.filter = 'contrast(1.28) brightness(1.04) saturate(0.85)';
          }
          ctx.translate(canvas.width / 2, canvas.height / 2);
          if (rot) ctx.rotate((rot * Math.PI) / 180);
          ctx.drawImage(img, -w / 2, -h / 2, w, h);
          ctx.restore();

          const jpegUrl = canvas.toDataURL('image/jpeg', 0.86);
          const base64 = jpegUrl.replace(/^data:[^;]+;base64,/, '');
          resolve({
            base64,
            mimeType: 'image/jpeg',
            dataUrl: jpegUrl,
            dataUrlOriginal: dataUrlOrig,
            width: canvas.width,
            height: canvas.height
          });
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('No se pudo decodificar la imagen'));
      img.src = dataUrlOrig;
    }).catch(reject);
  });
}

// Desglosa automáticamente cualquier renglón que mencione "cto" o "circuito" en sus 3 cables:
// el color de fase que define el circuito (Amarillo, Azul, Rojo o Negro; Rojo por defecto) + Blanco (Neutro) + Verde (Tierra).
function desglosarCircuitosIA(items) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const resultado = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || typeof it !== 'object') continue;
    if (it._desglosadoCto) {
      resultado.push(it);
      continue;
    }
    const rawNombre = String(it.nombre || '').trim();
    const rawOrig = String(it.textoOriginal || '').trim();
    const combinado = `${rawNombre} ${rawOrig}`.trim();
    const norm = normTxt(combinado);

    const esCircuito = /\b(cto|ctos|circuito|circuitos)\b/i.test(norm);
    if (!esCircuito) {
      resultado.push(it);
      continue;
    }

    // Extraer calibre (#12, #10, #14, #8...) ignorando el N° de circuito tras "cto" (ej. "cto 3", "cto 23")
    const sinNumCto = norm.replace(/\b(?:cto|ctos|circuito|circuitos)\s+\d+\b/g, ' ');
    let calibre = '';
    const mCalExplicit = combinado.match(/#\s*(\d{1,2})\b/i)
      || combinado.match(/\b(\d{1,2})\s*awg\b/i)
      || combinado.match(/\bcal(?:ibre)?\s*#?\s*(\d{1,2})\b/i);
    if (mCalExplicit) {
      calibre = mCalExplicit[1];
    } else {
      const mCalSimple = sinNumCto.match(/\b(6|8|10|12|14|16)\b/);
      calibre = mCalSimple ? mCalSimple[1] : (/\b220\s*v?\b/.test(norm) ? '10' : '12');
    }

    const cantNum = Number(it.cantidad) > 0 ? Number(it.cantidad) : 1;
    const sig1 = items[i + 1];
    const sig2 = items[i + 2];
    const sig1Norm = sig1 ? normTxt(`${sig1.nombre || ''} ${sig1.textoOriginal || ''}`) : '';
    const sig2Norm = sig2 ? normTxt(`${sig2.nombre || ''} ${sig2.textoOriginal || ''}`) : '';
    const yaDesglosado = sig1 && sig2
      && Number(sig1.cantidad) === cantNum
      && Number(sig2.cantidad) === cantNum
      && !/\b(cto|ctos|circuito|circuitos)\b/.test(sig1Norm)
      && !/\b(cto|ctos|circuito|circuitos)\b/.test(sig2Norm)
      && (/\bblanco\b/.test(sig1Norm) || /\bverde\b/.test(sig1Norm))
      && (/\bblanco\b/.test(sig2Norm) || /\bverde\b/.test(sig2Norm));

    if (yaDesglosado) {
      const nombreLimpio = rawNombre.replace(/\b(cto|ctos|circuito|circuitos)(?:\s+\d+)?\b/gi, 'Cable').replace(/\s+/g, ' ').trim();
      resultado.push({ ...it, nombre: nombreLimpio, _desglosadoCto: true });
      continue;
    }

    // Color(es) de fase que definen el circuito
    const coloresFase = [];
    if (/\bamarill[oa]s?\b/.test(norm)) coloresFase.push('Amarillo');
    if (/\bazul(?:es)?\b/.test(norm)) coloresFase.push('Azul');
    if (/\broj[oa]s?\b/.test(norm)) coloresFase.push('Rojo');
    if (/\bnegr[oa]s?\b/.test(norm)) coloresFase.push('Negro');

    if (coloresFase.length === 0) {
      if (/\b220\s*v?\b/.test(norm)) {
        coloresFase.push('Amarillo', 'Rojo');
      } else {
        coloresFase.push('Rojo');
      }
    }

    const sinNeutro = /\bsin\s+neutro\b/.test(norm);
    const coloresCircuito = [...coloresFase];
    if (!sinNeutro && !coloresCircuito.includes('Blanco')) coloresCircuito.push('Blanco');
    if (!coloresCircuito.includes('Verde')) coloresCircuito.push('Verde');

    const etiquetaBase = rawOrig || rawNombre;
    coloresCircuito.forEach((color) => {
      const rol = color === 'Blanco' ? 'Neutro' : (color === 'Verde' ? 'Tierra' : 'Fase');
      resultado.push({
        ...it,
        codigo: '',
        nombre: `Cable #${calibre} AWG ${color}`,
        textoOriginal: `${etiquetaBase} → ${rol} ${color}`,
        cantidad: cantNum,
        unidad: 'metro',
        _desglosadoCto: true
      });
    });
  }
  return resultado;
}

// Envía una foto de lista (manuscrita, factura electrónica de proveedor o remisión) o texto a Gemini
// usando modo lista y un esquema JSON directo para garantizar lectura 100% confiable.
async function analizarListaConIA({ base64, mimeType, textoLista, instruccionExtra, tipoOrden = 'salida' }) {
  const promptCompacto = [
    'MODO RAPIDO SIN PENSAR: Extrae directo en una sola linea JSON todos los renglones de materiales/herramientas de esta imagen o texto.',
    'Reglas:',
    '- Factura/remision de proveedor: "tipo":"entrada", empresa en "proveedor", N° factura en "nota", y cada fila con "codigo", "nombre" (max 55 caract), "cantidad" y "unidad" (UND->"unidad", MT->"metro", RLL->"rollo"). Ignora precios/IVA/QR.',
    '- Lista escrita a mano: lee cada renglon. Si dice "cto" o "circuito" junto a un color/calibre (ej. "70 mts cto amarillo #12 x (2)", "70 mts cto 3 Rojo #12", "60 mts cto 23 Rojo #12", "65 mts cto Azul #12"), escribe en "nombre" la palabra "Cto" seguida del calibre y el color escrito (ej. "Cto #12 AWG Amarillo", "Cto #12 AWG Rojo", "Cto #12 AWG Azul"; el numero tras "cto" como 3 o 23 es el N° de circuito, no la cantidad). Si al final dice "x (2)" o "x2", multiplica la cantidad por 2. Si no tiene numero (ej. "cinta aislante negra"), cantidad es 1. Nombres de personas arriba van TODOS en "responsables". "Intervencion 5" -> "frente":"5" y lugar en "nota".',
    '- Devuelve SOLO este JSON compacto:',
    '{"accion":"abrir_orden","tipo":"' + (tipoOrden || 'salida') + '","proveedor":"","frente":"","responsables":[],"nota":"","items":[{"codigo":"","nombre":"","cantidad":1,"unidad":"unidad"}]}',
    instruccionExtra ? ('Nota: ' + instruccionExtra) : '',
    textoLista ? ('Lista:\n' + textoLista) : ''
  ].filter(Boolean).join('\n');

  const promptReintento = 'SIN EXPLICACIONES: Transcribe directo todos los items de esta imagen a JSON compacto (nombres max 45 caract; si dice "cto"+color escribe "Cto #<calibre> AWG <Color>"; "x (2)" multiplica x2; sin numero = 1): {"accion":"abrir_orden","tipo":"' + (tipoOrden || 'salida') + '","proveedor":"","frente":"","responsables":[],"nota":"","items":[{"codigo":"","nombre":"","cantidad":1,"unidad":"unidad"}]}';

  const llamarEndpoint = async (promptTxt) => {
    const payload = {
      modo: 'lista',
      texto: promptTxt,
      inventario: [],
      contratos: obtenerContratos(),
      vistaActual: 'ordenes',
      historial: []
    };
    if (base64) {
      payload.imagen = base64;
      payload.mimeType = mimeType || 'image/jpeg';
    }
    const resp = await fetch(CLOUD_FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      throw new Error('Error del servidor IA (' + resp.status + ')');
    }
    const json = await resp.json();
    if (json.error) {
      throw new Error(json.error);
    }
    return json;
  };

  let json = await llamarEndpoint(promptCompacto);
  for (let intento = 1; intento <= 2 && (!Array.isArray(json.items) || json.items.length === 0) && base64; intento++) {
    json = await llamarEndpoint(promptReintento);
  }
  if (json && Array.isArray(json.items)) {
    json.items = desglosarCircuitosIA(json.items);
  }
  return json;
}

// Normaliza la unidad leída de facturas o manuscritos a las unidades estándar del sistema
function normalizarUnidadIA(u) {
  const s = normTxt(u || '');
  if (!s) return 'unidad';
  if (['und', 'un', 'u', 'unid', 'unidad', 'unidades', 'pza', 'pieza'].includes(s)) return 'unidad';
  if (['mt', 'mts', 'm', 'metro', 'metros', 'ml'].includes(s)) return 'metro';
  if (['rll', 'rollo', 'rollos'].includes(s)) return 'rollo';
  if (['cj', 'caja', 'cajas'].includes(s)) return 'caja';
  if (['paq', 'pq', 'paquete', 'paquetes'].includes(s)) return 'paquete';
  if (['kg', 'kilo', 'kilos', 'kilogramo'].includes(s)) return 'kg';
  if (['lt', 'litro', 'litros', 'gal', 'galon'].includes(s)) return 'litro';
  if (['par', 'pares'].includes(s)) return 'par';
  if (['jgo', 'juego', 'juegos', 'kit'].includes(s)) return 'juego';
  return 'unidad';
}

// Determina si la voz o lista manuscrita pidió "metros" o "rollos" para un cable con conversión rollo ↔ metro
function resolverUnidadSolicitadaIA(it, mat) {
  const textoRef = `${(it && it.textoOriginal) || ''} ${(it && it.nombre) || ''}`;
  const pideRollosExplicito = /\brollos?\b|\brll\b/i.test(textoRef);
  const pideMetrosExplicito = /\b(?:metros?|mts?|ml)\b/i.test(textoRef) || /\b\d+\s*m\b/i.test(textoRef) || !!(it && it._desglosadoCto);
  const uRaw = (it && it.unidad) ? normalizarUnidadIA(it.unidad) : '';

  if (mat && soportaConversionRolloMetro(mat)) {
    if (pideRollosExplicito && !pideMetrosExplicito) return 'rollo';
    if (pideMetrosExplicito && !pideRollosExplicito) return 'metro';
    if (uRaw === 'metro' || uRaw === 'rollo') return uRaw;
    return mat.unidad || 'rollo';
  }
  if (mat) return mat.unidad || 'unidad';
  if (pideRollosExplicito) return 'rollo';
  if (pideMetrosExplicito) return 'metro';
  return uRaw || 'unidad';
}

// Sugiere Tipo (categoría) y Clase inicial a partir del nombre o materiales similares del inventario
function inferirCategoriaYClaseIA(nombre, esHerr) {
  const n = normTxt(nombre || '');
  if (esHerr) return { categoria: 'Herramientas', clase: '' };
  const primeraPalabra = n.split(/\s+/).find((w) => w.length >= 4);
  if (primeraPalabra) {
    const similar = estado.materiales.find((m) => {
      const mn = normTxt(m.nombre || '');
      return mn.startsWith(primeraPalabra) || mn.split(/\s+/).includes(primeraPalabra);
    });
    if (similar && similar.categoria) {
      return { categoria: similar.categoria, clase: similar.clase || '' };
    }
  }
  if (/bandeja|escalera.*galv|tubo|tuber|conduit|emt|imc|pvc|curva|tee\b|union|canaleta|coraza|perfil|riel|platina|soporte/.test(n)) {
    return { categoria: 'Canalizacion y Tuberia', clase: /bandeja|curva.*bandeja|tee.*bandeja/.test(n) ? 'Bandejas portacables' : '' };
  }
  if (/cable|alambre|thhn|conductor|encauchetado|duplex/.test(n)) {
    return { categoria: 'Cables y Conductores', clase: '' };
  }
  if (/caja|tapa|prensaestopa|abrazadera|tornillo|tuerca|arandela|chazo|perno|varilla roscada|amarre|cinta/.test(n)) {
    return { categoria: 'Cajas y Accesorios', clase: /tornillo|tuerca|arandela|chazo|perno/.test(n) ? 'Tornilleria y Fijacion' : '' };
  }
  if (/breaker|tablero|fusible|contactor|dps|guardamotor|relevador/.test(n)) {
    return { categoria: 'Tableros y Proteccion', clase: '' };
  }
  if (/toma|interruptor|clavija|switche|plafon|roseta/.test(n)) {
    return { categoria: 'Tomas e Interruptores', clase: '' };
  }
  if (/lampara|reflector|luminaria|bombillo|led|panel/.test(n)) {
    return { categoria: 'Iluminacion', clase: '' };
  }
  if (/soldadura|molde|aterrizaje|barraje|cooperweld/.test(n)) {
    return { categoria: 'Puesta a Tierra', clase: '' };
  }
  if (/utp|rj45|fibra|patch|jack|faceplate|rack/.test(n)) {
    return { categoria: 'Comunicaciones', clase: '' };
  }
  if (/guante|casco|gafa|arnes|eslinga|bota|chaleco|epp/.test(n)) {
    return { categoria: 'EPP y Seguridad', clase: '' };
  }
  if (/taladro|pulidora|alicate|destornillador|llave|curvadora|ponchadora|multimetro|pinza|diferencial/.test(n)) {
    return { categoria: 'Herramientas', clase: '' };
  }
  return { categoria: 'Sin clasificar', clase: '' };
}

// Opciones para el selector de vínculo en el escáner IA (permite elegir "Crear como material nuevo")
function opcionesMaterialEscanerIA(sel, filtro) {
  return `<option value="" ${!sel ? 'selected' : ''}>🆕 Crear como material nuevo en catálogo</option>` +
    opcionesMaterialAgrupadas(sel, filtro, true);
}

// Modal interactivo para escanear listas escritas a mano, facturas de proveedores o texto
function modalEscanearListaIA(opciones = {}) {
  if (!exigirPermisoEdicion()) return;
  iniciarVentanaTrabajo('📷');
  const enOrdenActiva = !!opciones.enOrdenActiva;
  const alConfirmarEnOrden = opciones.alConfirmarEnOrden || null;
  const estadoPrecargado = opciones.estadoPrecargado || (opciones.usarUltimoEscaneo ? estado.ultimoEscaneoIA : null) || null;
  let tipoSeleccionado = (estadoPrecargado && estadoPrecargado.tipoSeleccionado) || opciones.tipoOrden || 'salida';
  let tipoElegidoManualmente = !!(estadoPrecargado && estadoPrecargado.tipoSeleccionado);
  let fuenteImagenActual = (estadoPrecargado && estadoPrecargado.fuenteImagenActual) || opciones.archivoInicial || opciones.dataUrlInicial || null;
  let realzarContraste = !!(estadoPrecargado && estadoPrecargado.realzarContraste);
  let rotacionActual = (estadoPrecargado && Number(estadoPrecargado.rotacionActual)) || 0;
  let imagenProcesada = (estadoPrecargado && estadoPrecargado.imagenProcesada) || null;
  let analizando = false;

  // Renglones detectados: [{ _id, codigo, textoOriginal, nombreDetectado, categoria, clase, materialId, cantidad, unidad, reqDevolucion, confianza, _filtro, _editado }]
  let renglonesIA = (estadoPrecargado && Array.isArray(estadoPrecargado.renglonesIA))
    ? estadoPrecargado.renglonesIA.map((r) => ({ ...r }))
    : [];
  let metaIA = (estadoPrecargado && estadoPrecargado.metaIA)
    ? { ...estadoPrecargado.metaIA }
    : {
      frente: '',
      responsable: '',
      proveedor: '',
      nota: '',
      mensajeIA: ''
    };

  const poblarDesdeRespuestaIA = (json) => {
    if (!json) return;
    if (!tipoElegidoManualmente) {
      if (json.tipo && TIPOS[json.tipo] && !enOrdenActiva) tipoSeleccionado = json.tipo;
      if (json.proveedor && !enOrdenActiva && !json.tipo) tipoSeleccionado = 'entrada';
    }
    if (json.frente) {
      metaIA.frente = String(json.frente).replace(/^(?:frente|intervenci[oó]n)\s+/i, '').trim().toUpperCase();
    }
    if (json.proveedor) metaIA.proveedor = json.proveedor;
    if (json.nota) metaIA.nota = json.nota;
    if (Array.isArray(json.responsables) && json.responsables.length > 0) {
      metaIA.responsable = json.responsables.map((r) => String(r || '').trim()).filter(Boolean).join(', ');
    }
    metaIA.mensajeIA = json.mensaje || '';

    const rawItems = desglosarCircuitosIA(Array.isArray(json.items) ? json.items : []);
    renglonesIA = rawItems.map((it, idx) => {
      const codigoItem = String(it.codigo || '').trim();
      const nombreItem = String(it.nombre || it.textoOriginal || it.nombreInventario || '').trim();
      let matPorCodigo = null;
      if (codigoItem) {
        matPorCodigo = estado.materiales.find((m) => m.codigo && normTxt(m.codigo) === normTxt(codigoItem));
      }
      const match = matPorCodigo
        ? { material: matPorCodigo, score: 1, confianza: 'alta' }
        : buscarMaterialInteligente(nombreItem, it.nombreInventario || (it._desglosadoCto ? '' : it.textoOriginal) || codigoItem);
      const mat = match.material;
      const conf = it.confianza || match.confianza || (mat ? 'alta' : 'media');
      const esHerr = !!(it.esHerramienta || (mat && mat.esHerramienta));
      const unidadNorm = resolverUnidadSolicitadaIA(it, mat);
      const sugerencia = inferirCategoriaYClaseIA(nombreItem, esHerr);
      return {
        _id: Date.now() + idx + Math.random(),
        codigo: codigoItem || (mat ? (mat.codigo || '') : ''),
        textoOriginal: it.textoOriginal || (codigoItem ? `[${codigoItem}] ${nombreItem}` : nombreItem),
        nombreDetectado: mat ? mat.nombre : (nombreItem || 'Material detectado'),
        categoria: mat ? (mat.categoria || 'Sin clasificar') : (it.categoria || sugerencia.categoria || 'Sin clasificar'),
        clase: mat ? (mat.clase || '') : (it.clase || sugerencia.clase || ''),
        materialId: mat ? mat.id : '',
        cantidad: Number(it.cantidad) > 0 ? Number(it.cantidad) : 1,
        unidad: unidadNorm,
        esHerramienta: esHerr,
        reqDevolucion: !!(it.reqDevolucion || esHerr),
        confianza: mat ? conf : 'nueva',
        _filtro: '',
        _editado: false
      };
    });
  };

  if (opciones.respuestaInicial && !estadoPrecargado) {
    poblarDesdeRespuestaIA(opciones.respuestaInicial);
  }

  const estiloBtnTipoIA = (tKey) => {
    const activo = tipoSeleccionado === tKey;
    if (tKey === 'entrada') {
      return activo
        ? 'background:linear-gradient(135deg,#10b981,#059669);color:#fff;border:1px solid #34d399;font-weight:700;box-shadow:0 0 12px rgba(16,185,129,0.35)'
        : 'background:rgba(15,23,42,0.7);color:#94a3b8;border:1px solid rgba(255,255,255,0.14);font-weight:600';
    }
    if (tKey === 'devolucion') {
      return activo
        ? 'background:linear-gradient(135deg,#f59e0b,#d97706);color:#fff;border:1px solid #fbbf24;font-weight:700;box-shadow:0 0 12px rgba(245,158,11,0.35)'
        : 'background:rgba(15,23,42,0.7);color:#94a3b8;border:1px solid rgba(255,255,255,0.14);font-weight:600';
    }
    return activo
      ? 'background:linear-gradient(135deg,#0284c7,#2563eb);color:#fff;border:1px solid #38bdf8;font-weight:700;box-shadow:0 0 12px rgba(56,189,248,0.35)'
      : 'background:rgba(15,23,42,0.7);color:#94a3b8;border:1px solid rgba(255,255,255,0.14);font-weight:600';
  };

  const htmlModal = `
    <div id="ia-scan-root" style="display:flex;flex-direction:column;gap:14px">
      <div style="background:linear-gradient(135deg,rgba(0,200,255,0.09),rgba(99,102,241,0.09));border:1px solid rgba(0,200,255,0.25);border-radius:10px;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div style="font-size:12.5px;color:#dbeafe;line-height:1.45">
          ✨ <b>Escáner IA de Facturas de Proveedor, Remisiones y Listas Escritas a Mano:</b> Antes de agregar los materiales puedes elegir si es <b>Orden de Entrada</b> o <b>Orden de Salida</b> y editar libremente su <b>Código</b>, <b>Nombre</b>, <b>Tipo (categoría)</b>, <b>Clase</b> y <b>Unidad</b>.
        </div>
      </div>

      <datalist id="ia-dl-categorias">${categoriasExistentes().map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
      <datalist id="ia-dl-clases-global">${clasesExistentes().map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>

      <div class="ia-scan-grid">
        <!-- Columna izquierda: Imagen / Entrada -->
        <div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px;min-width:0">
          <div id="ia-dropzone" class="ia-dropzone">
            <div id="ia-preview-vacio">
              <div style="font-size:28px;margin-bottom:4px">📷 🧾 ✍️</div>
              <div style="font-weight:700;color:#e2e8f0;font-size:13px">Haz clic para subir foto/factura, arrástrala aquí o presiona <kbd style="background:rgba(0,200,255,0.2);padding:2px 6px;border-radius:4px;color:#7dd3fc">Ctrl + V</kbd></div>
              <div style="font-size:11.5px;color:var(--texto-dim);margin-top:4px">Reconoce facturas electrónicas (Francisco Murillo, etc.), remisiones y listas a mano</div>
            </div>
            <div id="ia-preview-img-wrap" hidden style="display:none;flex-direction:column;align-items:center;gap:8px">
              <img id="ia-preview-img" alt="Lista escaneada" style="max-width:100%;max-height:280px;border-radius:8px;border:1px solid rgba(0,200,255,0.3);object-fit:contain;background:#0b1325" />
            </div>
            <input type="file" id="ia-file-input" accept="image/*" style="display:none" />
          </div>

          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;justify-content:space-between">
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="btn-ghost" id="ia-btn-subir" style="font-size:11.5px;padding:5px 10px">📂 Elegir / Tomar foto</button>
              <button type="button" class="btn-ghost" id="ia-btn-rotar" style="font-size:11.5px;padding:5px 10px" title="Girar foto 90° si salió volteada">↻ Girar 90°</button>
            </div>
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:#93c5fd;cursor:pointer" title="Actívalo cuando sea letra a lápiz o lapicero tenue sobre cuaderno">
              <input type="checkbox" id="ia-chk-contraste" ${realzarContraste ? 'checked' : ''} />
              <span>✨ Realzar trazo de lápiz</span>
            </label>
          </div>

          <details style="background:rgba(0,0,0,0.2);border:1px solid rgba(255,255,255,0.07);border-radius:8px;padding:7px 10px">
            <summary style="cursor:pointer;font-size:12px;color:#7dd3fc;font-weight:600">📋 ¿Tienes una lista en texto de WhatsApp? Pégala aquí</summary>
            <textarea id="ia-texto-lista" rows="3" placeholder="Ej:\n50m cable 12 rojo\n10 cajas 2x4\n1 curvadora 3/4 para Pedro frente 3B" style="width:100%;margin-top:7px;font-size:12px;background:rgba(15,23,42,0.8);color:#fff;border:1px solid rgba(255,255,255,0.14);border-radius:6px;padding:7px">${esc((estadoPrecargado && estadoPrecargado.textoLista) || '')}</textarea>
          </details>

          <div style="display:flex;gap:6px;align-items:center">
            <input type="text" id="ia-instruccion-extra" value="${esc((estadoPrecargado && estadoPrecargado.instruccionExtra) || '')}" placeholder="Pista opcional (ej: 'ignora lo tachado', 'todo es calibre 12')..." style="flex:1;font-size:12px;padding:7px 9px" />
            <button type="button" class="btn-primary" id="ia-btn-analizar" style="white-space:nowrap;padding:7px 14px;font-size:12.5px">🧠 Leer con IA</button>
          </div>

          <div id="ia-estado-lectura" style="font-size:12px;color:#7dd3fc;min-height:20px"></div>

          <!-- Datos de cabecera detectados -->
          <div style="border-top:1px solid rgba(255,255,255,0.08);padding-top:10px;display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <div class="campo" style="margin:0">
              <label style="font-size:11px;font-weight:700;color:#7dd3fc">Tipo de orden</label>
              <select id="ia-meta-tipo" class="select" style="width:100%;font-size:12px;padding:6px;font-weight:700;border-color:rgba(0,200,255,0.45)">
                <option value="salida" ${tipoSeleccionado === 'salida' ? 'selected' : ''}>📤 Salida de almacén</option>
                <option value="entrada" ${tipoSeleccionado === 'entrada' ? 'selected' : ''}>📥 Entrada / Factura Proveedor</option>
                <option value="devolucion" ${tipoSeleccionado === 'devolucion' ? 'selected' : ''}>🔄 Devolución</option>
              </select>
            </div>
            <div class="campo" style="margin:0">
              <label style="font-size:11px">Proveedor (si es factura/entrada)</label>
              <input type="text" id="ia-meta-prov" value="${esc(metaIA.proveedor)}" placeholder="Ej: FRANCISCO MURILLO S.A.S." style="font-size:12px;padding:6px 8px" />
            </div>
            <div class="campo" style="margin:0">
              <label style="font-size:11px">Frente detectado</label>
              ${frenteSelectHtml('ia-meta-frente', metaIA.frente, false)}
            </div>
            <div class="campo" style="margin:0">
              <label style="font-size:11px">Responsable detectado</label>
              <input type="text" id="ia-meta-resp" list="lista-resp-ia" value="${esc(metaIA.responsable)}" placeholder="Nombre responsable..." style="font-size:12px;padding:6px 8px" />
              <datalist id="lista-resp-ia">${responsablesExistentes().map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
            </div>
            <div class="campo" style="margin:0;grid-column:1 / -1">
              <label style="font-size:11px">Nota / N° Factura</label>
              <input type="text" id="ia-meta-nota" value="${esc(metaIA.nota)}" placeholder="Ej: Factura FA-245240..." style="font-size:12px;padding:6px 8px" />
            </div>
          </div>
        </div>

        <!-- Columna derecha: Renglones reconocidos -->
        <div style="background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px;min-width:0">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <div>
              <span style="font-weight:700;font-size:13.5px;color:#e2e8f0">📋 Renglones reconocidos (<span id="ia-count-items">0</span>)</span>
              <span id="ia-resumen-match" style="font-size:11.5px;color:var(--texto-dim);margin-left:8px"></span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="btn-ghost" id="ia-btn-sumar-iguales" hidden style="font-size:11.5px;padding:4px 10px;border-color:rgba(56,189,248,0.5);color:#7dd3fc" title="Suma en un solo renglón los cables o materiales del mismo calibre y color">🧮 Sumar repetidos</button>
              <button type="button" class="btn-ghost" id="ia-btn-crear-todos" hidden style="font-size:11.5px;padding:4px 10px;border-color:rgba(16,185,129,0.5);color:#6ee7b7">⚡ Crear nuevos en inventario</button>
              <button type="button" class="btn-ghost" id="ia-btn-add-fila" style="font-size:11.5px;padding:4px 10px">＋ Agregar renglón</button>
            </div>
          </div>

          <!-- Barra rápida opcional para aplicar Tipo y Clase a todos los materiales nuevos de una vez -->
          <div id="ia-lote-clasificar" hidden style="background:rgba(0,200,255,0.06);border:1px solid rgba(0,200,255,0.2);border-radius:8px;padding:7px 10px;display:none;align-items:center;gap:6px;flex-wrap:wrap">
            <span style="font-size:11px;color:#7dd3fc;font-weight:600">🏷️ Aplicar a todos los nuevos:</span>
            <input type="text" id="ia-lote-cat" list="ia-dl-categorias" placeholder="Tipo (categoría)..." style="flex:1;min-width:130px;font-size:11.5px;padding:4px 7px" />
            <input type="text" id="ia-lote-clase" list="ia-dl-clases-global" placeholder="Clase (subgrupo)..." style="flex:1;min-width:120px;font-size:11.5px;padding:4px 7px" />
            <button type="button" class="btn-ghost" id="ia-btn-aplicar-lote" style="font-size:11px;padding:4px 9px;border-color:rgba(0,200,255,0.4);color:#7dd3fc">Aplicar</button>
          </div>

          <div id="ia-lista-renglones" style="max-height:460px;overflow-y:auto;display:flex;flex-direction:column;gap:9px;padding-right:2px"></div>
        </div>
      </div>

      <!-- Barra destacada para elegir si la orden leída con IA es de Entrada, Salida o Devolución antes de pasar al formulario -->
      <div style="background:rgba(0,200,255,0.07);border:1px solid rgba(0,200,255,0.28);border-radius:10px;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-size:12.5px;font-weight:700;color:#e2e8f0">📌 ¿Qué tipo de orden es esta lista?</span>
          <span style="font-size:11.5px;color:#93c5fd">(Elígelo antes de revisar o crear la orden)</span>
        </div>
        <div id="ia-tipo-orden-bar" style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-tipo-ia" data-ia-tipo="entrada" style="padding:7px 14px;border-radius:8px;font-size:12.5px;cursor:pointer;transition:all 0.15s;${estiloBtnTipoIA('entrada')}">📥 Orden de Entrada (Llegó al almacén)</button>
          <button type="button" class="btn-tipo-ia" data-ia-tipo="salida" style="padding:7px 14px;border-radius:8px;font-size:12.5px;cursor:pointer;transition:all 0.15s;${estiloBtnTipoIA('salida')}">📤 Orden de Salida (Despacho a obra)</button>
          <button type="button" class="btn-tipo-ia" data-ia-tipo="devolucion" style="padding:7px 14px;border-radius:8px;font-size:12.5px;cursor:pointer;transition:all 0.15s;${estiloBtnTipoIA('devolucion')}">🔄 Devolución</button>
        </div>
      </div>

      <div class="modal-acciones" style="flex-wrap:wrap;gap:8px;margin-top:4px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.08)">
        <button type="button" class="btn-ghost" id="ia-btn-cancelar" style="margin-right:auto">Cancelar</button>
        ${enOrdenActiva ? `
          <button type="button" class="btn-primary" id="ia-btn-pasar-orden">✅ Pasar renglones a la orden actual</button>
        ` : `
          <button type="button" class="btn-ghost" id="ia-btn-importar-inv" title="Crear o sumar estos elementos directamente al catálogo de inventario">📦 Sumar directo al Inventario</button>
          <button type="button" class="btn-ghost" id="ia-btn-despachar-directo" style="border-color:rgba(16,185,129,0.45);color:#6ee7b7" title="Registrar la orden de inmediato (crea los materiales nuevos automáticamente)">⚡ Crear orden directo</button>
          <button type="button" class="btn-primary" id="ia-btn-abrir-orden">📝 Revisar en formulario de Orden</button>
        `}
      </div>
    </div>
  `;

  abrirModal('📷 Escáner IA de Facturas y Listas Manuscritas', htmlModal, '1180px');

  const root = $('#ia-scan-root');
  const dropzone = $('#ia-dropzone');
  const fileInput = $('#ia-file-input');
  const previewVacio = $('#ia-preview-vacio');
  const previewWrap = $('#ia-preview-img-wrap');
  const previewImg = $('#ia-preview-img');
  const chkContraste = $('#ia-chk-contraste');
  const txtListaEl = $('#ia-texto-lista');
  const inpExtraEl = $('#ia-instruccion-extra');
  const btnAnalizar = $('#ia-btn-analizar');
  const btnSumarIguales = $('#ia-btn-sumar-iguales');
  const btnCrearTodos = $('#ia-btn-crear-todos');
  const boxLoteClasificar = $('#ia-lote-clasificar');
  const estadoLectura = $('#ia-estado-lectura');
  const contRenglones = $('#ia-lista-renglones');

  const refrescarDatalistsGlobales = () => {
    const dlCat = $('#ia-dl-categorias');
    if (dlCat) dlCat.innerHTML = categoriasExistentes().map((c) => `<option value="${esc(c)}"></option>`).join('');
    const dlCl = $('#ia-dl-clases-global');
    if (dlCl) dlCl.innerHTML = clasesExistentes().map((c) => `<option value="${esc(c)}"></option>`).join('');
  };

  // Crea en el inventario cualquier renglón nuevo (!r.materialId) con el Código, Nombre, Tipo (categoría), Clase y Unidad editados por el usuario,
  // y actualiza los materiales existentes si el usuario modificó sus datos.
  const asegurarMaterialesCreados = async (sumarStockInicial = false) => {
    for (const item of renglonesIA) {
      const nombreNuevo = (item.nombreDetectado || item.textoOriginal || 'Material nuevo').trim();
      const codigoNuevo = (item.codigo || '').trim();
      const categoriaNueva = (item.categoria || '').trim() || (item.esHerramienta ? 'Herramientas' : 'Sin clasificar');
      const claseNueva = (item.clase || '').trim();
      const unidadNueva = normalizarUnidadIA(item.unidad || 'unidad');

      if (item.materialId) {
        if (item._editado) {
          await actualizarMaterial(item.materialId, {
            codigo: codigoNuevo,
            nombre: nombreNuevo,
            categoria: categoriaNueva,
            clase: claseNueva,
            unidad: unidadNueva
          });
          const mLocal = estado.materiales.find((x) => x.id === item.materialId);
          if (mLocal) {
            mLocal.codigo = codigoNuevo;
            mLocal.nombre = nombreNuevo;
            mLocal.categoria = categoriaNueva;
            mLocal.clase = claseNueva;
            mLocal.unidad = unidadNueva;
          }
          item._editado = false;
        }
        continue;
      }

      if (!nombreNuevo) continue;

      // Verificar si ya existe un material con el mismo código o nombre exacto
      const existente = estado.materiales.find((m) =>
        (codigoNuevo && m.codigo && normTxt(m.codigo) === normTxt(codigoNuevo)) ||
        normTxt(m.nombre) === normTxt(nombreNuevo)
      );
      if (existente) {
        item.materialId = existente.id;
        item.confianza = 'alta';
        if (item._editado) {
          await actualizarMaterial(existente.id, {
            codigo: codigoNuevo || existente.codigo || '',
            nombre: nombreNuevo,
            categoria: categoriaNueva,
            clase: claseNueva,
            unidad: unidadNueva
          });
          existente.codigo = codigoNuevo || existente.codigo || '';
          existente.nombre = nombreNuevo;
          existente.categoria = categoriaNueva;
          existente.clase = claseNueva;
          existente.unidad = unidadNueva;
        }
        continue;
      }

      const datosMat = {
        codigo: codigoNuevo,
        nombre: nombreNuevo,
        categoria: categoriaNueva,
        clase: claseNueva,
        cantidad: sumarStockInicial ? (Number(item.cantidad) || 0) : 0,
        unidad: unidadNueva,
        minimo: 0,
        ubicacion: '',
        esHerramienta: !!item.esHerramienta,
        serial: ''
      };
      const creado = await agregarMaterial(datosMat);
      const nuevoId = (typeof creado === 'string') ? creado : (creado && creado.id);
      if (nuevoId && !estado.materiales.some((m) => m.id === nuevoId)) {
        estado.materiales.push({ id: nuevoId, ...datosMat });
      }
      item.materialId = nuevoId;
      item.confianza = 'alta';
      item._editado = false;
    }
    refrescarDatalistsGlobales();
  };

  const renderRenglonesIA = () => {
    refrescarDatalistsGlobales();
    $('#ia-count-items').textContent = renglonesIA.length;
    const vinculados = renglonesIA.filter((r) => r.materialId).length;
    const sinVincular = renglonesIA.length - vinculados;
    $('#ia-resumen-match').innerHTML = renglonesIA.length > 0
      ? (`<span style="color:#6ee7b7">✓ ${vinculados} en inventario</span>` + (sinVincular > 0 ? ` · <span style="color:#38bdf8">🆕 ${sinVincular} nuevo(s) para agregar</span>` : ''))
      : '';
    if (btnSumarIguales) {
      const vistos = new Set();
      let hayRepetidos = false;
      for (const r of renglonesIA) {
        const k = r.materialId ? `id:${r.materialId}` : `nom:${normTxt(r.nombreDetectado || '')}|${r.unidad || ''}`;
        if (vistos.has(k)) { hayRepetidos = true; break; }
        vistos.add(k);
      }
      btnSumarIguales.hidden = !hayRepetidos;
    }
    if (btnCrearTodos) {
      btnCrearTodos.hidden = sinVincular === 0;
      btnCrearTodos.textContent = `⚡ Agregar ${sinVincular} nuevo(s) al catálogo`;
    }
    if (boxLoteClasificar) {
      boxLoteClasificar.hidden = sinVincular === 0;
      boxLoteClasificar.style.display = sinVincular > 0 ? 'flex' : 'none';
    }

    if (renglonesIA.length === 0) {
      contRenglones.innerHTML = `
        <div style="padding:36px 16px;text-align:center;color:var(--texto-dim);font-size:12.5px;border:1px dashed rgba(255,255,255,0.1);border-radius:10px">
          Sube o pega una foto de la factura o lista escrita a mano y pulsa <b>"🧠 Leer con IA"</b>.<br>
          Aquí podrás editar el <b>Código</b>, <b>Nombre</b>, <b>Tipo (categoría)</b> y <b>Clase</b> de cada material antes de agregarlo.
        </div>`;
      return;
    }

    contRenglones.innerHTML = renglonesIA.map((r, i) => {
      const esVinculado = !!r.materialId;
      const confClase = esVinculado ? 'ia-conf-alta' : 'ia-conf-media';
      const confTexto = esVinculado ? '🟢 En inventario' : '🆕 Material nuevo (editable antes de agregar)';
      const clasesCat = clasesDeCategoria(r.categoria);
      const listaClasesRow = clasesCat.length > 0 ? clasesCat : clasesExistentes();
      return `
        <div class="ia-renglon-card" data-rid="${r._id}" style="background:rgba(15,23,42,0.72);border:1px solid ${esVinculado ? 'rgba(255,255,255,0.12)' : 'rgba(56,189,248,0.45)'};border-radius:10px;padding:9px 11px;display:flex;flex-direction:column;gap:7px">
          <!-- Cabecera del renglón: # + estado + botón agregar rápido + eliminar -->
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
              <span style="color:#7dd3fc;font-weight:700;font-size:12px">#${i + 1}</span>
              <span class="ia-conf-badge ${confClase}">${confTexto}</span>
              ${r.textoOriginal ? `<span style="font-size:11px;color:var(--texto-mute)" title="Texto leído de la factura/lista">Leído: <i>${esc(r.textoOriginal.slice(0, 55))}${r.textoOriginal.length > 55 ? '…' : ''}</i></span>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              ${!esVinculado ? `<button type="button" class="btn-ghost ia-btn-crear-mat" data-crear-mat="${r._id}" style="font-size:11px;padding:3px 9px;border-color:rgba(16,185,129,0.55);color:#6ee7b7" title="Guardar este material ahora mismo en el inventario con el Código, Nombre, Tipo y Clase indicados">⚡ Agregar al inventario</button>` : ''}
              <button type="button" class="btn-icon peligro ia-row-del" title="Quitar renglón" style="flex:none">✕</button>
            </div>
          </div>

          <!-- Campos editables del material: Código, Nombre, Tipo (categoría), Clase y Unidad -->
          <div style="display:grid;grid-template-columns:105px 1fr 110px;gap:6px;align-items:end">
            <div>
              <label style="display:block;font-size:10px;color:#93c5fd;margin-bottom:2px;font-weight:600">Código</label>
              <input type="text" class="ia-row-cod" value="${esc(r.codigo || '')}" placeholder="Ej: BP130" style="width:100%;font-size:12px;padding:5px 7px;font-family:monospace" />
            </div>
            <div>
              <label style="display:block;font-size:10px;color:#93c5fd;margin-bottom:2px;font-weight:600">Nombre del material *</label>
              <input type="text" class="ia-row-nom" value="${esc(r.nombreDetectado || '')}" placeholder="Nombre del material *" style="width:100%;font-size:12px;padding:5px 8px" />
            </div>
            <div>
              <label style="display:block;font-size:10px;color:#93c5fd;margin-bottom:2px;font-weight:600">Unidad</label>
              <select class="ia-row-unidad select" style="width:100%;font-size:12px;padding:5px 6px">
                ${opcionesSelect(UNIDADES, r.unidad || 'unidad')}
              </select>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;align-items:end">
            <div>
              <label style="display:block;font-size:10px;color:#93c5fd;margin-bottom:2px;font-weight:600">Tipo (categoría)</label>
              <input type="text" class="ia-row-cat" list="ia-dl-categorias" value="${esc(r.categoria || '')}" placeholder="Elige o escribe Tipo (categoría)" autocomplete="off" style="width:100%;font-size:12px;padding:5px 8px" />
            </div>
            <div>
              <label style="display:block;font-size:10px;color:#93c5fd;margin-bottom:2px;font-weight:600">Clase (subgrupo)</label>
              <input type="text" class="ia-row-clase" list="ia-dl-clases-${i}" value="${esc(r.clase || '')}" placeholder="Elige o escribe Clase (opcional)" autocomplete="off" style="width:100%;font-size:12px;padding:5px 8px" />
              <datalist id="ia-dl-clases-${i}">${listaClasesRow.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
            </div>
          </div>

          <!-- Vínculo con inventario existente + Cantidad + Requiere devolución -->
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:nowrap;padding-top:4px;border-top:1px dashed rgba(255,255,255,0.08)">
            <input type="text" class="ia-row-filtro" placeholder="🔎 Buscar en catálogo..." value="${esc(r._filtro || '')}" style="flex:0.8;min-width:0;width:0;font-size:11.5px;padding:5px 7px" title="Filtra si deseas vincularlo a un material que ya existe en el inventario" />
            <select class="ia-row-mat select" style="flex:1.8;min-width:0;width:0;font-size:11.5px;padding:5px 7px" title="Deja 'Crear como material nuevo' o selecciona uno existente">
              ${opcionesMaterialEscanerIA(r.materialId, r._filtro)}
            </select>
            <div style="display:flex;align-items:center;gap:4px;flex:0.7;min-width:80px">
              <span style="font-size:10.5px;color:var(--texto-dim);white-space:nowrap">Cant:</span>
              <input type="number" step="any" min="0" class="ia-row-cant" value="${r.cantidad}" placeholder="Cant." style="width:100%;font-size:12px;padding:5px 6px;text-align:right;font-weight:700" />
            </div>
            <label class="chk-req-dev ${r.reqDevolucion ? 'activo' : ''}" title="Marcar si requiere devolución al almacén" style="padding:4px 7px;font-size:10.5px;flex:none">
              <input type="checkbox" class="ia-row-reqdev" ${r.reqDevolucion ? 'checked' : ''} />
              <span>Req. dev.</span>
            </label>
          </div>
        </div>
      `;
    }).join('');

    contRenglones.querySelectorAll('.ia-renglon-card').forEach((card, idx) => {
      const rid = Number(card.dataset.rid);
      const item = renglonesIA.find((x) => x._id === rid);
      if (!item) return;
      const codEl = card.querySelector('.ia-row-cod');
      const nomEl = card.querySelector('.ia-row-nom');
      const uniEl = card.querySelector('.ia-row-unidad');
      const catEl = card.querySelector('.ia-row-cat');
      const claseEl = card.querySelector('.ia-row-clase');
      const dlClasesRow = card.querySelector(`#ia-dl-clases-${idx}`);
      const filtroEl = card.querySelector('.ia-row-filtro');
      const selEl = card.querySelector('.ia-row-mat');
      const cantEl = card.querySelector('.ia-row-cant');
      const chkDev = card.querySelector('.ia-row-reqdev');
      const lblDev = card.querySelector('.chk-req-dev');
      const btnDel = card.querySelector('.ia-row-del');
      const btnCrear = card.querySelector('.ia-btn-crear-mat');

      if (codEl) {
        codEl.addEventListener('input', () => {
          item.codigo = codEl.value;
          item._editado = true;
        });
      }
      if (nomEl) {
        nomEl.addEventListener('input', () => {
          item.nombreDetectado = nomEl.value;
          item._editado = true;
        });
      }
      if (uniEl) {
        uniEl.addEventListener('change', () => {
          item.unidad = uniEl.value;
          item._editado = true;
        });
      }
      if (catEl) {
        const onCatChange = () => {
          item.categoria = catEl.value;
          item._editado = true;
          if (dlClasesRow) {
            const cls = clasesDeCategoria(catEl.value);
            const lista = cls.length > 0 ? cls : clasesExistentes();
            dlClasesRow.innerHTML = lista.map((c) => `<option value="${esc(c)}"></option>`).join('');
          }
        };
        catEl.addEventListener('input', onCatChange);
        catEl.addEventListener('change', onCatChange);
      }
      if (claseEl) {
        claseEl.addEventListener('input', () => {
          item.clase = claseEl.value;
          item._editado = true;
        });
      }
      filtroEl.addEventListener('input', () => {
        item._filtro = filtroEl.value;
        selEl.innerHTML = opcionesMaterialEscanerIA(item.materialId, item._filtro);
      });
      selEl.addEventListener('change', () => {
        item.materialId = selEl.value;
        const m = estado.materiales.find((x) => x.id === item.materialId);
        if (m) {
          item.codigo = m.codigo || item.codigo || '';
          item.nombreDetectado = m.nombre || item.nombreDetectado;
          item.categoria = m.categoria || 'Sin clasificar';
          item.clase = m.clase || '';
          if (!soportaConversionRolloMetro(m) || (item.unidad !== 'metro' && item.unidad !== 'rollo')) {
            item.unidad = resolverUnidadSolicitadaIA(item, m);
          }
          item.confianza = 'alta';
          item._editado = false;
          if (m.esHerramienta) item.reqDevolucion = true;
        } else {
          item.confianza = 'nueva';
        }
        renderRenglonesIA();
      });
      cantEl.addEventListener('input', () => {
        item.cantidad = Number(cantEl.value) || 0;
      });
      chkDev.addEventListener('change', () => {
        item.reqDevolucion = chkDev.checked;
        lblDev.classList.toggle('activo', chkDev.checked);
      });
      btnDel.addEventListener('click', () => {
        renglonesIA = renglonesIA.filter((x) => x._id !== rid);
        renderRenglonesIA();
      });
      if (btnCrear) {
        btnCrear.addEventListener('click', async () => {
          const nombreNuevo = (item.nombreDetectado || item.textoOriginal || '').trim();
          if (!nombreNuevo) {
            toast('Escribe el nombre del material antes de agregarlo', 'error');
            if (nomEl) nomEl.focus();
            return;
          }
          btnCrear.disabled = true;
          btnCrear.textContent = '⏳ Agregando...';
          try {
            const datosMat = {
              codigo: (item.codigo || '').trim(),
              nombre: nombreNuevo,
              categoria: (item.categoria || '').trim() || (item.esHerramienta ? 'Herramientas' : 'Sin clasificar'),
              clase: (item.clase || '').trim(),
              cantidad: 0,
              unidad: normalizarUnidadIA(item.unidad || 'unidad'),
              minimo: 0,
              ubicacion: '',
              esHerramienta: !!item.esHerramienta,
              serial: ''
            };
            const creado = await agregarMaterial(datosMat);
            const nuevoId = (typeof creado === 'string') ? creado : (creado && creado.id);
            if (nuevoId && !estado.materiales.some((m) => m.id === nuevoId)) {
              estado.materiales.push({ id: nuevoId, ...datosMat });
            }
            item.materialId = nuevoId;
            item.confianza = 'alta';
            item._editado = false;
            toast(`Material "${nombreNuevo}" agregado al catálogo`, 'ok');
            renderRenglonesIA();
          } catch (err) {
            toast('Error al crear material: ' + err.message, 'error');
            btnCrear.disabled = false;
            btnCrear.textContent = '⚡ Agregar al inventario';
          }
        });
      }
    });
  };

  if ($('#ia-btn-aplicar-lote')) {
    $('#ia-btn-aplicar-lote').addEventListener('click', () => {
      const catLote = ($('#ia-lote-cat') ? $('#ia-lote-cat').value : '').trim();
      const claseLote = ($('#ia-lote-clase') ? $('#ia-lote-clase').value : '').trim();
      if (!catLote && !claseLote) {
        toast('Escribe un Tipo (categoría) o Clase para aplicar a los materiales nuevos', 'error');
        return;
      }
      let aplicados = 0;
      renglonesIA.forEach((r) => {
        if (!r.materialId) {
          if (catLote) r.categoria = catLote;
          if (claseLote) r.clase = claseLote;
          aplicados++;
        }
      });
      renderRenglonesIA();
      toast(`Tipo/Clase aplicado a ${aplicados} material(es) nuevo(s)`, 'ok');
    });
  }

  if (btnSumarIguales) {
    btnSumarIguales.addEventListener('click', () => {
      const mapa = new Map();
      const agrupados = [];
      for (const r of renglonesIA) {
        const clave = r.materialId
          ? `id:${r.materialId}`
          : `nom:${normTxt(r.nombreDetectado || '')}|${r.unidad || ''}`;
        if (mapa.has(clave)) {
          const prev = mapa.get(clave);
          prev.cantidad = (Number(prev.cantidad) || 0) + (Number(r.cantidad) || 0);
          if (r.textoOriginal && prev.textoOriginal !== r.textoOriginal) {
            prev.textoOriginal = `${prev.textoOriginal} + ${r.textoOriginal}`;
          }
        } else {
          const copia = { ...r };
          mapa.set(clave, copia);
          agrupados.push(copia);
        }
      }
      const antes = renglonesIA.length;
      renglonesIA = agrupados;
      renderRenglonesIA();
      toast(`Se sumaron ${antes} renglones en ${renglonesIA.length} total(es) por color/material`, 'ok');
    });
  }

  if (btnCrearTodos) {
    btnCrearTodos.addEventListener('click', async () => {
      btnCrearTodos.disabled = true;
      btnCrearTodos.textContent = '⏳ Agregando...';
      try {
        await asegurarMaterialesCreados(false);
        toast('Todos los materiales nuevos fueron agregados al catálogo con sus datos', 'ok');
        renderRenglonesIA();
      } catch (err) {
        toast('Error creando materiales: ' + err.message, 'error');
      } finally {
        btnCrearTodos.disabled = false;
      }
    });
  }

  const sincronizarSelectorTipoOrden = (nuevoTipo, marcadoManual = false) => {
    if (!nuevoTipo || !TIPOS[nuevoTipo]) return;
    tipoSeleccionado = nuevoTipo;
    if (marcadoManual) tipoElegidoManualmente = true;
    const selTipo = $('#ia-meta-tipo');
    if (selTipo && selTipo.value !== nuevoTipo) selTipo.value = nuevoTipo;
    root.querySelectorAll('.btn-tipo-ia[data-ia-tipo]').forEach((btn) => {
      const k = btn.dataset.iaTipo;
      btn.setAttribute('style', `padding:7px 14px;border-radius:8px;font-size:12.5px;cursor:pointer;transition:all 0.15s;${estiloBtnTipoIA(k)}`);
    });
  };

  if ($('#ia-meta-tipo')) {
    $('#ia-meta-tipo').addEventListener('change', (ev) => {
      sincronizarSelectorTipoOrden(ev.target.value, true);
    });
  }
  root.querySelectorAll('.btn-tipo-ia[data-ia-tipo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sincronizarSelectorTipoOrden(btn.dataset.iaTipo, true);
    });
  });

  const guardarEstadoActualEnMemoria = () => {
    const tipoFinal = $('#ia-meta-tipo') ? $('#ia-meta-tipo').value : tipoSeleccionado;
    const provFinal = ($('#ia-meta-prov') ? $('#ia-meta-prov').value : metaIA.proveedor || '').trim();
    const frenteFinal = ($('#ia-meta-frente') ? $('#ia-meta-frente').value : metaIA.frente || '').trim();
    const respFinal = ($('#ia-meta-resp') ? $('#ia-meta-resp').value : metaIA.responsable || '').trim();
    const notaFinal = ($('#ia-meta-nota') ? $('#ia-meta-nota').value : metaIA.nota || '').trim();
    estado.ultimoEscaneoIA = {
      tipoSeleccionado: tipoFinal,
      fuenteImagenActual,
      realzarContraste,
      rotacionActual,
      imagenProcesada,
      textoLista: txtListaEl ? txtListaEl.value : '',
      instruccionExtra: inpExtraEl ? inpExtraEl.value : '',
      metaIA: {
        ...metaIA,
        frente: frenteFinal,
        proveedor: provFinal,
        responsable: respFinal,
        nota: notaFinal
      },
      renglonesIA: renglonesIA.map((r) => ({ ...r }))
    };
  };

  const ejecutarAnalisis = async () => {
    if (analizando) return;
    const textoLista = (txtListaEl.value || '').trim();
    const instruccionExtra = (inpExtraEl.value || '').trim();
    if (!imagenProcesada && !textoLista) {
      toast('Primero sube o pega una foto de la factura/lista (o escribe el texto)', 'error');
      return;
    }
    analizando = true;
    btnAnalizar.disabled = true;
    btnAnalizar.textContent = '⏳ Leyendo...';
    estadoLectura.innerHTML = '🧠 <b>Leyendo factura / lista con IA...</b> (toma unos segundos)';

    try {
      const json = await analizarListaConIA({
        base64: imagenProcesada ? imagenProcesada.base64 : null,
        mimeType: imagenProcesada ? imagenProcesada.mimeType : null,
        textoLista,
        instruccionExtra,
        tipoOrden: ($('#ia-meta-tipo') ? $('#ia-meta-tipo').value : tipoSeleccionado)
      });
      poblarDesdeRespuestaIA(json);
      sincronizarSelectorTipoOrden(tipoSeleccionado, false);
      if ($('#ia-meta-prov') && metaIA.proveedor) $('#ia-meta-prov').value = metaIA.proveedor;
      if ($('#ia-meta-frente') && metaIA.frente) $('#ia-meta-frente').value = metaIA.frente;
      if ($('#ia-meta-resp') && metaIA.responsable) $('#ia-meta-resp').value = metaIA.responsable;
      if ($('#ia-meta-nota') && metaIA.nota) $('#ia-meta-nota').value = metaIA.nota;

      if (renglonesIA.length > 0) {
        estadoLectura.innerHTML = `✅ <b>Se reconocieron ${renglonesIA.length} renglón(es)${metaIA.proveedor ? (' de ' + esc(metaIA.proveedor)) : ''}.</b> Elige abajo si es <b>Orden de Entrada</b> o <b>Salida</b> y ajusta Código, Nombre, Tipo o Clase si lo necesitas.`;
      } else {
        estadoLectura.innerHTML = `<span style="color:#fcd34d">⚠️ ${esc(metaIA.mensajeIA || 'No se detectaron renglones. Intenta girar la imagen o darle una pista.')}</span>`;
      }
      renderRenglonesIA();
      guardarEstadoActualEnMemoria();
    } catch (err) {
      estadoLectura.innerHTML = `<span style="color:#fda4af">❌ ${esc(err.message)}</span>`;
      toast('Error leyendo la lista: ' + err.message, 'error');
    } finally {
      analizando = false;
      btnAnalizar.disabled = false;
      btnAnalizar.textContent = '🧠 Leer con IA';
    }
  };

  const cargarFuenteImagen = async (fuente, autoAnalizar = true) => {
    try {
      fuenteImagenActual = fuente;
      estadoLectura.innerHTML = '⚙️ Preparando imagen para lectura IA...';
      imagenProcesada = await optimizarImagenParaIA(fuenteImagenActual, realzarContraste, rotacionActual);
      previewVacio.hidden = true;
      previewWrap.hidden = false;
      previewWrap.style.display = 'flex';
      previewImg.src = imagenProcesada.dataUrl;
      if (autoAnalizar) {
        await ejecutarAnalisis();
      } else {
        estadoLectura.innerHTML = 'Imagen lista. Haz clic en <b>"🧠 Leer con IA"</b> para volver a analizar.';
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  // Eventos de imagen
  dropzone.addEventListener('click', () => fileInput.click());
  $('#ia-btn-subir').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) {
      rotacionActual = 0;
      cargarFuenteImagen(fileInput.files[0], true);
    }
  });
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) {
      rotacionActual = 0;
      cargarFuenteImagen(f, true);
    }
  });

  $('#ia-btn-rotar').addEventListener('click', () => {
    if (!fuenteImagenActual) { toast('Primero carga una foto', 'error'); return; }
    rotacionActual = (rotacionActual + 90) % 360;
    cargarFuenteImagen(fuenteImagenActual, false);
  });

  chkContraste.addEventListener('change', () => {
    realzarContraste = chkContraste.checked;
    if (fuenteImagenActual) cargarFuenteImagen(fuenteImagenActual, false);
  });

  btnAnalizar.addEventListener('click', ejecutarAnalisis);

  $('#ia-btn-add-fila').addEventListener('click', () => {
    renglonesIA.push({
      _id: Date.now() + Math.random(),
      codigo: '',
      textoOriginal: 'Agregado manual',
      nombreDetectado: '',
      categoria: 'Sin clasificar',
      clase: '',
      materialId: '',
      cantidad: 1,
      unidad: 'unidad',
      esHerramienta: false,
      reqDevolucion: false,
      confianza: 'nueva',
      _filtro: '',
      _editado: false
    });
    renderRenglonesIA();
    guardarEstadoActualEnMemoria();
  });

  // Pegar imagen con Ctrl+V mientras el modal está abierto
  const onPasteModal = (e) => {
    if (!document.body.contains(root) || $('#modal').hidden) return;
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) {
      if (it.type && it.type.startsWith('image/')) {
        e.preventDefault();
        const blob = it.getAsFile();
        if (blob) {
          rotacionActual = 0;
          cargarFuenteImagen(blob, true);
        }
        return;
      }
    }
  };
  document.addEventListener('paste', onPasteModal);
  const vActualEscaner = ventanas.activa;
  if (vActualEscaner) {
    vActualEscaner.alCerrar = () => {
      document.removeEventListener('paste', onPasteModal);
    };
  }

  const recolectarDatosConfirmados = () => {
    const tipoFinal = $('#ia-meta-tipo') ? $('#ia-meta-tipo').value : tipoSeleccionado;
    const provFinal = ($('#ia-meta-prov') ? $('#ia-meta-prov').value : metaIA.proveedor || '').trim();
    const frenteFinal = ($('#ia-meta-frente') ? $('#ia-meta-frente').value : metaIA.frente || '').trim();
    const respRaw = ($('#ia-meta-resp') ? $('#ia-meta-resp').value : metaIA.responsable || '').trim();
    const listaResp = respRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const notaFinal = ($('#ia-meta-nota') ? $('#ia-meta-nota').value : metaIA.nota || '').trim();
    return {
      tipo: tipoFinal,
      frente: frenteFinal,
      responsable: listaResp[0] || '',
      responsables: listaResp,
      proveedor: provFinal,
      nota: notaFinal,
      items: renglonesIA
    };
  };

  $('#ia-btn-cancelar').addEventListener('click', () => {
    document.removeEventListener('paste', onPasteModal);
    cerrarModal();
  });

  if ($('#ia-btn-pasar-orden')) {
    $('#ia-btn-pasar-orden').addEventListener('click', async () => {
      if (renglonesIA.length === 0) {
        toast('Primero escanea una lista con materiales', 'error');
        return;
      }
      const btn = $('#ia-btn-pasar-orden');
      btn.disabled = true;
      btn.textContent = '⏳ Procesando...';
      try {
        await asegurarMaterialesCreados(false);
        guardarEstadoActualEnMemoria();
        const d = recolectarDatosConfirmados();
        const conMat = d.items.filter((x) => x.materialId && Number(x.cantidad) > 0);
        document.removeEventListener('paste', onPasteModal);
        cerrarModal({ sinRestaurar: true });
        if (alConfirmarEnOrden) alConfirmarEnOrden({ ...d, items: conMat });
      } catch (err) {
        toast('Error: ' + err.message, 'error');
        btn.disabled = false;
        btn.textContent = '✅ Pasar renglones a la orden actual';
      }
    });
  }

  if ($('#ia-btn-abrir-orden')) {
    $('#ia-btn-abrir-orden').addEventListener('click', async () => {
      if (renglonesIA.length === 0) {
        toast('Primero escanea una factura o lista con materiales', 'error');
        return;
      }
      const btn = $('#ia-btn-abrir-orden');
      btn.disabled = true;
      btn.textContent = '⏳ Preparando orden...';
      try {
        await asegurarMaterialesCreados(false);
        guardarEstadoActualEnMemoria();
        const d = recolectarDatosConfirmados();
        const conMat = d.items.filter((x) => x.materialId && Number(x.cantidad) > 0);
        document.removeEventListener('paste', onPasteModal);
        cerrarModal({ sinRestaurar: true });
        const vistaActual = document.querySelector('.menu-item.active')?.dataset?.vista || '';
        if (vistaActual !== 'ordenes') {
          const btnOrd = document.querySelector('.menu-item[data-vista="ordenes"]');
          if (btnOrd) btnOrd.click();
        }
        modalOrden(d.tipo, {
          aviso: `✨ Factura / lista escaneada con IA (${conMat.length} renglones cargados). Verifica y pulsa "Generar e imprimir".`,
          frente: d.frente,
          proveedor: d.proveedor,
          responsable: d.responsable,
          responsables: d.responsables.map((n) => ({ nombre: n, whatsapp: buscarWhatsappResp(n) })),
          nota: d.nota,
          items: conMat.map((it) => ({
            materialId: it.materialId,
            cantidad: it.cantidad,
            unidad: it.unidad || '',
            reqDevolucion: !!it.reqDevolucion
          })),
          desdeEscanerIA: true,
          ordenGeneradaPrevia: opciones.ordenGeneradaPrevia || null
        });
      } catch (err) {
        toast('Error preparando orden: ' + err.message, 'error');
        btn.disabled = false;
        btn.textContent = '📝 Revisar en formulario de Orden';
      }
    });
  }

  if ($('#ia-btn-despachar-directo')) {
    $('#ia-btn-despachar-directo').addEventListener('click', async () => {
      if (renglonesIA.length === 0) {
        toast('Primero escanea una factura o lista con materiales', 'error');
        return;
      }
      const btn = $('#ia-btn-despachar-directo');
      btn.disabled = true;
      btn.textContent = '⏳ Creando orden...';
      try {
        await asegurarMaterialesCreados(false);
        guardarEstadoActualEnMemoria();
        const d = recolectarDatosConfirmados();
        const conMat = d.items.filter((x) => x.materialId && Number(x.cantidad) > 0);
        document.removeEventListener('paste', onPasteModal);
        cerrarModal();
        await ejecutarOrden({
          tipo: d.tipo,
          frente: d.frente,
          proveedor: d.proveedor,
          responsables: d.responsables,
          nota: d.nota,
          items: conMat.map((it) => {
            const m = estado.materiales.find((x) => x.id === it.materialId);
            const esDual = !!(m && soportaConversionRolloMetro(m));
            const uni = (esDual && (it.unidad === 'metro' || it.unidad === 'rollo'))
              ? it.unidad
              : (m ? m.unidad : it.unidad);
            return {
              materialId: it.materialId,
              nombre: m ? m.nombre : it.nombreDetectado,
              cantidad: it.cantidad,
              unidad: uni,
              reqDevolucion: !!it.reqDevolucion
            };
          }),
          mensaje: `Orden generada desde factura/lista escaneada (${conMat.length} materiales).`
        });
      } catch (err) {
        toast('Error: ' + err.message, 'error');
        btn.disabled = false;
        btn.textContent = '⚡ Crear orden directo';
      }
    });
  }

  if ($('#ia-btn-importar-inv')) {
    $('#ia-btn-importar-inv').addEventListener('click', async () => {
      if (renglonesIA.length === 0) {
        toast('Primero escanea una lista con materiales', 'error');
        return;
      }
      const btn = $('#ia-btn-importar-inv');
      btn.disabled = true;
      btn.textContent = 'Importando...';
      try {
        const listaImp = renglonesIA.map((r) => {
          const m = r.materialId ? estado.materiales.find((x) => x.id === r.materialId) : null;
          return {
            codigo: (r.codigo || (m && m.codigo) || '').trim(),
            nombre: (r.nombreDetectado || (m && m.nombre) || r.textoOriginal || '').trim(),
            categoria: (r.categoria || (m && m.categoria) || (r.esHerramienta ? 'Herramientas' : 'Sin clasificar')).trim() || 'Sin clasificar',
            clase: (r.clase || (m && m.clase) || '').trim(),
            cantidad: Number(r.cantidad) || 0,
            unidad: normalizarUnidadIA(r.unidad || (m && m.unidad) || 'unidad')
          };
        }).filter((x) => x.nombre);
        const res = await importarMateriales(listaImp, estado.materiales);
        document.removeEventListener('paste', onPasteModal);
        cerrarModal();
        toast(`Inventario actualizado: ${res.creados} nuevos, ${res.actualizados} sumados`, 'ok');
      } catch (err) {
        toast('Error al importar: ' + err.message, 'error');
        btn.disabled = false;
        btn.textContent = '📦 Sumar directo al Inventario';
      }
    });
  }

  renderRenglonesIA();
  if (estadoPrecargado) {
    if (imagenProcesada && imagenProcesada.dataUrl) {
      previewVacio.hidden = true;
      previewWrap.hidden = false;
      previewWrap.style.display = 'flex';
      previewImg.src = imagenProcesada.dataUrl;
    } else if (fuenteImagenActual) {
      cargarFuenteImagen(fuenteImagenActual, false);
    }
    if (renglonesIA.length > 0) {
      estadoLectura.innerHTML = `✅ <b>Lista precargada (${renglonesIA.length} renglones).</b> Puedes cambiar el tipo de orden o editar cualquier material sin volver a leer con IA.`;
    }
    guardarEstadoActualEnMemoria();
  } else if (fuenteImagenActual) {
    cargarFuenteImagen(fuenteImagenActual, !opciones.respuestaInicial);
  }
}

/* ==================================================================
   ASISTENTE DE VOZ v87 - MOTOR LOCAL INSTANTANEO (0 ms) + WEB SPEECH
   CONTINUO + FALLBACK GEMINI (1 sola llamada en audio)
   ================================================================== */
const asistente = {
  recognition: null,
  mediaRecorder: null,
  mediaStream: null,
  audioChunks: [],
  timerSegundos: null,
  timerAutoEnvio: null,
  primerPendingTs: 0,
  segundosGrabados: 0,
  cancelarGrabacionActual: false,
  escuchando: false,
  grabando: false,
  hablando: false,
  procesando: false,
  panelVisible: false,
  modoVoz: 'webspeech',
  erroresConsecutivosWS: 0,
  ultimoFeedbackOrden: '',
  ultimoFeedbackTipo: 'ok',
  historial: [],
  buffer: '',
  ultimoInterim: '',
  lastText: '',
  lastTextTime: 0,
  lastFinalChunk: '',
  lastFinalChunkTime: 0
};

const ALIAS_VISTAS = {
  panel: 'dashboard', inicio: 'dashboard', home: 'dashboard', principal: 'dashboard',
  materiales: 'inventario', stock: 'inventario',
  movimiento: 'movimientos', historial: 'movimientos', despachos: 'movimientos', salidas: 'movimientos',
  orden: 'ordenes', pedidos: 'ordenes',
  responsable: 'responsables', gente: 'responsables',
  herramienta: 'herramientas', equipos: 'herramientas',
  kit: 'kits', plantilla: 'kits',
  importacion: 'importar', pdf: 'importar',
  reporte: 'reportes', informe: 'reportes',
  info: 'acerca', acercade: 'acerca'
};

let _reactivarTimer = null;

async function hablarAgente(_texto) {
  return;
}

function mostrarFeedbackEnOrden(texto, tipo = 'ok') {
  asistente.ultimoFeedbackOrden = String(texto || '');
  asistente.ultimoFeedbackTipo = tipo === 'warn' ? 'warn' : 'ok';
  const fb = document.getElementById('o-dictado-feedback');
  if (!fb) return;
  if (!asistente.ultimoFeedbackOrden) {
    fb.hidden = true;
    fb.textContent = '';
    fb.className = 'o-dictado-feedback';
    return;
  }
  fb.hidden = false;
  fb.textContent = asistente.ultimoFeedbackOrden;
  fb.className = `o-dictado-feedback ${asistente.ultimoFeedbackTipo}`;
}

function sincronizarBarraDictadoOrden() {
  const bar = document.getElementById('o-dictado-bar');
  const btn = document.getElementById('o-btn-dictar');
  const live = document.getElementById('o-dictado-live');
  const btnAplicar = document.getElementById('o-btn-aplicar-voz');
  const fb = document.getElementById('o-dictado-feedback');
  const activo = !!asistente.escuchando;
  const pendiente = [asistente.buffer.trim(), asistente.ultimoInterim.trim()].filter(Boolean).join(' ').trim();

  if (bar) bar.classList.toggle('activo', activo);
  if (btn) {
    btn.classList.toggle('grabando', activo);
    btn.textContent = activo ? '⏹ Detener' : '🎤 Dictar en vivo';
  }
  if (live) {
    if (asistente.procesando) {
      live.textContent = '🧠 Procesando comando con IA...';
    } else if (activo && pendiente) {
      live.textContent = `🎤 "${pendiente}"`;
    } else if (activo && asistente.modoVoz === 'mediarecorder') {
      const m = Math.floor(asistente.segundosGrabados / 60);
      const s = String(asistente.segundosGrabados % 60).padStart(2, '0');
      live.textContent = `🔴 Grabando audio (${m}:${s})... toca "✈️ Aplicar ya" al terminar`;
    } else if (activo) {
      live.textContent = '🔴 Escuchando en vivo... di "buscar uniones", "frente 3A" o dicta materiales';
    } else {
      live.textContent = 'Di "buscar uniones", "frente 3A", "responsable Pedro", "8 cajas pvc 4x4" o "generar orden"';
    }
  }
  if (btnAplicar) {
    const mostrar = (activo && asistente.modoVoz === 'mediarecorder') || !!pendiente;
    btnAplicar.hidden = !mostrar;
  }
  if (fb && asistente.ultimoFeedbackOrden) {
    fb.hidden = false;
    fb.textContent = asistente.ultimoFeedbackOrden;
    fb.className = `o-dictado-feedback ${asistente.ultimoFeedbackTipo === 'warn' ? 'warn' : 'ok'}`;
  }
}

function sincronizarBotonesMic(activoGrabando) {
  const fabMic = $('.ai-fab-mic');
  const chatMic = document.getElementById('ai-chat-mic');
  const fabMain = $('.ai-fab-main');
  if (fabMic) fabMic.classList.toggle('grabando', !!activoGrabando);
  if (chatMic) chatMic.classList.toggle('grabando', !!activoGrabando);
  if (fabMain) fabMain.classList.toggle('activo', !!asistente.escuchando);
  sincronizarBarraDictadoOrden();
}

// --- Reactivar microfono Web Speech (si el navegador lo soporta) ---
function reactivarMicrofono() {
  if (!asistente.escuchando || !asistente.recognition || asistente.hablando) return;
  if (_reactivarTimer) return;
  _reactivarTimer = setTimeout(() => {
    _reactivarTimer = null;
    if (!asistente.escuchando || asistente.hablando) return;
    try {
      asistente.recognition.start();
    } catch (_e) { /* ya corriendo */ }
  }, 300);
}

function agregarAlHistorial(rol, texto) {
  asistente.historial.push({ rol, texto, ts: Date.now() });
  while (asistente.historial.length > 14) asistente.historial.shift();
}

// Construye un historial limpio y estrictamente alternado (usuario -> agente -> usuario -> agente)
// eliminando mensajes de error para que Vertex AI nunca falle con HTTP 400 ni contamine turnos siguientes.
function construirHistorialLimpioParaIA() {
  const esError = (txt) => /error de comunicaci[oó]n|error procesando|no entend[ií]|intenta de nuevo/i.test(String(txt || ''));
  const limpios = [];
  for (const h of asistente.historial) {
    if (!h || !h.texto || esError(h.texto)) continue;
    const rolNorm = h.rol === 'usuario' ? 'usuario' : 'agente';
    const textoCorto = String(h.texto).length > 320 ? (String(h.texto).slice(0, 320) + '...') : String(h.texto);
    if (limpios.length === 0) {
      if (rolNorm === 'usuario') limpios.push({ rol: 'usuario', texto: textoCorto });
    } else {
      const prev = limpios[limpios.length - 1];
      if (prev.rol === rolNorm) {
        // Si hay dos seguidos del mismo rol (ej. un turno anterior falló sin respuesta), reemplazamos por el más reciente
        prev.texto = textoCorto;
      } else {
        limpios.push({ rol: rolNorm, texto: textoCorto });
      }
    }
  }
  // El último elemento del historial previo DEBE ser 'agente', porque el backend agregará el mensaje actual como 'user'
  if (limpios.length > 0 && limpios[limpios.length - 1].rol === 'usuario') {
    limpios.pop();
  }
  return limpios.slice(-4);
}

// Filtra los materiales del inventario más relevantes para el texto del usuario,
// reduciendo el tamaño del prompt para que Gemini responda en 2-3 segundos sin agotar tokens.
function seleccionarInventarioParaAsistente(textoUsuario) {
  const todos = estado.materiales || [];
  if (todos.length <= 75) {
    return todos.map((m) => ({
      nombre: m.nombre, cantidad: m.cantidad, unidad: m.unidad,
      esHerramienta: !!m.esHerramienta, serial: m.serial || ''
    }));
  }
  const contextoBusqueda = normTxt(
    [textoUsuario, ...asistente.historial.slice(-2).map((h) => h.texto || '')].join(' ')
  );
  const palabras = Array.from(new Set(
    normalizarJergaElectrica(contextoBusqueda)
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !['para', 'con', 'del', 'los', 'las', 'una', 'uno', 'dos', 'tres', 'por', 'que', 'orden', 'salida', 'entrada'].includes(w))
  ));

  const puntuados = todos.map((m, idx) => {
    const mNorm = normalizarJergaElectrica(`${m.nombre || ''} ${m.codigo || ''} ${m.categoria || ''} ${m.serial || ''}`);
    let pts = 0;
    for (const p of palabras) {
      if (mNorm.includes(p)) pts += (p.length >= 4 ? 3 : 1.5);
    }
    return { m, pts, idx };
  });

  puntuados.sort((a, b) => (b.pts - a.pts) || (a.idx - b.idx));
  return puntuados.slice(0, 75).map(({ m }) => ({
    nombre: m.nombre, cantidad: m.cantidad, unidad: m.unidad,
    esHerramienta: !!m.esHerramienta, serial: m.serial || ''
  }));
}

// Fetch con timeout automático (AbortController) para que nunca se quede congelado en "Procesando..."
async function fetchConTimeout(url, options, timeoutMs = 26000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Separa un texto dictado por voz (con o sin comas) en bloques individuales de material + cantidad
function desglosarTextoEnItemsLocal(texto) {
  let s = String(texto || '').trim();
  s = s.replace(/^.*?(?:siguientes\s+materiales|estos\s+materiales|los\s+materiales|(?:agrega(?:r|me)?|a[ñn]ad(?:e|ir)|pon(?:er|me)?|met(?:e|er)|dame|necesito|lleva(?:r)?)\s+(?:a\s+(?:esta|la)\s+orden(?:\s+de\s+\w+)?(?:\s+los\s+siguientes\s+materiales)?|con)|abre\s+una\s+orden(?:\s+de\s+\w+)?\s+con)\s*[:,-]?\s*/i, '');
  s = s
    .replace(/\b(\d{1,2})\s+por\s+(\d{1,2})\b/gi, '$1x$2')
    .replace(/\b(?:tres|3)\s+cuartos\b/gi, '3/4')
    .replace(/\b(?:un|1)\s+cuarto\b/gi, '1/4')
    .replace(/\b(?:tres|3)\s+octavos\b/gi, '3/8')
    .replace(/\b(?:cinco|5)\s+octavos\b/gi, '5/8')
    .replace(/\bde\s+media\b/gi, 'de 1/2')
    .replace(/\bmedia\s+pulgada\b/gi, '1/2 pulgada')
    .replace(/,\s*(?=(?:cable|calibre|cal|awg)\s*#?\s*\d{1,2}\b)/gi, ' ');

  const numMap = {
    un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
    seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
    quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100
  };
  const limpiarBloque = (b) => String(b || '')
    .replace(/[,;.]+$/g, '')
    .replace(/^(?:y|e|m[aá]s|tambi[eé]n|adem[aá]s)\s+/i, '')
    .replace(/\s+(?:y|e|con|m[aá]s)$/i, '')
    .trim();

  const tokens = s.split(/\s+/);
  const bloques = [];
  let actual = [];
  const noSepararTras = /^(?:cable|calibre|cal|cto|circuito|frente|intervenci[oó]n|de|del|para|caja|cajas|tubo|tubos|escalera|con|por|a|en|numero|nro|#)$/i;
  const esCantidadInicio = (tok, sigTok) => {
    const tLimpio = tok.replace(/^[,;]+|[,;]+$/g, '').toLowerCase();
    if (!tLimpio) return false;
    const sigLimpio = (sigTok || '').replace(/[,;.]/g, '');
    if (/^\d+(?:[.,]\d+)?$/.test(tLimpio)) {
      if (sigLimpio && /^(?:pulgadas?|pelda[ñn]os?|awg|v|voltios?|mm|cm|cuartos|octavos|amperios?|amp|circuitos?|ctos?|polos?|watts?|salidas?|huecos?)$/i.test(sigLimpio)) return false;
      return true;
    }
    if (numMap[tLimpio] !== undefined) {
      if (sigLimpio && /^(?:pulgadas?|pelda[ñn]os?|cuarto|octavo|amperios?|amp|circuitos?|ctos?|polos?|watts?|salidas?|huecos?)$/i.test(sigLimpio)) return false;
      return true;
    }
    return false;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = actual.length > 0 ? actual[actual.length - 1].replace(/[,;.]+$/g, '') : '';
    const prevTeniaComa = actual.length > 0 && /[,;]$/.test(actual[actual.length - 1]);
    const sig = tokens[i + 1] || '';
    if (actual.length > 0 && esCantidadInicio(tok, sig) && (prevTeniaComa || !noSepararTras.test(prev))) {
      bloques.push(limpiarBloque(actual.join(' ')));
      actual = [tok];
    } else {
      actual.push(tok);
    }
  }
  if (actual.length > 0) bloques.push(limpiarBloque(actual.join(' ')));
  return bloques.filter((b) => b.length >= 2 && !/^(?:los\s+siguientes\s+materiales|agrega(?:r)?|orden\s+de\s+\w+)$/i.test(b));
}

// Respaldo local instantáneo: si el usuario dictó una lista de materiales (con o sin comas) y el servidor IA
// devuelve "No entendí" o falla, desglosa los materiales localmente y los inyecta en la orden abierta o abre una nueva.
function intentarArmarOrdenLocalSiFallaIA(texto) {
  if (!puedeEditar()) return false;
  const raw = String(texto || '').trim();
  if (!raw || raw.length < 8) return false;
  const numPalabras = {
    un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
    seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
    quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100
  };
  const segmentos = desglosarTextoEnItemsLocal(raw);
  const itemsCrudos = [];

  for (let i = 0; i < segmentos.length; i++) {
    const seg = segmentos[i];
    let cant = 1;
    let resto = seg;
    let unidadSeg = 'unidad';
    if (/\brollos?\b/i.test(seg)) unidadSeg = 'rollo';
    else if (/\b(?:metros?|mts?|m)\b/i.test(seg)) unidadSeg = 'metro';
    const mNum = seg.match(/^(\d+(?:[.,]\d+)?)\s+(?:metros?|mts?|m|unidades?|unds?|rollos?|cajas?|tramos?|juegos?|pares?|tarros?|galon(?:es)?)?\s*(?:de\s+)?(.+)$/i);
    if (mNum) {
      cant = Number(mNum[1].replace(',', '.')) || 1;
      resto = mNum[2].trim();
    } else {
      const mPal = seg.match(/^(un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte|treinta|cuarenta|cincuenta|cien)\s+(?:metros?|mts?|unidades?|unds?|rollos?|cajas?|tramos?|tarros?|galon(?:es)?)?\s*(?:de\s+)?(.+)$/i);
      if (mPal) {
        cant = numPalabras[mPal[1].toLowerCase()] || 1;
        resto = mPal[2].trim();
      }
    }
    resto = resto.replace(/\bl[ií]nea\s+(amarilla|roja|verde|blanca|azul|negra)\b/gi, (_, col) => {
      const mapaCol = { amarilla: 'Amarillo', roja: 'Rojo', verde: 'Verde', blanca: 'Blanco', azul: 'Azul', negra: 'Negro' };
      return 'Cable ' + (mapaCol[col.toLowerCase()] || col);
    });
    itemsCrudos.push({ nombre: resto, textoOriginal: seg, cantidad: cant, unidad: unidadSeg });
  }

  const itemsDesglosados = desglosarCircuitosIA(itemsCrudos);
  const itemsDetectados = [];
  for (const it of itemsDesglosados) {
    const match = buscarMaterialInteligente(it.nombre, it.textoOriginal);
    if (match && match.material) {
      itemsDetectados.push({
        materialId: match.material.id,
        cantidad: it.cantidad,
        unidad: resolverUnidadSolicitadaIA(it, match.material),
        reqDevolucion: !!match.material.esHerramienta
      });
    }
  }

  if (itemsDetectados.length === 0) return false;
  const tNorm = normTxt(raw);
  const tipoOrd = /\bdevoluci[oó]n\b/.test(tNorm) ? 'devolucion' : (/\bentrada\b|\bpedido\b/.test(tNorm) ? 'entrada' : 'salida');

  // Si el usuario YA tiene una ventana de orden abierta en pantalla, agregamos los materiales ahí mismo
  const vAct = ventanas.activa;
  if (vAct && vAct.aplicarDatosIA && !$('#modal').hidden) {
    vAct.aplicarDatosIA({ items: itemsDetectados });
    agregarAlHistorial('agente', `Listo, agregué ${itemsDetectados.length} material(es) a la orden que tienes abierta en pantalla.`);
    actualizarPanel();
    return true;
  }

  const vistaActual = document.querySelector('.menu-item.active')?.dataset?.vista || '';
  if (vistaActual !== 'ordenes') {
    const btnOrd = document.querySelector('.menu-item[data-vista="ordenes"]');
    if (btnOrd) btnOrd.click();
  }
  modalOrden(tipoOrd, {
    aviso: `✨ Se cargaron ${itemsDetectados.length} material(es) de tu comando de voz. Verifica y completa los datos.`,
    items: itemsDetectados
  });
  agregarAlHistorial('agente', `Te abrí la orden con ${itemsDetectados.length} material(es) reconocidos de tu lista para que la revises.`);
  actualizarPanel();
  return true;
}

function actualizarPanel() {
  const body = $('.ai-panel-body');
  if (!body) return;
  const ultimos = asistente.historial.slice(-10);
  if (ultimos.length === 0) {
    body.innerHTML = `<div class="ai-bubble ai-bubble-agent">👋 ¡Hola! Pulsa 🎤 para dictar en vivo. Prueba diciendo <b>"abrir nueva orden"</b> y ve dictando frente, responsable y materiales.</div>`;
    return;
  }
  body.innerHTML = ultimos.map((m) => {
    const isUser = m.rol === 'usuario';
    return `<div class="ai-bubble ${isUser ? 'ai-bubble-user' : 'ai-bubble-agent'}">${esc(m.texto)}</div>`;
  }).join('');
  body.scrollTop = body.scrollHeight;
}

function actualizarEstado(txt) {
  sincronizarBarraDictadoOrden();
  const el = $('.ai-panel-status');
  if (!el) return;
  if (txt) { el.innerHTML = `<span class="ai-status-text">${esc(txt)}</span>`; return; }
  if (asistente.procesando) {
    el.innerHTML = '<span class="ai-status-thinking"><span class="ai-dot"></span><span class="ai-dot"></span><span class="ai-dot"></span> Procesando con IA...</span>';
    return;
  }
  if (asistente.escuchando) {
    const txtVoz = [asistente.buffer.trim(), asistente.ultimoInterim.trim()].filter(Boolean).join(' ').trim();
    let detalle;
    if (txtVoz) {
      detalle = `🎤 "${esc(txtVoz)}"`;
    } else if (asistente.modoVoz === 'mediarecorder') {
      const m = Math.floor(asistente.segundosGrabados / 60);
      const s = String(asistente.segundosGrabados % 60).padStart(2, '0');
      detalle = `🔴 Grabando tu voz (${m}:${s})... toca "✈️ Enviar ahora" al terminar`;
    } else {
      detalle = '🔴 Escuchando en vivo... di "abrir nueva orden" o un comando';
    }
    el.innerHTML = `<span class="ai-status-listening"><span class="ai-bar"></span><span class="ai-bar"></span><span class="ai-bar"></span><span class="ai-bar"></span><span class="ai-bar"></span> <span style="margin-left:6px;color:#e2e8f0">${detalle}</span></span>`;
    return;
  }
  el.innerHTML = '<span class="ai-status-text">Toca el micrófono 🎤 para dictar en vivo o escribe abajo</span>';
}

/* ==================================================================
   MOTOR LOCAL INSTANTANEO DE COMANDOS DE VOZ (0 ms, sin esperar IA)
   ================================================================== */
function parsearNumeroHablado(tokenStr) {
  const s = normTxt(tokenStr || '').replace(/[.,;:!?]+$/g, '').trim();
  if (!s) return NaN;
  const numDirecto = Number(s.replace(',', '.'));
  if (/^\d+(?:[.,]\d+)?$/.test(s) && Number.isFinite(numDirecto) && numDirecto > 0) return numDirecto;

  const mapaBase = {
    cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
    seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
    trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
    veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23,
    veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
    treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
    cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500,
    mil: 1000
  };
  if (s === 'medio' || s === 'media') return 0.5;
  if (mapaBase[s] !== undefined) return mapaBase[s] > 0 ? mapaBase[s] : NaN;

  const partes = s.split(/\s+/).filter((p) => p && p !== 'y');
  if (partes.length === 0) return NaN;
  let total = 0;
  for (const p of partes) {
    if (p === 'mil') total = (total || 1) * 1000;
    else if (mapaBase[p] !== undefined) total += mapaBase[p];
    else return NaN;
  }
  return total > 0 ? total : NaN;
}

function capitalizarNombrePropio(str) {
  return String(str || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function resolverNombreResponsableHablado(textoCrudo, conocidos = []) {
  const limpio = String(textoCrudo || '').replace(/[.,;:!?]+/g, '').replace(/\s+/g, ' ').trim();
  if (!limpio) return '';
  const nBuscado = normTxt(limpio);
  const lista = Array.isArray(conocidos) ? conocidos : [];
  const exacto = lista.find((n) => normTxt(n) === nBuscado);
  if (exacto) return exacto;
  return capitalizarNombrePropio(limpio);
}

function resolverFrenteHablado(textoCrudo, contratosObj) {
  const mapaNum = {
    cero: '0', uno: '1', un: '1', una: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5',
    seis: '6', siete: '7', ocho: '8', nueve: '9', diez: '10', once: '11', doce: '12',
    trece: '13', catorce: '14', quince: '15', veinte: '20'
  };
  let s = normTxt(textoCrudo || '').replace(/[.,;:!?¿¡]+/g, '').trim();
  s = s.replace(/\b(?:para|al|el|frente|de|obra|numero|nro|intervencion)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  s = s.split(' ').map((tk) => mapaNum[tk] !== undefined ? mapaNum[tk] : tk).join(' ');
  const compacto = s.replace(/\s+/g, '');

  const contratos = contratosObj && typeof contratosObj === 'object' ? contratosObj : {};
  for (const c in contratos) {
    const fs = Array.isArray(contratos[c]) ? contratos[c] : [];
    for (const f of fs) {
      const fNorm = normTxt(f);
      const fComp = fNorm.replace(/\s+/g, '');
      if (fNorm === s || fComp === compacto) return f;
    }
  }
  return null;
}

function detectarAperturaOrdenVacia(texto) {
  const t = normTxt(texto || '').replace(/[.,;:!?¿¡]+/g, '').replace(/\s+/g, ' ').trim();
  if (!t) return null;

  const reOrden = /^(?:por\s+favor\s+)?(?:(?:abre|abrir|abreme|crea|crear|inicia|iniciar|hacer|haz|generar|genera|necesito|quiero)\s+(?:una\s+|la\s+)?(?:nueva\s+)?orden|(?:una\s+)?nueva\s+orden|orden\s+(?:vacia|en\s+blanco)|orden\s+de\s+(salida|entrada|pedido|devolucion))(?:\s+de\s+(salida|entrada|pedido|devolucion))?(?:\s+(?:vacia|en\s+blanco|nueva|para\s+dictar))?$/;
  const m1 = t.match(reOrden);
  if (m1) {
    const tipoRaw = m1[1] || m1[2] || 'salida';
    return { tipo: tipoRaw === 'pedido' ? 'entrada' : tipoRaw };
  }

  const reTipoDirecto = /^(?:por\s+favor\s+)?(?:(?:abre|abrir|abreme|crea|crear|inicia|iniciar)\s+)?(?:una\s+|un\s+)?(?:nueva|nuevo)\s+(salida|entrada|pedido|devolucion)(?:\s+(?:vacia|en\s+blanco|para\s+dictar))?$/;
  const m2 = t.match(reTipoDirecto);
  if (m2) {
    const tipoRaw = m2[1] || 'salida';
    return { tipo: tipoRaw === 'pedido' ? 'entrada' : tipoRaw };
  }
  return null;
}

function detectarDetenerDictado(texto) {
  const t = normTxt(texto || '').replace(/[.,;:!?¿¡]+/g, '').replace(/\s+/g, ' ').trim();
  if (!t) return false;
  return /^(?:detener|parar|pausar|terminar|apagar|silenciar|cortar|cerrar)\s+(?:el\s+)?(?:dictado|microfono|mic|audio|escucha|voz)$/.test(t)
    || /^(?:dejar|deja|para)\s+de\s+(?:escuchar|dictar|grabar)$/.test(t)
    || /^(?:listo\s+microfono|basta\s+de\s+escuchar|ya\s+no\s+escuches|silencio\s+microfono)$/.test(t);
}

function extraerComandoBusquedaVoz(texto) {
  const raw = String(texto || '').trim();
  if (!raw) return null;
  const t = normTxt(raw).replace(/[.,;:!?¿¡]+/g, '').replace(/\s+/g, ' ').trim();
  if (!t) return null;

  if (/^(?:limpiar|borrar|vaciar|quitar|resetear)\s+(?:el\s+|la\s+)?(?:buscador|busqueda|filtro|busqueda\s+de\s+materiales)$/.test(t)
    || /^(?:mostrar|ver)\s+todos(?:\s+los\s+materiales)?$/.test(t)) {
    return { accion: 'limpiarBuscador' };
  }
  if (/^(?:agregar|cargar|volcar|pasar|meter)\s+(?:los\s+|las\s+)?(?:materiales\s+)?(?:seleccionados|marcados|elegidos)(?:\s+a\s+la\s+orden)?$/.test(t)) {
    return { accion: 'volcarSeleccionados' };
  }

  const m = raw.match(/^(?:por\s+favor\s+)?(?:buscar|busca|buscame|búscame|busque|filtrar|filtra|filtrame|fíltrame)(?:\s+en\s+(?:el\s+)?(?:buscador|cat[aá]logo|inventario))?(?:\s+(?:material(?:es)?|art[ií]culos?|productos?))?(?:\s+por)?[\s,:;.!\-–—]+(.+)$/i);
  if (m) {
    let termino = m[1].replace(/^[,;:.!?¿¡\-–—\s]+|[,;:.!?¿¡\-–—\s]+$/g, '').trim();
    termino = termino
      .replace(/^(?:el|la|los|las|un|una|unos|unas)\s+(?=\S)/i, '')
      .replace(/\b(\d{1,2})\s+por\s+(\d{1,2})\b/gi, '$1x$2')
      .trim();
    if (termino.length >= 2) {
      return { accion: 'buscarCatalogo', termino };
    }
  }
  return null;
}

function esComandoCortoDeControlVoz(texto) {
  if (!texto) return false;
  if (detectarDetenerDictado(texto) || detectarAperturaOrdenVacia(texto) || extraerComandoBusquedaVoz(texto)) return true;
  const t = normTxt(texto).replace(/[.,;:!?¿¡]+/g, '').replace(/\s+/g, ' ').trim();
  return /^(?:generar|guardar|imprimir|cancelar|cerrar|vaciar|quitar|borrar|deshacer|sin\s+frente|frente\s+\S+(?:\s+[a-z])?|requiere\s+devolucion|no\s+requiere\s+devolucion|cambiar\s+cantidad\s+a\s+.+)$/.test(t);
}

function interpretarComandoVozEnOrden(texto, contratosObj, responsablesConocidos = []) {
  const raw = String(texto || '').trim();
  if (!raw) return null;
  const t = normTxt(raw).replace(/[.,;:!?¿¡]+/g, '').replace(/\s+/g, ' ').trim();
  if (!t) return null;

  // 1. Generar / imprimir orden
  if (/^(?:generar|guardar|imprimir|finalizar|crear|listo\s+generar|terminar)\s+(?:la\s+|esta\s+)?orden(?:\s+e\s+imprimir)?$/.test(t)
    || /^(?:generar\s+e\s+imprimir|imprimir\s+la\s+orden|listo\s+imprime|listo\s+guarda)$/.test(t)) {
    return { accion: 'generarOrden' };
  }

  // 2. Cancelar / cerrar orden
  if (/^(?:cancelar|cerrar|descartar|salir\s+de)\s+(?:la\s+|esta\s+)?orden$/.test(t)) {
    return { accion: 'cancelarOrden' };
  }

  // 3. Vaciar lista
  if (/^(?:vaciar|limpiar|borrar\s+todos?|quitar\s+todos?)\s+(?:la\s+|los\s+)?(?:lista|materiales|renglones|items)$/.test(t)) {
    return { accion: 'vaciarLista' };
  }

  // 4. Quitar último renglón
  if (/^(?:quitar|borrar|eliminar|sacar|deshacer)(?:\s+el)?\s+(?:ultimo|ultima|anterior|renglon\s+anterior)$/.test(t) || t === 'deshacer') {
    return { accion: 'quitarUltimo' };
  }

  // 4b. Buscar en el catálogo rápido de la orden / limpiar buscador / volcar seleccionados
  const cmdBusq = extraerComandoBusquedaVoz(raw);
  if (cmdBusq) return cmdBusq;

  // 5. Cambiar cantidad del último renglón (solo si el resto es número + unidad opcional)
  const mCant = t.match(/^(?:cambiar(?:\s+la)?\s+cantidad\s+a|cambiar\s+a|poner|ponle|pon|corregir\s+a|que\s+sean|mejor|en\s+vez\s+de\s+eso)\s+(.+)$/);
  if (mCant) {
    const tail = mCant[1].trim();
    const mNumUni = tail.match(/^(.+?)(?:\s+(metros?|mts?|ml|m|rollos?|rll|unidades?|unds?|und))?$/);
    if (mNumUni) {
      const n = parsearNumeroHablado(mNumUni[1]);
      if (Number.isFinite(n) && n > 0) {
        const uRaw = mNumUni[2] || '';
        const unidad = /^roll|^rll/.test(uRaw) ? 'rollo' : (/^metr|^mt|^ml|^m$/.test(uRaw) ? 'metro' : '');
        return { accion: 'cambiarCantidadUltimo', cantidad: n, unidad };
      }
    }
  }

  // 6. Requiere devolución en el último renglón
  if (/^(?:no\s+requiere|quitar|sin)\s+devolucion$/.test(t)) return { accion: 'reqDevolucionUltimo', valor: false };
  if (/^(?:requiere|marcar(?:\s+como)?|con)\s+devolucion$/.test(t)) return { accion: 'reqDevolucionUltimo', valor: true };

  // 7. Cambiar tipo de orden
  const mTipo = t.match(/^(?:cambiar(?:\s+el)?\s+(?:tipo\s+)?a|tipo(?:\s+de\s+orden)?|es\s+una?|pasar\s+a)\s+(salida|entrada|pedido|devolucion)$/);
  if (mTipo) {
    return { accion: 'tipo', tipo: mTipo[1] === 'pedido' ? 'entrada' : mTipo[1] };
  }

  // 8. Quitar material por nombre (excluyendo palabras reservadas de cabecera)
  const mQuitarNom = t.match(/^(?:quitar|borrar|eliminar|sacar)\s+(?:el\s+|la\s+|los\s+|las\s+)?(.+)$/);
  if (mQuitarNom) {
    const obj = mQuitarNom[1].trim();
    if (obj && !/^(?:frente|responsable|nota|ultimo|ultima|anterior|todos?|todo|lista|materiales|devolucion)$/.test(obj)) {
      return { accion: 'quitarPorNombre', consulta: obj };
    }
  }

  // 9. Cabecera pura
  if (/^(?:sin\s+frente|quitar\s+frente|borrar\s+frente|limpiar\s+frente)$/.test(t)) {
    return { accion: 'frente', valor: '' };
  }
  const rePalabrasMat = /\b(?:responsable|encargado|nota|observacion|proveedor|caja|cajas|cable|tubo|tubos|metro|metros|rollo|rollos|tapa|chazo|chazos|conector|conectores|grapa|grapas|extintor|cinta|breaker|tablero|escalera)\b/i;

  const mFrentePuro = raw.replace(/[.,;:!?¿¡]+/g, '').trim().match(/^(?:para\s+el\s+|al\s+|poner\s+|cambiar\s+)?(?:frente(?:\s+de\s+obra)?|intervenci[oó]n)\s+(?:n[uú]mero\s+|nro\s+)?(.+)$/i);
  if (mFrentePuro) {
    const fTail = mFrentePuro[1].trim();
    const nPalabras = fTail.split(/\s+/).length;
    if (nPalabras <= 3 && !rePalabrasMat.test(normTxt(fTail))) {
      const fRes = resolverFrenteHablado(fTail, contratosObj);
      return { accion: 'frente', valor: fRes, crudo: fTail };
    }
  }

  if (/^(?:sin\s+responsable|quitar\s+responsable|borrar\s+responsable|limpiar\s+responsable)$/.test(t)) {
    return { accion: 'responsable', modo: 'limpiar' };
  }
  const mRespAdd = raw.replace(/[.,;:!?¿¡]+/g, '').trim().match(/^(?:agregar|a[ñn]adir|otro|nuevo)\s+responsable\s+(.+)$/i);
  if (mRespAdd && !/\d/.test(mRespAdd[1]) && !rePalabrasMat.test(normTxt(mRespAdd[1]))) {
    return { accion: 'responsable', modo: 'agregar', nombre: resolverNombreResponsableHablado(mRespAdd[1], responsablesConocidos) };
  }
  const mResp = raw.replace(/[.,;:!?¿¡]+/g, '').trim().match(/^(?:responsable|encargado|entregar\s+a|recibe|a\s+nombre\s+de)\s+(.+)$/i);
  if (mResp && !/\d/.test(mResp[1]) && !/\b(?:frente|nota|proveedor)\b/i.test(normTxt(mResp[1])) && !rePalabrasMat.test(normTxt(mResp[1]))) {
    return { accion: 'responsable', modo: 'reemplazar', nombre: resolverNombreResponsableHablado(mResp[1], responsablesConocidos) };
  }
  const mParaResp = raw.replace(/[.,;:!?¿¡]+/g, '').trim().match(/^para\s+(.+)$/i);
  if (mParaResp) {
    const pTail = mParaResp[1].trim();
    const pNorm = normTxt(pTail);
    if (
      pTail.split(/\s+/).length <= 4
      && !/\d/.test(pTail)
      && !/^(?:el\s+frente|frente|la\s+orden|esta\s+orden|mi|el\s+almacen|almacen)\b/.test(pNorm)
      && !rePalabrasMat.test(pNorm)
    ) {
      return { accion: 'responsable', modo: 'reemplazar', nombre: resolverNombreResponsableHablado(pTail, responsablesConocidos) };
    }
  }

  const mProv = raw.replace(/[.,;:!?¿¡]+/g, '').trim().match(/^(?:del\s+)?proveedor\s+(.+)$/i);
  if (mProv && mProv[1].trim().length >= 2 && !rePalabrasMat.test(normTxt(mProv[1]))) {
    return { accion: 'proveedor', valor: capitalizarNombrePropio(mProv[1]) };
  }

  const mNotaAdd = raw.trim().match(/^(?:agregar|a[ñn]adir)\s+(?:una\s+)?nota\s*[:,-]?\s+(.+)$/i);
  if (mNotaAdd) return { accion: 'nota', modo: 'agregar', valor: mNotaAdd[1].trim() };
  const mNota = raw.trim().match(/^(?:poner\s+)?(?:nota|observaci[oó]n|observaciones)\s*[:,-]?\s+(.+)$/i);
  if (mNota) return { accion: 'nota', modo: 'reemplazar', valor: mNota[1].trim() };

  // 10. Extracción combinada (cabecera + materiales) o dictado puro de materiales
  let resto = raw;
  let frenteExt = '';
  const responsablesExt = [];
  let notaExt = '';

  const mNotaEmb = resto.match(/(?:^|[\s,;])(?:nota|observaci[oó]n|observaciones)\s*[:,-]?\s+(.+)$/i);
  if (mNotaEmb && mNotaEmb.index !== undefined && mNotaEmb.index > 0) {
    notaExt = mNotaEmb[1].trim();
    resto = resto.slice(0, mNotaEmb.index).trim();
  }

  const mFrenteEmb = resto.match(/(?:^|[\s,;])(?:para\s+el\s+|al\s+)?frente(?:\s+de\s+obra)?\s+(?:n[uú]mero\s+|nro\s+)?([a-z0-9]+(?:\s+(?:a|b|c|d|e))?)(?=\s|$|[,;])/i);
  if (mFrenteEmb) {
    const candCompleto = mFrenteEmb[1].trim();
    let fRes = resolverFrenteHablado(candCompleto, contratosObj);
    let textoUsado = mFrenteEmb[0];
    if (!fRes && candCompleto.includes(' ')) {
      const primerTok = candCompleto.split(/\s+/)[0];
      const fCorto = resolverFrenteHablado(primerTok, contratosObj);
      if (fCorto) {
        fRes = fCorto;
        textoUsado = mFrenteEmb[0].replace(new RegExp(`${candCompleto}$`, 'i'), primerTok);
      }
    }
    if (fRes) {
      frenteExt = fRes;
      resto = resto.replace(textoUsado, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  const mRespEmb = resto.match(/(?:^|[\s,;])(?:responsable|encargado|entregar\s+a)\s*[:,-]?\s*([a-záéíóúñ]+(?:\s+[a-záéíóúñ]+){0,2})/i);
  if (mRespEmb) {
    const palabrasCorte = new Set([
      'y', 'e', 'con', 'nota', 'frente', 'proveedor', 'un', 'uno', 'una', 'dos', 'tres', 'cuatro', 'cinco',
      'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'quince', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'cien',
      'metros', 'metro', 'rollos', 'rollo', 'cajas', 'caja', 'cable', 'tubo', 'tubos', 'tapa', 'extintor', 'cinta', 'breaker'
    ]);
    const toks = mRespEmb[1].trim().split(/\s+/);
    const nomToks = [];
    for (const tk of toks) {
      if (palabrasCorte.has(normTxt(tk))) break;
      nomToks.push(tk);
    }
    if (nomToks.length > 0) {
      responsablesExt.push(resolverNombreResponsableHablado(nomToks.join(' '), responsablesConocidos));
      const reExacto = new RegExp(`(?:^|[\\s,;])(?:responsable|encargado|entregar\\s+a)\\s*[:,-]?\\s*${nomToks.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}`, 'i');
      resto = resto.replace(reExacto, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  const restoLimpio = resto.replace(/^[,;:\-\s]+|[,;:\-\s]+$/g, '').trim();
  const resMat = restoLimpio.length >= 2 ? interpretarListaTextoRapida(restoLimpio) : { items: [], noReconocidos: [] };

  if (frenteExt || responsablesExt.length > 0 || notaExt || resMat.items.length > 0) {
    return {
      accion: 'aplicarLote',
      frente: frenteExt,
      responsables: responsablesExt,
      nota: notaExt,
      items: resMat.items,
      noReconocidos: resMat.noReconocidos
    };
  }
  return null;
}

function procesarConsultaStockLocal(texto) {
  const t = normTxt(texto || '').replace(/[.,;:!?¿¡]+/g, '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (!/^(?:cuanto|cuantos|cuantas|que\s+stock|stock|existencia|existencias|cuanto\s+queda|cuantos\s+quedan|hay|tenemos|disponible|disponibles)\b/.test(t)) {
    return null;
  }
  let q = t
    .replace(/^(?:cuanto|cuantos|cuantas)\s+(?:hay|quedan|queda|tenemos|disponibles?)?\s*(?:de\s+)?/, '')
    .replace(/^(?:que\s+stock\s+hay|stock|existencias?|disponibles?)\s*(?:de\s+)?/, '')
    .replace(/^(?:hay|tenemos)\s+(?:de\s+|algun(?:a|os|as)?\s+)?/, '')
    .replace(/\s+(?:en\s+stock|en\s+bodega|en\s+almacen|en\s+el\s+almacen|disponibles?|quedan?|actualmente|hoy)$/, '')
    .trim();
  if (!q || q.length < 2) return null;

  let encontrados = (estado.materiales || []).filter((m) => coincideBusquedaFlexible(m, q));
  if (encontrados.length === 0) {
    const dif = buscarMaterialInteligente(q, q);
    if (dif && dif.material) encontrados = [dif.material];
  }
  if (encontrados.length === 0) {
    return { ok: true, mensaje: `No encontré "${q}" en el inventario actual.` };
  }
  const lineas = encontrados.slice(0, 6).map((m) => `• ${m.nombre}: ${formatearStockCompacto(m)}`);
  const extra = encontrados.length > 6 ? `\n(+${encontrados.length - 6} coincidencias más en Inventario)` : '';
  return { ok: true, mensaje: `📦 Stock actual:\n${lineas.join('\n')}${extra}` };
}

// --- Navegacion y apertura de vistas local instantanea (0 ms) ---
function intentarNavLocal(texto) {
  const t = normTxt(texto).replace(/[.,;:!?¿¡]+/g, '').trim();

  if (/^(?:abre|abrir|iniciar)?\s*(?:el\s+)?(?:escaner|lector)\s*(?:de\s+)?(?:ia|listas?|fotos?)?$/.test(t)) {
    agregarAlHistorial('usuario', texto);
    agregarAlHistorial('agente', 'Abrí el Escáner IA de listas y facturas.');
    actualizarPanel();
    modalEscanearListaIA();
    return true;
  }

  const regexNav = /^(?:abre|abrir|ve a|ve al|muestra|muestrame|ir a|ir al|vamos a|llevame a|abreme)\s+(.+)$/;
  const match = t.match(regexNav);
  if (!match) return false;
  const destino = match[1].trim();
  const vista = ALIAS_VISTAS[destino] || destino;
  const btn = document.querySelector(`.menu-item[data-vista="${vista}"]`);
  if (!btn) return false;
  btn.click();
  agregarAlHistorial('usuario', texto);
  agregarAlHistorial('agente', `Abrí ${TITULOS[vista] || vista}.`);
  actualizarPanel();
  return true;
}

// --- Enrutador principal local (0 ms): se ejecuta SIEMPRE antes de consultar a Gemini ---
function procesarComandoLocalRapido(texto) {
  const limpio = String(texto || '').trim();
  if (!limpio) return false;

  // 1. Detener dictado por voz
  if (detectarDetenerDictado(limpio)) {
    if (controlVoz.detener) controlVoz.detener(false);
    mostrarFeedbackEnOrden('🔇 Dictado detenido', 'ok');
    agregarAlHistorial('usuario', limpio);
    agregarAlHistorial('agente', 'Listo, detuve el dictado de voz.');
    actualizarPanel();
    toast('Dictado detenido', 'ok');
    return true;
  }

  // 2. Abrir nueva orden TOTALMENTE EN BLANCO (sin recuperar borrador ni historial viejo)
  const apertura = detectarAperturaOrdenVacia(limpio);
  if (apertura) {
    if (!puedeEditar()) {
      agregarAlHistorial('usuario', limpio);
      agregarAlHistorial('agente', '👁️ Tu cuenta es de Solo lectura. Puedes consultarme existencias o movimientos, pero solo el almacenista puede crear órdenes.');
      actualizarPanel();
      return true;
    }
    const tipoOrd = apertura.tipo || 'salida';
    const vistaActual = document.querySelector('.menu-item.active')?.dataset?.vista || '';
    if (vistaActual !== 'ordenes') {
      const btnOrd = document.querySelector('.menu-item[data-vista="ordenes"]');
      if (btnOrd) btnOrd.click();
    }
    agregarAlHistorial('usuario', limpio);
    asistente.ultimoFeedbackOrden = `✅ Orden de ${tipoOrd} abierta en blanco · Dicta frente, responsable o materiales`;
    asistente.ultimoFeedbackTipo = 'ok';
    modalOrden(tipoOrd, { vacia: true, items: [], aviso: '' });
    if (asistente.escuchando) {
      const pEl = document.querySelector('.ai-panel');
      if (pEl) pEl.classList.remove('visible');
      asistente.panelVisible = false;
    }
    mostrarFeedbackEnOrden(asistente.ultimoFeedbackOrden, 'ok');
    sincronizarBarraDictadoOrden();
    agregarAlHistorial('agente', `Listo, abrí una nueva orden de ${tipoOrd} en blanco. Sigue dictando.`);
    actualizarPanel();
    return true;
  }

  // 3. Comandos en vivo dentro de una orden abierta
  const vAct = ventanas.activa;
  const modalAbierto = $('#modal') && !$('#modal').hidden;
  if (vAct && vAct.comandoVozEnOrden && modalAbierto) {
    const cmd = interpretarComandoVozEnOrden(limpio, obtenerContratos(), responsablesExistentes());
    if (cmd) {
      const res = vAct.comandoVozEnOrden(cmd);
      mostrarFeedbackEnOrden(res.mensaje, res.tipoMsg || (res.ok ? 'ok' : 'warn'));
      agregarAlHistorial('usuario', limpio);
      agregarAlHistorial('agente', res.mensaje);
      actualizarPanel();
      toast(res.mensaje, res.ok ? 'ok' : 'error');
      return true;
    }
  }

  // 3b. Comando "buscar ..." / "busca ..." en kit abierto o en Inventario
  const cmdBusqFuera = extraerComandoBusquedaVoz(limpio);
  if (cmdBusqFuera && (cmdBusqFuera.accion === 'buscarCatalogo' || cmdBusqFuera.accion === 'limpiarBuscador')) {
    const term = cmdBusqFuera.accion === 'limpiarBuscador' ? '' : cmdBusqFuera.termino;
    if (vAct && vAct.buscarEnCatalogo && modalAbierto) {
      const r = vAct.buscarEnCatalogo(term);
      const msg = term
        ? `🔎 Buscador del kit: "${r.termino}" (${r.total} coincidencia${r.total === 1 ? '' : 's'})`
        : '🔎 Buscador del kit limpio (mostrando todos)';
      agregarAlHistorial('usuario', limpio);
      agregarAlHistorial('agente', msg);
      actualizarPanel();
      toast(msg, r.total === 0 && term ? 'error' : 'ok');
      return true;
    }
    const vistaActual = document.querySelector('.menu-item.active')?.dataset?.vista || '';
    if (vistaActual !== 'inventario') {
      const btnInv = document.querySelector('.menu-item[data-vista="inventario"]');
      if (btnInv) btnInv.click();
    }
    const selCatInv = $('#filtro-categoria');
    if (selCatInv && selCatInv.value) selCatInv.value = '';
    const inpInv = $('#buscar-material');
    if (inpInv) {
      inpInv.value = term;
      inpInv.dispatchEvent(new Event('input'));
    }
    const totalInv = (estado.materiales || []).filter((m) => !term || coincideBusquedaFlexible(m, term)).length;
    const msgInv = term
      ? `🔎 Inventario filtrado por "${term}" (${totalInv} coincidencia${totalInv === 1 ? '' : 's'})`
      : '🔎 Buscador de inventario limpio (mostrando todos)';
    agregarAlHistorial('usuario', limpio);
    agregarAlHistorial('agente', msgInv);
    actualizarPanel();
    toast(msgInv, totalInv === 0 && term ? 'error' : 'ok');
    return true;
  }

  // 4. Consulta de stock instantánea en RAM
  const consultaStock = procesarConsultaStockLocal(limpio);
  if (consultaStock) {
    agregarAlHistorial('usuario', limpio);
    agregarAlHistorial('agente', consultaStock.mensaje);
    actualizarPanel();
    if (!asistente.panelVisible) {
      toast(consultaStock.mensaje.replace(/\n/g, ' · '), 'ok');
    }
    return true;
  }

  // 5. Navegación local (vistas y escáner IA)
  return intentarNavLocal(limpio);
}

// --- Mostrar/ocultar barra de botones de Enviar / Cancelar audio ---
function mostrarBtnEnviar(visible) {
  const wrap = document.getElementById('ai-voice-actions');
  const btn = document.getElementById('ai-btn-send');
  if (wrap) {
    wrap.hidden = !visible;
    wrap.style.display = visible ? 'flex' : 'none';
  }
  if (btn) btn.hidden = !visible;
}

// --- Respaldo de audio (1 sola llamada usando modo: 'audio' de la Cloud Function) ---
async function transcribirYEnviarAudio(base64Audio, mimeTypeAudio) {
  if (asistente.procesando || !base64Audio) return;
  asistente.procesando = true;
  mostrarBtnEnviar(false);
  actualizarEstado('🧠 Interpretando tu audio...');

  try {
    const vistaActual = document.querySelector('.menu-item.active')?.dataset?.vista || 'ordenes';
    const inv = seleccionarInventarioParaAsistente('');
    const histCtx = construirHistorialLimpioParaIA();

    const resp = await fetchConTimeout(CLOUD_FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modo: 'audio',
        imagen: base64Audio,
        mimeType: mimeTypeAudio || 'audio/webm',
        inventario: inv,
        contratos: obtenerContratos(),
        vistaActual,
        historial: histCtx
      })
    }, 24000);

    if (!resp.ok) throw new Error('Error del servidor: ' + resp.status);
    const json = await resp.json();
    let textoTranscrito = String(json.transcripcion || '').trim();
    if (!textoTranscrito && json.mensaje && !/no pude leer|no entendi|lista leida/i.test(json.mensaje)) {
      textoTranscrito = String(json.mensaje).trim();
    }
    textoTranscrito = textoTranscrito.replace(/\s+\b(?:listo|enviar|eso es todo)\b[.!]*$/i, '').trim();

    asistente.procesando = false;
    if (!textoTranscrito && (!json.accion || json.accion === 'respuesta')) {
      actualizarEstado('⚠️ No se escuchó voz en el audio. Intenta hablar más cerca del micrófono.');
      toast('No se escuchó voz en la grabación', 'error');
      return;
    }

    if (textoTranscrito && procesarComandoLocalRapido(textoTranscrito)) {
      actualizarEstado();
      return;
    }

    if (textoTranscrito) {
      agregarAlHistorial('usuario', textoTranscrito);
      actualizarPanel();
    }
    await ejecutarRespuesta(json, textoTranscrito);
    actualizarEstado();
  } catch (_err) {
    asistente.procesando = false;
    const msg = 'No se pudo procesar el audio a tiempo. Intenta de nuevo.';
    agregarAlHistorial('agente', msg);
    actualizarPanel();
    actualizarEstado();
  }
}

// --- Enviar buffer acumulado ---
function enviarBuffer() {
  const texto = [asistente.buffer.trim(), asistente.ultimoInterim.trim()].filter(Boolean).join(' ').trim();
  asistente.buffer = '';
  asistente.ultimoInterim = '';
  asistente.primerPendingTs = 0;
  mostrarBtnEnviar(false);
  actualizarEstado();
  if (!texto) return false;
  if (procesarComandoLocalRapido(texto)) return true;
  enviarAGemini(texto);
  return true;
}

// --- Enviar a Gemini (usa siempre el modo de alta capacidad 8192 tokens + JSON estricto cuando se dictan materiales) ---
async function enviarAGemini(texto) {
  if (asistente.procesando) return;
  asistente.procesando = true;
  const histCtx = construirHistorialLimpioParaIA();
  agregarAlHistorial('usuario', texto);
  actualizarPanel();
  actualizarEstado('🧠 Procesando con IA...');

  try {
    const vistaActual = document.querySelector('.menu-item.active')?.dataset?.vista || 'dashboard';
    const inv = seleccionarInventarioParaAsistente(texto);
    const vAct = ventanas.activa;
    const hayOrdenAbierta = !!(vAct && vAct.aplicarDatosIA && !$('#modal').hidden);
    const histTexto = histCtx.map((h) => `${h.rol === 'usuario' ? 'Usuario' : 'Agente'}: ${h.texto}`).join('\n');

    const promptAltaCapacidad = [
      'MODO RAPIDO SIN PENSAR: Eres el asistente de voz y chat del almacenista de FVIECOM S.A.S (Rionegro).',
      'Interpreta el comando del usuario y devuelve UNICAMENTE un objeto JSON valido en una sola linea:',
      '1. Si el usuario dicta una lista de materiales o pide agregarlos a la orden (ej. "agregar a esta orden...", "8 cajas PVC 4x4 10 entradas de media...", etc.):',
      '   - Separa CADA material con su cantidad numerica en el array "items" (aunque el usuario los haya dicho seguidos sin comas).',
      '   - Busca cada material en "INVENTARIO ACTUAL" y escribe su nombre en "nombre" y su nombre exacto del inventario en "nombreInventario".',
      '   - Si dice "de media" es "1/2", "3 cuartos" es "3/4", "tres octavos" es "3/8", "cto" o "circuito" se desglosa en 3 cables (Fase color + Blanco + Verde).',
      '   - Si NO dio responsable o frente (o si pide agregarlos a la orden actual), usa "accion":"abrir_orden":',
      '     {"accion":"abrir_orden","tipo":"salida","items":[{"nombre":"...","nombreInventario":"...","cantidad":1,"unidad":"unidad"}],"responsables":[],"frente":"","nota":"","mensaje":"Listo, agregué los materiales a la orden"}',
      '   - Si dio material + cantidad + responsable + frente completo y NO está editando una orden abierta, usa "accion":"ejecutar_orden":',
      '     {"accion":"ejecutar_orden","tipo":"salida","items":[{"nombre":"...","nombreInventario":"...","cantidad":1,"unidad":"unidad"}],"responsables":["..."],"frente":"...","nota":"","mensaje":"..."}',
      '2. Si pregunta por stock o cantidad en bodega -> {"accion":"consulta","mensaje":"..."}',
      '3. Si pide ir a una vista (dashboard, inventario, movimientos, ordenes, responsables, consumo, kits, herramientas, importar, reportes, acerca) -> {"accion":"navegar","destino":"...","mensaje":"..."}',
      '4. Si conversa o falta un dato -> {"accion":"respuesta","mensaje":"..."}',
      hayOrdenAbierta ? (`Contexto: El usuario TIENE ABIERTA en pantalla una ventana de Orden de ${vAct.ordenTipo || 'salida'}.`) : '',
      histTexto ? ('Historial reciente:\n' + histTexto) : '',
      'Comando actual del usuario: ' + texto
    ].filter(Boolean).join('\n');

    // Usamos modo: 'lista' para que la Cloud Function active maxOutputTokens: 8192 y responseMimeType: 'application/json'
    // evitando que se corte el JSON a los 2048 tokens y nunca devuelva "No entendí. Repite por favor."
    const resp = await fetchConTimeout(CLOUD_FUNCTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modo: 'lista',
        texto: promptAltaCapacidad,
        inventario: inv,
        contratos: obtenerContratos(),
        vistaActual,
        historial: []
      })
    }, 25000);

    if (!resp.ok) throw new Error('Error del servidor: ' + resp.status);
    const json = await resp.json();

    // Si el servidor devolvió un mensaje genérico de error de parseo ("No entendí" / "No pude leer"),
    // ejecutamos el desglose local de materiales de inmediato.
    if (
      (!Array.isArray(json.items) || json.items.length === 0)
      && /no entendi|no pude leer/i.test(String(json.mensaje || ''))
    ) {
      if (intentarArmarOrdenLocalSiFallaIA(texto)) return;
    }

    await ejecutarRespuesta(json, texto);
  } catch (_err) {
    if (!intentarArmarOrdenLocalSiFallaIA(texto)) {
      const msg = 'Error de comunicación. Intenta de nuevo.';
      agregarAlHistorial('agente', msg);
      actualizarPanel();
    }
  } finally {
    asistente.procesando = false;
    actualizarEstado();
  }
}

// Busca el material en el inventario usando coincidencia exacta, parcial o difusa inteligente
function resolverMaterialPorVoz(it) {
  if (!it) return null;
  if (it.materialId) {
    const porId = estado.materiales.find((m) => m.id === it.materialId);
    if (porId) return porId;
  }
  const difuso = buscarMaterialInteligente(it.nombre || it.textoOriginal || '', it.nombreInventario || '');
  if (difuso && difuso.material) return difuso.material;
  const buscado = normTxt(it.nombre || it.nombreInventario || '');
  if (!buscado) return null;
  return estado.materiales.find((m) => normTxt(m.nombre) === buscado)
    || estado.materiales.find((m) => normTxt(m.nombre).includes(buscado) || buscado.includes(normTxt(m.nombre)))
    || null;
}

// --- Ejecutar respuesta de Gemini ---
async function ejecutarRespuesta(json, textoOriginalUsuario = '') {
  if (json && Array.isArray(json.items)) {
    json.items = desglosarCircuitosIA(json.items);
  }
  let accion = json.accion;
  const mensaje = json.mensaje || '';
  const vAct = ventanas.activa;
  const ordenAbiertaEnPantalla = !!(vAct && vAct.aplicarDatosIA && !$('#modal').hidden);

  // Si viene de un comando de voz/chat y el modelo devolvió 'lista_escaneada' con items, tratarlo como 'abrir_orden'
  if (accion === 'lista_escaneada' && Array.isArray(json.items) && json.items.length > 0 && textoOriginalUsuario) {
    accion = 'abrir_orden';
  }

  if (['lista_escaneada', 'ejecutar_orden', 'abrir_orden', 'agregar_inventario'].includes(accion) && !puedeEditar()) {
    agregarAlHistorial('agente', '👁️ Tu cuenta está en modo Solo lectura. Puedes consultarme existencias, buscar materiales o navegar por las vistas, pero solo el almacenista puede modificar el inventario o crear órdenes.');
    actualizarPanel();
    return;
  }

  if (accion === 'navegar') {
    const dest = ALIAS_VISTAS[normTxt(json.destino || '')] || normTxt(json.destino || '');
    const btn = document.querySelector(`.menu-item[data-vista="${dest}"]`);
    if (btn) btn.click();
    agregarAlHistorial('agente', mensaje || `Abrí ${TITULOS[dest] || dest}.`);
    actualizarPanel();

  } else if (accion === 'lista_escaneada') {
    if (textoOriginalUsuario && intentarArmarOrdenLocalSiFallaIA(textoOriginalUsuario)) {
      return;
    }
    agregarAlHistorial('agente', mensaje || 'Lista escaneada. Revisa los renglones en pantalla.');
    actualizarPanel();
    modalEscanearListaIA({
      enOrdenActiva: !!(vAct && vAct.aplicarDatosIA),
      tipoOrden: (vAct && vAct.ordenTipo) || json.tipo || 'salida',
      alConfirmarEnOrden: (vAct && vAct.aplicarDatosIA) || null,
      respuestaInicial: json
    });

  } else if (accion === 'ejecutar_orden') {
    // Si el usuario ya tiene una ventana de orden abierta en pantalla y pidió agregar materiales (o no dio frente/responsable),
    // los agregamos directamente a la orden abierta en pantalla.
    if (ordenAbiertaEnPantalla && (!json.frente || !Array.isArray(json.responsables) || json.responsables.length === 0 || /agrega|a esta orden/i.test(textoOriginalUsuario))) {
      const itemsResueltos = (json.items || []).map((it) => {
        const mat = resolverMaterialPorVoz(it);
        return {
          materialId: mat ? mat.id : '',
          cantidad: Number(it.cantidad) || 1,
          unidad: resolverUnidadSolicitadaIA(it, mat),
          reqDevolucion: !!(it.reqDevolucion || (mat && mat.esHerramienta))
        };
      }).filter((x) => x.materialId);
      if (itemsResueltos.length > 0) {
        vAct.aplicarDatosIA({
          tipo: json.tipo || vAct.ordenTipo,
          frente: json.frente,
          proveedor: json.proveedor,
          responsables: json.responsables,
          nota: json.nota,
          items: itemsResueltos
        });
        agregarAlHistorial('agente', `Listo, agregué ${itemsResueltos.length} material(es) a la orden que tienes abierta.`);
        actualizarPanel();
        return;
      }
    }
    await ejecutarOrden(json);

  } else if (accion === 'abrir_orden') {
    const tipo = json.tipo || (vAct && vAct.ordenTipo) || 'salida';
    const items = (json.items || []).map((it) => {
      const mat = resolverMaterialPorVoz(it);
      return {
        materialId: mat ? mat.id : '',
        cantidad: Number(it.cantidad) || 1,
        unidad: resolverUnidadSolicitadaIA(it, mat),
        reqDevolucion: !!(it.reqDevolucion || (mat && mat.esHerramienta))
      };
    });
    const itemsConMat = items.filter((x) => x.materialId);

    // Si hay algún material dictado que no existe aún en el inventario, o si todos existen y hay una orden abierta:
    if (ordenAbiertaEnPantalla && itemsConMat.length > 0) {
      vAct.aplicarDatosIA({
        tipo: json.tipo || vAct.ordenTipo,
        frente: json.frente,
        proveedor: json.proveedor,
        responsables: json.responsables,
        nota: json.nota,
        items: itemsConMat
      });
      agregarAlHistorial('agente', `Listo, agregué ${itemsConMat.length} material(es) a la orden que tienes en pantalla.`);
      actualizarPanel();
      return;
    }

    if (itemsConMat.length === 0 && Array.isArray(json.items) && json.items.length > 0) {
      // Si los materiales dictados son nuevos o no coincidieron con el catálogo, abrimos el verificador IA para crearlos/vincularlos
      modalEscanearListaIA({
        enOrdenActiva: ordenAbiertaEnPantalla,
        tipoOrden: tipo,
        alConfirmarEnOrden: ordenAbiertaEnPantalla ? vAct.aplicarDatosIA : null,
        respuestaInicial: json
      });
      agregarAlHistorial('agente', 'Algunos materiales no están en el inventario con ese nombre. Te los cargué en el verificador IA para vincularlos o crearlos.');
      actualizarPanel();
      return;
    }

    const precarga = {
      frente: json.frente || '',
      proveedor: json.proveedor || '',
      responsable: (json.responsables && json.responsables[0]) || '',
      responsables: (json.responsables || []).map((n) => ({ nombre: n, whatsapp: buscarWhatsappResp(n) })),
      nota: json.nota || '',
      items: itemsConMat.length ? itemsConMat : [{ materialId: '', cantidad: '' }]
    };
    const vistaActual = document.querySelector('.menu-item.active')?.dataset?.vista || '';
    if (vistaActual !== 'ordenes') {
      const btnOrd = document.querySelector('.menu-item[data-vista="ordenes"]');
      if (btnOrd) btnOrd.click();
    }
    modalOrden(tipo, precarga);
    agregarAlHistorial('agente', mensaje || `Abrí la orden con ${itemsConMat.length} material(es) para que la revises.`);
    actualizarPanel();

  } else if (accion === 'consulta' || accion === 'respuesta') {
    if (/no entendi|no pude leer/i.test(mensaje) && textoOriginalUsuario && intentarArmarOrdenLocalSiFallaIA(textoOriginalUsuario)) {
      return;
    }
    agregarAlHistorial('agente', mensaje);
    actualizarPanel();

  } else if (accion === 'agregar_inventario') {
    const it = (json.items && json.items[0]) || {};
    const prefill = {
      nombre: it.nombre || '', cantidad: it.cantidad || '',
      unidad: it.unidad || 'unidad', esHerramienta: !!it.esHerramienta,
      serial: it.serial || ''
    };
    modalMaterial(null, prefill);
    agregarAlHistorial('agente', mensaje || 'Abrí formulario de material.');
    actualizarPanel();

  } else if (mensaje) {
    agregarAlHistorial('agente', mensaje);
    actualizarPanel();
  }
}

// --- Ejecutar orden directo ---
async function ejecutarOrden(json) {
  if (!exigirPermisoEdicion()) return;
  const tipo = json.tipo || 'salida';
  const mensaje = json.mensaje || '';
  try {
    const items = (json.items || []).map((it) => {
      const mat = resolverMaterialPorVoz(it);
      const cant = Number(it.cantidad) || 1;
      const uni = resolverUnidadSolicitadaIA(it, mat);
      const esDual = !!(mat && soportaConversionRolloMetro(mat));
      const cantBase = mat ? convertirAUnidadBase(mat, cant, uni) : cant;
      return {
        materialId: mat ? mat.id : '',
        materialNombre: mat ? mat.nombre : it.nombre,
        cantidad: cant,
        unidad: uni,
        cantidadUnidadBase: cantBase,
        unidadBase: mat ? mat.unidad : uni,
        metrosPorRollo: esDual ? obtenerMetrosPorRollo(mat) : null,
        reqDevolucion: !!(it.reqDevolucion || (mat && mat.esHerramienta)),
        devuelto: false
      };
    }).filter((it) => it.materialId);

    if (items.length === 0) {
      const precarga = {
        frente: json.frente || '',
        responsable: (json.responsables && json.responsables[0]) || '',
        responsables: (json.responsables || []).map((n) => ({ nombre: n, whatsapp: buscarWhatsappResp(n) })),
        nota: json.nota || '',
        items: [{ materialId: '', cantidad: '', unidad: '' }]
      };
      modalOrden(tipo, precarga);
      const msg = 'No pude resolver los materiales exactos. Abrí el formulario para que completes.';
      agregarAlHistorial('agente', msg);
      actualizarPanel();
      return;
    }

    if (tipo === 'salida') {
      const reqPorMat = {};
      for (const it of items) {
        reqPorMat[it.materialId] = roundPrec((reqPorMat[it.materialId] || 0) + (Number(it.cantidadUnidadBase) || 0), 8);
      }
      for (const matId of Object.keys(reqPorMat)) {
        const mat = estado.materiales.find((m) => m.id === matId);
        if (mat && reqPorMat[matId] > (Number(mat.cantidad) || 0) + 1e-6) {
          const msg = `Stock insuficiente de "${mat.nombre}". Disponible: ${formatearStockCompacto(mat)}. Te abro la orden para ajustar.`;
          agregarAlHistorial('agente', msg);
          actualizarPanel();
          toast(msg, 'error');
          modalOrden(tipo, {
            aviso: `⚠️ Ajusta las cantidades con stock insuficiente antes de generar.`,
            frente: json.frente || '',
            responsable: (json.responsables && json.responsables[0]) || '',
            responsables: (json.responsables || []).map((n) => ({ nombre: n, whatsapp: buscarWhatsappResp(n) })),
            nota: json.nota || '',
            items
          });
          return;
        }
      }
    }

    const frenteVal = (json.frente || '').trim();
    const responsablePrincipal = (json.responsables && json.responsables[0]) || '';
    const responsablesArr = (json.responsables || []).map((n) => ({ nombre: n, whatsapp: buscarWhatsappResp(n) }));

    const orden = await registrarOrden({
      tipo,
      frente: frenteVal,
      contrato: contratoDeFrente(frenteVal),
      proveedor: (json.proveedor || '').trim(),
      responsable: responsablePrincipal,
      responsables: responsablesArr,
      nota: json.nota || '',
      usuario: nombreUsuario(),
      items,
      fecha: null,
      catalogoMaterialesMap: mapaCatalogoTableros(items)
    });

    if (tipo === 'salida') {
      for (const it of items) {
        const mat = estado.materiales.find((m) => m.id === it.materialId);
        if (mat && mat.esHerramienta) {
          await actualizarHerramientaDespacho(it.materialId, responsablePrincipal, frenteVal, 'salida');
        }
      }
    }

    const resumen = items.map((it) => `${fmtNum(it.cantidad)} ${it.unidad} de ${it.materialNombre}`).join(', ');
    const msg = mensaje || `Listo: ${resumen}. Orden ${orden.numero}.`;
    toast(msg, 'ok');
    agregarAlHistorial('agente', msg);
    actualizarPanel();
  } catch (e) {
    const msg = 'Error al ejecutar: ' + e.message;
    toast(msg, 'error');
    agregarAlHistorial('agente', msg);
    actualizarPanel();
  }
}

// Enviar archivo/foto desde el botón de cámara del asistente o al pegar en el chat
async function procesarImagenEnAsistente(fileOrDataUrl) {
  if (!exigirPermisoEdicion()) return;
  const vAct = ventanas.activa;
  modalEscanearListaIA({
    enOrdenActiva: !!(vAct && vAct.aplicarDatosIA),
    tipoOrden: (vAct && vAct.ordenTipo) || 'salida',
    alConfirmarEnOrden: (vAct && vAct.aplicarDatosIA) || null,
    archivoInicial: fileOrDataUrl
  });
}

function initAsistente() {
  const style = document.createElement('style');
  style.textContent = `
    .ai-widget { position:fixed; bottom:24px; right:24px; z-index:9999; user-select:none; }
    .ai-fab-group { display:flex; flex-direction:column-reverse; align-items:center; gap:10px; }
    .ai-fab-main { width:60px; height:60px; border-radius:50%; border:2px solid rgba(0,200,255,0.35); background:rgba(4,18,43,0.92); backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px); color:#00c8ff; font-size:26px; display:flex; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 4px 20px rgba(0,200,255,0.3), inset 0 0 20px rgba(0,200,255,0.05); transition:all 0.25s ease; position:relative; }
    .ai-fab-main:hover { transform:scale(1.08); box-shadow:0 6px 30px rgba(0,200,255,0.5), inset 0 0 30px rgba(0,200,255,0.08); }
    .ai-fab-main.activo { animation:ai-breathe 2s ease-in-out infinite; }
    .ai-fab-mic, .ai-fab-cam { width:46px; height:46px; border-radius:50%; border:1.5px solid rgba(0,200,255,0.25); background:rgba(4,18,43,0.88); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); color:#e8edf5; font-size:20px; display:flex; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 3px 14px rgba(0,0,0,0.4); transition:all 0.25s ease; opacity:0; transform:scale(0.5) translateY(10px); pointer-events:none; }
    .ai-fab-group.expanded .ai-fab-mic, .ai-fab-group.expanded .ai-fab-cam { opacity:1; transform:scale(1) translateY(0); pointer-events:auto; }
    .ai-fab-mic:hover, .ai-fab-cam:hover { transform:scale(1.1) translateY(0); border-color:rgba(0,200,255,0.6); }
    .ai-fab-mic.grabando { background:rgba(255,84,112,0.25); border-color:rgba(255,84,112,0.6); color:#ff5470; animation:ai-ripple-red 1.2s ease-in-out infinite; }

    .ai-panel { position:fixed; bottom:100px; right:24px; z-index:9998; width:390px; max-width:calc(100vw - 32px); background:rgba(4,18,43,0.92); backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); border:1px solid rgba(0,200,255,0.28); border-radius:18px; box-shadow:0 12px 50px rgba(0,0,0,0.65), 0 0 30px rgba(0,200,255,0.1); display:none; flex-direction:column; overflow:hidden; transition:all 0.25s ease; }
    .ai-panel.visible { display:flex; }
    .ai-panel.minimized .ai-panel-body, .ai-panel.minimized .ai-panel-status, .ai-panel.minimized .ai-panel-inputbar { display:none; }
    .ai-panel-header { display:flex; align-items:center; justify-content:space-between; padding:11px 15px; background:linear-gradient(135deg, rgba(0,200,255,0.12), rgba(13,110,253,0.08)); border-bottom:1px solid rgba(0,200,255,0.14); cursor:move; }
    .ai-panel-title { font-size:13px; font-weight:700; color:#00c8ff; display:flex; align-items:center; gap:6px; }
    .ai-panel-btns { display:flex; gap:4px; }
    .ai-panel-btn { width:26px; height:26px; border-radius:8px; border:none; background:rgba(255,255,255,0.06); color:#7a8ba5; font-size:13px; cursor:pointer; display:flex; align-items:center; justify-content:center; transition:all 0.2s ease; }
    .ai-panel-btn:hover { background:rgba(255,255,255,0.14); color:#e8edf5; }
    .ai-panel-body { flex:1; max-height:260px; overflow-y:auto; padding:12px 14px; display:flex; flex-direction:column; gap:8px; scroll-behavior:smooth; }
    .ai-panel-status { padding:8px 14px; border-top:1px solid rgba(0,200,255,0.1); font-size:12px; color:#7a8ba5; min-height:32px; display:flex; align-items:center; }
    .ai-panel-inputbar { display:flex; gap:6px; padding:8px 12px 10px; border-top:1px solid rgba(255,255,255,0.07); background:rgba(2,10,26,0.6); align-items:center; }
    .ai-panel-inputbar input { flex:1; min-width:0; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.14); border-radius:10px; padding:7px 10px; color:#fff; font-size:12.5px; outline:none; }
    .ai-panel-inputbar input:focus { border-color:#00c8ff; }
    .ai-panel-iconbtn { width:34px; height:34px; border-radius:10px; border:1px solid rgba(0,200,255,0.3); background:rgba(0,200,255,0.1); color:#7dd3fc; cursor:pointer; display:flex; align-items:center; justify-content:center; font-size:15px; flex:none; transition:all 0.2s ease; }
    .ai-panel-iconbtn:hover { background:rgba(0,200,255,0.24); color:#fff; }
    .ai-panel-iconbtn.grabando { background:rgba(255,84,112,0.28); border-color:rgba(255,84,112,0.75); color:#ff5470; animation:ai-ripple-red 1.2s ease-in-out infinite; }
    .ai-btn-send { margin:8px 14px; padding:8px 16px; border:none; border-radius:20px; background:linear-gradient(135deg, #00c8ff, #0d6efd); color:#fff; font-size:13px; font-weight:600; cursor:pointer; transition:all 0.3s ease; box-shadow:0 3px 12px rgba(0,200,255,0.3); }
    .ai-btn-send:hover { transform:scale(1.04); box-shadow:0 4px 16px rgba(0,200,255,0.5); }
    .ai-bubble { max-width:85%; padding:8px 12px; border-radius:12px; font-size:12.5px; line-height:1.5; word-break:break-word; }
    .ai-bubble-user { align-self:flex-end; background:rgba(0,200,255,0.15); color:#c8efff; border-bottom-right-radius:4px; }
    .ai-bubble-agent { align-self:flex-start; background:rgba(255,255,255,0.06); color:#e8edf5; border-bottom-left-radius:4px; }
    .ai-status-thinking { display:flex; align-items:center; gap:4px; }
    .ai-dot { width:6px; height:6px; border-radius:50%; background:#00c8ff; animation:ai-dots 1.4s ease-in-out infinite; }
    .ai-dot:nth-child(2) { animation-delay:0.2s; }
    .ai-dot:nth-child(3) { animation-delay:0.4s; }
    .ai-status-listening { display:flex; align-items:center; gap:3px; }
    .ai-bar { width:3px; height:12px; border-radius:2px; background:#00c8ff; animation:ai-bars 0.8s ease-in-out infinite; }
    .ai-bar:nth-child(2) { animation-delay:0.1s; }
    .ai-bar:nth-child(3) { animation-delay:0.2s; }
    .ai-bar:nth-child(4) { animation-delay:0.3s; }
    .ai-bar:nth-child(5) { animation-delay:0.4s; }
    @keyframes ai-breathe { 0%,100%{ box-shadow:0 4px 20px rgba(0,200,255,0.3); } 50%{ box-shadow:0 6px 35px rgba(0,200,255,0.55); } }
    @keyframes ai-ripple-red { 0%{ box-shadow:0 0 0 0 rgba(255,84,112,0.5); } 70%{ box-shadow:0 0 0 12px rgba(255,84,112,0); } 100%{ box-shadow:0 0 0 0 rgba(255,84,112,0); } }
    @keyframes ai-dots { 0%,80%,100%{ transform:scale(0.6); opacity:0.4; } 40%{ transform:scale(1); opacity:1; } }
    @keyframes ai-bars { 0%,100%{ height:4px; opacity:0.4; } 50%{ height:14px; opacity:1; } }
    @media (max-width:600px) {
      .ai-widget { bottom:16px; right:16px; }
      .ai-panel { bottom:80px; right:12px; width:calc(100vw - 24px); max-width:calc(100vw - 24px); }
    }
  `;
  document.head.appendChild(style);

  const widget = document.createElement('div');
  widget.className = 'ai-widget';
  widget.innerHTML = `
    <div class="ai-fab-group expanded">
      <div class="ai-fab-main" title="Abrir Asistente IA FVIECOM">🧠</div>
      <div class="ai-fab-mic" title="Hablar por micrófono">🎤</div>
      <div class="ai-fab-cam" title="Escanear lista escrita a mano / foto">📷</div>
    </div>`;
  document.body.appendChild(widget);

  const panel = document.createElement('div');
  panel.className = 'ai-panel';
  panel.innerHTML = `
    <div class="ai-panel-header">
      <div class="ai-panel-title">🤖 Agente FVIECOM</div>
      <div class="ai-panel-btns">
        <button class="ai-panel-btn ai-btn-min" title="Minimizar">▬</button>
        <button class="ai-panel-btn ai-btn-close" title="Cerrar">✕</button>
      </div>
    </div>
    <div class="ai-panel-body"></div>
    <div class="ai-panel-status"><span class="ai-status-text">Toca el micrófono 🎤 para hablar o escribe abajo</span></div>
    <div id="ai-voice-actions" hidden style="display:none;gap:8px;padding:8px 14px 4px;align-items:center">
      <button type="button" class="ai-btn-send" id="ai-btn-send" style="flex:1;margin:0">✈️ Enviar ahora</button>
      <button type="button" class="btn-ghost" id="ai-btn-cancel-voice" style="padding:8px 12px;border-radius:20px;font-size:12px">✖ Cancelar</button>
    </div>
    <div class="ai-panel-inputbar">
      <button type="button" class="ai-panel-iconbtn" id="ai-chat-cam" title="Escanear foto o lista escrita a mano">📷</button>
      <button type="button" class="ai-panel-iconbtn" id="ai-chat-mic" title="Hablar por micrófono">🎤</button>
      <input type="text" id="ai-chat-input" placeholder="Escribe un comando o usa 🎤..." />
      <button type="button" class="ai-panel-iconbtn" id="ai-chat-send" title="Enviar">➤</button>
    </div>`;
  document.body.appendChild(panel);
  actualizarPanel();

  const fabMain = widget.querySelector('.ai-fab-main');
  const fabGroup = widget.querySelector('.ai-fab-group');
  const fabMic = widget.querySelector('.ai-fab-mic');
  const fabCam = widget.querySelector('.ai-fab-cam');
  const btnMin = panel.querySelector('.ai-btn-min');
  const btnClose = panel.querySelector('.ai-btn-close');
  const chatInput = panel.querySelector('#ai-chat-input');
  const chatSend = panel.querySelector('#ai-chat-send');
  const chatCam = panel.querySelector('#ai-chat-cam');
  const chatMic = panel.querySelector('#ai-chat-mic');
  const btnSend = panel.querySelector('#ai-btn-send');
  const btnCancelVoice = panel.querySelector('#ai-btn-cancel-voice');

  fabMain.addEventListener('click', () => {
    const visible = panel.classList.toggle('visible');
    asistente.panelVisible = visible;
    fabGroup.classList.add('expanded');
  });

  btnMin.addEventListener('click', () => panel.classList.toggle('minimized'));
  btnClose.addEventListener('click', () => {
    panel.classList.remove('visible');
    asistente.panelVisible = false;
  });

  const enviarTextoChat = () => {
    if (asistente.escuchando && (asistente.buffer.trim() || asistente.ultimoInterim.trim() || asistente.modoVoz === 'mediarecorder')) {
      aplicarDictadoAhora();
      return;
    }
    const txt = (chatInput.value || '').trim();
    if (!txt) return;
    chatInput.value = '';
    if (procesarComandoLocalRapido(txt)) return;
    enviarAGemini(txt);
  };
  chatSend.addEventListener('click', enviarTextoChat);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      enviarTextoChat();
    }
  });

  chatCam.addEventListener('click', () => procesarImagenEnAsistente(null));

  function makeDraggable(el, handleSelector) {
    let isDragging = false;
    let startX, startY, origX, origY;
    let moved = false;
    const handle = handleSelector ? el.querySelector(handleSelector) : el;
    const onStart = (e) => {
      if (e.target.closest('.ai-fab-mic') || e.target.closest('.ai-fab-cam') || e.target.closest('.ai-panel-btn') || e.target.closest('input') || e.target.closest('button')) return;
      isDragging = true;
      moved = false;
      const touch = e.touches ? e.touches[0] : e;
      startX = touch.clientX;
      startY = touch.clientY;
      const rect = el.getBoundingClientRect();
      origX = rect.left;
      origY = rect.top;
      el.classList.add('dragging');
    };
    const onMove = (e) => {
      if (!isDragging) return;
      const touch = e.touches ? e.touches[0] : e;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      if (!moved) return;
      e.preventDefault();
      el.style.position = 'fixed';
      el.style.left = (origX + dx) + 'px';
      el.style.top = (origY + dy) + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    };
    const onEnd = () => {
      isDragging = false;
      el.classList.remove('dragging');
    };
    handle.addEventListener('mousedown', onStart);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onEnd);
    handle.addEventListener('touchstart', onStart, { passive: false });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
  }

  makeDraggable(widget, null);
  makeDraggable(panel, '.ai-panel-header');

  fabCam.addEventListener('click', (e) => {
    e.stopPropagation();
    procesarImagenEnAsistente(null);
  });

  // =========================================================================
  // MOTOR DE VOZ CONTINUO EN VIVO (Web Speech API es-CO) + FALLBACK MediaRecorder
  // =========================================================================
  const limpiarTimerGrabacion = () => {
    if (asistente.timerSegundos) {
      clearInterval(asistente.timerSegundos);
      asistente.timerSegundos = null;
    }
  };
  const limpiarTimerAutoEnvio = () => {
    if (asistente.timerAutoEnvio) {
      clearTimeout(asistente.timerAutoEnvio);
      asistente.timerAutoEnvio = null;
    }
  };

  const despacharTextoVoz = (textoCrudo) => {
    const limpio = String(textoCrudo || '').replace(/\s+/g, ' ').trim();
    limpiarTimerAutoEnvio();
    asistente.buffer = '';
    asistente.ultimoInterim = '';
    asistente.primerPendingTs = 0;
    if (!limpio) {
      mostrarBtnEnviar(asistente.escuchando && asistente.modoVoz === 'mediarecorder');
      actualizarEstado();
      return false;
    }
    const ahora = Date.now();
    if (asistente.lastText === limpio && (ahora - asistente.lastTextTime) < 1200) {
      actualizarEstado();
      return false;
    }
    asistente.lastText = limpio;
    asistente.lastTextTime = ahora;
    mostrarBtnEnviar(false);
    const resueltoLocal = procesarComandoLocalRapido(limpio);
    if (!resueltoLocal) {
      enviarAGemini(limpio);
    }
    actualizarEstado();
    return true;
  };

  const programarAutoDespacho = () => {
    limpiarTimerAutoEnvio();
    const buf = asistente.buffer.trim();
    if (!buf) return;
    if (!asistente.primerPendingTs) asistente.primerPendingTs = Date.now();
    const delayMs = esComandoCortoDeControlVoz(buf) ? 180 : 750;
    asistente.timerAutoEnvio = setTimeout(() => {
      asistente.timerAutoEnvio = null;
      const transcurrido = Date.now() - (asistente.primerPendingTs || Date.now());
      if (asistente.ultimoInterim.trim() && transcurrido < 1800) {
        asistente.timerAutoEnvio = setTimeout(() => {
          asistente.timerAutoEnvio = null;
          const listo = [asistente.buffer.trim(), asistente.ultimoInterim.trim()].filter(Boolean).join(' ').trim();
          if (listo) despacharTextoVoz(listo);
        }, 450);
        return;
      }
      const listo = [asistente.buffer.trim(), asistente.ultimoInterim.trim()].filter(Boolean).join(' ').trim();
      if (listo) despacharTextoVoz(listo);
    }, delayMs);
  };

  const iniciarGrabacionMediaRecorder = async () => {
    if (asistente.procesando) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast('Tu navegador no permite grabar audio de micrófono', 'error');
      actualizarEstado('⚠️ Este navegador no soporta grabación de micrófono.');
      mostrarFeedbackEnOrden('⚠️ Este navegador no soporta micrófono', 'warn');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      asistente.modoVoz = 'mediarecorder';
      asistente.mediaStream = stream;
      asistente.audioChunks = [];
      asistente.cancelarGrabacionActual = false;
      asistente.escuchando = true;
      asistente.grabando = true;
      asistente.segundosGrabados = 0;
      asistente.buffer = '';
      asistente.ultimoInterim = '';
      asistente.primerPendingTs = 0;

      const tiposMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const mimeElegido = tiposMime.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeElegido ? new MediaRecorder(stream, { mimeType: mimeElegido }) : new MediaRecorder(stream);
      asistente.mediaRecorder = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) asistente.audioChunks.push(ev.data);
      };

      recorder.onstop = () => {
        limpiarTimerGrabacion();
        const mimeFinal = (recorder.mimeType || mimeElegido || 'audio/webm').split(';')[0];
        const chunks = asistente.audioChunks.slice();
        asistente.audioChunks = [];
        if (asistente.mediaStream) {
          try { asistente.mediaStream.getTracks().forEach((t) => t.stop()); } catch (_e) {}
          asistente.mediaStream = null;
        }
        if (asistente.cancelarGrabacionActual) {
          asistente.cancelarGrabacionActual = false;
          actualizarEstado();
          return;
        }
        if (chunks.length === 0) {
          actualizarEstado('⚠️ No se capturó audio. Intenta de nuevo.');
          return;
        }
        const blob = new Blob(chunks, { type: mimeFinal });
        if (blob.size < 400) {
          actualizarEstado('⚠️ Grabación demasiado corta. Habla un poco más largo.');
          return;
        }
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result || '');
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
          if (base64) transcribirYEnviarAudio(base64, mimeFinal);
        };
        reader.readAsDataURL(blob);
      };

      recorder.start(200);
      sincronizarBotonesMic(true);
      mostrarBtnEnviar(true);
      actualizarEstado();

      limpiarTimerGrabacion();
      asistente.timerSegundos = setInterval(() => {
        if (!asistente.escuchando) {
          limpiarTimerGrabacion();
          return;
        }
        asistente.segundosGrabados += 1;
        actualizarEstado();
      }, 1000);
    } catch (err) {
      asistente.escuchando = false;
      asistente.grabando = false;
      sincronizarBotonesMic(false);
      mostrarBtnEnviar(false);
      if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
        actualizarEstado('⚠️ Permiso de micrófono bloqueado. Actívalo en el icono del candado arriba.');
        mostrarFeedbackEnOrden('⚠️ Permiso de micrófono denegado', 'warn');
        toast('Permiso de micrófono denegado en el navegador', 'error');
      } else {
        actualizarEstado('⚠️ No se pudo acceder al micrófono: ' + (err.message || 'verifica que esté conectado'));
        mostrarFeedbackEnOrden('⚠️ No se detectó micrófono disponible', 'warn');
        toast('No se detectó micrófono disponible', 'error');
      }
    }
  };

  const iniciarWebSpeech = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      iniciarGrabacionMediaRecorder();
      return;
    }

    if (asistente.recognition) {
      try {
        asistente.recognition.onresult = null;
        asistente.recognition.onerror = null;
        asistente.recognition.onend = null;
        asistente.recognition.stop();
      } catch (_e) {}
      asistente.recognition = null;
    }

    const rec = new SpeechRec();
    rec.lang = 'es-CO';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    asistente.modoVoz = 'webspeech';
    asistente.recognition = rec;
    asistente.escuchando = true;
    asistente.grabando = true;
    asistente.buffer = '';
    asistente.ultimoInterim = '';
    asistente.primerPendingTs = 0;
    asistente.erroresConsecutivosWS = 0;

    rec.onresult = (event) => {
      asistente.erroresConsecutivosWS = 0;
      let interim = '';
      let agregoFinal = false;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const trans = (res && res[0] && res[0].transcript ? res[0].transcript : '').trim();
        if (!trans) continue;
        if (res.isFinal) {
          const ahora = Date.now();
          if (trans !== asistente.lastFinalChunk || (ahora - asistente.lastFinalChunkTime) > 900) {
            asistente.buffer = [asistente.buffer.trim(), trans].filter(Boolean).join(' ').trim();
            asistente.lastFinalChunk = trans;
            asistente.lastFinalChunkTime = ahora;
            agregoFinal = true;
          }
        } else {
          interim = [interim, trans].filter(Boolean).join(' ').trim();
        }
      }
      asistente.ultimoInterim = interim;
      const hayPendiente = !!(asistente.buffer.trim() || asistente.ultimoInterim.trim());
      mostrarBtnEnviar(hayPendiente);
      actualizarEstado();
      if (agregoFinal) programarAutoDespacho();
    };

    rec.onerror = (event) => {
      const err = event && event.error ? String(event.error) : '';
      if (err === 'no-speech' || err === 'aborted') return;
      if (err === 'not-allowed' || err === 'permission-denied') {
        asistente.escuchando = false;
        asistente.grabando = false;
        limpiarTimerAutoEnvio();
        sincronizarBotonesMic(false);
        mostrarBtnEnviar(false);
        actualizarEstado('⚠️ Permiso de micrófono bloqueado. Actívalo en el candado de la barra superior.');
        mostrarFeedbackEnOrden('⚠️ Permiso de micrófono denegado', 'warn');
        toast('Permiso de micrófono denegado en el navegador', 'error');
        return;
      }
      if (err === 'service-not-allowed' || err === 'network' || err === 'audio-capture') {
        asistente.recognition = null;
        try { rec.stop(); } catch (_e) {}
        actualizarEstado('ℹ️ Usando modo grabación directa...');
        mostrarFeedbackEnOrden('ℹ️ Cambiando a grabación directa...', 'warn');
        iniciarGrabacionMediaRecorder();
      }
    };

    rec.onend = () => {
      if (asistente.buffer.trim()) {
        const listo = [asistente.buffer.trim(), asistente.ultimoInterim.trim()].filter(Boolean).join(' ').trim();
        if (listo) despacharTextoVoz(listo);
      }
      if (!asistente.escuchando || asistente.modoVoz !== 'webspeech' || asistente.hablando) return;
      if (_reactivarTimer) return;
      asistente.erroresConsecutivosWS += 1;
      if (asistente.erroresConsecutivosWS > 8) {
        asistente.escuchando = false;
        asistente.grabando = false;
        sincronizarBotonesMic(false);
        actualizarEstado('Toca 🎤 para reanudar el dictado en vivo');
        return;
      }
      _reactivarTimer = setTimeout(() => {
        _reactivarTimer = null;
        if (!asistente.escuchando || asistente.modoVoz !== 'webspeech' || asistente.hablando) return;
        try { rec.start(); } catch (_e) {}
      }, 220);
    };

    try {
      rec.start();
      sincronizarBotonesMic(true);
      mostrarBtnEnviar(false);
      actualizarEstado();
    } catch (_e) {
      iniciarGrabacionMediaRecorder();
    }
  };

  const iniciarDictadoEnVivo = ({ desdeOrden = false } = {}) => {
    if (asistente.procesando) return;
    const vAct = ventanas.activa;
    const hayOrdenAbierta = !!(vAct && vAct.comandoVozEnOrden && $('#modal') && !$('#modal').hidden);
    if (desdeOrden || hayOrdenAbierta) {
      panel.classList.remove('visible');
      asistente.panelVisible = false;
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRec) {
      iniciarWebSpeech();
    } else {
      iniciarGrabacionMediaRecorder();
    }
  };

  const detenerDictadoEnVivo = (enviarPendiente = false) => {
    limpiarTimerGrabacion();
    limpiarTimerAutoEnvio();
    if (_reactivarTimer) {
      clearTimeout(_reactivarTimer);
      _reactivarTimer = null;
    }
    const modoActual = asistente.modoVoz;
    asistente.cancelarGrabacionActual = !enviarPendiente;
    asistente.escuchando = false;
    asistente.grabando = false;

    const pendiente = [asistente.buffer.trim(), asistente.ultimoInterim.trim()].filter(Boolean).join(' ').trim();
    if (modoActual === 'webspeech' && asistente.recognition) {
      const rec = asistente.recognition;
      asistente.recognition = null;
      try {
        rec.onend = null;
        rec.stop();
      } catch (_e) {}
    }

    if (modoActual === 'mediarecorder' && asistente.mediaRecorder && asistente.mediaRecorder.state !== 'inactive') {
      try { asistente.mediaRecorder.stop(); } catch (_e) {}
    } else if (asistente.mediaStream) {
      try { asistente.mediaStream.getTracks().forEach((t) => t.stop()); } catch (_e) {}
      asistente.mediaStream = null;
    }

    sincronizarBotonesMic(false);
    mostrarBtnEnviar(false);
    if (enviarPendiente && modoActual === 'webspeech' && pendiente) {
      despacharTextoVoz(pendiente);
    } else {
      asistente.buffer = '';
      asistente.ultimoInterim = '';
      asistente.primerPendingTs = 0;
      actualizarEstado();
    }
  };

  const aplicarDictadoAhora = () => {
    if (asistente.modoVoz === 'webspeech') {
      const listo = [asistente.buffer.trim(), asistente.ultimoInterim.trim()].filter(Boolean).join(' ').trim();
      if (listo) despacharTextoVoz(listo);
      return;
    }
    detenerDictadoEnVivo(true);
  };

  // Registrar el puente para modalOrden y comandos locales
  controlVoz.iniciar = iniciarDictadoEnVivo;
  controlVoz.detener = detenerDictadoEnVivo;
  controlVoz.alternar = (opts) => {
    if (asistente.escuchando) detenerDictadoEnVivo(true);
    else iniciarDictadoEnVivo(opts);
  };
  controlVoz.aplicarAhora = aplicarDictadoAhora;
  controlVoz.feedbackOrden = mostrarFeedbackEnOrden;
  controlVoz.sincronizarUI = sincronizarBarraDictadoOrden;

  btnSend.addEventListener('click', (e) => {
    e.stopPropagation();
    aplicarDictadoAhora();
  });

  if (btnCancelVoice) {
    btnCancelVoice.addEventListener('click', (e) => {
      e.stopPropagation();
      detenerDictadoEnVivo(false);
      toast('Dictado cancelado', 'ok');
    });
  }

  const toggleMic = (e) => {
    e.stopPropagation();
    const vAct = ventanas.activa;
    const hayOrdenAbierta = !!(vAct && vAct.comandoVozEnOrden && $('#modal') && !$('#modal').hidden);
    if (asistente.escuchando) {
      detenerDictadoEnVivo(true);
      return;
    }
    if (!hayOrdenAbierta && !panel.classList.contains('visible')) {
      panel.classList.add('visible');
      panel.classList.remove('minimized');
      asistente.panelVisible = true;
    }
    iniciarDictadoEnVivo({ desdeOrden: hayOrdenAbierta });
  };

  fabMic.addEventListener('click', toggleMic);
  if (chatMic) chatMic.addEventListener('click', toggleMic);
}

initAsistente();

