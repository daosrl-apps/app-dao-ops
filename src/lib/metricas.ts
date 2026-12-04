/**
 * Cálculo de métricas de producción.
 *
 * Soporta un rango configurable (inicio/fin) y compara contra una ventana
 * "anterior" del mismo largo. Default: últimos 7 días vs 7 anteriores.
 */
import { prisma } from "@/lib/db";
import { obtenerFeriadosNoLaborables, TURNOS_DEFAULT } from "@/lib/turnos";

export interface Delta {
  actual: number;
  anterior: number;
  /// Diferencia absoluta (actual - anterior).
  delta: number;
  /// Porcentaje (delta / anterior * 100). Null si anterior = 0.
  pct: number | null;
}

function delta(actual: number, anterior: number): Delta {
  return {
    actual,
    anterior,
    delta: actual - anterior,
    pct: anterior === 0 ? null : ((actual - anterior) / anterior) * 100,
  };
}

export interface Ventana {
  inicio: Date;
  fin: Date;
}

export function resolverVentanas(actual: Ventana): { actual: Ventana; anterior: Ventana } {
  const lenMs = actual.fin.getTime() - actual.inicio.getTime();
  const finAnt = new Date(actual.inicio);
  const inicioAnt = new Date(finAnt.getTime() - lenMs);
  return { actual, anterior: { inicio: inicioAnt, fin: finAnt } };
}

/** Helper: últimos 7 días (ventana actual) y los 7 previos. */
export function ventanaUltimaSemana(ref: Date = new Date()): Ventana {
  const fin = ref;
  const inicio = new Date(fin);
  inicio.setDate(inicio.getDate() - 7);
  return { inicio, fin };
}

export interface ColorResumen {
  color: string;
  cantidad: number;
  /// Superficie total pintada en m² (entero redondeado).
  m2: number;
}

export interface ClienteResumen {
  cliente: string;
  cantidad: number;
  /// Superficie total pintada en m² (entero redondeado).
  m2: number;
  /// Cantidad de colores distintos pintados para este cliente.
  cantidadColores: number;
  /// Desglose por color dentro de este cliente.
  porColor: ColorResumen[];
}

export interface HorasDiaDetalle {
  /// Fecha local YYYY-MM-DD.
  fecha: string;
  /// Nombre corto del día de la semana ("Lun", "Mar", etc.).
  diaSemana: string;
  /// Resumen legible de turnos configurados ese día (ej. "Mañana 9h + Tarde 9h").
  detalleTurnos: string;
  /// True si el día fue marcado como feriado / no laborable en Turnos.
  esFeriado: boolean;
  /// Horas normales disponibles (hasta 8 hs por turno habilitado, entero redondeado).
  horasNormales: number;
  /// Horas extras disponibles (excedente sobre 8 hs por turno habilitado, entero redondeado).
  horasExtras: number;
  /// Horas disponibles totales = horasNormales + horasExtras.
  horasDisponibles: number;
  /// Horas cargadas en órdenes no canceladas ese día (entero redondeado).
  horasCargadas: number;
  /// Horas reales trabajadas en órdenes finalizadas ese día (entero redondeado).
  horasReales: number;
  /// Porcentaje de ocupación (cargadas / disponibles * 100, entero redondeado).
  ocupacionPct: number;
  /// Cantidad de órdenes cargadas ese día.
  ordenesCount: number;
}

export interface HorasCapacidad {
  /// Total de horas normales disponibles en el período (hasta 8 hs por turno).
  normales: number;
  /// Total de horas extras disponibles en el período (excedente sobre 8 hs por turno).
  extras: number;
  /// Total de horas de MO disponibles en el período = normales + extras.
  disponibles: number;
  /// Total de horas teóricas cargadas en órdenes no canceladas (entero redondeado).
  cargadas: number;
  /// Total de horas reales trabajadas en órdenes finalizadas (entero redondeado).
  reales: number;
  /// Diferencia disponibles - cargadas (puede ser negativo si se sobrecargó).
  libres: number;
  /// Porcentaje de ocupación del período (cargadas / disponibles * 100).
  ocupacionPct: number;
  /// Desglose día a día del período.
  porDia: HorasDiaDetalle[];
}

export interface DetalleOrdenMetrica {
  /// Fecha local YYYY-MM-DD de finalización.
  fecha: string;
  cliente: string;
  articulo: string;
  color: string;
  tipo: "LAVADO" | "PINTURA";
  cantidad: number;
  /// Superficie pintada en m² (entero redondeado; 0 para lavado o sin dato).
  m2: number;
  duracionTeoricaMin: number;
  duracionRealMin: number;
  desviacionPct: number;
}

export interface MetricasSnapshot {
  ventana: { actual: { inicio: string; fin: string }; anterior: { inicio: string; fin: string } };
  ordenesTotales: Delta;
  piezasPintadas: Delta;
  ordenesIncumplidas: Delta;
  cambiosColor: Delta;
  cambiosPercha: Delta;
  piezasLavadas: Delta;
  horasDisponibles: Delta;
  horasCargadas: Delta;
  horasCapacidad: HorasCapacidad;
  piezasPorColor: ColorResumen[];
  m2PorColor: ColorResumen[];
  piezasPorCliente: ClienteResumen[];
  /// Tabla detalle de OTs FINALIZADAS en la ventana actual.
  detalle: DetalleOrdenMetrica[];
}

interface TurnoSnap {
  nombre: string;
  horaInicio: number;
  minutoInicio: number;
  duracionMin: number;
  habilitado: boolean;
}

interface HistorialTurnoEntry {
  fecha: Date;
  turnos: TurnoSnap[];
}

export async function calcularMetricas(rango?: Ventana): Promise<MetricasSnapshot> {
  const { actual, anterior } = resolverVentanas(rango ?? ventanaUltimaSemana());

  const [actualData, anteriorData, auditoriasTurnos, turnosActuales, feriadosLista] =
    await Promise.all([
      cargarVentana(actual.inicio, actual.fin),
      cargarVentana(anterior.inicio, anterior.fin),
      prisma.auditoria.findMany({
        where: {
          entidad: "Turno",
          createdAt: { lte: actual.fin },
        },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true, detalle: true },
      }),
      prisma.turno.findMany({
        orderBy: { orden: "asc" },
        select: {
          nombre: true,
          horaInicio: true,
          minutoInicio: true,
          duracionMin: true,
          habilitado: true,
        },
      }),
      obtenerFeriadosNoLaborables(),
    ]);

  const feriadosMap = new Map<string, string | undefined>();
  for (const f of feriadosLista) {
    feriadosMap.set(f.fecha, f.motivo);
  }

  const historialTurnos: HistorialTurnoEntry[] = [];
  for (const a of auditoriasTurnos) {
    const parsed = extraerTurnosDeDetalle(a.detalle);
    if (parsed) {
      historialTurnos.push({ fecha: a.createdAt, turnos: parsed });
    }
  }
  const turnosFallback: TurnoSnap[] =
    turnosActuales.length > 0
      ? turnosActuales
      : TURNOS_DEFAULT.map((t) => ({
          nombre: t.nombre,
          horaInicio: t.horaInicio,
          minutoInicio: t.minutoInicio,
          duracionMin: t.duracionMin,
          habilitado: t.habilitado,
        }));

  const horasCapacidad = calcularCapacidadVentana(
    actual.inicio,
    actual.fin,
    actualData.ordenesResumenDia,
    historialTurnos,
    turnosFallback,
    feriadosMap,
  );
  const horasCapacidadAnterior = calcularCapacidadVentana(
    anterior.inicio,
    anterior.fin,
    anteriorData.ordenesResumenDia,
    historialTurnos,
    turnosFallback,
    feriadosMap,
  );

  // Acumulado por color (piezas y m² juntos — solo PINTURA).
  const porColorMap = new Map<string, { cantidad: number; m2Exact: number }>();
  for (const it of actualData.items) {
    const prev = porColorMap.get(it.color) ?? { cantidad: 0, m2Exact: 0 };
    prev.cantidad += it.cantidad;
    if (it.superficieM2 != null && it.superficieM2 > 0) {
      prev.m2Exact += it.cantidad * it.superficieM2;
    }
    porColorMap.set(it.color, prev);
  }

  const piezasPorColor: ColorResumen[] = Array.from(porColorMap.entries())
    .map(([color, v]) => ({
      color,
      cantidad: Math.round(v.cantidad),
      m2: Math.round(v.m2Exact),
    }))
    .sort((a, b) => b.cantidad - a.cantidad);

  const m2PorColor: ColorResumen[] = Array.from(porColorMap.entries())
    .filter(([, v]) => v.m2Exact > 0)
    .sort((a, b) => b[1].m2Exact - a[1].m2Exact)
    .map(([color, v]) => ({
      color,
      cantidad: Math.round(v.cantidad),
      m2: Math.round(v.m2Exact),
    }));

  // Acumulado por cliente con m² y desglose por color (solo PINTURA).
  const porClienteMap = new Map<
    string,
    {
      cantidad: number;
      m2Exact: number;
      colores: Map<string, { cantidad: number; m2Exact: number }>;
    }
  >();
  for (const it of actualData.items) {
    let entry = porClienteMap.get(it.cliente);
    if (!entry) {
      entry = { cantidad: 0, m2Exact: 0, colores: new Map() };
      porClienteMap.set(it.cliente, entry);
    }
    const itemM2 = it.superficieM2 != null && it.superficieM2 > 0 ? it.cantidad * it.superficieM2 : 0;
    entry.cantidad += it.cantidad;
    entry.m2Exact += itemM2;

    const col = entry.colores.get(it.color) ?? { cantidad: 0, m2Exact: 0 };
    col.cantidad += it.cantidad;
    col.m2Exact += itemM2;
    entry.colores.set(it.color, col);
  }

  const piezasPorCliente: ClienteResumen[] = Array.from(porClienteMap.entries())
    .map(([cliente, entry]) => {
      const porColor: ColorResumen[] = Array.from(entry.colores.entries())
        .map(([color, cv]) => ({
          color,
          cantidad: Math.round(cv.cantidad),
          m2: Math.round(cv.m2Exact),
        }))
        .sort((a, b) => b.cantidad - a.cantidad);

      return {
        cliente,
        cantidad: Math.round(entry.cantidad),
        m2: Math.round(entry.m2Exact),
        cantidadColores: porColor.length,
        porColor,
      };
    })
    .sort((a, b) => b.cantidad - a.cantidad);

  // Detalle: OTs FINALIZADAS en la ventana actual con su desviación.
  const detalle: DetalleOrdenMetrica[] = actualData.itemsFinalizados.map((it) => ({
    fecha: toLocalYMD(it.finReal),
    cliente: it.cliente,
    articulo: it.articulo,
    color: it.color,
    tipo: it.tipo,
    cantidad: it.cantidad,
    m2: Math.round(it.m2Exact),
    duracionTeoricaMin: Math.round(it.duracionTeoricaSeg / 60),
    duracionRealMin: Math.round(it.duracionRealSeg / 60),
    desviacionPct:
      it.duracionTeoricaSeg > 0
        ? Math.round(
            ((it.duracionRealSeg - it.duracionTeoricaSeg) / it.duracionTeoricaSeg) * 100,
          )
        : 0,
  }));

  return {
    ventana: {
      actual: { inicio: actual.inicio.toISOString(), fin: actual.fin.toISOString() },
      anterior: { inicio: anterior.inicio.toISOString(), fin: anterior.fin.toISOString() },
    },
    ordenesTotales: delta(actualData.totalOrdenes, anteriorData.totalOrdenes),
    piezasPintadas: delta(actualData.piezasPintadas, anteriorData.piezasPintadas),
    ordenesIncumplidas: delta(actualData.incumplidas, anteriorData.incumplidas),
    cambiosColor: delta(actualData.cambiosColor, anteriorData.cambiosColor),
    cambiosPercha: delta(actualData.cambiosPercha, anteriorData.cambiosPercha),
    piezasLavadas: delta(actualData.piezasLavadas, anteriorData.piezasLavadas),
    horasDisponibles: delta(horasCapacidad.disponibles, horasCapacidadAnterior.disponibles),
    horasCargadas: delta(horasCapacidad.cargadas, horasCapacidadAnterior.cargadas),
    horasCapacidad,
    piezasPorColor,
    m2PorColor,
    piezasPorCliente,
    detalle,
  };
}

interface ResumenDiaOrdenes {
  cargadasMin: number;
  realesMin: number;
  ordenesCount: number;
}

interface VentanaData {
  totalOrdenes: number;
  piezasPintadas: number;
  piezasLavadas: number;
  incumplidas: number;
  cambiosColor: number;
  cambiosPercha: number;
  ordenesResumenDia: Map<string, ResumenDiaOrdenes>;
  items: { color: string; cliente: string; cantidad: number; superficieM2: number | null }[];
  itemsFinalizados: {
    finReal: Date;
    cliente: string;
    articulo: string;
    color: string;
    tipo: "LAVADO" | "PINTURA";
    cantidad: number;
    m2Exact: number;
    duracionTeoricaSeg: number;
    duracionRealSeg: number;
  }[];
}

async function cargarVentana(inicio: Date, fin: Date): Promise<VentanaData> {
  // Tomamos OTs no canceladas cuyo inicioProgramado cae en la ventana.
  // Las ordenamos por inicio para contabilizar transiciones de color/ganchera.
  const ordenes = await prisma.ordenTrabajo.findMany({
    where: {
      inicioProgramado: { gte: inicio, lte: fin },
      estado: { not: "CANCELADO" },
    },
    orderBy: { inicioProgramado: "asc" },
    include: { articulo: { include: { cliente: true } } },
  });

  let piezasPintadas = 0;
  let piezasLavadas = 0;
  let incumplidas = 0;
  let cambiosColor = 0;
  let cambiosPercha = 0;
  const items: VentanaData["items"] = [];
  const itemsFinalizados: VentanaData["itemsFinalizados"] = [];
  const ordenesResumenDia = new Map<string, ResumenDiaOrdenes>();

  let prevColor: string | null = null;
  let prevPerchasConfig: string | null = null;

  for (const ot of ordenes) {
    const dTeoSeg = Math.max(0, (ot.finTeorico.getTime() - ot.inicioTeorico.getTime()) / 1000);
    const diaKey = toLocalYMD(ot.inicioProgramado);
    const diaStats = ordenesResumenDia.get(diaKey) ?? {
      cargadasMin: 0,
      realesMin: 0,
      ordenesCount: 0,
    };
    diaStats.cargadasMin += dTeoSeg / 60;
    diaStats.ordenesCount += 1;

    if (ot.estado === "FINALIZADO" && ot.inicioReal && ot.finReal) {
      if (ot.tipo === "PINTURA") piezasPintadas += ot.cantidad;
      if (ot.tipo === "LAVADO") piezasLavadas += ot.cantidad;

      const dRealSeg = Math.max(0, (ot.finReal.getTime() - ot.inicioReal.getTime()) / 1000);
      diaStats.realesMin += dRealSeg / 60;
      if (dTeoSeg > 0 && dRealSeg > dTeoSeg * 1.15) incumplidas++;

      const sup = ot.articulo.superficieM2 ?? 0;
      const m2Exact = ot.tipo === "PINTURA" && sup > 0 ? ot.cantidad * sup : 0;

      itemsFinalizados.push({
        finReal: ot.finReal,
        cliente: ot.articulo.cliente.nombre,
        articulo: ot.articulo.codigo,
        color: ot.tipo === "PINTURA" ? ot.color : "(lavado)",
        tipo: ot.tipo,
        cantidad: ot.cantidad,
        m2Exact,
        duracionTeoricaSeg: dTeoSeg,
        duracionRealSeg: dRealSeg,
      });
    }

    ordenesResumenDia.set(diaKey, diaStats);

    // Cambio de percha / ganchera:
    // 1) Si el supervisor registró minutosGanchera > 0 (cambio explícito al crear/reordenar la OT)
    // 2) Fallback: si configPerchas tiene texto cargado y cambió respecto a la OT anterior.
    const perchasConfig = (ot.configPerchas ?? "").trim();
    if ((ot.minutosGanchera ?? 0) > 0) {
      cambiosPercha++;
    } else if (
      prevPerchasConfig !== null &&
      prevPerchasConfig !== "" &&
      perchasConfig !== "" &&
      prevPerchasConfig !== perchasConfig
    ) {
      cambiosPercha++;
    }
    if (perchasConfig !== "") {
      prevPerchasConfig = perchasConfig;
    }

    // Para "piezas por color", "m² por color" y "clientes" cuentan OTs de PINTURA.
    if (ot.tipo === "PINTURA") {
      items.push({
        color: ot.color,
        cliente: ot.articulo.cliente.nombre,
        cantidad: ot.cantidad,
        superficieM2: ot.articulo.superficieM2 ?? null,
      });

      const colorNorm = ot.color.trim().toLowerCase();
      const cambiaColor = prevColor !== null && prevColor !== colorNorm;
      if (cambiaColor || (ot.minutosColor ?? 0) > 0) {
        cambiosColor++;
      }
      prevColor = colorNorm;
    }
  }

  // Solo contamos órdenes finalizadas como "ordenes totales".
  const totalOrdenes = ordenes.filter((o) => o.estado === "FINALIZADO").length;

  return {
    totalOrdenes,
    piezasPintadas,
    piezasLavadas,
    incumplidas,
    cambiosColor,
    cambiosPercha,
    ordenesResumenDia,
    items,
    itemsFinalizados,
  };
}

// =============================================================================
// Capacidad de horas MO según Turnos configurados día por día
// =============================================================================

const DIAS_SEMANA = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function extraerTurnosDeDetalle(detalle: unknown): TurnoSnap[] | null {
  if (!detalle || typeof detalle !== "object") return null;
  const raw = (detalle as Record<string, unknown>).turnos;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const parsed: TurnoSnap[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.duracionMin !== "number") continue;
    parsed.push({
      nombre: typeof o.nombre === "string" ? o.nombre : "Turno",
      horaInicio: typeof o.horaInicio === "number" ? o.horaInicio : 0,
      minutoInicio: typeof o.minutoInicio === "number" ? o.minutoInicio : 0,
      duracionMin: o.duracionMin,
      habilitado: typeof o.habilitado === "boolean" ? o.habilitado : true,
    });
  }
  return parsed.length > 0 ? parsed : null;
}

function fmtDuracionTurno(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

const MINUTOS_NORMALES_POR_TURNO = 8 * 60; // 8 hs normales por turno; excedente = horas extras.

function calcularCapacidadVentana(
  inicio: Date,
  fin: Date,
  ordenesResumenDia: Map<string, ResumenDiaOrdenes>,
  historialTurnos: HistorialTurnoEntry[],
  turnosFallback: TurnoSnap[],
  feriadosMap: Map<string, string | undefined>,
): HorasCapacidad {
  // Si `fin` cae exactamente a las 00:00:00.000 (borde exclusivo de ventana anterior),
  // retrocedemos 1 ms para no contar un día extra.
  const finEfectivo =
    fin.getTime() > inicio.getTime() &&
    fin.getHours() === 0 &&
    fin.getMinutes() === 0 &&
    fin.getSeconds() === 0 &&
    fin.getMilliseconds() === 0
      ? new Date(fin.getTime() - 1)
      : fin;

  const cursor = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate(), 0, 0, 0, 0);
  const ultimoDia = new Date(
    finEfectivo.getFullYear(),
    finEfectivo.getMonth(),
    finEfectivo.getDate(),
    0,
    0,
    0,
    0,
  );

  let totalNormMin = 0;
  let totalExtMin = 0;
  let totalDispMin = 0;
  let totalCargMin = 0;
  let totalRealMin = 0;
  const porDia: HorasDiaDetalle[] = [];

  while (cursor.getTime() <= ultimoDia.getTime()) {
    const startOfDay = new Date(
      cursor.getFullYear(),
      cursor.getMonth(),
      cursor.getDate(),
      0,
      0,
      0,
      0,
    );
    const endOfDay = new Date(
      cursor.getFullYear(),
      cursor.getMonth(),
      cursor.getDate(),
      23,
      59,
      59,
      999,
    );

    const ymd = toLocalYMD(cursor);
    const dayOfWeek = cursor.getDay();
    const esFinDeSemana = dayOfWeek === 0 || dayOfWeek === 6;
    const esFeriado = feriadosMap.has(ymd);

    // Buscar la última configuración de turnos registrada hasta el cierre de este día.
    let turnosDia: TurnoSnap[] | null = null;
    let editadoEseDia = false;
    for (const h of historialTurnos) {
      if (h.fecha.getTime() <= endOfDay.getTime()) {
        turnosDia = h.turnos;
        if (h.fecha.getTime() >= startOfDay.getTime()) {
          editadoEseDia = true;
        }
      } else {
        break;
      }
    }
    const turnosAplicables = turnosDia ?? turnosFallback;

    const stats = ordenesResumenDia.get(ymd) ?? {
      cargadasMin: 0,
      realesMin: 0,
      ordenesCount: 0,
    };

    let normMinDia = 0;
    let extMinDia = 0;
    let dispMinDia = 0;
    let detalleTurnos = "";
    if (esFeriado) {
      const motivo = feriadosMap.get(ymd);
      detalleTurnos = motivo ? `Feriado — ${motivo}` : "Feriado (no laborable)";
    } else if (esFinDeSemana && stats.ordenesCount === 0 && !editadoEseDia) {
      detalleTurnos = "Fin de semana (sin actividad)";
    } else {
      const habilitados = turnosAplicables.filter((t) => t.habilitado);
      for (const t of habilitados) {
        normMinDia += Math.min(t.duracionMin, MINUTOS_NORMALES_POR_TURNO);
        extMinDia += Math.max(0, t.duracionMin - MINUTOS_NORMALES_POR_TURNO);
      }
      dispMinDia = normMinDia + extMinDia;
      detalleTurnos =
        habilitados.length > 0
          ? habilitados.map((t) => `${t.nombre} ${fmtDuracionTurno(t.duracionMin)}`).join(" + ")
          : "Sin turnos habilitados";
    }

    totalNormMin += normMinDia;
    totalExtMin += extMinDia;
    totalDispMin += dispMinDia;
    totalCargMin += stats.cargadasMin;
    totalRealMin += stats.realesMin;

    const hsNorm = Math.round(normMinDia / 60);
    const hsExt = Math.round(extMinDia / 60);
    const hsDisp = hsNorm + hsExt;
    const hsCarg = Math.round(stats.cargadasMin / 60);
    const hsReal = Math.round(stats.realesMin / 60);
    const ocupacionDia =
      dispMinDia > 0 ? Math.round((stats.cargadasMin / dispMinDia) * 100) : 0;

    porDia.push({
      fecha: ymd,
      diaSemana: DIAS_SEMANA[dayOfWeek] ?? "",
      detalleTurnos,
      esFeriado,
      horasNormales: hsNorm,
      horasExtras: hsExt,
      horasDisponibles: hsDisp,
      horasCargadas: hsCarg,
      horasReales: hsReal,
      ocupacionPct: ocupacionDia,
      ordenesCount: stats.ordenesCount,
    });

    cursor.setDate(cursor.getDate() + 1);
  }

  const normales = Math.round(totalNormMin / 60);
  const extras = Math.round(totalExtMin / 60);
  const disponibles = normales + extras;
  const cargadas = Math.round(totalCargMin / 60);
  const reales = Math.round(totalRealMin / 60);
  const libres = disponibles - cargadas;
  const ocupacionPct = totalDispMin > 0 ? Math.round((totalCargMin / totalDispMin) * 100) : 0;

  return {
    normales,
    extras,
    disponibles,
    cargadas,
    reales,
    libres,
    ocupacionPct,
    porDia,
  };
}

function toLocalYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
