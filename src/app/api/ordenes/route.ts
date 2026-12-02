/**
 * GET    /api/ordenes  → lista de OTs (más recientes primero)
 * POST   /api/ordenes  → crear nueva OT (1 OT = 1 ítem LAVADO o PINTURA)
 * DELETE /api/ordenes  → borra TODAS las OTs (solo ADMIN; feature temporal)
 *
 * POST body:
 *   {
 *     articuloId: string,
 *     tipo: "LAVADO" | "PINTURA",
 *     color: string,
 *     cantidad: number,
 *     inicioProgramado: ISOString,
 *     piezasPorPercha?: number,   // solo LAVADO
 *     velocidadLavado?: number,   // solo LAVADO, en m/min
 *     // Si la OT excede el turno, el cliente puede solicitar split:
 *     split?: {
 *       cantidadHoy: number,      // piezas que se completan en este turno
 *     },
 *     // …o forzar que la OT entre completa hoy aunque pase del cierre del
 *     // turno ("extender hasta terminar"): se crea una sola OT sin continuación.
 *     forzarCompleto?: boolean
 *   }
 *
 * Reglas:
 *   - El inicioProgramado debe ser >= "mínimo permitido" = fin de la última
 *     OT activa + gap (15 min base, +30 si cambia color). Si no, 409 OVERLAP.
 *   - Si la OT excede el turno donde cae el inicio, se devuelve `needsSplit`
 *     con una sugerencia de cuántas piezas se completan hoy. El usuario puede:
 *       · reenviar con `split.cantidadHoy` → padre (hoy) + continuación (mañana).
 *         La opción "extender turno N horas" del cliente es esto mismo, con una
 *         `cantidadHoy` calculada a partir de las horas extendidas.
 *       · reenviar con `forzarCompleto: true` → una sola OT que corre más allá
 *         del cierre del turno, sin continuación ("extender hasta terminar").
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireSessionApi } from "@/lib/auth-guards";
import {
  duracionItem,
  ceilAMinuto,
  GAP_BASE_SEG,
  CAMBIO_COLOR_SEG,
  LARGO_LAVADO_M,
  PERCHAS_LAVADO,
  minimoInicio,
  type ItemCalculable,
} from "@/lib/schedule";
import { obtenerTurnos, evaluarOrdenContraTurno } from "@/lib/turnos";
import { registrarAuditoria } from "@/lib/auditoria";

const Body = z.object({
  articuloId: z.string().optional(),
  esEventual: z.boolean().optional(),
  clienteId: z.string().nullable().optional(),
  clienteNombre: z.string().trim().max(120).nullable().optional(),
  descripcionEventual: z.string().trim().max(200).nullable().optional(),
  tipo: z.enum(["LAVADO", "PINTURA"]),
  color: z.string().min(1),
  cantidad: z.number().int().positive(),
  inicioProgramado: z.string().datetime(),
  piezasPorPercha: z.number().positive().max(500).nullable().optional(),
  velocidadLavado: z.number().min(0.1).max(10.0).nullable().optional(),
  minutosGanchera: z.number().int().min(0).max(1440).optional().default(0),
  minutosColor: z.number().int().min(0).max(1440).optional().default(0),
  split: z
    .object({
      cantidadHoy: z.number().int().positive(),
    })
    .nullable()
    .optional(),
  forzarCompleto: z.boolean().optional(),
  moverAlProximoTurno: z.boolean().optional(),
});

export async function GET() {
  const auth = await requireSessionApi(["SUPERVISOR", "ADMIN", "OPERARIO"]);
  if ("response" in auth) return auth.response;

  const ordenes = await prisma.ordenTrabajo.findMany({
    take: 200,
    orderBy: { inicioProgramado: "desc" },
    include: {
      articulo: { include: { cliente: true } },
      creadoPor: { select: { id: true, name: true } },
    },
  });
  return NextResponse.json({ ordenes });
}

export async function DELETE() {
  const auth = await requireSessionApi(["ADMIN"]);
  if ("response" in auth) return auth.response;

  // Borra TODAS las OTs (las pausas caen por cascade) y reinicia el contador
  // `numero` para que la próxima OT vuelva a empezar en #1.
  const borradas = await prisma.$transaction(async (tx) => {
    const r = await tx.ordenTrabajo.deleteMany({});
    await tx.$executeRawUnsafe('ALTER SEQUENCE "OrdenTrabajo_numero_seq" RESTART WITH 1');
    await registrarAuditoria(tx, {
      tipo: "ELIMINAR",
      entidad: "OT",
      resumen: `Borró TODAS las órdenes de trabajo (${r.count})`,
      detalle: { borradas: r.count },
      usuario: { id: auth.claims.sub, name: auth.claims.name },
    });
    return r.count;
  });
  return NextResponse.json({ ok: true, borradas });
}

export async function POST(req: NextRequest) {
  const auth = await requireSessionApi(["SUPERVISOR", "ADMIN"]);
  if ("response" in auth) return auth.response;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const data = parsed.data;
  const esEventual = data.esEventual === true || data.articuloId === "__eventual__";

  if ((data.tipo === "LAVADO" || esEventual) && (data.piezasPorPercha == null || data.velocidadLavado == null)) {
    return NextResponse.json(
      { error: "Se requiere indicar piezas por percha y velocidad de línea" },
      { status: 400 },
    );
  }

  let articulo: { id: string; piezasPorHora: number; configPerchas: string | null } | null = null;

  if (esEventual) {
    const ppp = data.piezasPorPercha!;
    const vel = data.velocidadLavado!;
    const perchas = +(1 / ppp).toFixed(4);
    const tiempoVueltaMin = +(LARGO_LAVADO_M / vel).toFixed(2);
    const piezasPorVuelta = +(PERCHAS_LAVADO * ppp).toFixed(2);
    const piezasPorHora = +((piezasPorVuelta * 60) / tiempoVueltaMin).toFixed(2);

    // Resolver cliente (por clienteId existente, por nombre escrito o "EVENTUAL")
    let targetClienteId = data.clienteId ?? null;
    if (targetClienteId) {
      const found = await prisma.cliente.findUnique({
        where: { id: targetClienteId },
        select: { id: true },
      });
      if (!found) targetClienteId = null;
    }
    if (!targetClienteId) {
      const nombreCliente = (data.clienteNombre?.trim() || "EVENTUAL").toUpperCase();
      const cli = await prisma.cliente.upsert({
        where: { nombre: nombreCliente },
        update: {},
        create: { nombre: nombreCliente },
        select: { id: true },
      });
      targetClienteId = cli.id;
    }

    const descLimpia = data.descripcionEventual?.trim();
    const codigoEv = descLimpia
      ? `EVENTUAL - ${descLimpia.toUpperCase().slice(0, 60)}`
      : "EVENTUAL";
    const descripcionEv = descLimpia
      ? `${descLimpia} (Eventual)`
      : "ARTÍCULO EVENTUAL";
    const colorArticulo = data.tipo === "PINTURA" ? data.color : "Sin color / Revisar";

    articulo = await prisma.articulo.upsert({
      where: {
        clienteId_codigo: {
          clienteId: targetClienteId,
          codigo: codigoEv,
        },
      },
      update: {
        descripcion: descripcionEv,
        perchas,
        tiempoVueltaMin,
        piezasPorVuelta,
        velLineaMtsMin: vel,
        piezasPorHora,
        ...(data.tipo === "PINTURA" ? { color: colorArticulo, colorRevisar: false } : {}),
      },
      create: {
        clienteId: targetClienteId,
        codigo: codigoEv,
        descripcion: descripcionEv,
        perchas,
        tiempoVueltaMin,
        piezasPorVuelta,
        velLineaMtsMin: vel,
        piezasPorHora,
        color: colorArticulo,
        colorRevisar: data.tipo !== "PINTURA",
      },
      select: { id: true, piezasPorHora: true, configPerchas: true },
    });
  } else {
    if (!data.articuloId) {
      return NextResponse.json({ error: "Artículo no seleccionado" }, { status: 400 });
    }
    articulo = await prisma.articulo.findUnique({
      where: { id: data.articuloId },
      select: { id: true, piezasPorHora: true, configPerchas: true },
    });
  }

  if (!articulo) {
    return NextResponse.json({ error: "Artículo no encontrado" }, { status: 400 });
  }

  const guardarParametrosLinea = data.tipo === "LAVADO" || esEventual;
  const ordenPiezasPorPercha = guardarParametrosLinea ? (data.piezasPorPercha ?? null) : null;
  const ordenVelocidadLinea = guardarParametrosLinea ? (data.velocidadLavado ?? null) : null;

  const inicio = new Date(data.inicioProgramado);

  // Validar que el inicio respete el mínimo (no solape con la última activa).
  const ultima = await prisma.ordenTrabajo.findFirst({
    where: { estado: { in: ["PENDIENTE", "EN_CURSO"] } },
    orderBy: { finTeorico: "desc" },
    select: { id: true, numero: true, tipo: true, color: true, finTeorico: true },
  });
  if (ultima) {
    const minPermitido = ceilAMinuto(ultima.finTeorico);
    if (inicio.getTime() < minPermitido.getTime()) {
      return NextResponse.json(
        {
          error: "El horario de inicio se solapa con la OT anterior en curso.",
          minimo: minPermitido.toISOString(),
          ordenAnterior: { numero: ultima.numero, finTeorico: ultima.finTeorico.toISOString() },
        },
        { status: 409 },
      );
    }
  }

  const computar = (cantidad: number) => {
    const ic: ItemCalculable = {
      tipo: data.tipo,
      cantidadPiezas: cantidad,
      piezasPorHora: articulo.piezasPorHora,
      color: data.color,
      configPerchas: articulo.configPerchas ?? null,
      piezasPorPercha: ordenPiezasPorPercha,
      velocidadLavado: ordenVelocidadLinea,
    };
    return duracionItem(ic).totalSeg;
  };

  const turnos = await obtenerTurnos();
  const duracionSegOriginal = computar(data.cantidad);
  const evaluacion = evaluarOrdenContraTurno(turnos, inicio, duracionSegOriginal);

  if (
    !evaluacion.entra &&
    !data.split &&
    !data.forzarCompleto &&
    !data.moverAlProximoTurno
  ) {
    const fraccion = duracionSegOriginal > 0 ? evaluacion.fitSeg / duracionSegOriginal : 0;
    const sugerencia = Math.max(0, Math.min(data.cantidad - 1, Math.floor(data.cantidad * fraccion)));
    return NextResponse.json(
      {
        needsSplit: true,
        fueraDeTurno: evaluacion.fitSeg === 0,
        fitSeg: evaluacion.fitSeg,
        restoSeg: evaluacion.restoSeg,
        finTurno: evaluacion.finTurno.toISOString(),
        proximoInicio: evaluacion.proximoInicio.toISOString(),
        sugerenciaCantidadHoy: sugerencia,
      },
      { status: 200 },
    );
  }

  // Pasar completa al inicio del próximo turno habilitado
  if (!evaluacion.entra && data.moverAlProximoTurno) {
    const inicioProximo = evaluacion.proximoInicio;
    const orden = await prisma.ordenTrabajo.create({
      data: {
        articuloId: articulo.id,
        tipo: data.tipo,
        color: data.color,
        cantidad: data.cantidad,
        piezasPorPercha: ordenPiezasPorPercha,
        velocidadLavado: ordenVelocidadLinea,
        configPerchas: articulo.configPerchas ?? null,
        minutosGanchera: data.minutosGanchera ?? 0,
        minutosColor: data.minutosColor ?? 0,
        inicioProgramado: inicioProximo,
        inicioTeorico: inicioProximo,
        finTeorico: new Date(inicioProximo.getTime() + duracionSegOriginal * 1000),
        creadoPorId: auth.claims.sub,
      },
      include: { articulo: { include: { cliente: true } } },
    });

    await registrarAuditoria(prisma, {
      tipo: "CREAR",
      entidad: "OT",
      entidadId: orden.id,
      resumen: `Creó la OT #${orden.numero} (${data.tipo}, ${data.cantidad} pzs) en el próximo turno`,
      detalle: {
        tipo: data.tipo,
        cantidad: data.cantidad,
        color: data.color,
        inicioProgramado: inicioProximo.toISOString(),
      },
      usuario: { id: auth.claims.sub, name: auth.claims.name },
    });

    return NextResponse.json({ ok: true, orden }, { status: 201 });
  }

  // Hay split → crear padre (hoy) + continuación (mañana).
  if (data.split) {
    const cantidadHoy = data.split.cantidadHoy;
    const cantidadResto = data.cantidad - cantidadHoy;
    if (cantidadHoy <= 0 || cantidadResto <= 0 || cantidadHoy >= data.cantidad) {
      return NextResponse.json(
        { error: "cantidadHoy debe estar entre 1 y cantidad-1" },
        { status: 400 },
      );
    }

    const durHoy = computar(cantidadHoy);
    const durResto = computar(cantidadResto);

    const proximoInicio =
      evaluacion.entra === false ? evaluacion.proximoInicio : new Date(inicio.getTime() + durHoy * 1000);

    const padre = await prisma.ordenTrabajo.create({
      data: {
        articuloId: articulo.id,
        tipo: data.tipo,
        color: data.color,
        cantidad: cantidadHoy,
        piezasPorPercha: ordenPiezasPorPercha,
        velocidadLavado: ordenVelocidadLinea,
        configPerchas: articulo.configPerchas ?? null,
        minutosGanchera: data.minutosGanchera ?? 0,
        minutosColor: data.minutosColor ?? 0,
        inicioProgramado: inicio,
        inicioTeorico: inicio,
        finTeorico: new Date(inicio.getTime() + durHoy * 1000),
        creadoPorId: auth.claims.sub,
      },
      include: { articulo: { include: { cliente: true } } },
    });

    const continuacion = await prisma.ordenTrabajo.create({
      data: {
        articuloId: articulo.id,
        tipo: data.tipo,
        color: data.color,
        cantidad: cantidadResto,
        piezasPorPercha: ordenPiezasPorPercha,
        velocidadLavado: ordenVelocidadLinea,
        configPerchas: articulo.configPerchas ?? null,
        inicioProgramado: proximoInicio,
        inicioTeorico: proximoInicio,
        finTeorico: new Date(proximoInicio.getTime() + durResto * 1000),
        creadoPorId: auth.claims.sub,
        ordenPadreId: padre.id,
      },
      include: { articulo: { include: { cliente: true } } },
    });

    await registrarAuditoria(prisma, {
      tipo: "CREAR",
      entidad: "OT",
      entidadId: padre.id,
      resumen: `Creó la OT #${padre.numero} (${data.tipo}, ${cantidadHoy} pzs) + continuación #${continuacion.numero} (${cantidadResto} pzs)`,
      detalle: { tipo: data.tipo, cantidadHoy, cantidadResto, continuacion: continuacion.numero },
      usuario: { id: auth.claims.sub, name: auth.claims.name },
    });

    return NextResponse.json({ ok: true, orden: padre, continuacion }, { status: 201 });
  }

  // La OT entra completa en el turno.
  const orden = await prisma.ordenTrabajo.create({
    data: {
      articuloId: articulo.id,
      tipo: data.tipo,
      color: data.color,
      cantidad: data.cantidad,
      piezasPorPercha: ordenPiezasPorPercha,
      velocidadLavado: ordenVelocidadLinea,
      configPerchas: articulo.configPerchas ?? null,
      minutosGanchera: data.minutosGanchera ?? 0,
      minutosColor: data.minutosColor ?? 0,
      inicioProgramado: inicio,
      inicioTeorico: inicio,
      finTeorico: new Date(inicio.getTime() + duracionSegOriginal * 1000),
      creadoPorId: auth.claims.sub,
    },
    include: { articulo: { include: { cliente: true } } },
  });

  await registrarAuditoria(prisma, {
    tipo: "CREAR",
    entidad: "OT",
    entidadId: orden.id,
    resumen: `Creó la OT #${orden.numero} (${data.tipo}, ${data.cantidad} pzs)`,
    detalle: { tipo: data.tipo, cantidad: data.cantidad, color: data.color },
    usuario: { id: auth.claims.sub, name: auth.claims.name },
  });

  return NextResponse.json({ ok: true, orden }, { status: 201 });
}
