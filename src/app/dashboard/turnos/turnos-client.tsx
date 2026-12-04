"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarOff, Check, Plus, Trash2, Clock, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FeriadoNoLaborable } from "@/lib/turnos";

export interface TurnoView {
  orden: number;
  nombre: string;
  horaInicio: number;
  minutoInicio: number;
  duracionMin: number;
  habilitado: boolean;
}

const TURNOS_DEFAULT: TurnoView[] = [
  { orden: 1, nombre: "Mañana", horaInicio: 6, minutoInicio: 0, duracionMin: 480, habilitado: true },
  { orden: 2, nombre: "Tarde", horaInicio: 14, minutoInicio: 0, duracionMin: 480, habilitado: true },
  { orden: 3, nombre: "Noche", horaInicio: 22, minutoInicio: 0, duracionMin: 480, habilitado: true },
];

// Opciones de hora de inicio cada 0.5 h (00:00, 00:30, … 23:30).
const OPCIONES_INICIO = Array.from({ length: 48 }, (_, i) => ({
  min: i * 30,
  label: `${pad(Math.floor((i * 30) / 60))}:${pad((i * 30) % 60)}`,
}));

// Opciones de duración en horas con decimal cada 0.5 (0.5 … 24).
const OPCIONES_DURACION = Array.from({ length: 48 }, (_, i) => {
  const horas = (i + 1) * 0.5;
  return { min: horas * 60, label: `${horas} h` };
});

export function TurnosClient({
  initial,
  extenderActivo,
  feriadosIniciales = [],
}: {
  initial: TurnoView[];
  extenderActivo: boolean;
  feriadosIniciales?: FeriadoNoLaborable[];
}) {
  const router = useRouter();
  const [turnos, setTurnos] = React.useState<TurnoView[]>(
    initial.length > 0 ? initial : TURNOS_DEFAULT,
  );
  const [saving, setSaving] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [showExtender, setShowExtender] = React.useState(false);

  // Gestión de feriados / días no laborables.
  const [feriados, setFeriados] = React.useState<FeriadoNoLaborable[]>(feriadosIniciales);
  const [fechaFeriado, setFechaFeriado] = React.useState(() => hoyLocalYMD());
  const [motivoFeriado, setMotivoFeriado] = React.useState("");
  const [guardandoFeriado, setGuardandoFeriado] = React.useState(false);
  const [msgFeriado, setMsgFeriado] = React.useState<string | null>(null);
  const [errFeriado, setErrFeriado] = React.useState<string | null>(null);

  const hoyYmd = hoyLocalYMD();
  const hoyEsFeriado = feriados.some((f) => f.fecha === hoyYmd);

  const marcarFeriado = async (fecha: string, motivo?: string) => {
    setGuardandoFeriado(true);
    setMsgFeriado(null);
    setErrFeriado(null);
    const res = await fetch("/api/admin/turnos/feriados", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fecha, motivo: motivo?.trim() || undefined }),
    });
    setGuardandoFeriado(false);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.feriados)) setFeriados(data.feriados);
      setMsgFeriado(`Se marcó ${fmtFechaYMD(fecha)} como feriado / no laborable (0 hs en Métricas).`);
      setMotivoFeriado("");
      router.refresh();
    } else {
      setErrFeriado("No se pudo guardar el día feriado.");
    }
  };

  const quitarFeriado = async (fecha: string) => {
    setGuardandoFeriado(true);
    setMsgFeriado(null);
    setErrFeriado(null);
    const res = await fetch("/api/admin/turnos/feriados", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fecha }),
    });
    setGuardandoFeriado(false);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (Array.isArray(data.feriados)) setFeriados(data.feriados);
      setMsgFeriado(`Se quitó ${fmtFechaYMD(fecha)} de días no laborables (vuelve a sumar horas).`);
      router.refresh();
    } else {
      setErrFeriado("No se pudo quitar el día feriado.");
    }
  };

  const toggleHoyFeriado = async (checked: boolean) => {
    if (checked) {
      await marcarFeriado(hoyYmd, "Feriado");
    } else {
      await quitarFeriado(hoyYmd);
    }
  };

  const actualizar = (idx: number, patch: Partial<TurnoView>) => {
    setTurnos((curr) => curr.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  };

  const agregarTurno = () => {
    if (turnos.length >= 4) return;
    const orden = turnos.length + 1;
    const ultimo = turnos[turnos.length - 1];
    const minStart = ultimo
      ? (ultimo.horaInicio * 60 + ultimo.minutoInicio + ultimo.duracionMin) % (24 * 60)
      : 14 * 60;
    setTurnos((curr) => [
      ...curr,
      {
        orden,
        nombre: `Turno ${orden}`,
        horaInicio: Math.floor(minStart / 60),
        minutoInicio: minStart % 60,
        duracionMin: 480,
        habilitado: true,
      },
    ]);
  };

  const quitarTurno = (idx: number) => {
    setTurnos((curr) => curr.filter((_, i) => i !== idx).map((t, i) => ({ ...t, orden: i + 1 })));
  };

  // Validación local de solape / 24 h para feedback inmediato.
  const errorLocal = validarLocal(turnos);

  const aplicarPreset = (preset: "8h" | "9h" | "12h") => {
    setMsg(null);
    setError(null);
    if (preset === "8h") {
      setTurnos([
        { orden: 1, nombre: "Mañana", horaInicio: 6, minutoInicio: 0, duracionMin: 480, habilitado: true },
        { orden: 2, nombre: "Tarde", horaInicio: 14, minutoInicio: 0, duracionMin: 480, habilitado: true },
        { orden: 3, nombre: "Noche", horaInicio: 22, minutoInicio: 0, duracionMin: 480, habilitado: false },
      ]);
    } else if (preset === "9h") {
      setTurnos([
        { orden: 1, nombre: "Mañana", horaInicio: 6, minutoInicio: 0, duracionMin: 540, habilitado: true },
        { orden: 2, nombre: "Tarde", horaInicio: 15, minutoInicio: 0, duracionMin: 540, habilitado: true },
        { orden: 3, nombre: "Noche", horaInicio: 22, minutoInicio: 0, duracionMin: 480, habilitado: false },
      ]);
    } else {
      setTurnos([
        { orden: 1, nombre: "Mañana", horaInicio: 6, minutoInicio: 0, duracionMin: 720, habilitado: true },
        { orden: 2, nombre: "Tarde", horaInicio: 18, minutoInicio: 0, duracionMin: 720, habilitado: true },
        { orden: 3, nombre: "Noche", horaInicio: 22, minutoInicio: 0, duracionMin: 480, habilitado: false },
      ]);
    }
  };

  const habilitados = turnos.filter((t) => t.habilitado);
  const totalMinHabilitados = habilitados.reduce((acc, t) => acc + t.duracionMin, 0);
  const es24hs = totalMinHabilitados >= 24 * 60;

  const guardar = async () => {
    setSaving(true);
    setMsg(null);
    setError(null);
    const res = await fetch("/api/admin/turnos", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ turnos }),
    });
    setSaving(false);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const rep = typeof data.reprogramadas === "number" ? data.reprogramadas : 0;
      setMsg(
        rep > 0
          ? `Turnos guardados. Se actualizó la programación de ${rep} orden(es) pendiente(s) en el Gantt.`
          : "Turnos guardados. La programación del Gantt ya está alineada con estos horarios.",
      );
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(typeof data.error === "string" ? data.error : "No se pudieron guardar los turnos.");
    }
  };

  const revertirExtension = async () => {
    setSaving(true);
    setError(null);
    const res = await fetch("/api/admin/turnos/extender", { method: "DELETE" });
    setSaving(false);
    if (res.ok) {
      router.refresh();
    } else {
      setError("No se pudo revertir el modo extendido.");
    }
  };

  return (
    <div className="space-y-4">
      {/* Accesos rápidos para esquemas habituales */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">
          Esquemas rápidos (luego tocá Guardar)
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => aplicarPreset("8h")}
            className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            2 × 8 hs (06:00 → 22:00)
          </button>
          <button
            type="button"
            onClick={() => aplicarPreset("9h")}
            className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            2 × 9 hs (06:00 → 00:00)
          </button>
          <button
            type="button"
            onClick={() => aplicarPreset("12h")}
            className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-100"
          >
            2 × 12 hs (24 hs corrido)
          </button>
        </div>
        <p className="mt-2.5 text-xs text-slate-600">
          {habilitados.length === 0 ? (
            <span className="text-amber-700 font-semibold">
              ⚠️ No hay ningún turno habilitado (se usará 24 hs por defecto).
            </span>
          ) : es24hs ? (
            <span className="text-amber-700 font-semibold">
              ⚠️ Jornada continua de 24 hs: la fábrica no cierra, las órdenes no saltarán al día
              siguiente.
            </span>
          ) : (
            <span className="text-emerald-700 font-semibold">
              ✓ Jornada activa: {(totalMinHabilitados / 60).toFixed(1).replace(/\.0$/, "")} hs por día.
              Las órdenes que superen el cierre preguntarán para partir o pasar al día siguiente, y
              al guardar se actualizará el Gantt automáticamente.
            </span>
          )}
        </p>
      </div>

      {extenderActivo && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <p className="text-sm font-medium text-amber-900">
            Modo <b>Extender turno</b> activo (Mañana 06:00–18:00 / Tarde 18:00–06:00, la fábrica no cierra).
          </p>
          <Button variant="outline" onClick={revertirExtension} disabled={saving} className="shrink-0">
            <RotateCcw className="h-4 w-4 mr-2" /> Revertir
          </Button>
        </div>
      )}

      {turnos.map((t, idx) => (
        <div
          key={idx}
          className={
            "rounded-2xl bg-white shadow-sm border p-5 " +
            (t.habilitado ? "border-slate-200" : "border-slate-200 opacity-60")
          }
        >
          <div className="flex items-center justify-between mb-4 gap-3">
            <Input
              value={t.nombre}
              onChange={(e) => actualizar(idx, { nombre: e.target.value })}
              className="h-11 text-lg font-bold max-w-[220px]"
              aria-label="Nombre del turno"
            />
            <label className="flex items-center gap-2 shrink-0">
              <input
                type="checkbox"
                checked={t.habilitado}
                onChange={(e) => actualizar(idx, { habilitado: e.target.checked })}
                className="h-5 w-5"
              />
              <span className="text-sm text-slate-700">Habilitado</span>
            </label>
            {turnos.length > 1 && (
              <button
                onClick={() => quitarTurno(idx)}
                className="rounded-lg border border-red-200 p-2 text-red-600 hover:bg-red-50 shrink-0"
                aria-label="Quitar"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium text-slate-700">Hora de inicio</span>
              <select
                value={t.horaInicio * 60 + t.minutoInicio}
                onChange={(e) => {
                  const min = Number(e.target.value);
                  actualizar(idx, { horaInicio: Math.floor(min / 60), minutoInicio: min % 60 });
                }}
                disabled={!t.habilitado}
                className="h-14 rounded-xl border border-slate-300 bg-white px-3 text-2xl font-medium disabled:bg-slate-100"
              >
                {OPCIONES_INICIO.map((o) => (
                  <option key={o.min} value={o.min}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium text-slate-700">Duración</span>
              <select
                value={t.duracionMin}
                onChange={(e) => actualizar(idx, { duracionMin: Number(e.target.value) })}
                disabled={!t.habilitado}
                className="h-14 rounded-xl border border-slate-300 bg-white px-3 text-2xl font-medium disabled:bg-slate-100"
              >
                {OPCIONES_DURACION.map((o) => (
                  <option key={o.min} value={o.min}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p className="mt-3 text-sm text-slate-500">
            Horario: <b>{formatHora(t.horaInicio, t.minutoInicio)}</b> →{" "}
            <b>{formatHora(...endHHMM(t.horaInicio, t.minutoInicio, t.duracionMin))}</b>
            {cruzaMedianoche(t) && <span className="ml-1 text-slate-400">(día siguiente)</span>}
          </p>
        </div>
      ))}

      {turnos.length < 4 && (
        <Button variant="outline" onClick={agregarTurno} className="w-full h-14">
          <Plus className="h-5 w-5 mr-2" /> Agregar turno {turnos.length + 1}
        </Button>
      )}

      {errorLocal && <p className="text-red-600 font-medium">{errorLocal}</p>}

      <div className="flex flex-wrap justify-between gap-3 pt-2">
        <Button
          variant="outline"
          onClick={() => setShowExtender(true)}
          disabled={saving || extenderActivo}
        >
          <Clock className="h-5 w-5 mr-2" /> Extender turno
        </Button>
        <Button
          onClick={guardar}
          disabled={saving || turnos.length === 0 || errorLocal !== null}
          className="bg-emerald-600 text-white"
          size="lg"
        >
          <Check className="h-5 w-5 mr-2" /> {saving ? "Guardando…" : "Guardar"}
        </Button>
      </div>

      {msg && <p className="text-emerald-700 font-medium">{msg}</p>}
      {error && <p className="text-red-600 font-medium">{error}</p>}

      {/* Días feriados / planta cerrada */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm mt-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <CalendarOff className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold text-slate-800">
              Días feriados / no laborables
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Marcá los feriados o días en los que la planta no trabaja para que no sumen horas
              disponibles en Métricas. Si un feriado sí vienen a trabajar, dejalo destildado.
            </p>
          </div>
        </div>

        {/* Tilde rápida para hoy */}
        <label
          className={
            "flex items-center gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors " +
            (hoyEsFeriado
              ? "border-rose-300 bg-rose-50"
              : "border-slate-200 bg-slate-50 hover:bg-slate-100")
          }
        >
          <input
            type="checkbox"
            checked={hoyEsFeriado}
            disabled={guardandoFeriado}
            onChange={(e) => toggleHoyFeriado(e.target.checked)}
            className="h-5 w-5 accent-rose-600"
          />
          <div>
            <p className="text-sm font-semibold text-slate-800">
              Hoy ({fmtFechaYMD(hoyYmd)}) es feriado / no se trabaja
            </p>
            <p className="text-xs text-slate-500">
              {hoyEsFeriado
                ? "Hoy figura como no laborable (0 hs disponibles en Métricas)."
                : "Tildá esta casilla si hoy no vienen a trabajar."}
            </p>
          </div>
        </label>

        {/* Cargar cualquier fecha pasada o futura */}
        <div className="pt-2 border-t border-slate-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
            Marcar otra fecha (pasada o futura)
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              type="date"
              value={fechaFeriado}
              onChange={(e) => setFechaFeriado(e.target.value)}
              className="h-11 sm:w-44"
            />
            <Input
              type="text"
              value={motivoFeriado}
              onChange={(e) => setMotivoFeriado(e.target.value)}
              placeholder="Motivo opcional (ej. Día de la Soberanía)"
              className="h-11 flex-1"
              maxLength={80}
            />
            <Button
              type="button"
              variant="outline"
              disabled={guardandoFeriado || !fechaFeriado}
              onClick={() => marcarFeriado(fechaFeriado, motivoFeriado)}
              className="h-11 shrink-0 border-rose-300 text-rose-700 hover:bg-rose-50"
            >
              <Plus className="h-4 w-4 mr-1.5" /> Marcar feriado
            </Button>
          </div>
        </div>

        {msgFeriado && <p className="text-xs font-medium text-emerald-700">{msgFeriado}</p>}
        {errFeriado && <p className="text-xs font-medium text-red-600">{errFeriado}</p>}

        {feriados.length > 0 && (
          <div className="pt-2 border-t border-slate-100">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Feriados cargados ({feriados.length})
            </p>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
              {feriados.map((f) => (
                <li
                  key={f.fecha}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white text-sm"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-800">{fmtFechaYMD(f.fecha)}</span>
                    {f.motivo && (
                      <span className="ml-2 text-xs text-slate-500">— {f.motivo}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={guardandoFeriado}
                    onClick={() => quitarFeriado(f.fecha)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-red-700 hover:border-red-200 shrink-0"
                  >
                    Quitar
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {showExtender && (
        <ExtenderDialog
          onClose={() => setShowExtender(false)}
          onConfirmed={() => {
            setShowExtender(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function ExtenderDialog({
  onClose,
  onConfirmed,
}: {
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const [soloUnaVez, setSoloUnaVez] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const confirmar = async () => {
    setSubmitting(true);
    setError(null);
    const res = await fetch("/api/admin/turnos/extender", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ soloUnaVez }),
    });
    setSubmitting(false);
    if (res.ok) {
      onConfirmed();
    } else {
      setError("No se pudo extender el turno.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6">
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 text-slate-900 shadow-2xl">
        <h2 className="text-2xl font-black mb-2">Extender turno</h2>
        <p className="text-slate-600 mb-4">
          Se va a reconfigurar la jornada a dos turnos de 12 h:{" "}
          <b>Turno Mañana 06:00–18:00</b> y <b>Turno Tarde 18:00–06:00</b>. El turno
          Noche queda deshabilitado y la fábrica <b>no cierra</b> ese día (jornada continua de 24 h).
        </p>
        <label className="flex items-center gap-3 mb-6">
          <input
            type="checkbox"
            checked={soloUnaVez}
            onChange={(e) => setSoloUnaVez(e.target.checked)}
            className="h-5 w-5"
          />
          <span className="text-base text-slate-800">
            Solo por una vez (vuelve a la configuración actual al cambiar el día)
          </span>
        </label>
        {error && <p className="mb-4 text-red-600 font-medium">{error}</p>}
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button onClick={confirmar} disabled={submitting} className="bg-[#1627b1] text-white">
            {submitting ? "Aplicando…" : "Aceptar"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// Helpers
// =============================================================================

function validarLocal(turnos: TurnoView[]): string | null {
  const habilitados = turnos.filter((t) => t.habilitado);
  if (habilitados.length === 0) return null;
  const total = habilitados.reduce((acc, t) => acc + t.duracionMin, 0);
  if (total > 24 * 60) return "La suma de las duraciones no puede superar las 24 horas.";
  const ivs = habilitados.map((t) => {
    const inicio = t.horaInicio * 60 + t.minutoInicio;
    return { inicio, fin: inicio + t.duracionMin };
  });
  for (let i = 0; i < ivs.length; i++) {
    for (let j = i + 1; j < ivs.length; j++) {
      const a = [ivs[i], { inicio: ivs[i].inicio + 1440, fin: ivs[i].fin + 1440 }];
      const b = [ivs[j], { inicio: ivs[j].inicio + 1440, fin: ivs[j].fin + 1440 }];
      for (const ra of a) {
        for (const rb of b) {
          if (ra.inicio < rb.fin && rb.inicio < ra.fin) {
            return "Hay turnos que se solapan. Revisá horarios y duraciones.";
          }
        }
      }
    }
  }
  return null;
}

function cruzaMedianoche(t: TurnoView): boolean {
  return t.horaInicio * 60 + t.minutoInicio + t.duracionMin > 24 * 60;
}
function formatHora(h: number, m: number) {
  return `${pad(h)}:${pad(m)}`;
}
function endHHMM(h: number, m: number, dur: number): [number, number] {
  const total = h * 60 + m + dur;
  return [Math.floor(total / 60) % 24, total % 60];
}
function pad(n: number) {
  return n.toString().padStart(2, "0");
}
function hoyLocalYMD(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function fmtFechaYMD(ymd: string): string {
  const p = ymd.split("-");
  if (p.length !== 3) return ymd;
  return `${p[2]}/${p[1]}/${p[0]}`;
}
