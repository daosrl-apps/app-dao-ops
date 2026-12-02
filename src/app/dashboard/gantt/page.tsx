import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth-guards";
import { sincronizarColaPendientesAlTiempoActual } from "@/lib/cola-sync";
import { obtenerTurnos } from "@/lib/turnos";
import { GanttClient, type GanttOT, type GanttTurno } from "./gantt-client";

export const dynamic = "force-dynamic";

export default async function GanttPage() {
  await requireSession(["SUPERVISOR", "ADMIN", "OPERARIO"]);
  await sincronizarColaPendientesAlTiempoActual(prisma);

  const ahora = new Date();
  const desde = new Date(ahora.getTime() - 14 * 24 * 60 * 60 * 1000);

  const [ordenes, turnosRaw] = await Promise.all([
    prisma.ordenTrabajo.findMany({
      take: 500,
      where: {
        estado: { not: "CANCELADO" },
        OR: [
          { estado: { in: ["PENDIENTE", "EN_CURSO"] } },
          { finReal: { gte: desde } },
          { finTeorico: { gte: desde } },
        ],
      },
      orderBy: { inicioTeorico: "asc" },
      include: {
        articulo: { select: { codigo: true, descripcion: true } },
        pausas: { where: { fin: { not: null } }, select: { inicio: true, fin: true } },
      },
    }),
    obtenerTurnos(),
  ]);

  const turnos: GanttTurno[] = turnosRaw.map((t) => ({
    horaInicio: t.horaInicio,
    minutoInicio: t.minutoInicio,
    duracionMin: t.duracionMin,
  }));

  const items: GanttOT[] = ordenes.map((o) => ({
    id: o.id,
    numero: o.numero,
    cantidad: o.cantidad,
    estado: o.estado,
    tipo: o.tipo,
    color: o.color,
    titulo: o.articulo.descripcion?.trim() || o.articulo.codigo,
    // Proyectado: plan teórico (inicio/fin teóricos).
    inicio: o.inicioTeorico.toISOString(),
    fin: o.finTeorico.toISOString(),
    // Real: se llenan cuando el operario inicia/finaliza la OT.
    inicioReal: o.inicioReal?.toISOString() ?? null,
    finReal: o.finReal?.toISOString() ?? null,
    // Pausas cerradas (segmentos grises sobre la barra real).
    pausas: o.pausas.map((p) => ({ inicio: p.inicio.toISOString(), fin: p.fin!.toISOString() })),
    minutosGanchera: o.minutosGanchera,
    minutosColor: o.minutosColor,
  }));

  return (
    <section className="mx-auto w-full max-w-[1600px] p-1.5 sm:p-4 md:p-6">
      <div className="hidden md:block">
        <h1 className="text-3xl font-bold text-slate-800 mb-1">Gantt</h1>
        <p className="text-slate-600 mb-4">
          Órdenes de trabajo sobre una regla de tiempo continua.
        </p>
      </div>
      <GanttClient items={items} turnos={turnos} />
    </section>
  );
}
