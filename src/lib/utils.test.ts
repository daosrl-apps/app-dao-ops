import { describe, it, expect } from "vitest";
import { formatFecha, formatHora, formatFechaHora } from "@/lib/utils";

// Las fechas se construyen al mediodía local para que el día/hora sean
// independientes de la zona horaria del runner (CI corre en UTC, la PC en ART):
// construir y formatear con la misma TZ local da siempre el mismo resultado.

describe("formatFecha", () => {
  it("formatea como dd/mm/aa", () => {
    expect(formatFecha(new Date(2026, 5, 9, 12, 0))).toBe("09/06/26");
    expect(formatFecha(new Date(2026, 0, 1, 12, 0))).toBe("01/01/26");
  });
  it("acepta también un string ISO", () => {
    expect(formatFecha("2026-06-09T12:00:00")).toBe("09/06/26");
  });
});

describe("formatHora", () => {
  it("formatea siempre en 24 hs sin AM/PM", () => {
    expect(formatHora(new Date(2026, 5, 9, 0, 5))).toBe("00:05");
    expect(formatHora(new Date(2026, 5, 9, 14, 30))).toBe("14:30");
    expect(formatHora(new Date(2026, 5, 9, 23, 59))).toBe("23:59");
  });
});

describe("formatFechaHora", () => {
  it("formatea como 'dd/mm/aa HH:MM' en formato 24 hs", () => {
    expect(formatFechaHora(new Date(2026, 5, 9, 14, 30))).toBe("09/06/26 14:30");
    expect(formatFechaHora(new Date(2026, 5, 9, 0, 15))).toBe("09/06/26 00:15");
  });
});
