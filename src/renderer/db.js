// ============================================================
//  Capa de datos - Firestore (base de datos en la nube)
//  - Movimientos con responsable, contrato y 3 tipos
//  - Ordenes: entrada = pedido pendiente (no suma stock hasta recibir)
// ============================================================

import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  writeBatch,
  increment,
  arrayUnion
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

import { firebaseApp } from './firebase-config.js';

const db = initializeFirestore(firebaseApp, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

const COL_MATERIALES = 'materiales';
const COL_MOVIMIENTOS = 'movimientos';
const COL_ORDENES = 'ordenes';

function deltaStock(tipo, cantidad) {
  const c = Number(cantidad) || 0;
  return tipo === 'salida' ? -c : c;
}

export function roundPrec(n, dec = 8) {
  const f = 10 ** dec;
  return Math.round((Number(n) || 0) * f) / f;
}

/**
 * Devuelve cuantos metros trae cada rollo de un material.
 * - Si tiene `metrosPorRollo` guardado (> 0), usa ese valor.
 * - Si su unidad base es `rollo` y no tiene `metrosPorRollo` aun, intenta
 *   detectar medidas explicitas en el nombre (ej. "ROLLO 50 MTS" -> 50) o usa 100 m por defecto.
 */
export function obtenerMetrosPorRollo(material) {
  if (!material) return 0;
  const explicito = Number(material.metrosPorRollo);
  if (explicito > 0) return explicito;
  const u = String(material.unidad || '').toLowerCase().trim();
  if (u === 'rollo') {
    const nom = String(material.nombre || '');
    const m = nom.match(/(?:rollo\s*(?:de|x)?\s*|x\s*)?(\d{2,4}(?:[.,]\d+)?)\s*(?:mts?|metros?|m)\b/i);
    if (m) {
      const detectado = Number(m[1].replace(',', '.'));
      if (detectado >= 10 && detectado <= 5000) return detectado;
    }
    return 100;
  }
  return 0;
}

export function soportaConversionRolloMetro(material) {
  if (!material) return false;
  const u = String(material.unidad || '').toLowerCase().trim();
  return (u === 'rollo' || u === 'metro') && obtenerMetrosPorRollo(material) > 0;
}

export function convertirCantidadEntreUnidades(cantidad, unidadOrigen, unidadDestino, metrosPorRollo) {
  const c = Number(cantidad) || 0;
  const uO = String(unidadOrigen || '').toLowerCase().trim();
  const uD = String(unidadDestino || '').toLowerCase().trim();
  const mpr = Number(metrosPorRollo) || 0;
  if (!uO || !uD || uO === uD || mpr <= 0) return c;
  if (uO === 'metro' && uD === 'rollo') return roundPrec(c / mpr, 8);
  if (uO === 'rollo' && uD === 'metro') return roundPrec(c * mpr, 4);
  return c;
}

export function convertirAUnidadBase(material, cantidad, unidadElegida) {
  if (!material) return Number(cantidad) || 0;
  const uBase = material.unidad || 'unidad';
  const uElegida = unidadElegida || uBase;
  const mpr = obtenerMetrosPorRollo(material);
  return convertirCantidadEntreUnidades(cantidad, uElegida, uBase, mpr);
}

export function desglosarRollosYMetros(material, cantidadBaseOverride = null) {
  const mpr = obtenerMetrosPorRollo(material);
  const cantBase = cantidadBaseOverride !== null
    ? (Number(cantidadBaseOverride) || 0)
    : (Number(material && material.cantidad) || 0);
  const uBase = String((material && material.unidad) || 'rollo').toLowerCase().trim();
  const totalMetrosRaw = uBase === 'rollo' ? (cantBase * mpr) : cantBase;
  const signo = totalMetrosRaw < 0 ? -1 : 1;
  const absMetros = Math.round(Math.abs(totalMetrosRaw) * 100) / 100;
  if (mpr <= 0) {
    return {
      metrosPorRollo: 0,
      totalMetros: signo * absMetros,
      totalRollos: cantBase,
      rollosCompletos: 0,
      metrosSueltos: signo * absMetros
    };
  }
  let rollosCompletos = Math.floor((absMetros + 1e-4) / mpr);
  let metrosSueltos = Math.round((absMetros - rollosCompletos * mpr) * 100) / 100;
  if (metrosSueltos < 0) metrosSueltos = 0;
  if (metrosSueltos >= mpr - 1e-3) {
    rollosCompletos += 1;
    metrosSueltos = 0;
  }
  const totalRollos = roundPrec(signo * (absMetros / mpr), 8);
  return {
    metrosPorRollo: mpr,
    totalMetros: signo * absMetros,
    totalRollos,
    rollosCompletos: signo * rollosCompletos,
    metrosSueltos: signo * metrosSueltos
  };
}

function generarNumeroOrden(tipo) {
  const p = tipo === 'salida' ? 'SAL' : tipo === 'entrada' ? 'ENT' : 'DEV';
  const d = new Date();
  const z = (n) => String(n).padStart(2, '0');
  return `${p}-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

function normalizar(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/**
 * Indica si un material (o nombre de categoria) pertenece a "Tableros y Proteccion"
 * (incluyendo variantes con tilde o plural "Tableros y Protecciones").
 */
export function esCategoriaTablerosProtecciones(materialOrCat) {
  const catRaw = typeof materialOrCat === 'string'
    ? materialOrCat
    : (materialOrCat && materialOrCat.categoria) || '';
  const n = normalizar(catRaw);
  return n === 'tableros' || (n.includes('tablero') && n.includes('protec'));
}

export function limpiarListaAsignacionesFrente(asignaciones) {
  return (Array.isArray(asignaciones) ? asignaciones : []).map((a, idx) => {
    const frente = String((a && a.frente) || '').toUpperCase().trim();
    return {
      slot: idx + 1,
      frente,
      contrato: frente ? String((a && a.contrato) || '').trim() : '',
      detalle: String((a && a.detalle) || '').trim().slice(0, 180),
      asignadoPor: frente || (a && a.detalle) ? String((a && a.asignadoPor) || '').trim().slice(0, 120) : '',
      fechaAsignacion: frente || (a && a.detalle) ? String((a && a.fechaAsignacion) || '').trim() : ''
    };
  });
}

/**
 * Alinea las unidades pre-asignadas por frente (1..N) con el stock entero actual del material.
 * - Si el stock sube, conserva intactas las unidades marcadas y agrega las nuevas como libres.
 * - Si el stock baja manualmente, descarta primero ranuras libres para no perder marcas activas.
 */
export function normalizarAsignacionesFrente(material, cantidadOverride = null) {
  const cantNum = cantidadOverride !== null
    ? (Number(cantidadOverride) || 0)
    : (Number(material && material.cantidad) || 0);
  const totalSlots = Math.max(0, Math.floor(cantNum + 1e-6));
  const raw = limpiarListaAsignacionesFrente(material && material.asignacionesFrente);

  if (totalSlots === 0) return [];

  let base = raw.slice();
  if (base.length < totalSlots) {
    while (base.length < totalSlots) {
      base.push({
        slot: base.length + 1,
        frente: '',
        contrato: '',
        detalle: '',
        asignadoPor: '',
        fechaAsignacion: ''
      });
    }
  } else if (base.length > totalSlots) {
    // Quitar primero ranuras libres desde el final para preservar las unidades marcadas
    let exceso = base.length - totalSlots;
    for (let i = base.length - 1; i >= 0 && exceso > 0; i--) {
      if (!base[i].frente && !base[i].detalle) {
        base.splice(i, 1);
        exceso--;
      }
    }
    if (exceso > 0) {
      base = base.slice(0, totalSlots);
    }
  }

  return base.map((item, idx) => ({
    ...item,
    slot: idx + 1
  }));
}

/**
 * Resume cuantas unidades de un material de Tableros y Proteccion estan marcadas por frente
 * y cuantas estan libres en almacen.
 */
export function resumenAsignacionesFrente(material, resolverContratoFn = null) {
  const slots = normalizarAsignacionesFrente(material);
  const total = slots.length;
  let marcados = 0;
  const mapaFrentes = new Map();

  for (const s of slots) {
    if (s.frente) {
      marcados++;
      const fKey = s.frente.toUpperCase();
      const contratoCalc = typeof resolverContratoFn === 'function'
        ? (resolverContratoFn(fKey) || s.contrato || '')
        : (s.contrato || '');
      if (!mapaFrentes.has(fKey)) {
        mapaFrentes.set(fKey, {
          frente: fKey,
          contrato: contratoCalc,
          cantidad: 0,
          slots: [],
          detalles: []
        });
      }
      const entry = mapaFrentes.get(fKey);
      entry.cantidad += 1;
      entry.slots.push(s.slot);
      if (!entry.contrato && contratoCalc) entry.contrato = contratoCalc;
      if (s.detalle) entry.detalles.push(`#${s.slot}: ${s.detalle}`);
    }
  }

  const libres = Math.max(0, total - marcados);
  const porFrente = Array.from(mapaFrentes.values()).sort((a, b) =>
    a.frente.localeCompare(b.frente, 'es', { numeric: true, sensitivity: 'base' })
  );

  return {
    slots,
    total,
    marcados,
    libres,
    porFrente
  };
}

/**
 * Calcula la nueva lista `asignacionesFrente` cuando salen `cantidadSalida` unidades
 * de almacen hacia `frenteDestino`:
 * 1) Consume primero unidades que estaban pre-marcadas para `frenteDestino`.
 * 2) Si faltan unidades, consume unidades libres (sin frente).
 * 3) Solo en ultimo caso consume unidades marcadas para otros frentes (desde el final).
 */
export function descontarAsignacionesPorSalida(material, cantidadSalida, frenteDestino = '') {
  if (!material || !esCategoriaTablerosProtecciones(material)) return null;
  const tieneGuardadas = Array.isArray(material.asignacionesFrente) &&
    material.asignacionesFrente.some((a) => a && (a.frente || a.detalle));
  if (!tieneGuardadas) return null;

  const slots = normalizarAsignacionesFrente(material);
  const k = Math.max(0, Math.min(slots.length, Math.round(Number(cantidadSalida) || 0)));
  if (k <= 0) return slots;

  const fDest = String(frenteDestino || '').toUpperCase().trim();
  const indicesConsumir = new Set();
  let faltan = k;

  // 1. Unidades marcadas especificamente para el frente destino de esta salida
  if (fDest) {
    for (let i = 0; i < slots.length && faltan > 0; i++) {
      if (slots[i].frente === fDest) {
        indicesConsumir.add(i);
        faltan--;
      }
    }
  }

  // 2. Unidades libres (sin frente asignado)
  if (faltan > 0) {
    for (let i = 0; i < slots.length && faltan > 0; i++) {
      if (!indicesConsumir.has(i) && !slots[i].frente) {
        indicesConsumir.add(i);
        faltan--;
      }
    }
  }

  // 3. Si aun faltan (se despacho una unidad que estaba reservada a otro frente), consumir desde el final
  if (faltan > 0) {
    for (let i = slots.length - 1; i >= 0 && faltan > 0; i--) {
      if (!indicesConsumir.has(i)) {
        indicesConsumir.add(i);
        faltan--;
      }
    }
  }

  const restantes = slots.filter((_, idx) => !indicesConsumir.has(idx));
  return restantes.map((item, idx) => ({
    ...item,
    slot: idx + 1
  }));
}

function fechaISO(data) {
  return data && data.fecha && data.fecha.toDate ? data.fecha.toDate().toISOString() : (data && data.fecha) || null;
}

/* ---------------- Materiales ---------------- */

export function escucharMateriales(callback, onError) {
  const q = query(collection(db, COL_MATERIALES), orderBy('nombre'));
  return onSnapshot(q, (snap) => {
    const items = [];
    snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
    callback(items);
  }, (err) => { if (onError) onError(err); });
}

export async function agregarMaterial(datos) {
  const unidad = datos.unidad || 'unidad';
  const mpr = Number(datos.metrosPorRollo) > 0
    ? Number(datos.metrosPorRollo)
    : (unidad === 'rollo' ? obtenerMetrosPorRollo({ ...datos, unidad }) : null);
  const base = {
    codigo: datos.codigo || '',
    nombre: datos.nombre || '',
    categoria: datos.categoria || 'Sin clasificar',
    clase: datos.clase || '',
    cantidad: Number(datos.cantidad) || 0,
    unidad,
    metrosPorRollo: mpr,
    minimo: Number(datos.minimo) || 0,
    unidadMinimo: datos.unidadMinimo || null,
    ubicacion: datos.ubicacion || '',
    nota: datos.nota || '',
    esHerramienta: !!datos.esHerramienta,
    creado: serverTimestamp(),
    actualizado: serverTimestamp()
  };
  if (datos.esHerramienta) {
    base.serial = datos.serial || '';
    base.marca = datos.marca || '';
    base.modelo = datos.modelo || '';
    base.estadoHerr = datos.estadoHerr || 'disponible';
    base.responsableActual = datos.responsableActual || '';
    base.frenteActual = datos.frenteActual || '';
    base.historial = datos.historial || [];
  }
  if (Array.isArray(datos.asignacionesFrente)) {
    base.asignacionesFrente = limpiarListaAsignacionesFrente(datos.asignacionesFrente);
  }
  const ref = await addDoc(collection(db, COL_MATERIALES), base);
  return ref.id;
}

export async function actualizarMaterial(id, cambios) {
  const limpio = {};
  ['codigo', 'nombre', 'categoria', 'clase', 'unidad', 'ubicacion', 'nota'].forEach((k) => {
    if (cambios[k] !== undefined) limpio[k] = cambios[k];
  });
  ['cantidad', 'minimo'].forEach((k) => {
    if (cambios[k] !== undefined) limpio[k] = Number(cambios[k]) || 0;
  });
  if (cambios.metrosPorRollo !== undefined) {
    limpio.metrosPorRollo = Number(cambios.metrosPorRollo) > 0 ? Number(cambios.metrosPorRollo) : null;
  }
  if (cambios.unidadMinimo !== undefined) {
    limpio.unidadMinimo = cambios.unidadMinimo || null;
  }
  if (cambios.esHerramienta !== undefined) limpio.esHerramienta = !!cambios.esHerramienta;
  ['serial', 'marca', 'modelo', 'estadoHerr', 'responsableActual', 'frenteActual'].forEach((k) => {
    if (cambios[k] !== undefined) limpio[k] = cambios[k];
  });
  if (cambios.historial !== undefined) limpio.historial = cambios.historial;
  if (cambios.asignacionesFrente !== undefined) {
    limpio.asignacionesFrente = Array.isArray(cambios.asignacionesFrente)
      ? limpiarListaAsignacionesFrente(cambios.asignacionesFrente)
      : [];
  }
  limpio.actualizado = serverTimestamp();
  await updateDoc(doc(db, COL_MATERIALES, id), limpio);
}

export async function actualizarAsignacionesFrente(id, asignaciones) {
  if (!id) throw new Error('Material invalido.');
  const limpias = limpiarListaAsignacionesFrente(asignaciones);
  await updateDoc(doc(db, COL_MATERIALES, id), {
    asignacionesFrente: limpias,
    actualizado: serverTimestamp()
  });
  return limpias;
}

export async function eliminarMaterial(id) {
  await deleteDoc(doc(db, COL_MATERIALES, id));
}

export async function importarMateriales(lista, existentes) {
  const batch = writeBatch(db);
  const porNombre = {};
  (existentes || []).forEach((m) => { porNombre[normalizar(m.nombre)] = m; });

  let creados = 0;
  let actualizados = 0;

  for (const it of lista) {
    const clave = normalizar(it.nombre);
    const ya = porNombre[clave];
    if (ya) {
      const ref = doc(db, COL_MATERIALES, ya.id);
      const cantSumar = convertirAUnidadBase(ya, Number(it.cantidad) || 0, it.unidad || ya.unidad);
      const upd = {
        cantidad: increment(cantSumar),
        actualizado: serverTimestamp()
      };
      if (it.codigo) upd.codigo = it.codigo;
      if (it.categoria && it.categoria !== 'Sin clasificar') upd.categoria = it.categoria;
      if (it.clase) upd.clase = it.clase;
      if (Number(it.metrosPorRollo) > 0) upd.metrosPorRollo = Number(it.metrosPorRollo);
      batch.update(ref, upd);
      actualizados++;
    } else {
      const ref = doc(collection(db, COL_MATERIALES));
      const u = it.unidad || 'unidad';
      const mpr = Number(it.metrosPorRollo) > 0
        ? Number(it.metrosPorRollo)
        : (u === 'rollo' ? obtenerMetrosPorRollo({ ...it, unidad: u }) : null);
      batch.set(ref, {
        codigo: it.codigo || '',
        nombre: it.nombre || '',
        categoria: it.categoria || 'Sin clasificar',
        clase: it.clase || '',
        cantidad: Number(it.cantidad) || 0,
        unidad: u,
        metrosPorRollo: mpr,
        minimo: 0,
        ubicacion: '',
        nota: 'Importado con IA / PDF',
        creado: serverTimestamp(),
        actualizado: serverTimestamp()
      });
      creados++;
    }
  }

  await batch.commit();
  return { creados, actualizados };
}

/* ---------------- Movimientos individuales ---------------- */

export async function registrarMovimiento(mov) {
  const cantidad = Number(mov.cantidad) || 0;
  if (cantidad <= 0) throw new Error('La cantidad debe ser mayor a cero.');

  const cantidadBase = Number(mov.cantidadUnidadBase) > 0 ? Number(mov.cantidadUnidadBase) : cantidad;
  const tipo = ['entrada', 'salida', 'devolucion'].includes(mov.tipo) ? mov.tipo : 'salida';
  const delta = deltaStock(tipo, cantidadBase);

  // Si se pasa una fecha personalizada (ISO string), se usa un Timestamp;
  // de lo contrario se emplea serverTimestamp().
  const fechaVal = mov.fecha ? new Date(mov.fecha) : null;
  const fechaGuardar = fechaVal && !isNaN(fechaVal.getTime()) ? fechaVal : serverTimestamp();

  const batch = writeBatch(db);
  const matRef = doc(db, COL_MATERIALES, mov.materialId);
  const matUpd = { cantidad: increment(delta), actualizado: serverTimestamp() };
  if (tipo === 'salida' && mov.materialSnapshot) {
    const nuevasAsig = descontarAsignacionesPorSalida(mov.materialSnapshot, cantidadBase, mov.frente || '');
    if (Array.isArray(nuevasAsig)) {
      matUpd.asignacionesFrente = limpiarListaAsignacionesFrente(nuevasAsig);
    }
  } else if (Array.isArray(mov.nuevasAsignacionesFrente)) {
    matUpd.asignacionesFrente = limpiarListaAsignacionesFrente(mov.nuevasAsignacionesFrente);
  }
  batch.update(matRef, matUpd);

  const movRef = doc(collection(db, COL_MOVIMIENTOS));
  batch.set(movRef, {
    tipo,
    materialId: mov.materialId,
    materialNombre: mov.materialNombre || '',
    cantidad,
    unidad: mov.unidad || 'unidad',
    cantidadUnidadBase: cantidadBase,
    unidadBase: mov.unidadBase || mov.unidad || 'unidad',
    metrosPorRollo: Number(mov.metrosPorRollo) > 0 ? Number(mov.metrosPorRollo) : null,
    frente: mov.frente || '',
    contrato: mov.contrato || '',
    proveedor: mov.proveedor || '',
    responsable: mov.responsable || '',
    nota: mov.nota || '',
    usuario: mov.usuario || '',
    fecha: fechaGuardar,
    ordenId: '',
    ordenNumero: ''
  });

  await batch.commit();
}

export function escucharMovimientos(callback, onError) {
  const q = query(collection(db, COL_MOVIMIENTOS), orderBy('fecha', 'desc'));
  return onSnapshot(q, (snap) => {
    const items = [];
    snap.forEach((d) => items.push({ id: d.id, ...d.data(), fecha: fechaISO(d.data()) }));
    callback(items);
  }, (err) => { if (onError) onError(err); });
}

export async function obtenerMovimientos() {
  const q = query(collection(db, COL_MOVIMIENTOS), orderBy('fecha', 'desc'));
  const snap = await getDocs(q);
  const items = [];
  snap.forEach((d) => items.push({ id: d.id, ...d.data(), fecha: fechaISO(d.data()) }));
  return items;
}

/* ---------------- Ordenes ---------------- */

export async function registrarOrden(orden) {
  const tipo = ['entrada', 'salida', 'devolucion'].includes(orden.tipo) ? orden.tipo : 'salida';
  const items = (orden.items || [])
    .filter((it) => it.materialId && (Number(it.cantidad) || 0) > 0)
    .map((it) => {
      const cant = Number(it.cantidad) || 0;
      const cantBase = Number(it.cantidadUnidadBase) > 0 ? Number(it.cantidadUnidadBase) : cant;
      return {
        materialId: it.materialId,
        materialNombre: it.materialNombre || '',
        cantidad: cant,
        unidad: it.unidad || 'unidad',
        cantidadUnidadBase: cantBase,
        unidadBase: it.unidadBase || it.unidad || 'unidad',
        metrosPorRollo: Number(it.metrosPorRollo) > 0 ? Number(it.metrosPorRollo) : null,
        reqDevolucion: !!it.reqDevolucion,
        devuelto: !!it.devuelto
      };
    });

  if (items.length === 0) throw new Error('Agrega al menos un material con cantidad valida.');

  const numero = generarNumeroOrden(tipo);
  // Si se pasa una fecha personalizada (ISO string), se usa un Date;
  // de lo contrario se emplea serverTimestamp().
  const fechaCustom = orden.fecha ? new Date(orden.fecha) : null;
  const fecha = (fechaCustom && !isNaN(fechaCustom.getTime())) ? fechaCustom : serverTimestamp();
  const batch = writeBatch(db);
  const ordenRef = doc(collection(db, COL_ORDENES));

  const esPedidoPendiente = (tipo === 'entrada');
  const estadoOrden = esPedidoPendiente ? 'pendiente' : 'completado';

  if (!esPedidoPendiente) {
    const deltasPorMaterial = {};
    for (const it of items) {
      deltasPorMaterial[it.materialId] = roundPrec((deltasPorMaterial[it.materialId] || 0) + deltaStock(tipo, it.cantidadUnidadBase), 8);
      const movRef = doc(collection(db, COL_MOVIMIENTOS));
      batch.set(movRef, {
        tipo,
        materialId: it.materialId,
        materialNombre: it.materialNombre,
        cantidad: it.cantidad,
        unidad: it.unidad,
        cantidadUnidadBase: it.cantidadUnidadBase,
        unidadBase: it.unidadBase,
        metrosPorRollo: it.metrosPorRollo,
        frente: orden.frente || '',
        contrato: orden.contrato || '',
        proveedor: orden.proveedor || '',
        responsable: orden.responsable || '',
        nota: orden.nota || '',
        usuario: orden.usuario || '',
        fecha,
        ordenId: ordenRef.id,
        ordenNumero: numero
      });
    }
    const catalogoMap = orden.catalogoMaterialesMap || {};
    for (const [matId, deltaTotal] of Object.entries(deltasPorMaterial)) {
      const matUpd = {
        cantidad: increment(deltaTotal),
        actualizado: fecha
      };
      if (tipo === 'salida' && catalogoMap[matId] && deltaTotal < 0) {
        const nuevasAsig = descontarAsignacionesPorSalida(catalogoMap[matId], Math.abs(deltaTotal), orden.frente || '');
        if (Array.isArray(nuevasAsig)) {
          matUpd.asignacionesFrente = limpiarListaAsignacionesFrente(nuevasAsig);
        }
      }
      batch.update(doc(db, COL_MATERIALES, matId), matUpd);
    }
  }

  batch.set(ordenRef, {
    numero,
    tipo,
    estado: estadoOrden,
    frente: orden.frente || '',
    contrato: orden.contrato || '',
    proveedor: orden.proveedor || '',
    responsable: orden.responsable || '',
    responsables: Array.isArray(orden.responsables) ? orden.responsables : [],
    nota: orden.nota || '',
    usuario: orden.usuario || '',
    fecha,
    items
  });

  await batch.commit();

  return {
    id: ordenRef.id, numero, tipo, estado: estadoOrden,
    frente: orden.frente || '', contrato: orden.contrato || '',
    proveedor: orden.proveedor || '', responsable: orden.responsable || '',
    responsables: Array.isArray(orden.responsables) ? orden.responsables : [],
    nota: orden.nota || '', usuario: orden.usuario || '',
    fecha: (fechaCustom && !isNaN(fechaCustom.getTime())) ? fechaCustom.toISOString() : new Date().toISOString(), items
  };
}

// Recibe un pedido. recepcion = { lineas: [{materialId, materialNombre, unidad,
// pedido, recibido, recibidoUnidadBase?}], adiciones: [{nuevo, materialId?, materialNombre, unidad,
// cantidad, cantidadUnidadBase?, metrosPorRollo?, categoria?, clase?, codigo?}] }. Suma al stock lo recibido y las
// adiciones, crea materiales nuevos si aplica y guarda un resumen de recepcion.
export async function recibirOrden(orden, recepcion, usuario) {
  const lineas = (recepcion && recepcion.lineas) || [];
  const adiciones = (recepcion && recepcion.adiciones) || [];
  const fecha = serverTimestamp();
  const batch = writeBatch(db);

  const incrementos = {};   // materialId existente -> cantidad base a sumar
  const movimientos = [];   // { materialId, materialNombre, cantidad, unidad, cantidadUnidadBase, unidadBase, metrosPorRollo, nota }
  const regLineas = [];
  const regAdiciones = [];
  let hayFalta = false;
  let hayAdicion = false;

  // Lineas del pedido (pedido vs recibido)
  for (const ln of lineas) {
    const pedido = Number(ln.pedido) || 0;
    const recibido = Number(ln.recibido) || 0;
    const recibidoBase = Number(ln.recibidoUnidadBase) > 0 ? Number(ln.recibidoUnidadBase) : recibido;
    if (recibido < pedido) hayFalta = true;
    if (recibido > pedido) hayAdicion = true;
    if (recibido > 0 && ln.materialId) {
      incrementos[ln.materialId] = roundPrec((incrementos[ln.materialId] || 0) + recibidoBase, 8);
      movimientos.push({
        materialId: ln.materialId,
        materialNombre: ln.materialNombre || '',
        cantidad: recibido,
        unidad: ln.unidad || 'unidad',
        cantidadUnidadBase: recibidoBase,
        unidadBase: ln.unidadBase || ln.unidad || 'unidad',
        metrosPorRollo: Number(ln.metrosPorRollo) > 0 ? Number(ln.metrosPorRollo) : null,
        nota: 'Recepcion de pedido ' + (orden.numero || '')
      });
    }
    regLineas.push({ materialId: ln.materialId || '', materialNombre: ln.materialNombre || '', unidad: ln.unidad || 'unidad', pedido, recibido });
  }

  // Adiciones (llego de mas o material nuevo)
  for (const ad of adiciones) {
    const cantidad = Number(ad.cantidad) || 0;
    if (cantidad <= 0) continue;
    hayAdicion = true;
    if (ad.nuevo) {
      const matRef = doc(collection(db, COL_MATERIALES));
      const u = ad.unidad || 'unidad';
      const mpr = Number(ad.metrosPorRollo) > 0
        ? Number(ad.metrosPorRollo)
        : (u === 'rollo' ? obtenerMetrosPorRollo({ nombre: ad.materialNombre, unidad: u }) : null);
      batch.set(matRef, {
        codigo: ad.codigo || '',
        nombre: ad.materialNombre || '',
        categoria: ad.categoria || 'Sin clasificar',
        clase: ad.clase || '',
        cantidad: cantidad,
        unidad: u,
        metrosPorRollo: mpr,
        minimo: 0,
        ubicacion: '',
        nota: 'Creado en recepcion de pedido ' + (orden.numero || ''),
        creado: fecha,
        actualizado: fecha
      });
      movimientos.push({
        materialId: matRef.id,
        materialNombre: ad.materialNombre || '',
        cantidad,
        unidad: u,
        cantidadUnidadBase: cantidad,
        unidadBase: u,
        metrosPorRollo: mpr,
        nota: 'Material nuevo en recepcion ' + (orden.numero || '')
      });
      regAdiciones.push({ materialId: matRef.id, materialNombre: ad.materialNombre || '', unidad: u, cantidad, nuevo: true });
    } else if (ad.materialId) {
      const cantBase = Number(ad.cantidadUnidadBase) > 0 ? Number(ad.cantidadUnidadBase) : cantidad;
      incrementos[ad.materialId] = roundPrec((incrementos[ad.materialId] || 0) + cantBase, 8);
      movimientos.push({
        materialId: ad.materialId,
        materialNombre: ad.materialNombre || '',
        cantidad,
        unidad: ad.unidad || 'unidad',
        cantidadUnidadBase: cantBase,
        unidadBase: ad.unidadBase || ad.unidad || 'unidad',
        metrosPorRollo: Number(ad.metrosPorRollo) > 0 ? Number(ad.metrosPorRollo) : null,
        nota: 'Adicion en recepcion ' + (orden.numero || '')
      });
      regAdiciones.push({ materialId: ad.materialId, materialNombre: ad.materialNombre || '', unidad: ad.unidad || 'unidad', cantidad, nuevo: false });
    }
  }

  if (Object.keys(incrementos).length === 0 && regAdiciones.length === 0) {
    throw new Error('Ingresa al menos una cantidad recibida.');
  }

  // Sumar al stock (agrupado por material para no escribir dos veces el mismo doc)
  for (const matId in incrementos) {
    batch.update(doc(db, COL_MATERIALES, matId), { cantidad: increment(incrementos[matId]), actualizado: fecha });
  }
  // Registrar movimientos de entrada
  for (const mv of movimientos) {
    const movRef = doc(collection(db, COL_MOVIMIENTOS));
    batch.set(movRef, {
      tipo: 'entrada', materialId: mv.materialId, materialNombre: mv.materialNombre,
      cantidad: mv.cantidad, unidad: mv.unidad,
      cantidadUnidadBase: mv.cantidadUnidadBase,
      unidadBase: mv.unidadBase,
      metrosPorRollo: mv.metrosPorRollo,
      frente: '', contrato: '',
      proveedor: orden.proveedor || '', responsable: orden.responsable || '',
      nota: mv.nota, usuario: usuario || '', fecha, ordenId: orden.id, ordenNumero: orden.numero || ''
    });
  }

  const resumen = (hayFalta && hayAdicion) ? 'mixto' : hayFalta ? 'falta' : hayAdicion ? 'adicion' : 'exacto';

  batch.update(doc(db, COL_ORDENES, orden.id), {
    estado: 'recibido',
    fechaRecepcion: fecha,
    recepcion: { usuario: usuario || '', resumen, lineas: regLineas, adiciones: regAdiciones }
  });

  await batch.commit();
}

export function escucharOrdenes(callback, onError) {
  const q = query(collection(db, COL_ORDENES), orderBy('fecha', 'desc'));
  return onSnapshot(q, (snap) => {
    const items = [];
    snap.forEach((d) => items.push({ id: d.id, ...d.data(), fecha: fechaISO(d.data()) }));
    callback(items);
  }, (err) => { if (onError) onError(err); });
}

export async function obtenerOrdenes() {
  const q = query(collection(db, COL_ORDENES), orderBy('fecha', 'desc'));
  const snap = await getDocs(q);
  const items = [];
  snap.forEach((d) => items.push({ id: d.id, ...d.data(), fecha: fechaISO(d.data()) }));
  return items;
}

/* ---------------- Eliminar (limpieza de datos) ---------------- */

// Elimina un movimiento individual. Si ajustarStock=true y hay materialId,
// revierte en el stock el efecto que ese movimiento tuvo (una salida se
// devuelve al stock; una entrada/devolucion se descuenta).
export async function eliminarMovimiento(mov, ajustarStock) {
  if (!mov || !mov.id) throw new Error('Movimiento invalido.');
  const batch = writeBatch(db);
  if (ajustarStock && mov.materialId) {
    const cantBase = Number(mov.cantidadUnidadBase) > 0 ? Number(mov.cantidadUnidadBase) : (Number(mov.cantidad) || 0);
    const deltaOriginal = deltaStock(mov.tipo, cantBase);
    batch.update(doc(db, COL_MATERIALES, mov.materialId), {
      cantidad: increment(-deltaOriginal),
      actualizado: serverTimestamp()
    });
  }
  batch.delete(doc(db, COL_MOVIMIENTOS, mov.id));
  await batch.commit();
}

// Elimina una orden junto con TODOS sus movimientos asociados. El ajuste de
// stock se agrupa por material (para no aplicar dos transforms al mismo doc)
// y solo se hace para los materiales cuyos ids vengan en idsMaterialesAjustar;
// si ese arreglo va vacio, no se toca el inventario.
export async function eliminarOrden(orden, movimientosLigados, idsMaterialesAjustar) {
  if (!orden || !orden.id) throw new Error('Orden invalida.');
  const batch = writeBatch(db);
  const ajustables = new Set(idsMaterialesAjustar || []);
  const ajustePorMaterial = {};

  for (const mv of (movimientosLigados || [])) {
    if (mv && mv.id) batch.delete(doc(db, COL_MOVIMIENTOS, mv.id));
    if (mv && mv.materialId && ajustables.has(mv.materialId)) {
      const cantBase = Number(mv.cantidadUnidadBase) > 0 ? Number(mv.cantidadUnidadBase) : (Number(mv.cantidad) || 0);
      const deltaOriginal = deltaStock(mv.tipo, cantBase);
      ajustePorMaterial[mv.materialId] = roundPrec((ajustePorMaterial[mv.materialId] || 0) + deltaOriginal, 8);
    }
  }
  for (const matId in ajustePorMaterial) {
    batch.update(doc(db, COL_MATERIALES, matId), {
      cantidad: increment(-ajustePorMaterial[matId]),
      actualizado: serverTimestamp()
    });
  }
  batch.delete(doc(db, COL_ORDENES, orden.id));
  await batch.commit();
}

/* ---------------- Kits (plantillas de materiales) ---------------- */

const COL_KITS = 'kits';

function limpiarItemsKit(items) {
  return (items || [])
    .filter((it) => it.materialId && (Number(it.cantidad) || 0) > 0)
    .map((it) => ({
      materialId: it.materialId,
      materialNombre: it.materialNombre || '',
      cantidad: Number(it.cantidad) || 0,
      unidad: it.unidad || 'unidad'
    }));
}

export function escucharKits(callback, onError) {
  const q = query(collection(db, COL_KITS), orderBy('nombre'));
  return onSnapshot(q, (snap) => {
    const items = [];
    snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
    callback(items);
  }, (err) => { if (onError) onError(err); });
}

export async function agregarKit(kit) {
  const ref = await addDoc(collection(db, COL_KITS), {
    nombre: kit.nombre || '',
    items: limpiarItemsKit(kit.items),
    creado: serverTimestamp(),
    actualizado: serverTimestamp()
  });
  return ref.id;
}

export async function actualizarKit(id, kit) {
  await updateDoc(doc(db, COL_KITS, id), {
    nombre: kit.nombre || '',
    items: limpiarItemsKit(kit.items),
    actualizado: serverTimestamp()
  });
}

export async function eliminarKit(id) {
  await deleteDoc(doc(db, COL_KITS, id));
}

/* ---------------- Categorias (tipos personalizados) ---------------- */

const COL_CATEGORIAS = 'categorias';

export function escucharCategorias(callback, onError) {
  const q = query(collection(db, COL_CATEGORIAS), orderBy('nombre'));
  return onSnapshot(q, (snap) => {
    const items = [];
    snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
    callback(items);
  }, (err) => { if (onError) onError(err); });
}

export async function agregarCategoria(nombre) {
  const n = String(nombre || '').trim();
  if (!n) throw new Error('El nombre de la categoria no puede estar vacio.');
  const ref = await addDoc(collection(db, COL_CATEGORIAS), { nombre: n, creado: serverTimestamp() });
  return ref.id;
}

export async function eliminarCategoria(id) {
  await deleteDoc(doc(db, COL_CATEGORIAS, id));
}

/* ---------------- Herramientas: despacho/devolucion ---------------- */

export async function actualizarHerramientaDespacho(materialId, responsable, frente, tipo) {
  const ref = doc(db, COL_MATERIALES, materialId);
  if (tipo === 'salida') {
    await updateDoc(ref, {
      estadoHerr: 'en_uso',
      responsableActual: responsable,
      frenteActual: frente,
      historial: arrayUnion({ tipo: 'salida', responsable, frente, fecha: new Date().toISOString() }),
      actualizado: serverTimestamp()
    });
  } else if (tipo === 'devolucion') {
    await updateDoc(ref, {
      estadoHerr: 'disponible',
      responsableActual: '',
      frenteActual: '',
      historial: arrayUnion({ tipo: 'devolucion', responsable, frente, fecha: new Date().toISOString() }),
      actualizado: serverTimestamp()
    });
  }
}

export async function actualizarEstadoOrden(ordenId, nuevoEstado, itemsActualizados) {
  const payload = {};
  if (nuevoEstado !== undefined && nuevoEstado !== null) payload.estado = nuevoEstado;
  if (Array.isArray(itemsActualizados)) payload.items = itemsActualizados;
  if (Object.keys(payload).length === 0) return;
  await updateDoc(doc(db, 'ordenes', ordenId), payload);
}

/* ---------------- Contratos y Frentes ---------------- */

const COL_CONTRATOS = 'contratos';
const DOC_CONTRATOS = 'lista';

export function escucharContratos(callback, onError) {
  return onSnapshot(doc(db, COL_CONTRATOS, DOC_CONTRATOS), (snap) => {
    if (snap.exists()) {
      callback(snap.data().datos || null);
    } else {
      callback(null);
    }
  }, (err) => { if (onError) onError(err); });
}

export async function guardarContratosEnNube(datos) {
  try {
    await setDoc(doc(db, COL_CONTRATOS, DOC_CONTRATOS), {
      datos: datos || {},
      actualizado: serverTimestamp()
    });
  } catch (err) {
    console.warn('Sincronizacion en la nube de contratos no disponible temporalmente:', err.message);
  }
}

/* ---------------- Usuarios y Permisos (Roles) ---------------- */

const COL_USUARIOS = 'usuarios';
export const PROPIETARIO_ADMIN_UID = 'SMODdzViizcfe3MCfAXkUU8AzGm2';
export const PROPIETARIO_ADMIN_CORREO = 'almacenfviecom@gmail.com';

export function esCuentaPropietario(usuario) {
  if (!usuario) return false;
  if (usuario.uid === PROPIETARIO_ADMIN_UID) return true;
  const correo = String(usuario.email || usuario.correo || '').toLowerCase().trim();
  return correo === PROPIETARIO_ADMIN_CORREO;
}

/**
 * Crea o sincroniza el perfil del usuario en /usuarios/{uid}.
 * - El propietario principal queda siempre como 'admin'.
 * - Cualquier nuevo usuario que se registre queda por defecto como 'lector' (solo lectura).
 */
export async function asegurarPerfilUsuario(usuario, extra = {}) {
  if (!usuario || !usuario.uid) return null;
  const esProp = esCuentaPropietario(usuario);
  const ref = doc(db, COL_USUARIOS, usuario.uid);
  const correo = String(usuario.email || '').toLowerCase().trim();
  const nombreBase = String(extra.nombre || usuario.displayName || correo.split('@')[0] || 'Usuario').trim().slice(0, 150);
  const cargoExtra = String(extra.cargo || '').trim().slice(0, 120);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const nuevo = {
        uid: usuario.uid,
        correo,
        nombre: nombreBase,
        cargo: cargoExtra || (esProp ? 'Almacenista / Administrador Principal' : 'Consulta Empresa'),
        rol: esProp ? 'admin' : 'lector',
        activo: true,
        creado: serverTimestamp(),
        ultimoIngreso: serverTimestamp(),
        actualizado: serverTimestamp()
      };
      await setDoc(ref, nuevo);
      return { id: usuario.uid, ...nuevo };
    }

    const actual = snap.data() || {};
    if (actual.activo === false && !esProp) {
      return { id: snap.id, ...actual };
    }

    const cambios = {
      ultimoIngreso: serverTimestamp(),
      actualizado: serverTimestamp()
    };
    if (correo && correo !== actual.correo) cambios.correo = correo;
    if ((extra.nombre || usuario.displayName) && nombreBase && nombreBase !== actual.nombre) {
      cambios.nombre = nombreBase;
    }
    if (cargoExtra && cargoExtra !== actual.cargo) {
      cambios.cargo = cargoExtra;
    }
    if (esProp && (actual.rol !== 'admin' || actual.activo === false)) {
      cambios.rol = 'admin';
      cambios.activo = true;
    }
    try {
      await updateDoc(ref, cambios);
    } catch (_e) {
      /* si las reglas aun se estan propagando o no cambio nada critico, ignorar */
    }
    return {
      id: snap.id,
      ...actual,
      ...cambios,
      rol: esProp ? 'admin' : (actual.rol || 'lector'),
      activo: esProp ? true : (actual.activo !== false)
    };
  } catch (err) {
    console.warn('No se pudo sincronizar perfil de usuario:', err.message);
    return {
      id: usuario.uid,
      uid: usuario.uid,
      correo,
      nombre: nombreBase,
      rol: esProp ? 'admin' : 'lector',
      activo: true
    };
  }
}

export function escucharPerfilUsuario(uid, callback, onError) {
  if (!uid) return () => {};
  return onSnapshot(doc(db, COL_USUARIOS, uid), (snap) => {
    if (snap.exists()) {
      const d = snap.data() || {};
      callback({
        id: snap.id,
        ...d,
        creadoISO: d.creado && d.creado.toDate ? d.creado.toDate().toISOString() : null,
        ultimoIngresoISO: d.ultimoIngreso && d.ultimoIngreso.toDate ? d.ultimoIngreso.toDate().toISOString() : null
      });
    } else {
      callback(null);
    }
  }, (err) => { if (onError) onError(err); });
}

export function escucharUsuarios(callback, onError) {
  return onSnapshot(collection(db, COL_USUARIOS), (snap) => {
    const items = [];
    snap.forEach((d) => {
      const data = d.data() || {};
      items.push({
        id: d.id,
        ...data,
        creadoISO: data.creado && data.creado.toDate ? data.creado.toDate().toISOString() : null,
        ultimoIngresoISO: data.ultimoIngreso && data.ultimoIngreso.toDate ? data.ultimoIngreso.toDate().toISOString() : null
      });
    });
    callback(items);
  }, (err) => { if (onError) onError(err); });
}

export async function actualizarPermisoUsuario(uid, cambios) {
  if (!uid) throw new Error('Usuario invalido.');
  if (uid === PROPIETARIO_ADMIN_UID && (cambios.rol && cambios.rol !== 'admin' || cambios.activo === false)) {
    throw new Error('No se puede quitar el permiso de administrador ni bloquear a la cuenta propietaria principal.');
  }
  const limpio = { actualizado: serverTimestamp() };
  if (cambios.rol !== undefined && ['admin', 'editor', 'lector'].includes(cambios.rol)) {
    limpio.rol = cambios.rol;
  }
  if (cambios.activo !== undefined) {
    limpio.activo = !!cambios.activo;
  }
  if (cambios.cargo !== undefined) {
    limpio.cargo = String(cambios.cargo || '').trim().slice(0, 120);
  }
  if (cambios.nombre !== undefined) {
    limpio.nombre = String(cambios.nombre || '').trim().slice(0, 150);
  }
  await updateDoc(doc(db, COL_USUARIOS, uid), limpio);
}

export { db };
