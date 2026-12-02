"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronRight,
  Clock,
  Droplets,
  GitBranch,
  GripVertical,
  Paintbrush,
  Pencil,
  Trash2,
  XCircle,
} from "lucide-react";
import { formatFecha, formatHora } from "@/lib/utils";
import { EditarOTModal, type PendienteResumen } from "./editar-ot-modal";

export interface OrdenView {
  id: string;
  numero: number;
  estado: "PENDIENTE" | "EN_CURSO" | "FINALIZADO" | "CANCELADO";
  tipo: "LAVADO" | "PINTURA";
  color: string;
  cantidad: number;
  cantidadCompletada: number;
  inicioProgramado: string;
  inicioTeorico: string;
  finTeorico: string;
  inicioReal: string | null;
  finReal: string | null;
  minutosGanchera?: number;
  minutosColor?: number;
  creadoPor: string;
  piezasPorPercha?: number | null;
  velocidadLavado?: number | null;
  articulo: {
    codigo: string;
    descripcion: string | null;
    cliente: string;
    piezasPorVuelta?: number | null;
    velLineaMtsMin?: number | null;
    piezasPorHora?: number | null;
  };
  esContinuacion: boolean;
}

export function OrdenesListClient({
  items,
  esAdmin,
  puedeReordenar,
  puedeEditar,
}: {
  items: OrdenView[];
  esAdmin: boolean;
  puedeReordenar: boolean;
  puedeEditar: boolean;
}) {
  const router = useRouter();
  const [borrando, setBorrando] = React.useState(false);
  const [borrandoId, setBorrandoId] = React.useState<string | null>(null);
  const [editando, setEditando] = React.useState<OrdenView | null>(null);

  // Orden local para el drag & drop (optimista). Se re-sincroniza con el server.
  const [localItems, setLocalItems] = React.useState<OrdenView[]>(items);
  const [dragIndex, setDragIndex] = React.useState<number | null>(null);
  const [reordenando, setReordenando] = React.useState(false);
  React.useEffect(() => setLocalItems(items), [items]);

  // Activas = pendientes/en curso (lista de trabajo con drag & drop). Viejas =
  // finalizadas/canceladas (historial), que se agrupan por día y se despliegan.
  const activas = localItems.filter(
    (o) => o.estado === "PENDIENTE" || o.estado === "EN_CURSO",
  );
  const viejas = localItems.filter(
    (o) => o.estado === "FINALIZADO" || o.estado === "CANCELADO",
  );

  const pendientes = activas.filter((o) => o.estado === "PENDIENTE");
  const cantPendientes = pendientes.length;
  const hayDnd = puedeReordenar && cantPendientes > 1;

  const pendientesResumen: PendienteResumen[] = React.useMemo(
    () =>
      localItems
        .filter((o) => o.estado === "PENDIENTE")
        .map((p) => ({
          id: p.id,
          numero: p.numero,
          titulo: p.articulo.descripcion?.trim() || p.articulo.codigo,
          tipo: p.tipo,
          color: p.color,
          cantidad: p.cantidad,
          inicioTeorico: p.inicioTeorico,
          finTeorico: p.finTeorico,
        })),
    [localItems],
  );

  // Días del historial expandidos (colapsados por defecto).
  const [diasAbiertos, setDiasAbiertos] = React.useState<Set<string>>(new Set());
  const toggleDia = (key: string) =>
    setDiasAbiertos((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const aplicarNuevoOrden = async (nuevasActivas: OrdenView[]) => {
    setLocalItems([...nuevasActivas, ...viejas]);
    setReordenando(true);
    const ids = nuevasActivas.filter((o) => o.estado === "PENDIENTE").map((o) => o.id);
    const res = await fetch("/api/ordenes/reordenar", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    setReordenando(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(typeof data.error === "string" ? data.error : "No se pudo reordenar.");
    }
    router.refresh();
  };

  const onDrop = async (targetIndex: number) => {
    const from = dragIndex;
    setDragIndex(null);
    if (from === null || from === targetIndex) return;
    if (activas[from].estado !== "PENDIENTE" || activas[targetIndex].estado !== "PENDIENTE") {
      return;
    }
    const a = [...activas];
    const [m] = a.splice(from, 1);
    a.splice(targetIndex, 0, m);
    await aplicarNuevoOrden(a);
  };

  const moverPaso = async (id: string, delta: -1 | 1) => {
    const pIdx = pendientes.findIndex((p) => p.id === id);
    if (pIdx < 0) return;
    const targetPIdx = pIdx + delta;
    if (targetPIdx < 0 || targetPIdx >= pendientes.length) return;
    const enCursoList = activas.filter((o) => o.estado === "EN_CURSO");
    const nextPend = [...pendientes];
    const [moved] = nextPend.splice(pIdx, 1);
    nextPend.splice(targetPIdx, 0, moved);
    await aplicarNuevoOrden([...enCursoList, ...nextPend]);
  };

  const borrarTodas = async () => {
    if (!confirm(`¿Borrar TODAS las órdenes de trabajo? Esta acción no se puede deshacer.`)) return;
    setBorrando(true);
    const res = await fetch("/api/ordenes", { method: "DELETE" });
    setBorrando(false);
    if (res.ok) {
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      alert(typeof data.error === "string" ? data.error : "No se pudo borrar.");
    }
  };

  const borrarUna = async (id: string) => {
    if (!confirm("¿Borrar esta orden?")) return;
    setBorrandoId(id);
    const res = await fetch(`/api/ordenes/${id}`, { method: "DELETE" });
    setBorrandoId(null);
    if (res.ok) {
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      alert(typeof data.error === "string" ? data.error : "No se pudo borrar.");
    }
  };

  return (
    <>
      {esAdmin && items.length > 0 && (
        <div className="mb-4 flex justify-end">
          <button
            onClick={borrarTodas}
            disabled={borrando}
            className="inline-flex items-center gap-2 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-2 text-sm font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            {borrando ? "Borrando…" : "Borrar todas las órdenes"}
          </button>
        </div>
      )}

      {hayDnd && (
        <p className="mb-2 text-sm text-slate-500">
          Usá las flechas <b>↑↓</b> (o arrastrá en PC) para cambiar el orden de las OTs{" "}
          <b>pendientes</b>. Se recalculan automáticamente los horarios, turnos y transiciones
          estándar (15 min ganchera / 15 min color).
        </p>
      )}

      <div className="rounded-2xl bg-white shadow-sm border border-slate-200 overflow-hidden">
        {localItems.length === 0 ? (
          <p className="p-6 text-slate-500">Todavía no hay órdenes cargadas.</p>
        ) : activas.length === 0 ? (
          <p className="p-6 text-slate-500">No hay órdenes activas. Mirá el historial abajo.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {activas.map((o, i) => {
              const draggable = hayDnd && o.estado === "PENDIENTE";
              const prev = i > 0 ? activas[i - 1] : null;
              const cambioDia = prev != null && !mismoDia(prev.inicioTeorico, o.inicioTeorico);
              return (
                <React.Fragment key={o.id}>
                  {cambioDia && (
                    <li className="px-4 py-2 bg-red-50">
                      <p className="text-center text-xs font-bold text-red-600 tabular-nums">
                        {formatFecha(prev!.inicioTeorico)}
                      </p>
                      <div className="my-1 border-t-2 border-red-500" />
                      <p className="text-center text-xs font-bold text-red-600 tabular-nums">
                        {formatFecha(o.inicioTeorico)}
                      </p>
                    </li>
                  )}
                  <OrdenRow
                    o={o}
                    draggable={draggable}
                    dragging={dragIndex === i}
                    reordenando={reordenando}
                    puedeSubir={draggable && pendientes[0]?.id !== o.id}
                    puedeBajar={draggable && pendientes[pendientes.length - 1]?.id !== o.id}
                    onSubir={() => moverPaso(o.id, -1)}
                    onBajar={() => moverPaso(o.id, 1)}
                    onDragStart={() => draggable && setDragIndex(i)}
                    onDragOver={(e) => {
                      if (draggable && dragIndex !== null) e.preventDefault();
                    }}
                    onDrop={() => draggable && onDrop(i)}
                    puedeEditar={puedeEditar}
                    onEditar={() => setEditando(o)}
                    borrandoId={borrandoId}
                    onBorrar={() => borrarUna(o.id)}
                  />
                </React.Fragment>
              );
            })}
          </ul>
        )}
      </div>

      {/* Historial: OTs finalizadas/canceladas, agrupadas por día y colapsadas. */}
      {viejas.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-500">
            Historial
          </h2>
          <div className="space-y-2">
            {agruparPorDia(viejas).map(({ key, fecha, ordenes }) => {
              const abierto = diasAbiertos.has(key);
              return (
                <div
                  key={key}
                  className="rounded-2xl bg-white shadow-sm border border-slate-200 overflow-hidden"
                >
                  <button
                    onClick={() => toggleDia(key)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                  >
                    <span className="flex items-center gap-2">
                      <ChevronRight
                        className={
                          "h-5 w-5 text-slate-400 transition-transform " +
                          (abierto ? "rotate-90" : "")
                        }
                      />
                      <span className="font-bold capitalize text-slate-800">{fecha}</span>
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600 tabular-nums">
                      {ordenes.length} {ordenes.length === 1 ? "OT" : "OTs"}
                    </span>
                  </button>
                  {abierto && (
                    <ul className="divide-y divide-slate-100 border-t border-slate-100">
                      {ordenes.map((o) => (
                        <OrdenRow
                          key={o.id}
                          o={o}
                          draggable={false}
                          dragging={false}
                          reordenando={false}
                          puedeEditar={false}
                          onEditar={() => {}}
                          borrandoId={borrandoId}
                          onBorrar={() => borrarUna(o.id)}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {editando && (
        <EditarOTModal
          orden={editando}
          pendientes={pendientesResumen}
          onClose={() => setEditando(null)}
          onDone={() => {
            setEditando(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

/**
 * Fila de una OT (se usa en la lista activa y en el historial). Cuando
 * `draggable` es true muestra el handle de arrastre y conecta los handlers de
 * drag & drop; en el historial va sin arrastre.
 */
function OrdenRow({
  o,
  draggable,
  dragging,
  reordenando,
  puedeSubir,
  puedeBajar,
  onSubir,
  onBajar,
  onDragStart,
  onDragOver,
  onDrop,
  puedeEditar,
  onEditar,
  borrandoId,
  onBorrar,
}: {
  o: OrdenView;
  draggable: boolean;
  dragging: boolean;
  reordenando: boolean;
  puedeSubir?: boolean;
  puedeBajar?: boolean;
  onSubir?: () => void;
  onBajar?: () => void;
  onDragStart?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: () => void;
  puedeEditar: boolean;
  onEditar: () => void;
  borrandoId: string | null;
  onBorrar: () => void;
}) {
  const minG = o.minutosGanchera ?? 0;
  const minC = o.minutosColor ?? 0;
  return (
    <li
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={
        "flex items-center justify-between p-4 sm:p-5 hover:bg-slate-50 gap-2 sm:gap-3 " +
        (dragging ? "opacity-50 " : "") +
        (reordenando ? "pointer-events-none opacity-70 " : "")
      }
    >
      {draggable && (
        <div className="flex items-center gap-1 shrink-0">
          <GripVertical
            className="hidden sm:block h-5 w-5 shrink-0 cursor-grab text-slate-400"
            aria-label="Arrastrar para reordenar"
          />
          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              disabled={!puedeSubir || reordenando}
              onClick={onSubir}
              aria-label="Subir un puesto"
              title="Subir un puesto en la secuencia"
              className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100 hover:text-[#1627b1] disabled:opacity-25 disabled:cursor-not-allowed"
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!puedeBajar || reordenando}
              onClick={onBajar}
              aria-label="Bajar un puesto"
              title="Bajar un puesto en la secuencia"
              className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100 hover:text-[#1627b1] disabled:opacity-25 disabled:cursor-not-allowed"
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
      <Link
        href={`/dashboard/ordenes/${o.id}`}
        className="flex items-center gap-2 sm:gap-4 flex-1 min-w-0"
      >
        <EstadoBadge estado={o.estado} />
        <TipoBadge tipo={o.tipo} />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-black text-slate-900 truncate tracking-tight">
            #{o.numero} · {o.articulo.descripcion?.trim() || o.articulo.codigo}
            {o.esContinuacion && (
              <span
                title="Continuación de otra OT"
                className="ml-2 inline-flex items-center text-amber-600"
              >
                <GitBranch className="h-4 w-4 inline" />
              </span>
            )}
          </p>
          <p className="text-sm text-slate-600">
            <b>{o.articulo.cliente}</b> · {o.cantidad} pzs
            {o.tipo === "PINTURA" && (
              <>
                {` · ${o.color}`}
                {o.articulo.piezasPorVuelta != null && ` · ${o.articulo.piezasPorVuelta} pzs/vuelta`}
                {o.articulo.velLineaMtsMin != null && ` · ${o.articulo.velLineaMtsMin} m/min`}
                {o.articulo.piezasPorHora != null &&
                  ` · ${Math.round(o.articulo.piezasPorHora * 10) / 10} pzs/h`}
              </>
            )}
            {o.tipo === "LAVADO" &&
              o.piezasPorPercha != null &&
              o.velocidadLavado != null &&
              ` · ${o.piezasPorPercha}/percha · ${o.velocidadLavado} m/min`}
          </p>
          {o.finReal ? (
            <p className="text-sm font-medium text-slate-700">
              <span className="text-slate-400">real:</span>{" "}
              {formatRango(o.inicioReal ?? o.inicioTeorico, o.finReal)}
            </p>
          ) : o.estado === "EN_CURSO" && o.inicioReal ? (
            <p className="text-sm font-medium text-blue-700">
              <span className="text-blue-500">inició:</span>{" "}
              {formatRango(
                o.inicioReal,
                new Date(
                  new Date(o.inicioReal).getTime() +
                    Math.max(60_000, new Date(o.finTeorico).getTime() - new Date(o.inicioTeorico).getTime()),
                ).toISOString(),
              )}
            </p>
          ) : (
            <p className="text-sm font-medium text-slate-700">
              {formatRango(o.inicioTeorico, o.finTeorico)}
              {(minG > 0 || minC > 0) && o.estado === "PENDIENTE" && (
                <span className="ml-2 inline-block rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                  +{minG + minC}m prep
                  {minG > 0 && minC > 0
                    ? ` (${minG}g+${minC}c)`
                    : minG > 0
                      ? " (ganch.)"
                      : " (color)"}
                </span>
              )}
            </p>
          )}
        </div>
      </Link>
      {puedeEditar && (o.estado === "PENDIENTE" || o.estado === "EN_CURSO") && (
        <button
          onClick={onEditar}
          className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
          aria-label="Editar"
          title="Editar (dividir / corregir cantidad)"
        >
          <Pencil className="h-4 w-4" />
        </button>
      )}
      <button
        onClick={onBorrar}
        disabled={borrandoId === o.id || o.estado === "EN_CURSO"}
        className="rounded-lg border border-red-200 p-2 text-red-600 hover:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed"
        aria-label="Borrar"
        title={o.estado === "EN_CURSO" ? "No se puede borrar una OT en curso" : "Borrar"}
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </li>
  );
}

/**
 * Agrupa OTs por día calendario (según `inicioTeorico`, hora local) y devuelve
 * los grupos del más reciente al más antiguo. Dentro de cada día conserva el
 * orden recibido.
 */
function agruparPorDia(
  ordenes: OrdenView[],
): { key: string; fecha: string; ordenes: OrdenView[] }[] {
  const grupos = new Map<string, OrdenView[]>();
  for (const o of ordenes) {
    const d = new Date(o.inicioTeorico);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const arr = grupos.get(key);
    if (arr) arr.push(o);
    else grupos.set(key, [o]);
  }
  return [...grupos.entries()]
    .map(([key, ords]) => ({
      key,
      fecha: formatFecha(ords[0].inicioTeorico),
      ordenes: ords,
      orden: new Date(ords[0].inicioTeorico).getTime(),
    }))
    .sort((a, b) => b.orden - a.orden)
    .map(({ key, fecha, ordenes }) => ({ key, fecha, ordenes }));
}

// En celular: solo ícono (un poco más grande). Desde sm: ícono + texto.
function EstadoBadge({ estado }: { estado: OrdenView["estado"] }) {
  const cfg = {
    EN_CURSO: { bg: "bg-blue-100", text: "text-blue-800", icon: Clock, label: "En curso" },
    FINALIZADO: { bg: "bg-emerald-100", text: "text-emerald-800", icon: CheckCircle2, label: "Finalizado" },
    CANCELADO: { bg: "bg-slate-200", text: "text-slate-600", icon: XCircle, label: "Cancelado" },
    PENDIENTE: { bg: "bg-amber-100", text: "text-amber-800", icon: AlertCircle, label: "Pendiente" },
  }[estado];
  const Icon = cfg.icon;
  return (
    <span
      className={
        "inline-flex items-center gap-1 rounded-full p-2 sm:px-3 sm:py-1 text-sm font-medium whitespace-nowrap " +
        `${cfg.bg} ${cfg.text}`
      }
      title={cfg.label}
    >
      <Icon className="h-5 w-5 sm:h-4 sm:w-4" />
      <span className="hidden sm:inline">{cfg.label}</span>
    </span>
  );
}

function TipoBadge({ tipo }: { tipo: "LAVADO" | "PINTURA" }) {
  const lavado = tipo === "LAVADO";
  const Icon = lavado ? Droplets : Paintbrush;
  return (
    <span
      className={
        "inline-flex items-center gap-1 rounded-full p-2 sm:px-2 sm:py-0.5 text-xs font-bold uppercase tracking-wide whitespace-nowrap " +
        (lavado ? "bg-sky-100 text-sky-800" : "bg-violet-100 text-violet-800")
      }
      title={lavado ? "Lavado" : "Pintura"}
    >
      <Icon className="h-5 w-5 sm:h-3 sm:w-3" />
      <span className="hidden sm:inline">{lavado ? "Lavado" : "Pintura"}</span>
    </span>
  );
}

/** true si dos ISO caen en el mismo día calendario (hora local). */
function mismoDia(aISO: string, bISO: string): boolean {
  const a = new Date(aISO);
  const b = new Date(bISO);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Formatea el rango inicio→fin en formato 24 hs. Si es el mismo día, omite la fecha del fin. */
function formatRango(inicioISO: string, finISO: string): string {
  const inicio = new Date(inicioISO);
  const fin = new Date(finISO);
  const fecha = (d: Date) => formatFecha(d);
  const hora = (d: Date) => formatHora(d);
  const mismoDia =
    inicio.getFullYear() === fin.getFullYear() &&
    inicio.getMonth() === fin.getMonth() &&
    inicio.getDate() === fin.getDate();
  return mismoDia
    ? `${fecha(inicio)} ${hora(inicio)} → ${hora(fin)}`
    : `${fecha(inicio)} ${hora(inicio)} → ${fecha(fin)} ${hora(fin)}`;
}
