import { notFound } from "next/navigation";
import Link from "next/link";
import { Droplets, Paintbrush } from "lucide-react";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/auth-guards";
import { formatFechaHora } from "@/lib/utils";
import { formatPiezasPorPercha } from "@/lib/linea";
import { PausasListClient, type PausaItem } from "./pausas-list-client";
import { EditarOTButton } from "./editar-ot-button";

export const dynamic = "force-dynamic";

export default async function OrdenDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const claims = await requireSession();
  const { id } = await params;

  const ot = await prisma.ordenTrabajo.findUnique({
    where: { id },
    include: {
      articulo: { include: { cliente: true } },
      creadoPor: { select: { name: true } },
      pausas: { orderBy: { inicio: "asc" }, include: { usuario: { select: { name: true } } } },
      ordenPadre: { select: { id: true, numero: true } },
      continuaciones: { select: { id: true, numero: true, cantidad: true } },
    },
  });
  if (!ot) notFound();

  // Duración (ms) de una pausa: usa el override manual si está seteado.
  const durPausaMs = (p: (typeof ot.pausas)[number]): number | null => {
    if (p.duracionOverrideSeg != null) return p.duracionOverrideSeg * 1000;
    if (!p.fin) return null;
    return p.fin.getTime() - p.inicio.getTime();
  };
  const tiempoPausadoMs = ot.pausas.reduce((acc, p) => acc + (durPausaMs(p) ?? 0), 0);

  const pausasView: PausaItem[] = ot.pausas.map((p) => {
    const ms = durPausaMs(p);
    return {
      id: p.id,
      motivo: p.motivo,
      inicio: p.inicio.toISOString(),
      fin: p.fin?.toISOString() ?? null,
      usuario: p.usuario?.name ?? null,
      durMin: ms != null ? Math.round(ms / 60000) : null,
    };
  });
  const puedeEliminarPausa = claims.role === "ADMIN" || claims.role === "SUPERVISOR";
  const puedeEditar =
    (claims.role === "ADMIN" || claims.role === "SUPERVISOR") &&
    (ot.estado === "PENDIENTE" || ot.estado === "EN_CURSO");

  const pendientesRaw = puedeEditar
    ? await prisma.ordenTrabajo.findMany({
        where: { estado: "PENDIENTE" },
        orderBy: [{ inicioProgramado: "asc" }, { numero: "asc" }],
        include: { articulo: { select: { codigo: true, descripcion: true } } },
      })
    : [];

  const pendientesResumen = pendientesRaw.map((p) => ({
    id: p.id,
    numero: p.numero,
    titulo: p.articulo.descripcion?.trim() || p.articulo.codigo,
    tipo: p.tipo,
    color: p.color,
    cantidad: p.cantidad,
    inicioTeorico: p.inicioTeorico.toISOString(),
    finTeorico: p.finTeorico.toISOString(),
  }));

  const titulo = ot.articulo.descripcion?.trim() || ot.articulo.codigo;
  const isLavado = ot.tipo === "LAVADO";

  return (
    <section className="mx-auto w-full max-w-3xl p-6">
      <div className="mb-4">
        <Link href="/dashboard/ordenes" className="text-sm text-slate-600 hover:text-slate-900">
          ← Volver al listado
        </Link>
      </div>

      <div className="flex items-center gap-3 mb-3 flex-wrap">
        <span
          className={
            "inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-bold uppercase tracking-wide " +
            (isLavado ? "bg-sky-100 text-sky-800" : "bg-violet-100 text-violet-800")
          }
        >
          {isLavado ? <Droplets className="h-4 w-4" /> : <Paintbrush className="h-4 w-4" />}
          {isLavado ? "Lavado" : "Pintura"}
        </span>
        <EstadoBadge estado={ot.estado} />
        <span className="text-sm uppercase tracking-wider text-slate-500">
          {ot.articulo.cliente.nombre}
        </span>
      </div>

      <h1 className="text-4xl font-black tracking-tight text-slate-900 mb-1">
        #{ot.numero} · {titulo}
      </h1>
      <p className="text-lg text-slate-700 font-semibold mb-6">
        {ot.cantidad} piezas
        {ot.tipo === "PINTURA" && (
          <>
            {` · ${ot.color}`}
            {ot.articulo.piezasPorVuelta != null && (
              <> · {fmtNum(ot.articulo.piezasPorVuelta)} pzs/vuelta</>
            )}
            {ot.articulo.velLineaMtsMin != null && (
              <> · {fmtNum(ot.articulo.velLineaMtsMin)} m/min</>
            )}
            {ot.articulo.piezasPorHora != null && (
              <> · {fmtNum(ot.articulo.piezasPorHora, 1)} pzs/h</>
            )}
          </>
        )}
        {ot.tipo === "LAVADO" && ot.piezasPorPercha != null && ot.velocidadLavado != null && (
          <> · {formatPiezasPorPercha(ot.piezasPorPercha)} · {ot.velocidadLavado} m/min</>
        )}
      </p>

      {puedeEditar && (
        <div className="mb-6">
          <EditarOTButton
            orden={{
              id: ot.id,
              numero: ot.numero,
              estado: ot.estado,
              tipo: ot.tipo,
              color: ot.color,
              cantidad: ot.cantidad,
              inicioProgramado: ot.inicioProgramado.toISOString(),
              inicioTeorico: ot.inicioTeorico.toISOString(),
              inicioReal: ot.inicioReal?.toISOString() ?? null,
              minutosGanchera: ot.minutosGanchera,
              minutosColor: ot.minutosColor,
            }}
            pendientes={pendientesResumen}
          />
        </div>
      )}

      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5 mb-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500 mb-4">
          Parámetros del artículo ({ot.articulo.codigo})
        </h2>
        {isLavado ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <ParamBox
              label="Piezas por percha"
              value={ot.piezasPorPercha != null ? formatPiezasPorPercha(ot.piezasPorPercha) : "—"}
            />
            <ParamBox
              label="Velocidad de línea"
              value={ot.velocidadLavado != null ? `${fmtNum(ot.velocidadLavado)} m/min` : "—"}
            />
            <ParamBox label="Cantidad OT" value={`${ot.cantidad} pzs`} />
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {ot.piezasPorPercha != null && (
              <ParamBox
                label="Piezas por percha"
                value={formatPiezasPorPercha(ot.piezasPorPercha)}
              />
            )}
            <ParamBox
              label="Piezas por vuelta"
              value={
                ot.piezasPorPercha != null
                  ? `${fmtNum(200 * ot.piezasPorPercha)} pzs`
                  : ot.articulo.piezasPorVuelta != null
                    ? `${fmtNum(ot.articulo.piezasPorVuelta)} pzs`
                    : "—"
              }
            />
            <ParamBox
              label="Velocidad de la línea"
              value={
                ot.velocidadLavado != null
                  ? `${fmtNum(ot.velocidadLavado)} m/min`
                  : ot.articulo.velLineaMtsMin != null
                    ? `${fmtNum(ot.articulo.velLineaMtsMin)} m/min`
                    : "—"
              }
            />
            <ParamBox
              label="Piezas por hora"
              value={
                ot.piezasPorPercha != null && ot.velocidadLavado != null
                  ? `${fmtNum((200 * ot.piezasPorPercha * ot.velocidadLavado * 60) / 84, 1)} pzs/h`
                  : ot.articulo.piezasPorHora != null
                    ? `${fmtNum(ot.articulo.piezasPorHora, 1)} pzs/h`
                    : "—"
              }
            />
            {ot.piezasPorPercha == null && ot.articulo.perchas != null && (
              <ParamBox label="Perchas" value={fmtNum(ot.articulo.perchas)} />
            )}
            {(ot.velocidadLavado != null || ot.articulo.tiempoVueltaMin != null) && (
              <ParamBox
                label="Tiempo por vuelta"
                value={`${fmtNum(
                  ot.velocidadLavado != null
                    ? 84 / ot.velocidadLavado
                    : ot.articulo.tiempoVueltaMin!,
                )} min`}
              />
            )}
            <ParamBox label="Color" value={ot.color || "—"} />
          </div>
        )}
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5 mb-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500 mb-4">Tiempos</h2>
        <div className="space-y-4">
          <TiempoFila label="Inicio" teorico={ot.inicioTeorico} real={ot.inicioReal} />
          <TiempoFila label="Fin" teorico={ot.finTeorico} real={ot.finReal} />
          {tiempoPausadoMs > 0 && (
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-base text-slate-500">Tiempo pausado</span>
              <span className="text-lg font-bold tabular-nums text-amber-600">
                {formatDelta(Math.round(tiempoPausadoMs / 60000))}
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-3 border-t border-slate-100 pt-3">
            <span className="text-base text-slate-500">Inicio programado</span>
            <span className="text-lg font-semibold tabular-nums">{formatDT(ot.inicioProgramado)}</span>
          </div>
          {((ot.minutosGanchera ?? 0) > 0 || (ot.minutosColor ?? 0) > 0) && (
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-base text-slate-500">Transición previa</span>
              <span className="text-base font-semibold text-indigo-700">
                {(ot.minutosGanchera ?? 0) > 0 ? `${ot.minutosGanchera} min ganchera` : ""}
                {(ot.minutosGanchera ?? 0) > 0 && (ot.minutosColor ?? 0) > 0 ? " + " : ""}
                {(ot.minutosColor ?? 0) > 0 ? `${ot.minutosColor} min color/cabina` : ""}
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-base text-slate-500">Creado por</span>
            <span className="text-lg font-semibold">{ot.creadoPor.name}</span>
          </div>
        </div>
      </div>

      {(ot.ordenPadre || ot.continuaciones.length > 0) && (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5 mb-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500 mb-3">
            Continuaciones
          </h2>
          {ot.ordenPadre && (
            <p className="text-sm">
              Esta OT continúa la{" "}
              <Link href={`/dashboard/ordenes/${ot.ordenPadre.id}`} className="text-[#1627b1] hover:underline font-medium">
                #{ot.ordenPadre.numero}
              </Link>
            </p>
          )}
          {ot.continuaciones.length > 0 && (
            <p className="text-sm">
              Esta OT continúa en:{" "}
              {ot.continuaciones.map((c, i) => (
                <span key={c.id}>
                  {i > 0 && ", "}
                  <Link href={`/dashboard/ordenes/${c.id}`} className="text-[#1627b1] hover:underline font-medium">
                    #{c.numero}
                  </Link>{" "}
                  ({c.cantidad} pzs)
                </span>
              ))}
            </p>
          )}
        </div>
      )}

      {ot.observaciones && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 shadow-sm p-5 mb-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-amber-700 mb-2">
            Observaciones / justificación
          </h2>
          <p className="text-sm text-amber-900 whitespace-pre-wrap">{ot.observaciones}</p>
        </div>
      )}

      {ot.pausas.length > 0 && (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-5">
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500 mb-3">Pausas</h2>
          <PausasListClient pausas={pausasView} puedeEliminar={puedeEliminarPausa} />
        </div>
      )}
    </section>
  );
}

function EstadoBadge({ estado }: { estado: string }) {
  const cfg: Record<string, { bg: string; text: string; label: string }> = {
    PENDIENTE: { bg: "bg-amber-100", text: "text-amber-800", label: "Pendiente" },
    EN_CURSO: { bg: "bg-blue-100", text: "text-blue-800", label: "En curso" },
    FINALIZADO: { bg: "bg-emerald-100", text: "text-emerald-800", label: "Finalizado" },
    CANCELADO: { bg: "bg-slate-200", text: "text-slate-600", label: "Cancelado" },
  };
  const c = cfg[estado] ?? cfg.PENDIENTE;
  return (
    <span className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${c.bg} ${c.text}`}>
      {c.label}
    </span>
  );
}

/**
 * Fila de tiempo: muestra el teórico y, si hay real, el horario real con un
 * delta +/- coloreado (rojo si se atrasó, verde si se adelantó).
 */
function TiempoFila({
  label,
  teorico,
  real,
}: {
  label: string;
  teorico: Date;
  real: Date | null;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-base text-slate-500">{label}</span>
      <div className="text-right">
        <div className="text-xl font-bold tabular-nums text-slate-900">
          {real ? formatDT(real) : formatDT(teorico)}
          {real && <DeltaBadge teorico={teorico} real={real} />}
        </div>
        {real && (
          <div className="text-sm text-slate-400 tabular-nums">teórico {formatDT(teorico)}</div>
        )}
      </div>
    </div>
  );
}

function DeltaBadge({ teorico, real }: { teorico: Date; real: Date }) {
  const deltaMin = Math.round((real.getTime() - teorico.getTime()) / 60000);
  if (deltaMin === 0) {
    return <span className="ml-2 text-base font-bold text-slate-400">±0m</span>;
  }
  const atrasado = deltaMin > 0;
  const signo = atrasado ? "+" : "−";
  return (
    <span
      className={"ml-2 text-base font-bold " + (atrasado ? "text-red-600" : "text-emerald-600")}
    >
      {signo}
      {formatDelta(Math.abs(deltaMin))}
    </span>
  );
}

function formatDelta(min: number): string {
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h${m}m`;
}

function formatDT(d: Date) {
  return formatFechaHora(d);
}

function fmtNum(v: number, maxFrac = 2) {
  return v.toLocaleString("es-AR", { maximumFractionDigits: maxFrac });
}

function ParamBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 border border-slate-100 px-3.5 py-2.5">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">{value}</p>
    </div>
  );
}
