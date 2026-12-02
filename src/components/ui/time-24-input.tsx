"use client";

import * as React from "react";

const HORAS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTOS = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

/**
 * Selector de hora en formato estricto 24 hs (00:00 a 23:59), sin AM/PM
 * independientemente del idioma del navegador o teléfono.
 */
export function Time24Input({
  value,
  onChange,
  className = "",
  disabled = false,
}: {
  /** Formato "HH:MM" (00:00..23:59) */
  value: string;
  onChange: (hhmm: string) => void;
  className?: string;
  disabled?: boolean;
}) {
  const [rawH, rawM] = (value || "00:00").split(":");
  const hh = HORAS.includes(rawH) ? rawH : "00";
  const mm = MINUTOS.includes(rawM) ? rawM : "00";

  return (
    <div
      className={
        "flex items-center rounded-xl border border-slate-300 bg-white px-2 text-slate-900 focus-within:border-[#1627b1] focus-within:ring-2 focus-within:ring-[#1627b1]/20 " +
        className
      }
    >
      <select
        aria-label="Hora (00 a 23)"
        disabled={disabled}
        value={hh}
        onChange={(e) => onChange(`${e.target.value}:${mm}`)}
        className="w-full bg-transparent text-center font-semibold tabular-nums focus:outline-none cursor-pointer"
      >
        {HORAS.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="px-0.5 font-bold text-slate-500 select-none">:</span>
      <select
        aria-label="Minutos (00 a 59)"
        disabled={disabled}
        value={mm}
        onChange={(e) => onChange(`${hh}:${e.target.value}`)}
        className="w-full bg-transparent text-center font-semibold tabular-nums focus:outline-none cursor-pointer"
      >
        {MINUTOS.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <span className="ml-1 text-xs font-semibold text-slate-400 select-none">hs</span>
    </div>
  );
}
