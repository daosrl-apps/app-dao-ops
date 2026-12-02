/**
 * PATCH  /api/ordenes/[id] → editar cantidad, horario de inicio o tiempos de preparación
 * DELETE /api/ordenes/[id] → borra una OT individual (nunca EN_CURSO) y recompacta la cola
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSessionApi } from "@/lib/auth-guards";
import { registrarAuditoria } from "@/lib/auditoria";
import {
  calcularTransicionEstandar,
  duracionOrdenSeg,
  reencadenarPosterioresEnJornada,
} from "@/lib/ordenes-edit";
import {
  ceilAMinuto,
  colocarEnJornada,
  reencadenarEnJornada,
  type ItemReencadenable,
} from "@/lib/schedule";
import { obtenerTurnos, turnoQueContiene, proximoTurnoDesde } from "@/lib/turnos";
import {
  calcularFinEstimadoEnCursoMs,
  sincronizarColaPendientesAlTiempoActual,
} from "@/lib/cola-sync";
import { formatFechaHora } from "@/lib/utils";

const PatchBody = z
  .object({
    piezasHechas: z.number().int().min(0).optional(),
    cantidad: z.number().int().positive().optional(),
    inicioProgramado: z.string().datetime().optional(),
    modoConflicto: z.enum(["correr", "despues"]).optional(),
    reacomodarPosteriores: z.boolean().optional().default(true),
    minutosGanchera: z.number().int().min(0).max(1440).optional(),
    minutosColor: z.number().int().min(0).max(1440).optional(),
  })
  .refine(
    (d) =>
      d.cantidad !== undefined ||
      d.inicioProgramado !== undefined ||
      d.minutosGanchera !== undefined ||
      d.minutosColor !== undefined,
    { message: "Debe indicar qué campo desea modificar" },
  );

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
    include: { articulo: { select: { codigo: true, descripcion: true, piezasPorHora: true } } },
  });
  if (!orden) return NextResponse.json({ error: "OT no encontrada" }, { status: 404 });
  if (orden.estado !== "PENDIENTE" && orden.estado !== "EN_CURSO") {
    return NextResponse.json(
      { error: "Solo se puede editar una OT pendiente o en curso." },
      { status: 400 },
    );
  }

  // --- Modo 1: Ajuste manual de minutos de preparación (ganchera / color) ---
  if (
    parsed.data.minutosGanchera !== undefined ||
    parsed.data.minutosColor !== undefined
  ) {
    if (orden.estado !== "PENDIENTE") {
      return NextResponse.json(
        { error: "Los tiempos de preparación solo se editan en órdenes pendientes." },
        { status: 400 },
      );
    }

    const nuevosMinGanchera = parsed.data.minutosGanchera ?? orden.minutosGanchera;
    const nuevosMinColor = parsed.data.minutosColor ?? orden.minutosColor;
    const turnos = await obtenerTurnos();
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

    const idx = pendientes.findIndex((p) => p.id === orden.id);
    if (idx < 0) {
      return NextResponse.json({ error: "OT no encontrada en pendientes" }, { status: 404 });
    }

    // Re-encadenamos desde esta OT hacia adelante usando los nuevos minutos
    const colaDesdeEsta = pendientes.slice(idx).map((p, k) =>
      k === 0
        ? { ...p, minutosGanchera: nuevosMinGanchera, minutosColor: nuevosMinColor }
        : p,
    );

    let finPrevMs: number;
    if (idx === 0) {
      finPrevMs = enCurso
        ? calcularFinEstimadoEnCursoMs(enCurso, now)
        : Math.max(now.getTime(), orden.inicioProgramado.getTime() - (orden.minutosGanchera + orden.minutosColor) * 60_000);
    } else {
      finPrevMs = pendientes[idx - 1].finTeorico.getTime();
    }

    const gapEstaMs = (nuevosMinGanchera + nuevosMinColor) * 60_000;
    const ancla = ceilAMinuto(new Date(finPrevMs + gapEstaMs));

    const items: ItemReencadenable[] = colaDesdeEsta.map((p) => ({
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

    await prisma.$transaction(async (tx) => {
      for (let i = 0; i < colaDesdeEsta.length; i++) {
        const p = colaDesdeEsta[i];
        const { inicio, fin } = plan[i];
        await tx.ordenTrabajo.update({
          where: { id: p.id },
          data: {
            inicioProgramado: inicio,
            inicioTeorico: inicio,
            finTeorico: fin,
            ...(i === 0
              ? { minutosGanchera: nuevosMinGanchera, minutosColor: nuevosMinColor }
              : {}),
          },
        });
      }
      await registrarAuditoria(tx, {
        tipo: "EDITAR",
        entidad: "OT",
        entidadId: orden.id,
        resumen: `Ajustó preparación de OT #${orden.numero}: ${nuevosMinGanchera} min ganchera + ${nuevosMinColor} min color`,
        detalle: {
          ordenNumero: orden.numero,
          minutosGanchera: nuevosMinGanchera,
          minutosColor: nuevosMinColor,
        },
        usuario: { id: auth.claims.sub, name: auth.claims.name },
      });
    });

    return NextResponse.json({ ok: true });
  }

  // --- Modo 2: Cambio de horario de inicio (con detección de solapamiento) ---
  if (parsed.data.inicioProgramado !== undefined) {
    const nuevoInicio = new Date(parsed.data.inicioProgramado);
    const modoConflicto = parsed.data.modoConflicto;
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

    // OT PENDIENTE
    const duracionMs = Math.max(
      60_000,
      orden.finTeorico.getTime() - orden.inicioTeorico.getTime(),
    );
    const nuevoFin = new Date(nuevoInicio.getTime() + duracionMs);
    const now = new Date();
    const turnos = await obtenerTurnos();
    const resolver = {
      ventanaDe: (t: Date) => turnoQueContiene(turnos, t),
      proximoInicio: (desde: Date) => proximoTurnoDesde(turnos, desde),
    };

    const [enCurso, otrasPendientes] = await Promise.all([
      prisma.ordenTrabajo.findFirst({
        where: { estado: "EN_CURSO" },
        orderBy: { inicioProgramado: "asc" },
        include: {
          pausas: true,
          articulo: { select: { codigo: true, descripcion: true } },
        },
      }),
      prisma.ordenTrabajo.findMany({
        where: { estado: "PENDIENTE", id: { not: orden.id } },
        orderBy: [{ inicioProgramado: "asc" }, { numero: "asc" }],
        include: { articulo: { select: { codigo: true, descripcion: true } } },
      }),
    ]);

    // 1) Chequear conflicto con la orden EN_CURSO
    if (enCurso) {
      const finEnCursoMs = calcularFinEstimadoEnCursoMs(enCurso, now);
      if (nuevoInicio.getTime() < finEnCursoMs - 30_000) {
        const trans = calcularTransicionEstandar(enCurso, orden);
        const sugeridoDespues = ceilAMinuto(
          new Date(finEnCursoMs + (trans.minutosGanchera + trans.minutosColor) * 60_000),
        );
        if (modoConflicto !== "despues") {
          return NextResponse.json(
            {
              error: "El horario elegido se superpone con la orden que está en curso.",
              conflicto: {
                id: enCurso.id,
                numero: enCurso.numero,
                titulo: enCurso.articulo.descripcion?.trim() || enCurso.articulo.codigo,
                estado: "EN_CURSO",
                inicio: (enCurso.inicioReal ?? enCurso.inicioTeorico).toISOString(),
                fin: new Date(finEnCursoMs).toISOString(),
                sugeridoDespues: sugeridoDespues.toISOString(),
              },
            },
            { status: 409 },
          );
        }

        // Ubicar esta OT primera detrás de EN_CURSO y re-encadenar las demás
        const durSeg = Math.max(60, Math.round(duracionMs / 1000));
        const inicioColocadoMs = colocarEnJornada(sugeridoDespues.getTime(), durSeg, resolver);
        const finColocado = new Date(inicioColocadoMs + durSeg * 1000);
        const ordenFinal = [
          { ...orden, minutosGanchera: trans.minutosGanchera, minutosColor: trans.minutosColor },
          ...otrasPendientes,
        ];
        // Recalcular transición del primero que quedó detrás
        if (ordenFinal.length > 1) {
          const t2 = calcularTransicionEstandar(ordenFinal[0], ordenFinal[1]);
          ordenFinal[1] = { ...ordenFinal[1], ...t2 };
        }
        const itemsResto: ItemReencadenable[] = ordenFinal.slice(1).map((p) => ({
          tipo: p.tipo,
          color: p.color,
          gapSeg: ((p.minutosGanchera ?? 0) + (p.minutosColor ?? 0)) * 60,
          duracionSeg: Math.max(
            60,
            Math.round((p.finTeorico.getTime() - p.inicioTeorico.getTime()) / 1000),
          ),
        }));
        const planResto =
          itemsResto.length > 0
            ? reencadenarEnJornada(
                itemsResto,
                ceilAMinuto(
                  new Date(
                    finColocado.getTime() +
                      ((ordenFinal[1].minutosGanchera ?? 0) + (ordenFinal[1].minutosColor ?? 0)) *
                        60_000,
                  ),
                ),
                resolver,
              )
            : [];

        await prisma.$transaction(async (tx) => {
          await tx.ordenTrabajo.update({
            where: { id: orden.id },
            data: {
              inicioProgramado: new Date(inicioColocadoMs),
              inicioTeorico: new Date(inicioColocadoMs),
              finTeorico: finColocado,
              minutosGanchera: trans.minutosGanchera,
              minutosColor: trans.minutosColor,
            },
          });
          for (let i = 0; i < planResto.length; i++) {
            const p = ordenFinal[i + 1];
            await tx.ordenTrabajo.update({
              where: { id: p.id },
              data: {
                inicioProgramado: planResto[i].inicio,
                inicioTeorico: planResto[i].inicio,
                finTeorico: planResto[i].fin,
                minutosGanchera: p.minutosGanchera,
                minutosColor: p.minutosColor,
              },
            });
          }
          await registrarAuditoria(tx, {
            tipo: "EDITAR",
            entidad: "OT",
            entidadId: orden.id,
            resumen: `Ubicó la OT #${orden.numero} al terminar la OT en curso #${enCurso.numero}`,
            detalle: { ordenNumero: orden.numero, inicioNuevo: new Date(inicioColocadoMs).toISOString() },
            usuario: { id: auth.claims.sub, name: auth.claims.name },
          });
        });

        return NextResponse.json({ ok: true });
      }
    }

    // 2) Chequear conflicto con otra OT PENDIENTE
    const conflictoOt = otrasPendientes.find(
      (otra) =>
        nuevoInicio.getTime() < otra.finTeorico.getTime() - 30_000 &&
        nuevoFin.getTime() > otra.inicioTeorico.getTime() + 30_000,
    );

    if (conflictoOt && !modoConflicto) {
      const trans = calcularTransicionEstandar(conflictoOt, orden);
      const sugeridoDespues = ceilAMinuto(
        new Date(
          conflictoOt.finTeorico.getTime() +
            (trans.minutosGanchera + trans.minutosColor) * 60_000,
        ),
      );
      return NextResponse.json(
        {
          error: "El horario elegido se superpone con otra orden programada.",
          conflicto: {
            id: conflictoOt.id,
            numero: conflictoOt.numero,
            titulo: conflictoOt.articulo.descripcion?.trim() || conflictoOt.articulo.codigo,
            estado: "PENDIENTE",
            inicio: conflictoOt.inicioTeorico.toISOString(),
            fin: conflictoOt.finTeorico.toISOString(),
            sugeridoDespues: sugeridoDespues.toISOString(),
          },
        },
        { status: 409 },
      );
    }

    if (conflictoOt && modoConflicto === "despues") {
      // Poner esta OT justo al terminar la orden en conflicto y re-encadenar las posteriores
      const trans = calcularTransicionEstandar(conflictoOt, orden);
      const durSeg = Math.max(60, Math.round(duracionMs / 1000));
      const candidatoMs = ceilAMinuto(
        new Date(
          conflictoOt.finTeorico.getTime() +
            (trans.minutosGanchera + trans.minutosColor) * 60_000,
        ),
      ).getTime();
      const inicioColocadoMs = colocarEnJornada(candidatoMs, durSeg, resolver);
      const finColocado = new Date(inicioColocadoMs + durSeg * 1000);

      const idxConf = otrasPendientes.findIndex((p) => p.id === conflictoOt.id);
      const posteriores = otrasPendientes.slice(idxConf + 1).map((p) => ({ ...p }));
      if (posteriores.length > 0) {
        const tNext = calcularTransicionEstandar(orden, posteriores[0]);
        posteriores[0] = { ...posteriores[0], ...tNext };
      }

      const itemsResto: ItemReencadenable[] = posteriores.map((p) => ({
        tipo: p.tipo,
        color: p.color,
        gapSeg: ((p.minutosGanchera ?? 0) + (p.minutosColor ?? 0)) * 60,
        duracionSeg: Math.max(
          60,
          Math.round((p.finTeorico.getTime() - p.inicioTeorico.getTime()) / 1000),
        ),
      }));

      const planResto =
        itemsResto.length > 0
          ? reencadenarEnJornada(
              itemsResto,
              ceilAMinuto(
                new Date(
                  finColocado.getTime() +
                    ((posteriores[0].minutosGanchera ?? 0) + (posteriores[0].minutosColor ?? 0)) *
                      60_000,
                ),
              ),
              resolver,
            )
          : [];

      await prisma.$transaction(async (tx) => {
        await tx.ordenTrabajo.update({
          where: { id: orden.id },
          data: {
            inicioProgramado: new Date(inicioColocadoMs),
            inicioTeorico: new Date(inicioColocadoMs),
            finTeorico: finColocado,
            minutosGanchera: trans.minutosGanchera,
            minutosColor: trans.minutosColor,
          },
        });
        for (let i = 0; i < planResto.length; i++) {
          const p = posteriores[i];
          await tx.ordenTrabajo.update({
            where: { id: p.id },
            data: {
              inicioProgramado: planResto[i].inicio,
              inicioTeorico: planResto[i].inicio,
              finTeorico: planResto[i].fin,
              minutosGanchera: p.minutosGanchera,
              minutosColor: p.minutosColor,
            },
          });
        }
        await registrarAuditoria(tx, {
          tipo: "EDITAR",
          entidad: "OT",
          entidadId: orden.id,
          resumen: `Ubicó la OT #${orden.numero} después de la OT #${conflictoOt.numero} (${formatFechaHora(new Date(inicioColocadoMs))})`,
          detalle: {
            ordenNumero: orden.numero,
            despuesDe: conflictoOt.numero,
            inicioNuevo: new Date(inicioColocadoMs).toISOString(),
          },
          usuario: { id: auth.claims.sub, name: auth.claims.name },
        });
      });

      return NextResponse.json({ ok: true });
    }

    // Sin conflicto O modoConflicto === "correr": ubicar en `nuevoInicio` y correr las que se pisan / siguen
    const prevOrden = [...otrasPendientes]
      .reverse()
      .find((o) => o.finTeorico.getTime() <= nuevoInicio.getTime() + 30_000) ?? enCurso;
    const transEsta = calcularTransicionEstandar(prevOrden, orden);

    const aCorrer = otrasPendientes
      .filter((o) => o.finTeorico.getTime() > nuevoInicio.getTime() + 30_000)
      .map((p) => ({ ...p }));

    if (aCorrer.length > 0 && (conflictoOt || reacomodar)) {
      const tFirst = calcularTransicionEstandar(orden, aCorrer[0]);
      aCorrer[0] = { ...aCorrer[0], ...tFirst };
    }

    const planCorridas =
      aCorrer.length > 0 && (conflictoOt || reacomodar)
        ? reencadenarEnJornada(
            aCorrer.map((p) => ({
              tipo: p.tipo,
              color: p.color,
              gapSeg: ((p.minutosGanchera ?? 0) + (p.minutosColor ?? 0)) * 60,
              duracionSeg: Math.max(
                60,
                Math.round((p.finTeorico.getTime() - p.inicioTeorico.getTime()) / 1000),
              ),
            })),
            ceilAMinuto(
              new Date(
                nuevoFin.getTime() +
                  ((aCorrer[0].minutosGanchera ?? 0) + (aCorrer[0].minutosColor ?? 0)) * 60_000,
              ),
            ),
            resolver,
          )
        : [];

    await prisma.$transaction(async (tx) => {
      await tx.ordenTrabajo.update({
        where: { id: orden.id },
        data: {
          inicioProgramado: nuevoInicio,
          inicioTeorico: nuevoInicio,
          finTeorico: nuevoFin,
          minutosGanchera: transEsta.minutosGanchera,
          minutosColor: transEsta.minutosColor,
        },
      });
      for (let i = 0; i < planCorridas.length; i++) {
        const p = aCorrer[i];
        await tx.ordenTrabajo.update({
          where: { id: p.id },
          data: {
            inicioProgramado: planCorridas[i].inicio,
            inicioTeorico: planCorridas[i].inicio,
            finTeorico: planCorridas[i].fin,
            minutosGanchera: p.minutosGanchera,
            minutosColor: p.minutosColor,
          },
        });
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
          modoConflicto: modoConflicto ?? null,
          reacomodarPosteriores: reacomodar,
        },
        usuario: { id: auth.claims.sub, name: auth.claims.name },
      });
    });

    return NextResponse.json({ ok: true });
  }

  // --- Modo 3: Corrección de cantidad total ---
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
  const turnos = await obtenerTurnos();

  await prisma.$transaction(async (tx) => {
    await tx.ordenTrabajo.update({
      where: { id: orden.id },
      data: { cantidad: nuevaCantidad, finTeorico: nuevoFin },
    });
    await reencadenarPosterioresEnJornada(tx, orden.inicioProgramado, nuevoFin, turnos, orden.id);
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

  const turnos = await obtenerTurnos();

  await prisma.$transaction(async (tx) => {
    await tx.ordenTrabajo.delete({ where: { id } });

    // Recompactar todas las OTs PENDIENTE posteriores respetando la jornada de Turnos.
    await reencadenarPosterioresEnJornada(tx, orden.inicioProgramado, orden.inicioProgramado, turnos);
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
