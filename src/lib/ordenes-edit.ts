/**
 * Helpers de servidor para editar OTs ya creadas (dividir en 2 / corregir
 * cantidad / borrar). Viven acá para no duplicar el cálculo de duración ni el
 * reencadenado respetando los turnos vigentes.
 */
import type { Prisma } from "@prisma/client";
import {
  ceilAMinuto,
  duracionItem,
  reencadenarEnJornada,
  type ItemCalculable,
  type ItemReencadenable,
} from "@/lib/schedule";
import { turnoQueContiene, proximoTurnoDesde, type TurnoConfig } from "@/lib/turnos";

/// Tiempos estándar al reordenar / intercalar órdenes (editables por orden).
export const ESTANDAR_GANCHERA_MIN = 15;
export const ESTANDAR_COLOR_MIN = 15;

/**
 * Calcula los minutos estándar de transición entre dos órdenes consecutivas:
 * - Ganchera: 15 min si cambia el artículo, 0 min si es el mismo artículo.
 * - Color: 15 min si ambas son PINTURA y cambia el color, 0 min en otro caso.
 */
export function calcularTransicionEstandar(
  anterior: { articuloId: string; tipo: "LAVADO" | "PINTURA"; color: string } | null,
  actual: { articuloId: string; tipo: "LAVADO" | "PINTURA"; color: string },
): { minutosGanchera: number; minutosColor: number } {
  if (!anterior) {
    return { minutosGanchera: 0, minutosColor: 0 };
  }
  const cambiaArticulo = anterior.articuloId !== actual.articuloId;
  const cambiaColor =
    anterior.tipo === "PINTURA" &&
    actual.tipo === "PINTURA" &&
    anterior.color.trim().toLowerCase() !== actual.color.trim().toLowerCase();
  return {
    minutosGanchera: cambiaArticulo ? ESTANDAR_GANCHERA_MIN : 0,
    minutosColor: cambiaColor ? ESTANDAR_COLOR_MIN : 0,
  };
}

export function duracionOrdenSeg(args: {
  tipo: "LAVADO" | "PINTURA";
  cantidad: number;
  piezasPorHora: number;
  color: string;
  configPerchas: string | null;
  piezasPorPercha: number | null;
  velocidadLavado: number | null;
}): number {
  const ic: ItemCalculable = {
    tipo: args.tipo,
    cantidadPiezas: args.cantidad,
    piezasPorHora: args.piezasPorHora,
    color: args.color,
    configPerchas: args.configPerchas,
    piezasPorPercha: args.piezasPorPercha,
    velocidadLavado: args.velocidadLavado,
  };
  return duracionItem(ic).totalSeg;
}

/**
 * Re-encadena todas las OTs PENDIENTE posteriores a `inicioProgramadoRef` a partir
 * de `finReferencia`, respetando sus tiempos de transición y las ventanas de Turnos
 * vigentes (para que ninguna orden quede metida en horarios de fábrica cerrada).
 */
export async function reencadenarPosterioresEnJornada(
  tx: Prisma.TransactionClient,
  inicioProgramadoRef: Date,
  finReferencia: Date,
  turnos: TurnoConfig[],
  excludeId?: string,
): Promise<void> {
  const posteriores = await tx.ordenTrabajo.findMany({
    where: {
      estado: "PENDIENTE",
      ...(excludeId ? { id: { not: excludeId } } : {}),
      inicioProgramado: { gt: inicioProgramadoRef },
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

  if (posteriores.length === 0) return;

  const primeraGapSeg =
    ((posteriores[0].minutosGanchera ?? 0) + (posteriores[0].minutosColor ?? 0)) * 60;
  const ancla = ceilAMinuto(new Date(finReferencia.getTime() + primeraGapSeg * 1000));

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
      data: {
        inicioProgramado: inicio,
        inicioTeorico: inicio,
        finTeorico: fin,
      },
    });
  }
}

/**
 * Alias de compatibilidad: si no se pasan turnos, desplaza por deltaMs simple.
 */
export async function desplazarPosteriores(
  tx: Prisma.TransactionClient,
  inicioProgramadoRef: Date,
  deltaMs: number,
): Promise<void> {
  if (deltaMs === 0) return;
  const posteriores = await tx.ordenTrabajo.findMany({
    where: { estado: "PENDIENTE", inicioProgramado: { gt: inicioProgramadoRef } },
    select: { id: true, inicioProgramado: true, inicioTeorico: true, finTeorico: true },
  });
  for (const p of posteriores) {
    await tx.ordenTrabajo.update({
      where: { id: p.id },
      data: {
        inicioProgramado: new Date(p.inicioProgramado.getTime() + deltaMs),
        inicioTeorico: new Date(p.inicioTeorico.getTime() + deltaMs),
        finTeorico: new Date(p.finTeorico.getTime() + deltaMs),
      },
    });
  }
}
