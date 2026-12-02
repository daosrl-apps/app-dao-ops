"use client";

import * as React from "react";
import { AlertTriangle, ArrowUpDown, Clock, Pencil, Scissors, SlidersHorizontal, X } from "lucide-react";
import { Time24Input } from "@/components/ui/time-24-input";
import { formatFechaHora, formatHora } from "@/lib/utils";

/** Campos mínimos que el modal de edición necesita de una OT. */
export interface OrdenEditable {
  id: string;
  numero: number;
  estado: "PENDIENTE" | "EN_CURSO" | "FINALIZADO" | "CANCELADO";
  tipo: "LAVADO" | "PINTURA";
  color: string;
  cantidad: number;
  inicioProgramado?: string;
  inicioTeorico?: string;
  inicioReal?: string | null;
  minutosGanchera?: number;
  minutosColor?: number;
}

/** Resumen de una OT pendiente para elegir "antes / después de..." */
export interface PendienteResumen {
  id: string;
  numero: number;
  titulo: string;
  tipo: "LAVADO" | "PINTURA";
  color: string;
  cantidad: number;
  inicioTeorico: string;
  finTeorico: string;
}

interface ConflictoHorario {
  id: string;
  numero: number;
  titulo: string;
  estado: "EN_CURSO" | "PENDIENTE";
  inicio: string;
  fin: string;
  sugeridoDespues: string;
}

/**
 * Modal de edición de una OT:
 *  - Cambiar horario o posición (En la secuencia: antes/después de otra OT; o Fecha y hora manual 24 hs con detección de conflictos)
 *  - Ajustar tiempos de preparación (ganchera / color, estándar 15m / 15m)
 *  - Dividir en 2
 *  - Corregir cantidad total
 */
export function EditarOTModal({
  orden,
  pendientes = [],
  onClose,
  onDone,
}: {
  orden: OrdenEditable;
  pendientes?: PendienteResumen[];
  onClose: () => void;
  onDone: () => void;
}) {
  const enCurso = orden.estado === "EN_CURSO";
  const esPintura = orden.tipo === "PINTURA";
  const verboPasado = esPintura ? "pintaron" : "lavaron";
  const verboInf = esPintura ? "pintar" : "lavar";

  const [modo, setModo] = React.useState<"menu" | "split" | "correct" | "horario" | "prep">("menu");
  const [hechasStr, setHechasStr] = React.useState("0");
  const [guardando, setGuardando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // --- Cambiar horario o posición ---
  const otrasPendientes = React.useMemo(
    () => pendientes.filter((p) => p.id !== orden.id),
    [pendientes, orden.id],
  );
  const [tabHorario, setTabHorario] = React.useState<"secuencia" | "manual">(
    !enCurso && otrasPendientes.length > 0 ? "secuencia" : "manual",
  );
  const [posModo, setPosModo] = React.useState<"primera" | "antes" | "despues" | "final">(
    otrasPendientes.length > 0 ? "despues" : "primera",
  );
  const [refId, setRefId] = React.useState<string>(() => otrasPendientes[0]?.id ?? "");

  const fechaBase = React.useMemo(() => {
    const iso = enCurso
      ? (orden.inicioReal ?? orden.inicioProgramado ?? orden.inicioTeorico)
      : (orden.inicioProgramado ?? orden.inicioTeorico);
    return iso ? new Date(iso) : new Date();
  }, [enCurso, orden.inicioReal, orden.inicioProgramado, orden.inicioTeorico]);

  const [fechaInicio, setFechaInicio] = React.useState(() => toYMD(fechaBase));
  const [horaInicio, setHoraInicio] = React.useState(() => toHHMM(fechaBase));
  const [reacomodarPosteriores, setReacomodarPosteriores] = React.useState(true);
  const [conflicto, setConflicto] = React.useState<ConflictoHorario | null>(null);

  // --- Ajustar tiempos de preparación (ganchera / color) ---
  const [minGancheraStr, setMinGancheraStr] = React.useState(String(orden.minutosGanchera ?? 0));
  const [minColorStr, setMinColorStr] = React.useState(String(orden.minutosColor ?? 0));

  const hechas = clampInt(hechasStr, 0, orden.cantidad - 1);
  const disponibles = orden.cantidad - hechas;

  // --- Dividir en 2 ---
  const [nuevaOtStr, setNuevaOtStr] = React.useState("");
  const nuevaOt = clampInt(nuevaOtStr, 0, disponibles);
  const quedaEnEsta = disponibles - nuevaOt;

  // --- Corregir cantidad ---
  const [correctStr, setCorrectStr] = React.useState(String(orden.cantidad));
  const faltan = clampInt(correctStr, 0, 100000);
  const nuevoTotal = enCurso ? hechas + faltan : faltan;

  const dividir = async () => {
    setError(null);
    if (disponibles < 2) {
      setError("No hay suficientes piezas pendientes para dividir en 2.");
      return;
    }
    if (nuevaOt < 1 || quedaEnEsta < 1) {
      setError(`Ingresá una cantidad entre 1 y ${disponibles - 1} para la OT nueva.`);
      return;
    }
    setGuardando(true);
    const res = await fetch(`/api/ordenes/${orden.id}/split`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ piezasHechas: hechas, quedaEnEsta, nuevaOt }),
    });
    setGuardando(false);
    if (res.ok) return onDone();
    const data = await res.json().catch(() => ({}));
    setError(typeof data.error === "string" ? data.error : "No se pudo dividir la OT.");
  };

  const corregir = async () => {
    setError(null);
    if (nuevoTotal < 1) {
      setError("La cantidad total debe ser al menos 1.");
      return;
    }
    if (enCurso && nuevoTotal < hechas) {
      setError(`El total no puede ser menor a las ${hechas} piezas ya hechas.`);
      return;
    }
    setGuardando(true);
    const res = await fetch(`/api/ordenes/${orden.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ piezasHechas: hechas, cantidad: nuevoTotal }),
    });
    setGuardando(false);
    if (res.ok) return onDone();
    const data = await res.json().catch(() => ({}));
    setError(typeof data.error === "string" ? data.error : "No se pudo corregir la cantidad.");
  };

  const moverEnSecuencia = async () => {
    setError(null);
    const baseIds = otrasPendientes.map((p) => p.id);
    let nuevosIds: string[];

    if (posModo === "primera") {
      nuevosIds = [orden.id, ...baseIds];
    } else if (posModo === "final") {
      nuevosIds = [...baseIds, orden.id];
    } else {
      const idx = baseIds.indexOf(refId);
      if (idx < 0) {
        setError("Elegí una orden de referencia del listado.");
        return;
      }
      const insertAt = posModo === "antes" ? idx : idx + 1;
      nuevosIds = [...baseIds.slice(0, insertAt), orden.id, ...baseIds.slice(insertAt)];
    }

    setGuardando(true);
    const res = await fetch("/api/ordenes/reordenar", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: nuevosIds }),
    });
    setGuardando(false);
    if (res.ok) return onDone();
    const data = await res.json().catch(() => ({}));
    setError(typeof data.error === "string" ? data.error : "No se pudo reubicar la orden.");
  };

  const cambiarHorarioManual = async (modoConflicto?: "correr" | "despues") => {
    setError(null);
    const [y, m, d] = fechaInicio.split("-").map(Number);
    const [h, mi] = horaInicio.split(":").map(Number);
    if ([y, m, d, h, mi].some((n) => !Number.isFinite(n))) {
      setError("Ingresá una fecha y hora válidas.");
      return;
    }
    const nuevaFecha = new Date(y, m - 1, d, h, mi, 0, 0);
    if (Number.isNaN(nuevaFecha.getTime())) {
      setError("Fecha u hora inválida.");
      return;
    }
    setGuardando(true);
    const res = await fetch(`/api/ordenes/${orden.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        inicioProgramado: nuevaFecha.toISOString(),
        reacomodarPosteriores,
        ...(modoConflicto ? { modoConflicto } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    setGuardando(false);

    if (res.status === 409 && data?.conflicto) {
      setConflicto(data.conflicto as ConflictoHorario);
      return;
    }
    if (res.ok) {
      setConflicto(null);
      return onDone();
    }
    setError(typeof data.error === "string" ? data.error : "No se pudo actualizar el horario.");
  };

  const guardarPreparacion = async () => {
    setError(null);
    const mg = clampInt(minGancheraStr, 0, 1440);
    const mc = clampInt(minColorStr, 0, 1440);
    setGuardando(true);
    const res = await fetch(`/api/ordenes/${orden.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ minutosGanchera: mg, minutosColor: mc }),
    });
    setGuardando(false);
    if (res.ok) return onDone();
    const data = await res.json().catch(() => ({}));
    setError(typeof data.error === "string" ? data.error : "No se pudieron guardar los tiempos.");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-black tracking-tight text-slate-900">
              Editar OT #{orden.numero}
            </h2>
            <p className="text-sm text-slate-600">
              {orden.cantidad} pzs · {orden.tipo === "PINTURA" ? orden.color : "Lavado"}
              {enCurso && <span className="ml-1 font-semibold text-blue-700">· en curso</span>}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Piezas ya hechas (solo EN_CURSO en dividir/corregir cantidad). */}
        {enCurso && (modo === "split" || modo === "correct") && (
          <label className="mb-4 block">
            <span className="text-sm font-bold text-slate-700">
              ¿Cuántas piezas se {verboPasado} ya?
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={orden.cantidad - 1}
              value={hechasStr}
              onChange={(e) => setHechasStr(e.target.value)}
              className="mt-1 w-full rounded-xl border-2 border-slate-200 px-3 py-2 text-lg font-bold tabular-nums focus:border-[#1627b1] focus:outline-none"
            />
            <span className="mt-1 block text-xs text-slate-500">
              Pendientes disponibles: <b className="tabular-nums">{disponibles}</b> pzs
            </span>
          </label>
        )}

        {modo === "menu" && (
          <div className="space-y-3">
            <button
              onClick={() => {
                setError(null);
                setConflicto(null);
                setModo("horario");
              }}
              className="flex w-full items-center gap-3 rounded-2xl border-2 border-sky-200 bg-sky-50 p-4 text-left hover:bg-sky-100"
            >
              <Clock className="h-6 w-6 shrink-0 text-sky-700" />
              <span>
                <span className="block font-black text-sky-900">
                  {enCurso ? "Modificar horario de inicio real" : "Cambiar horario o posición"}
                </span>
                <span className="block text-sm text-sky-700">
                  {enCurso
                    ? "Corregí la fecha y hora en que comenzó esta OT (24 hs)."
                    : "Ubicala antes/después de otra orden o elegí una fecha y hora exacta (24 hs)."}
                </span>
              </span>
            </button>

            {!enCurso && (
              <button
                onClick={() => {
                  setError(null);
                  setModo("prep");
                }}
                className="flex w-full items-center gap-3 rounded-2xl border-2 border-amber-200 bg-amber-50 p-4 text-left hover:bg-amber-100"
              >
                <SlidersHorizontal className="h-6 w-6 shrink-0 text-amber-700" />
                <span>
                  <span className="block font-black text-amber-900">
                    Tiempos de preparación (ganchera / color)
                  </span>
                  <span className="block text-sm text-amber-800">
                    Actual: <b>{orden.minutosGanchera ?? 0} min</b> ganchera ·{" "}
                    <b>{orden.minutosColor ?? 0} min</b> color.
                  </span>
                </span>
              </button>
            )}

            <button
              onClick={() => {
                setError(null);
                setModo("split");
              }}
              className="flex w-full items-center gap-3 rounded-2xl border-2 border-violet-200 bg-violet-50 p-4 text-left hover:bg-violet-100"
            >
              <Scissors className="h-6 w-6 shrink-0 text-violet-700" />
              <span>
                <span className="block font-black text-violet-900">Dividir en 2</span>
                <span className="block text-sm text-violet-700">
                  Misma OT, repartís las piezas{enCurso ? " pendientes" : ""} en dos. La nueva va al
                  final de la cola.
                </span>
              </span>
            </button>

            <button
              onClick={() => {
                setError(null);
                setModo("correct");
              }}
              className="flex w-full items-center gap-3 rounded-2xl border-2 border-slate-200 bg-slate-50 p-4 text-left hover:bg-slate-100"
            >
              <Pencil className="h-6 w-6 shrink-0 text-slate-700" />
              <span>
                <span className="block font-black text-slate-900">Corregir cantidad total</span>
                <span className="block text-sm text-slate-600">
                  Ajustá cuántas piezas tiene la OT.
                </span>
              </span>
            </button>
          </div>
        )}

        {modo === "horario" && (
          <div className="space-y-4">
            {/* Dos pestañas para OTs pendientes: En la secuencia vs Fecha/hora manual */}
            {!enCurso && (
              <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setTabHorario("secuencia");
                    setConflicto(null);
                    setError(null);
                  }}
                  className={
                    "flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-bold transition " +
                    (tabHorario === "secuencia"
                      ? "bg-white text-[#1627b1] shadow-sm"
                      : "text-slate-600 hover:text-slate-900")
                  }
                >
                  <ArrowUpDown className="h-4 w-4" /> Antes / Después de…
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTabHorario("manual");
                    setConflicto(null);
                    setError(null);
                  }}
                  className={
                    "flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-bold transition " +
                    (tabHorario === "manual"
                      ? "bg-white text-[#1627b1] shadow-sm"
                      : "text-slate-600 hover:text-slate-900")
                  }
                >
                  <Clock className="h-4 w-4" /> Elegir horario (24 hs)
                </button>
              </div>
            )}

            {/* TAB A: Ubicar respecto a otra orden */}
            {!enCurso && tabHorario === "secuencia" && (
              <div className="space-y-3">
                {otrasPendientes.length === 0 ? (
                  <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">
                    Esta es la única orden pendiente en cola. Usá la pestaña{" "}
                    <b>Elegir horario (24 hs)</b> para cambiarle el inicio.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: "primera", label: "Primera" },
                          { id: "antes", label: "Antes de…" },
                          { id: "despues", label: "Después de…" },
                          { id: "final", label: "Al final" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPosModo(opt.id)}
                          className={
                            "rounded-xl border-2 px-2 py-2 text-xs font-bold transition " +
                            (posModo === opt.id
                              ? "border-[#1627b1] bg-[#1627b1]/10 text-[#1627b1]"
                              : "border-slate-200 bg-white text-slate-600 hover:border-slate-300")
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {(posModo === "antes" || posModo === "despues") && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                          Elegí la orden de referencia ({posModo === "antes" ? "va ANTES de" : "va DESPUÉS de"}):
                        </p>
                        <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
                          {otrasPendientes.map((p) => {
                            const selected = refId === p.id;
                            return (
                              <li key={p.id}>
                                <button
                                  type="button"
                                  onClick={() => setRefId(p.id)}
                                  className={
                                    "w-full px-3 py-2.5 text-left transition " +
                                    (selected
                                      ? "bg-sky-50 ring-2 ring-inset ring-[#1627b1]"
                                      : "bg-white hover:bg-slate-50")
                                  }
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-sm font-bold text-slate-900 truncate">
                                      #{p.numero} · {p.titulo}
                                    </span>
                                    <span className="shrink-0 text-xs font-bold text-slate-600 tabular-nums">
                                      {formatHora(p.inicioTeorico)} → {formatHora(p.finTeorico)}
                                    </span>
                                  </div>
                                  <p className="text-xs text-slate-500 mt-0.5">
                                    {p.cantidad} pzs · {p.tipo === "PINTURA" ? p.color : "Lavado"} ·{" "}
                                    {formatFechaHora(p.inicioTeorico).split(" ")[0]}
                                  </p>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    <p className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-600">
                      Se recalcularán automáticamente todos los horarios, los turnos y el estándar
                      de transición (<b>15 min</b> ganchera si cambia pieza, <b>+15 min</b> color si
                      cambia de color).
                    </p>

                    {error && <ErrorMsg msg={error} />}
                    <div className="flex gap-2">
                      <BotonSecundario onClick={() => setModo("menu")}>Volver</BotonSecundario>
                      <BotonPrimario onClick={moverEnSecuencia} disabled={guardando}>
                        {guardando ? "Reacomodando…" : "Ubicar aquí"}
                      </BotonPrimario>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB B: Fecha y hora manual (24 hs) + manejo de conflictos */}
            {(enCurso || tabHorario === "manual") && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-sm font-bold text-slate-700">Fecha de inicio</span>
                    <input
                      type="date"
                      value={fechaInicio}
                      onChange={(e) => {
                        setFechaInicio(e.target.value);
                        setConflicto(null);
                      }}
                      className="mt-1 h-12 w-full rounded-xl border-2 border-slate-200 px-3 text-base font-bold tabular-nums focus:border-[#1627b1] focus:outline-none"
                    />
                  </label>
                  <div className="block">
                    <span className="text-sm font-bold text-slate-700">Hora (24 hs)</span>
                    <Time24Input
                      value={horaInicio}
                      onChange={(v) => {
                        setHoraInicio(v);
                        setConflicto(null);
                      }}
                      className="mt-1 h-12 text-lg border-2 border-slate-200"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 rounded-xl bg-slate-50 border border-slate-200 p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reacomodarPosteriores}
                    onChange={(e) => setReacomodarPosteriores(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1627b1]"
                  />
                  <span className="text-xs text-slate-700 leading-snug">
                    <b>Reacomodar las órdenes pendientes siguientes</b> respetando turnos y
                    transiciones (15 min ganchera / 15 min color).
                  </span>
                </label>

                {/* Alerta de conflicto si cae sobre otra orden existente */}
                {conflicto && (
                  <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                      <div className="text-sm text-amber-950">
                        <p className="font-black">Superposición de horarios</p>
                        <p className="mt-0.5">
                          En ese horario ya está {conflicto.estado === "EN_CURSO" ? "en curso" : "programada"}{" "}
                          la orden <b>#{conflicto.numero} · {conflicto.titulo}</b> (
                          <span className="tabular-nums font-bold">
                            {formatHora(conflicto.inicio)} → {formatHora(conflicto.fin)}
                          </span>
                          ).
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      {conflicto.estado === "PENDIENTE" && (
                        <button
                          type="button"
                          disabled={guardando}
                          onClick={() => cambiarHorarioManual("correr")}
                          className="w-full rounded-xl bg-[#1627b1] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#1627b1]/90 disabled:opacity-50"
                        >
                          Correr la OT #{conflicto.numero} hacia atrás (arrancar esta a las {horaInicio})
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={guardando}
                        onClick={() => cambiarHorarioManual("despues")}
                        className="w-full rounded-xl border-2 border-amber-400 bg-white px-4 py-2.5 text-sm font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
                      >
                        Poner esta OT al terminar la #{conflicto.numero} (
                        {formatFechaHora(conflicto.sugeridoDespues)})
                      </button>
                    </div>
                  </div>
                )}

                {error && <ErrorMsg msg={error} />}
                <div className="flex gap-2">
                  <BotonSecundario onClick={() => setModo("menu")}>Volver</BotonSecundario>
                  {!conflicto && (
                    <BotonPrimario onClick={() => cambiarHorarioManual()} disabled={guardando}>
                      {guardando ? "Guardando…" : "Guardar horario"}
                    </BotonPrimario>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {modo === "prep" && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600">
              Ajustá los minutos de preparación previos a esta orden (estándar automático al
              reordenar: <b>15 min</b> si cambia de artículo y <b>+15 min</b> si cambia de color).
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-sm font-bold text-slate-700">Ganchera (min)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1440}
                  value={minGancheraStr}
                  onChange={(e) => setMinGancheraStr(e.target.value.replace(/\D/g, ""))}
                  className="mt-1 w-full rounded-xl border-2 border-slate-200 px-3 py-2 text-lg font-bold tabular-nums focus:border-[#1627b1] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold text-slate-700">Color / cabina (min)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1440}
                  value={minColorStr}
                  onChange={(e) => setMinColorStr(e.target.value.replace(/\D/g, ""))}
                  className="mt-1 w-full rounded-xl border-2 border-slate-200 px-3 py-2 text-lg font-bold tabular-nums focus:border-[#1627b1] focus:outline-none"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMinGancheraStr("0");
                  setMinColorStr("0");
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                Sin espera (0 + 0)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMinGancheraStr("15");
                  setMinColorStr("0");
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                Solo ganchera (15 + 0)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMinGancheraStr("15");
                  setMinColorStr("15");
                }}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                Ganchera + color (15 + 15)
              </button>
            </div>
            {error && <ErrorMsg msg={error} />}
            <div className="flex gap-2">
              <BotonSecundario onClick={() => setModo("menu")}>Volver</BotonSecundario>
              <BotonPrimario onClick={guardarPreparacion} disabled={guardando}>
                {guardando ? "Guardando…" : "Guardar y recalcular"}
              </BotonPrimario>
            </div>
          </div>
        )}

        {modo === "split" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-sm font-bold text-slate-700">Nueva OT (al final)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={disponibles - 1}
                  value={nuevaOtStr}
                  placeholder="0"
                  autoFocus
                  onChange={(e) => setNuevaOtStr(e.target.value)}
                  className="mt-1 w-full rounded-xl border-2 border-violet-300 px-3 py-2 text-lg font-bold tabular-nums focus:border-violet-600 focus:outline-none"
                />
              </label>
              <div className="block">
                <span className="text-sm font-bold text-slate-700">Queda en esta OT</span>
                <div className="mt-1 w-full rounded-xl border-2 border-slate-100 bg-slate-50 px-3 py-2 text-lg font-bold tabular-nums text-slate-700">
                  {quedaEnEsta}
                </div>
              </div>
            </div>
            <p className="text-sm text-slate-500">
              Repartís las <b className="tabular-nums">{disponibles}</b> piezas pendientes:{" "}
              <b className="tabular-nums">{quedaEnEsta}</b> + <b className="tabular-nums">{nuevaOt}</b>.
            </p>
            {error && <ErrorMsg msg={error} />}
            <div className="flex gap-2">
              <BotonSecundario onClick={() => setModo("menu")}>Volver</BotonSecundario>
              <BotonPrimario onClick={dividir} disabled={guardando}>
                {guardando ? "Dividiendo…" : "Dividir"}
              </BotonPrimario>
            </div>
          </div>
        )}

        {modo === "correct" && (
          <div className="space-y-4">
            <label className="block">
              <span className="text-sm font-bold text-slate-700">
                {enCurso ? `¿Cuántas faltan ${verboInf}?` : "Cantidad total"}
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={enCurso ? 0 : 1}
                value={correctStr}
                onChange={(e) => setCorrectStr(e.target.value)}
                autoFocus
                className="mt-1 w-full rounded-xl border-2 border-slate-200 px-3 py-2 text-lg font-bold tabular-nums focus:border-[#1627b1] focus:outline-none"
              />
            </label>
            {enCurso && (
              <p className="text-sm text-slate-500">
                Nuevo total: <b className="tabular-nums">{nuevoTotal}</b> pzs ({hechas} hechas +{" "}
                {faltan} pendientes).
              </p>
            )}
            {error && <ErrorMsg msg={error} />}
            <div className="flex gap-2">
              <BotonSecundario onClick={() => setModo("menu")}>Volver</BotonSecundario>
              <BotonPrimario onClick={corregir} disabled={guardando}>
                {guardando ? "Guardando…" : "Guardar"}
              </BotonPrimario>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function toYMD(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function toHHMM(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function clampInt(value: string, min: number, max: number): number {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function ErrorMsg({ msg }: { msg: string }) {
  return (
    <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{msg}</p>
  );
}

function BotonPrimario({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex-1 rounded-xl bg-[#1627b1] px-4 py-3 font-bold text-white hover:bg-[#1627b1]/90 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function BotonSecundario({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className="rounded-xl border-2 border-slate-200 px-4 py-3 font-bold text-slate-700 hover:bg-slate-50"
    >
      {children}
    </button>
  );
}
