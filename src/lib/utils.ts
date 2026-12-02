import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatFecha(d: Date | string): string {
  const dt = typeof d === "string" ? new Date(d) : d;
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yy = String(dt.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

/** Formatea la hora estrictamente en formato 24 hs (HH:MM, de 00:00 a 23:59, sin AM/PM). */
export function formatHora(d: Date | string, timeZone?: string): string {
  const dt = typeof d === "string" ? new Date(d) : d;
  if (timeZone) {
    const parts = new Intl.DateTimeFormat("es-AR", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      hourCycle: "h23",
      timeZone,
    }).formatToParts(dt);
    const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
    const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
    return `${hh === "24" ? "00" : hh.padStart(2, "0")}:${mm.padStart(2, "0")}`;
  }
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function formatFechaHora(d: Date | string): string {
  const dt = typeof d === "string" ? new Date(d) : d;
  return `${formatFecha(dt)} ${formatHora(dt)}`;
}
