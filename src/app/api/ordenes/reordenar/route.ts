/**
 * PUT /api/ordenes/reordenar
 * Body: { ids: string[] }  // nuevo orden de TODAS las OTs PENDIENTE
 *
 * Reordena las OTs PENDIENTE (flechas ↑↓, drag & drop, o "Ubicar antes/después de").
 * - Recalcula automáticamente los tiempos de transición estándar (15 min ganchera si
 *   cambia de artículo, +15 min color si cambia de color en PINTURA→PINTURA) para las
 *   órdenes cuya orden anterior cambió tras el reordenamiento. Las parejas que no
 *   cambiaron de vecina conservan sus minutos personalizados.
 * - Ancla detrás de la OT EN_CURSO (si hay) o del horario vigente.
 * - Re-encadena toda la cola respetando los Turnos configurados.
 * - Nunca toca OTs EN_CURSO ni FINALIZADO. Solo SUPERVISOR / ADMIN.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSessionApi } from "@/lib/auth-guards";
import { registrarAuditoria } from "@/lib/auditoria";
import { ceilAMinuto, reencadenarEnJornada, type ItemReencadenable } from "@/lib/schedule";
import { obtenerTurnos, turnoQueContiene, proximoTurnoDesde } from "@/lib/turnos";
import { calcularFinEstimadoEnCursoMs } from "@/lib/cola-sync";
import { calcularTransicionEstandar } from "@/lib/ordenes-edit";

const Body = z.object({ ids: z.array(z.string().min(1)).min(1) });

export async function PUT(req: NextRequest) {
  const auth = await requireSessionApi(["SUPERVISOR", "ADMIN"]);
  if ("response" in auth) return auth.response;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Falta la lista de ids" }, { status: 400 });
  }
  const { ids } = parsed.data;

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
        numero: true,
        articuloId: true,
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

  // El orden recibido debe ser exactamente una permutación de las PENDIENTE.
  const setActual = new Set(pendientes.map((p) => p.id));
  const setNuevo = new Set(ids);
  if (setActual.size !== setNuevo.size || ids.some((id) => !setActual.has(id))) {
    return NextResponse.json(
      { error: "La lista de órdenes cambió mientras editabas. Recargá la lista e intentá de nuevo." },
      { status: 409 },
    );
  }

  // Recordar quién era la vecina anterior de cada OT antes de reordenar
  const prevAntesPorId = new Map<string, string | null>();
  for (let i = 0; i < pendientes.length; i++) {
    prevAntesPorId.set(pendientes[i].id, i === 0 ? (enCurso?.id ?? null) : pendientes[i - 1].id);
  }

  const byId = new Map(pendientes.map((p) => [p.id, p]));
  const ordenadas = ids.map((id) => byId.get(id)!);

  // Recalcular transiciones estándar (15 min ganchera / 15 min color) solo cuando cambió la vecina anterior
  const transicionesNuevas = ordenadas.map((o, i) => {
    const nuevoAnterior = i === 0 ? enCurso : ordenadas[i - 1];
    const nuevoPrevId = nuevoAnterior?.id ?? null;
    const viejoPrevId = prevAntesPorId.get(o.id) ?? null;

    if (nuevoPrevId !== viejoPrevId) {
      return calcularTransicionEstandar(nuevoAnterior, o);
    }
    return {
      minutosGanchera: o.minutosGanchera ?? 0,
      minutosColor: o.minutosColor ?? 0,
    };
  });

  // Ancla: detrás de la OT en curso (+ transición de la 1ª pendiente) o el arranque vigente
  const now = new Date();
  let ancla: Date;
  if (enCurso) {
    const finEnCursoMs = calcularFinEstimadoEnCursoMs(enCurso, now);
    const gapPrimeraMs =
      (transicionesNuevas[0].minutosGanchera + transicionesNuevas[0].minutosColor) * 60_000;
    ancla = ceilAMinuto(new Date(finEnCursoMs + gapPrimeraMs));
  } else {
    const anclaMs = Math.max(
      now.getTime(),
      Math.min(...pendientes.map((p) => p.inicioProgramado.getTime())),
    );
    ancla = ceilAMinuto(new Date(anclaMs));
  }

  const items: ItemReencadenable[] = ordenadas.map((o, i) => ({
    tipo: o.tipo,
    color: o.color,
    gapSeg: (transicionesNuevas[i].minutosGanchera + transicionesNuevas[i].minutosColor) * 60,
    duracionSeg: Math.max(
      60,
      Math.round((o.finTeorico.getTime() - o.inicioTeorico.getTime()) / 1000),
    ),
  }));

  const turnos = await obtenerTurnos();
  const plan = reencadenarEnJornada(items, ancla, {
    ventanaDe: (t) => turnoQueContiene(turnos, t),
    proximoInicio: (desde) => proximoTurnoDesde(turnos, desde),
  });

  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < ordenadas.length; i++) {
      const o = ordenadas[i];
      const { inicio, fin } = plan[i];
      const tr = transicionesNuevas[i];
      await tx.ordenTrabajo.update({
        where: { id: o.id },
        data: {
          inicioProgramado: inicio,
          inicioTeorico: inicio,
          finTeorico: fin,
          minutosGanchera: tr.minutosGanchera,
          minutosColor: tr.minutosColor,
        },
      });
    }
    await registrarAuditoria(tx, {
      tipo: "REORDENAR",
      entidad: "OT",
      resumen: `Reordenó ${ordenadas.length} OTs pendientes`,
      detalle: { ordenNuevo: ordenadas.map((o) => o.numero) },
      usuario: { id: auth.claims.sub, name: auth.claims.name },
    });
  });

  return NextResponse.json({ ok: true });
}
