import type { PrismaClient } from "@prisma/client";
import {
  ceilAMinuto,
  colocarEnJornada,
  reencadenarEnJornada,
  type ItemReencadenable,
  type VentanaResolver,
} from "@/lib/schedule";
import { obtenerTurnos, turnoQueContiene, proximoTurnoDesde } from "@/lib/turnos";

let syncPromise: Promise<boolean> | null = null;
let lastSyncAt = 0;

/**
 * Calcula el fin estimado (en ms) de una OT EN_CURSO considerando su inicioReal,
 * duración teórica y pausas (cerradas o abiertas).
 */
export function calcularFinEstimadoEnCursoMs(
  enCurso: {
    inicioReal: Date | null;
    inicioTeorico: Date;
    finTeorico: Date;
    pausas: { inicio: Date; fin: Date | null; duracionOverrideSeg: number | null }[];
  },
  now: Date,
): number {
  const duracionMs = Math.max(
    60_000,
    enCurso.finTeorico.getTime() - enCurso.inicioTeorico.getTime(),
  );
  const pausasMs = enCurso.pausas.reduce((acc, p) => {
    if (p.duracionOverrideSeg != null) return acc + p.duracionOverrideSeg * 1000;
    if (p.fin) return acc + (p.fin.getTime() - p.inicio.getTime());
    return acc + (now.getTime() - p.inicio.getTime());
  }, 0);
  const inicioEfectivoMs = (enCurso.inicioReal ?? enCurso.inicioTeorico).getTime();
  return Math.max(now.getTime(), inicioEfectivoMs + duracionMs + pausasMs);
}

/**
 * Sincroniza automáticamente las OTs PENDIENTE que:
 *  1) quedaron atrasadas respecto de la hora actual / fin estimado de la OT en curso, o
 *  2) tienen su horario de inicio dentro de una franja con la fábrica cerrada según Turnos.
 *
 * Seguridad de datos:
 * - SOLO modifica `inicioProgramado`, `inicioTeorico` y `finTeorico` de OTs `PENDIENTE`.
 * - NUNCA elimina registros ni toca OTs `FINALIZADO`, `CANCELADO` ni `EN_CURSO`.
 */
export async function sincronizarColaPendientesAlTiempoActual(
  prisma: PrismaClient,
  opts?: { force?: boolean },
): Promise<boolean> {
  const force = opts?.force === true;
  const nowMs = Date.now();

  if (!force && nowMs - lastSyncAt < 60_000) {
    return false;
  }
  if (syncPromise) {
    return syncPromise;
  }

  syncPromise = (async () => {
    try {
      const now = new Date();
      const [enCurso, pendientes] = await Promise.all([
        prisma.ordenTrabajo.findFirst({
          where: { estado: "EN_CURSO" },
          orderBy: { inicioProgramado: "asc" },
          include: { pausas: true },
        }),
        prisma.ordenTrabajo.findMany({
          where: { estado: "PENDIENTE" },
          orderBy: [{ inicioProgramado: "asc" }, { numero: "asc" }],
          select: {
            id: true,
            inicioProgramado: true,
            inicioTeorico: true,
            finTeorico: true,
            minutosGanchera: true,
            minutosColor: true,
          },
        }),
      ]);

      if (pendientes.length === 0) {
        lastSyncAt = Date.now();
        return false;
      }

      const baseMs = enCurso ? calcularFinEstimadoEnCursoMs(enCurso, now) : now.getTime();
      const turnos = await obtenerTurnos();
      const resolver: VentanaResolver = {
        ventanaDe: (t) => turnoQueContiene(turnos, t),
        proximoInicio: (desde) => proximoTurnoDesde(turnos, desde),
      };

      const toleranciaMs = force ? 60_000 : 120_000;
      const updates: { id: string; inicio: Date; fin: Date }[] = [];

      let cursorMs = baseMs;
      let yaHuboDesplazamiento = false;

      for (let i = 0; i < pendientes.length; i++) {
        const p = pendientes[i];
        const duracionSeg = Math.max(
          60,
          Math.round((p.finTeorico.getTime() - p.inicioTeorico.getTime()) / 1000),
        );
        const gapMs = ((p.minutosGanchera ?? 0) + (p.minutosColor ?? 0)) * 60_000;

        const requiereGap = i > 0 || !!enCurso;
        const candidatoMs = ceilAMinuto(
          new Date(cursorMs + (requiereGap ? gapMs : 0)),
        ).getTime();

        const actualInicioMs = p.inicioProgramado.getTime();
        const atrasada =
          actualInicioMs < candidatoMs - (yaHuboDesplazamiento ? 30_000 : toleranciaMs);
        // Si la orden pendiente arranca en horario de fábrica cerrada (ej. 01:25 cuando cierra a las 00:00),
        // también debe reacomodarse al próximo turno habilitado.
        const iniciaEnFabricaCerrada = turnoQueContiene(turnos, p.inicioProgramado) === null;

        if (atrasada || iniciaEnFabricaCerrada) {
          const baseColocacion = Math.max(candidatoMs, actualInicioMs);
          const nuevoInicioMs = colocarEnJornada(baseColocacion, duracionSeg, resolver);
          const nuevoFinMs = nuevoInicioMs + duracionSeg * 1000;
          if (Math.abs(nuevoInicioMs - actualInicioMs) > 30_000) {
            updates.push({
              id: p.id,
              inicio: new Date(nuevoInicioMs),
              fin: new Date(nuevoFinMs),
            });
          }
          cursorMs = nuevoFinMs;
          yaHuboDesplazamiento = true;
        } else {
          cursorMs = Math.max(cursorMs, p.finTeorico.getTime());
        }
      }

      if (updates.length > 0) {
        await prisma.$transaction(
          updates.map((u) =>
            prisma.ordenTrabajo.update({
              where: { id: u.id },
              data: {
                inicioProgramado: u.inicio,
                inicioTeorico: u.inicio,
                finTeorico: u.fin,
              },
            }),
          ),
        );
      }

      lastSyncAt = Date.now();
      return updates.length > 0;
    } catch (err) {
      console.error("Error sincronizando cola de pendientes:", err);
      return false;
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

/**
 * Reprograma TODA la cola de OTs PENDIENTE para ajustarse a la configuración
 * vigente de Turnos (se ejecuta cuando el usuario modifica o extiende Turnos).
 *
 * - Si se acortó la jornada (ej. de 24 h a 06:00–00:00), las órdenes que cruzan
 *   las 00:00 saltan automáticamente a las 06:00 del día siguiente.
 * - Si se extendió la jornada (ej. de 06:00–22:00 a 06:00–00:00), las órdenes
 *   que estaban esperando para mañana a las 06:00 se adelantan y aprovechan las
 *   horas nuevas de hoy.
 *
 * Nunca elimina órdenes ni modifica OTs FINALIZADO, CANCELADO o EN_CURSO.
 */
export async function reprogramarColaPendientesPorTurnos(
  prisma: PrismaClient,
): Promise<number> {
  const now = new Date();
  const [enCurso, pendientes] = await Promise.all([
    prisma.ordenTrabajo.findFirst({
      where: { estado: "EN_CURSO" },
      orderBy: { inicioProgramado: "asc" },
      include: { pausas: true },
    }),
    prisma.ordenTrabajo.findMany({
      where: { estado: "PENDIENTE" },
      orderBy: [{ inicioProgramado: "asc" }, { numero: "asc" }],
      select: {
        id: true,
        tipo: true,
        color: true,
        inicioProgramado: true,
        inicioTeorico: true,
        finTeorico: true,
        minutosGanchera: true,
        minutosColor: true,
      },
    }),
  ]);

  if (pendientes.length === 0) return 0;

  const turnos = await obtenerTurnos();
  const resolver: VentanaResolver = {
    ventanaDe: (t) => turnoQueContiene(turnos, t),
    proximoInicio: (desde) => proximoTurnoDesde(turnos, desde),
  };

  let ancla: Date;
  if (enCurso) {
    const finEnCursoMs = calcularFinEstimadoEnCursoMs(enCurso, now);
    const primeraGapMs =
      ((pendientes[0].minutosGanchera ?? 0) + (pendientes[0].minutosColor ?? 0)) * 60_000;
    ancla = ceilAMinuto(new Date(finEnCursoMs + primeraGapMs));
  } else {
    // Si no hay OT en curso y la primera pendiente estaba en el pasado o ya pasó
    // para mañana por un cierre previo que ahora se extendió, arrancamos desde ahora
    // (o desde su inicio si es una fecha futura dentro del mismo turno).
    const primerMs = pendientes[0].inicioProgramado.getTime();
    const ventanaHoy = turnoQueContiene(turnos, now);
    if (ventanaHoy && primerMs > ventanaHoy.fin.getTime()) {
      // Estaba en un día futuro pero hoy todavía hay turno abierto: re-anclamos a ahora
      ancla = ceilAMinuto(now);
    } else {
      ancla = ceilAMinuto(new Date(Math.max(now.getTime(), primerMs)));
    }
  }

  const items: ItemReencadenable[] = pendientes.map((p) => ({
    tipo: p.tipo,
    color: p.color,
    gapSeg: ((p.minutosGanchera ?? 0) + (p.minutosColor ?? 0)) * 60,
    duracionSeg: Math.max(
      60,
      Math.round((p.finTeorico.getTime() - p.inicioTeorico.getTime()) / 1000),
    ),
  }));

  const plan = reencadenarEnJornada(items, ancla, resolver);

  let modificadas = 0;
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < pendientes.length; i++) {
      const p = pendientes[i];
      const { inicio, fin } = plan[i];
      if (
        Math.abs(inicio.getTime() - p.inicioProgramado.getTime()) > 30_000 ||
        Math.abs(fin.getTime() - p.finTeorico.getTime()) > 30_000
      ) {
        modificadas++;
        await tx.ordenTrabajo.update({
          where: { id: p.id },
          data: {
            inicioProgramado: inicio,
            inicioTeorico: inicio,
            finTeorico: fin,
          },
        });
      }
    }
  });

  lastSyncAt = Date.now();
  return modificadas;
}
