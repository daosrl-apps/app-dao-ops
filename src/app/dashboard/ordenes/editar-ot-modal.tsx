"use client";

import * as React from "react";
import { Clock, Pencil, Scissors, X } from "lucide-react";
import { Time24Input } from "@/components/ui/time-24-input";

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
}

/**
 * Modal de edición de una OT: ofrece "Dividir en 2", "Corregir cantidad total"
 * o "Cambiar horario de inicio". Si la OT está EN_CURSO, pide cuántas piezas ya
 * se hicieron para dividir/corregir cantidad.
 */
export function EditarOTModal({
  orden,
  onClose,
  onDone,
}: {
  orden: OrdenEditable;
  onClose: () => void;
  onDone: () => void;
}) {
  const enCurso = orden.estado === "EN_CURSO";
  const esPintura = orden.tipo === "PINTURA";
  const verboPasado = esPintura ? "pintaron" : "lavaron"; // "se pintaron / lavaron"
  const verboInf = esPintura ? "pintar" : "lavar"; // "faltan pintar / lavar"

  const [modo, setModo] = React.useState<"menu" | "split" | "correct" | "horario">("menu");
  // Piezas ya hechas (solo EN_CURSO). String para manejar el input vacío.
  const [hechasStr, setHechasStr] = React.useState("0");
  const [guardando, setGuardando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // --- Cambiar horario de inicio (formato estricto 24 hs) ---
  const fechaBase = React.useMemo(() => {
    const iso = enCurso
      ? (orden.inicioReal ?? orden.inicioProgramado ?? orden.inicioTeorico)
      : (orden.inicioProgramado ?? orden.inicioTeorico);
    return iso ? new Date(iso) : new Date();
  }, [enCurso, orden.inicioReal, orden.inicioProgramado, orden.inicioTeorico]);

  const [fechaInicio, setFechaInicio] = React.useState(() => toYMD(fechaBase));
  const [horaInicio, setHoraInicio] = React.useState(() => toHHMM(fechaBase));
  const [reacomodarPosteriores, setReacomodarPosteriores] = React.useState(true);

  const hechas = clampInt(hechasStr, 0, orden.cantidad - 1);
  // Piezas pendientes sobre las que operan dividir/corregir.
  const disponibles = orden.cantidad - hechas;

  // --- Dividir en 2: nuevaOt va al final; quedaEnEsta se queda en esta OT. ---
  const [nuevaOtStr, setNuevaOtStr] = React.useState("");
  const nuevaOt = clampInt(nuevaOtStr, 0, disponibles);
  const quedaEnEsta = disponibles - nuevaOt;

  // --- Corregir cantidad ---
  // EN_CURSO: editás cuántas faltan; el total resulta hechas + faltan.
  // PENDIENTE: editás el total directo.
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

  const cambiarHorario = async () => {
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
      }),
    });
    setGuardando(false);
    if (res.ok) return onDone();
    const data = await res.json().catch(() => ({}));
    setError(typeof data.error === "string" ? data.error : "No se pudo actualizar el horario.");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-xl max-h-[90vh] overflow-y-auto"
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
              onClick={() => setModo("split")}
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
              onClick={() => setModo("correct")}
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
            <button
              onClick={() => setModo("horario")}
              className="flex w-full items-center gap-3 rounded-2xl border-2 border-sky-200 bg-sky-50 p-4 text-left hover:bg-sky-100"
            >
              <Clock className="h-6 w-6 shrink-0 text-sky-700" />
              <span>
                <span className="block font-black text-sky-900">
                  {enCurso ? "Modificar horario de inicio real" : "Modificar horario de inicio"}
                </span>
                <span className="block text-sm text-sky-700">
                  {enCurso
                    ? "Corregí la fecha y hora en que comenzó esta OT (24 hs)."
                    : "Reprogramá la fecha y hora de inicio de esta OT (24 hs)."}
                </span>
              </span>
            </button>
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

        {modo === "horario" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-sm font-bold text-slate-700">Fecha de inicio</span>
                <input
                  type="date"
                  value={fechaInicio}
                  onChange={(e) => setFechaInicio(e.target.value)}
                  className="mt-1 h-12 w-full rounded-xl border-2 border-slate-200 px-3 text-base font-bold tabular-nums focus:border-[#1627b1] focus:outline-none"
                />
              </label>
              <div className="block">
                <span className="text-sm font-bold text-slate-700">Hora (24 hs)</span>
                <Time24Input
                  value={horaInicio}
                  onChange={setHoraInicio}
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
                <b>Reacomodar también las órdenes pendientes siguientes</b> para que queden
                encadenadas detrás del nuevo horario sin superponerse.
              </span>
            </label>

            {error && <ErrorMsg msg={error} />}
            <div className="flex gap-2">
              <BotonSecundario onClick={() => setModo("menu")}>Volver</BotonSecundario>
              <BotonPrimario onClick={cambiarHorario} disabled={guardando}>
                {guardando ? "Guardando…" : "Guardar horario"}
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

/** Parsea un entero del input acotándolo a [min, max]; vacío/NaN → min. */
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
