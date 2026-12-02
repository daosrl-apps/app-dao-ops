/**
 * DELETE /api/ordenes/[id]
 *
 * Borra una OT individual. SUPERVISOR o ADMIN.
 * No se puede borrar una OT EN_CURSO (primero finalizarla o cancelarla).
 *
 * Tras borrar, recompacta las OTs PENDIENTE posteriores: cada una se mueve
 * hacia adelante (más temprano) por (duración + gap) de la que se borró, para
 * cerrar el hueco. Las que están EN_CURSO o FINALIZADA quedan donde estaban.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSessionApi } from "@/lib/auth-guards";
import { registrarAuditoria } from "@/lib/auditoria";
import { duracionOrdenSeg, desplazarPosteriores } from "@/lib/ordenes-edit";
import { ceilAMinuto, reencadenarEnJornada, type ItemReencadenable } from "@/lib/schedule";
import { obtenerTurnos, turnoQueContiene, proximoTurnoDesde } from "@/lib/turnos";
import { sincronizarColaPendientesAlTiempoActual } from "@/lib/cola-sync";
import { formatFechaHora } from "@/lib/utils";

/**
 * PATCH /api/ordenes/[id]
 *
 * Permite editar una OT (PENDIENTE o EN_CURSO). SUPERVISOR/ADMIN.
 * Soporta:
 *  - Corregir la cantidad total (`cantidad` + opcional `piezasHechas`).
 *  - Modificar el horario de inicio (`inicioProgramado` + opcional `reacomodarPosteriores`).
 */
const PatchBody = z
  .object({
    piezasHechas: z.number().int().min(0).optional(),
    cantidad: z.number().int().positive().optional(),
    inicioProgramado: z.string().datetime().optional(),
    reacomodarPosteriores: z.boolean().optional().default(true),
  })
  .refine((d) => d.cantidad !== undefined || d.inicioProgramado !== undefined, {
    message: "Debe indicar cantidad o inicioProgramado",
  });

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = await requireSessionApi(["SUPERVISOR", "ADMIN"]);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;

  const parsed = PatchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const orden = await prisma.ordenTrabajo.findUnique({
    where: { id },
    include: { articulo: { select: { piezasPorHora: true } } },
  });
  if (!orden) return NextResponse.json({ error: "OT no encontrada" }, { status: 404 });
  if (orden.estado !== "PENDIENTE" && orden.estado !== "EN_CURSO") {
    return NextResponse.json(
      { error: "Solo se puede editar una OT pendiente o en curso." },
      { status: 400 },
    );
  }

  // --- Modo 1: Cambio de horario de inicio ---
  if (parsed.data.inicioProgramado !== undefined) {
    const nuevoInicio = new Date(parsed.data.inicioProgramado);
    const reacomodar = parsed.data.reacomodarPosteriores !== false;

    if (orden.estado === "EN_CURSO") {
      await prisma.$transaction(async (tx) => {
        await tx.ordenTrabajo.update({
          where: { id: orden.id },
          data: { inicioReal: nuevoInicio },
        });
        await registrarAuditoria(tx, {
          tipo: "EDITAR",
          entidad: "OT",
          entidadId: orden.id,
          resumen: `Cambió el inicio real de la OT #${orden.numero} a ${formatFechaHora(nuevoInicio)}`,
          detalle: {
            ordenNumero: orden.numero,
            inicioRealAnterior: orden.inicioReal?.toISOString() ?? null,
            inicioRealNuevo: nuevoInicio.toISOString(),
          },
          usuario: { id: auth.claims.sub, name: auth.claims.name },
        });
      });

      if (reacomodar) {
        await sincronizarColaPendientesAlTiempoActual(prisma, { force: true });
      }
      return NextResponse.json({ ok: true });
    }

    // OT PENDIENTE: mueve inicioProgramado/inicioTeorico/finTeorico conservando su duración
    const duracionMs = Math.max(
      60_000,
      orden.finTeorico.getTime() - orden.inicioTeorico.getTime(),
    );
    const nuevoFin = new Date(nuevoInicio.getTime() + duracionMs);
    const turnos = reacomodar ? await obtenerTurnos() : [];

    await prisma.$transaction(async (tx) => {
      await tx.ordenTrabajo.update({
        where: { id: orden.id },
        data: {
          inicioProgramado: nuevoInicio,
          inicioTeorico: nuevoInicio,
          finTeorico: nuevoFin,
        },
      });

      if (reacomodar) {
        const posteriores = await tx.ordenTrabajo.findMany({
          where: {
            estado: "PENDIENTE",
            id: { not: orden.id },
            OR: [
              { inicioProgramado: { gt: orden.inicioProgramado } },
              {
                inicioProgramado: orden.inicioProgramado,
                numero: { gt: orden.numero },
              },
            ],
          },
          orderBy: [{ inicioProgramado: "asc" }, { numero: "asc" }],
          select: {
            id: true,
            tipo: true,
            color: true,
            inicioTeorico: true,
            finTeorico: true,
            minutosGanchera: true,
            minutosColor: true,
          },
        });

        if (posteriores.length > 0) {
          const primeraGapSeg =
            ((posteriores[0].minutosGanchera ?? 0) + (posteriores[0].minutosColor ?? 0)) * 60;
          const ancla = ceilAMinuto(new Date(nuevoFin.getTime() + primeraGapSeg * 1000));

          const items: ItemReencadenable[] = posteriores.map((p) => ({
            tipo: p.tipo,
            color: p.color,
            gapSeg: ((p.minutosGanchera ?? 0) + (p.minutosColor ?? 0)) * 60,
            duracionSeg: Math.max(
              60,
              Math.round((p.finTeorico.getTime() - p.inicioTeorico.getTime()) / 1000),
            ),
          }));

          const plan = reencadenarEnJornada(items, ancla, {
            ventanaDe: (t) => turnoQueContiene(turnos, t),
            proximoInicio: (desde) => proximoTurnoDesde(turnos, desde),
          });

          for (let i = 0; i < posteriores.length; i++) {
            const { inicio, fin } = plan[i];
            await tx.ordenTrabajo.update({
              where: { id: posteriores[i].id },
              data: { inicioProgramado: inicio, inicioTeorico: inicio, finTeorico: fin },
            });
          }
        }
      }

      await registrarAuditoria(tx, {
        tipo: "EDITAR",
        entidad: "OT",
        entidadId: orden.id,
        resumen: `Cambió el horario de inicio de la OT #${orden.numero}: ${formatFechaHora(orden.inicioProgramado)} → ${formatFechaHora(nuevoInicio)}`,
        detalle: {
          ordenNumero: orden.numero,
          inicioAnterior: orden.inicioProgramado.toISOString(),
          inicioNuevo: nuevoInicio.toISOString(),
          reacomodarPosteriores: reacomodar,
        },
        usuario: { id: auth.claims.sub, name: auth.claims.name },
      });
    });

    return NextResponse.json({ ok: true });
  }

  // --- Modo 2: Corrección de cantidad total ---
  const nuevaCantidad = parsed.data.cantidad!;
  const piezasHechas = orden.estado === "EN_CURSO" ? (parsed.data.piezasHechas ?? 0) : 0;
  if (nuevaCantidad < piezasHechas) {
    return NextResponse.json(
      { error: `La cantidad no puede ser menor a las ${piezasHechas} piezas ya hechas.` },
      { status: 400 },
    );
  }
  if (nuevaCantidad === orden.cantidad) {
    return NextResponse.json({ ok: true, sinCambios: true });
  }

  const nuevaDurSeg = duracionOrdenSeg({
    tipo: orden.tipo,
    cantidad: nuevaCantidad,
    piezasPorHora: orden.articulo.piezasPorHora,
    color: orden.color,
    configPerchas: orden.configPerchas,
    piezasPorPercha: orden.piezasPorPercha,
    velocidadLavado: orden.velocidadLavado,
  });
  const nuevoFin = new Date(orden.inicioTeorico.getTime() + nuevaDurSeg * 1000);
  const deltaMs = nuevoFin.getTime() - orden.finTeorico.getTime();

  await prisma.$transaction(async (tx) => {
    await tx.ordenTrabajo.update({
      where: { id: orden.id },
      data: { cantidad: nuevaCantidad, finTeorico: nuevoFin },
    });
    await desplazarPosteriores(tx, orden.inicioProgramado, deltaMs);
    await registrarAuditoria(tx, {
      tipo: "EDITAR",
      entidad: "OT",
      entidadId: orden.id,
      resumen: `Corrigió la cantidad de la OT #${orden.numero}: ${orden.cantidad} → ${nuevaCantidad} pzs`,
      detalle: {
        ordenNumero: orden.numero,
        cantidadAnterior: orden.cantidad,
        cantidadNueva: nuevaCantidad,
        piezasHechas,
      },
      usuario: { id: auth.claims.sub, name: auth.claims.name },
    });
  });

  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = await requireSessionApi(["SUPERVISOR", "ADMIN"]);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;

  const orden = await prisma.ordenTrabajo.findUnique({
    where: { id },
    select: {
      id: true,
      numero: true,
      estado: true,
      inicioProgramado: true,
      inicioTeorico: true,
      finTeorico: true,
    },
  });
  if (!orden) return NextResponse.json({ error: "OT no encontrada" }, { status: 404 });
  if (orden.estado === "EN_CURSO") {
    return NextResponse.json(
      { error: "No se puede borrar una OT en curso. Finalizala o cancelala primero." },
      { status: 400 },
    );
  }

  // Cantidad de tiempo que liberamos = duración total que ocupaba esta OT
  // (incluyendo el "espacio" que reservaba en la cadena, que es su duración).
  const liberadoMs = orden.finTeorico.getTime() - orden.inicioTeorico.getTime();

  await prisma.$transaction(async (tx) => {
    await tx.ordenTrabajo.delete({ where: { id } });

    if (liberadoMs <= 0) return;

    // Recompactar: todas las OTs PENDIENTE con inicio > la borrada se mueven
    // hacia atrás por `liberadoMs`. Las EN_CURSO o FINALIZADA no se tocan.
    const pendientesPosteriores = await tx.ordenTrabajo.findMany({
      where: {
        estado: "PENDIENTE",
        inicioProgramado: { gt: orden.inicioProgramado },
      },
      select: { id: true, inicioProgramado: true, inicioTeorico: true, finTeorico: true },
    });

    for (const p of pendientesPosteriores) {
      await tx.ordenTrabajo.update({
        where: { id: p.id },
        data: {
          inicioProgramado: new Date(p.inicioProgramado.getTime() - liberadoMs),
          inicioTeorico: new Date(p.inicioTeorico.getTime() - liberadoMs),
          finTeorico: new Date(p.finTeorico.getTime() - liberadoMs),
        },
      });
    }
  });

  await registrarAuditoria(prisma, {
    tipo: "ELIMINAR",
    entidad: "OT",
    entidadId: id,
    resumen: `Borró la OT #${orden.numero}`,
    detalle: { ordenNumero: orden.numero },
    usuario: { id: auth.claims.sub, name: auth.claims.name },
  });

  return NextResponse.json({ ok: true });
}
