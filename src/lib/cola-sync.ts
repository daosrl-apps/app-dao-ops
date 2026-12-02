import type { PrismaClient } from "@prisma/client";
import { ceilAMinuto, colocarEnJornada, type VentanaResolver } from "@/lib/schedule";
import { obtenerTurnos, turnoQueContiene, proximoTurnoDesde } from "@/lib/turnos";

let syncPromise: Promise<boolean> | null = null;
let lastSyncAt = 0;

/**
 * Sincroniza automáticamente las OTs PENDIENTE que quedaron atrasadas en el tiempo
 * (por ejemplo, si quedaron órdenes de la noche sin hacer y llegó el turno de hoy,
 * o si una OT EN_CURSO arrancó tarde / entró en sobretiempo y las pendientes detrás
 * todavía muestran horarios anteriores a su fin estimado).
 *
 * Seguridad de datos:
 * - SOLO modifica `inicioProgramado`, `inicioTeorico` y `finTeorico` de OTs en
 *   estado `PENDIENTE` que estén atrasadas respecto del horario actual / fin estimado
 *   de la OT en curso.
 * - NUNCA elimina registros ni modifica OTs `FINALIZADO`, `CANCELADO` ni `EN_CURSO`.
 * - Las OTs `PENDIENTE` que ya están programadas en el futuro sin solaparse se
 *   respetan intactas en su horario.
 */
export async function sincronizarColaPendientesAlTiempoActual(
  prisma: PrismaClient,
  opts?: { force?: boolean },
): Promise<boolean> {
  const force = opts?.force === true;
  const nowMs = Date.now();

  // Evitar escrituras repetidas por el polling cada 2 s de TV / Operario.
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

      // Calcular el punto base (cursor) desde el que puede arrancar la primera OT pendiente.
      let baseMs = now.getTime();
      if (enCurso) {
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
        const finEstimadoEnCursoMs = inicioEfectivoMs + duracionMs + pausasMs;
        baseMs = Math.max(now.getTime(), finEstimadoEnCursoMs);
      }

      const turnos = await obtenerTurnos();
      const resolver: VentanaResolver = {
        ventanaDe: (t) => turnoQueContiene(turnos, t),
        proximoInicio: (desde) => proximoTurnoDesde(turnos, desde),
      };

      // Umbral de tolerancia: 1 min en acciones explícitas, 2 min en refrescos pasivos.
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

        // Si es la primera pendiente y NO hay orden en curso, puede arrancar directo a `now`
        // (sin esperar gap sobre una orden anterior ya terminada). En todos los demás casos
        // respeta el gap configurado tras la orden anterior.
        const requiereGap = i > 0 || !!enCurso;
        const candidatoMs = ceilAMinuto(
          new Date(cursorMs + (requiereGap ? gapMs : 0)),
        ).getTime();

        const actualInicioMs = p.inicioProgramado.getTime();

        // Solo reprogramamos si la orden está atrasada o se solapa con la anterior.
        // Si ya está programada más adelante (futuro válido), respetamos su horario.
        const atrasada = actualInicioMs < candidatoMs - (yaHuboDesplazamiento ? 30_000 : toleranciaMs);

        if (atrasada) {
          const nuevoInicioMs = colocarEnJornada(candidatoMs, duracionSeg, resolver);
          const nuevoFinMs = nuevoInicioMs + duracionSeg * 1000;
          updates.push({
            id: p.id,
            inicio: new Date(nuevoInicioMs),
            fin: new Date(nuevoFinMs),
          });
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
