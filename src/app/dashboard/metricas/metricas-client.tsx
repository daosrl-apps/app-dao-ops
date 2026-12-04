"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Clock,
  Filter,
  Search,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { formatFecha } from "@/lib/utils";
import type {
  ClienteResumen,
  ColorResumen,
  Delta,
  DetalleOrdenMetrica,
  HorasCapacidad,
  HorasDiaDetalle,
  MetricasSnapshot,
} from "@/lib/metricas";

const COLOR_TO_HEX: Record<string, string> = {
  Aluminio: "#9ca3af",
  Amarillo: "#facc15",
  "Amarillo maíz": "#eab308",
  Azul: "#2563eb",
  Beige: "#d6c5a0",
  Blanco: "#f3f4f6",
  "Blanco brillante": "#ffffff",
  Estrellita: "#a78bfa",
  "Fluor naranja": "#fb923c",
  "Fluor rosa": "#ec4899",
  "Fluor verde": "#a3e635",
  "Galv / galvanizado": "#a3a3a3",
  Grafito: "#374151",
  Gris: "#6b7280",
  "Gris Shell": "#71717a",
  "Gris Stara": "#52525b",
  "Gris topo": "#737373",
  Marrón: "#92400e",
  Naranja: "#f97316",
  Negro: "#111827",
  "Negro tex": "#1f2937",
  "Negro texturado": "#0f172a",
  "Negro s/mate": "#1e293b",
  Ocre: "#b45309",
  Platil: "#94a3b8",
  Rojo: "#dc2626",
  Rosa: "#f472b6",
  Shell: "#fbbf24",
  Verde: "#16a34a",
  "Sin color / Revisar": "#fb7185",
};

type SortDir = "asc" | "desc";

type DetalleSortKey =
  | "fecha"
  | "cliente"
  | "articulo"
  | "color"
  | "cantidad"
  | "m2"
  | "duracionTeoricaMin"
  | "duracionRealMin"
  | "desviacionPct";

type DesvioFiltro =
  | "TODOS"
  | "NEGATIVOS"
  | "POSITIVOS"
  | "INCUMPLIDOS"
  | "EN_TERMINO"
  | "EXACTOS"
  | "PERSONALIZADO";

export function MetricasClient({
  data,
  rangoInicial,
}: {
  data: MetricasSnapshot;
  rangoInicial: { desde: string; hasta: string };
}) {
  const router = useRouter();
  const [desde, setDesde] = React.useState(rangoInicial.desde);
  const [hasta, setHasta] = React.useState(rangoInicial.hasta);

  // Estado de la tabla final de detalle de OTs finalizadas.
  const [busqueda, setBusqueda] = React.useState("");
  const [filtroCliente, setFiltroCliente] = React.useState("TODOS");
  const [filtroColor, setFiltroColor] = React.useState("TODOS");
  const [filtroDesvio, setFiltroDesvio] = React.useState<DesvioFiltro>("TODOS");
  const [desvioMin, setDesvioMin] = React.useState("");
  const [desvioMax, setDesvioMax] = React.useState("");
  const [cantMin, setCantMin] = React.useState("");
  const [cantMax, setCantMax] = React.useState("");
  const [sortCol, setSortCol] = React.useState<DetalleSortKey>("fecha");
  const [sortDir, setSortDir] = React.useState<SortDir>("desc");

  const [columnas, setColumnas] = React.useState({
    fecha: true,
    cliente: true,
    articulo: true,
    color: true,
    cantidad: true,
    m2: true,
    duracionTeoricaMin: true,
    duracionRealMin: true,
    desviacionPct: true,
  });

  const aplicarRango = (d: string, h: string) => {
    setDesde(d);
    setHasta(h);
    const params = new URLSearchParams({ desde: d, hasta: h });
    router.push(`/dashboard/metricas?${params}`);
  };

  const aplicarSemana = () => {
    const hoy = new Date();
    const fin = toYMD(hoy);
    const ini = toYMD(addDays(hoy, -7));
    aplicarRango(ini, fin);
  };

  const aplicarMesActual = () => {
    const hoy = new Date();
    const fin = toYMD(hoy);
    const ini = toYMD(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
    aplicarRango(ini, fin);
  };

  const aplicarMes = () => {
    const hoy = new Date();
    const fin = toYMD(hoy);
    const ini = toYMD(addDays(hoy, -30));
    aplicarRango(ini, fin);
  };

  const clientesOpciones = React.useMemo(() => {
    const set = new Set(data.detalle.map((f) => f.cliente));
    return Array.from(set).sort((a, b) => a.localeCompare(b, "es"));
  }, [data.detalle]);

  const coloresOpciones = React.useMemo(() => {
    const set = new Set(data.detalle.map((f) => f.color));
    return Array.from(set).sort((a, b) => a.localeCompare(b, "es"));
  }, [data.detalle]);

  const hayFiltrosActivos =
    busqueda.trim() !== "" ||
    filtroCliente !== "TODOS" ||
    filtroColor !== "TODOS" ||
    filtroDesvio !== "TODOS" ||
    cantMin.trim() !== "" ||
    cantMax.trim() !== "";

  const limpiarFiltros = () => {
    setBusqueda("");
    setFiltroCliente("TODOS");
    setFiltroColor("TODOS");
    setFiltroDesvio("TODOS");
    setDesvioMin("");
    setDesvioMax("");
    setCantMin("");
    setCantMax("");
  };

  const toggleSort = (col: DetalleSortKey) => {
    if (sortCol === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir(
        col === "cliente" || col === "articulo" || col === "color" ? "asc" : "desc",
      );
    }
  };

  const filas = React.useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const cMin = cantMin.trim() !== "" ? Number(cantMin) : null;
    const cMax = cantMax.trim() !== "" ? Number(cantMax) : null;
    const dMin = desvioMin.trim() !== "" ? Number(desvioMin) : null;
    const dMax = desvioMax.trim() !== "" ? Number(desvioMax) : null;

    const filtradas = data.detalle.filter((f) => {
      if (filtroCliente !== "TODOS" && f.cliente !== filtroCliente) return false;
      if (filtroColor !== "TODOS" && f.color !== filtroColor) return false;

      if (filtroDesvio === "NEGATIVOS" && !(f.desviacionPct < 0)) return false;
      if (filtroDesvio === "POSITIVOS" && !(f.desviacionPct > 0)) return false;
      if (filtroDesvio === "INCUMPLIDOS" && !(f.desviacionPct > 15)) return false;
      if (filtroDesvio === "EN_TERMINO" && !(f.desviacionPct <= 15)) return false;
      if (filtroDesvio === "EXACTOS" && f.desviacionPct !== 0) return false;
      if (filtroDesvio === "PERSONALIZADO") {
        if (dMin !== null && !Number.isNaN(dMin) && f.desviacionPct < dMin) return false;
        if (dMax !== null && !Number.isNaN(dMax) && f.desviacionPct > dMax) return false;
      }

      if (cMin !== null && !Number.isNaN(cMin) && f.cantidad < cMin) return false;
      if (cMax !== null && !Number.isNaN(cMax) && f.cantidad > cMax) return false;

      if (q) {
        const campos = [
          fmtFechaYMD(f.fecha),
          f.cliente,
          f.articulo,
          f.color,
          String(f.cantidad),
          String(f.m2),
          String(f.duracionTeoricaMin),
          String(f.duracionRealMin),
          `${f.desviacionPct}%`,
        ];
        if (!campos.some((v) => v.toLowerCase().includes(q))) return false;
      }

      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    return [...filtradas].sort((a, b) => compareDetalle(a, b, sortCol) * mult);
  }, [
    busqueda,
    cantMax,
    cantMin,
    data.detalle,
    desvioMax,
    desvioMin,
    filtroCliente,
    filtroColor,
    filtroDesvio,
    sortCol,
    sortDir,
  ]);

  const totalesDetalle = React.useMemo(() => {
    let cantidad = 0;
    let m2 = 0;
    let duracionTeoricaMin = 0;
    let duracionRealMin = 0;
    for (const f of filas) {
      cantidad += f.cantidad;
      m2 += f.m2;
      duracionTeoricaMin += f.duracionTeoricaMin;
      duracionRealMin += f.duracionRealMin;
    }
    const desviacionPct =
      duracionTeoricaMin > 0
        ? Math.round(((duracionRealMin - duracionTeoricaMin) / duracionTeoricaMin) * 100)
        : 0;
    return { cantidad, m2, duracionTeoricaMin, duracionRealMin, desviacionPct };
  }, [filas]);

  const visibleColsCount = Object.values(columnas).filter(Boolean).length;
  const primeraColTexto =
    columnas.fecha
      ? "fecha"
      : columnas.cliente
        ? "cliente"
        : columnas.articulo
          ? "articulo"
          : columnas.color
            ? "color"
            : null;

  return (
    <section className="font-ui mx-auto w-full max-w-6xl p-4 sm:p-6">
      <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-800 mb-1">
        Métricas
      </h1>
      <p className="text-sm text-slate-600 mb-4 leading-relaxed">
        Período actual: {fmtFecha(data.ventana.actual.inicio)} → {fmtFecha(data.ventana.actual.fin)}{" "}
        · comparado contra: {fmtFecha(data.ventana.anterior.inicio)} →{" "}
        {fmtFecha(data.ventana.anterior.fin)}.
      </p>

      {/* Selector de rango */}
      <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-4 mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={aplicarSemana}
            className="h-11 px-4 rounded-xl border border-slate-300 bg-white text-sm font-medium hover:bg-slate-50"
          >
            Última semana
          </button>
          <button
            onClick={aplicarMesActual}
            className="h-11 px-4 rounded-xl border border-slate-300 bg-white text-sm font-medium hover:bg-slate-50"
          >
            Mes actual
          </button>
          <button
            onClick={aplicarMes}
            className="h-11 px-4 rounded-xl border border-slate-300 bg-white text-sm font-medium hover:bg-slate-50"
          >
            Últimos 30 días
          </button>
        </div>
        <div className="flex gap-3">
          <label className="flex flex-1 flex-col gap-1 sm:flex-none">
            <span className="text-xs text-slate-500 font-medium">Desde</span>
            <Input
              type="date"
              value={desde}
              onChange={(e) => setDesde(e.target.value)}
              className="h-11 w-full"
            />
          </label>
          <label className="flex flex-1 flex-col gap-1 sm:flex-none">
            <span className="text-xs text-slate-500 font-medium">Hasta</span>
            <Input
              type="date"
              value={hasta}
              onChange={(e) => setHasta(e.target.value)}
              className="h-11 w-full"
            />
          </label>
        </div>
        <button
          onClick={() => aplicarRango(desde, hasta)}
          className="h-11 w-full sm:w-auto px-5 rounded-xl bg-[#1627b1] text-white text-sm font-medium hover:bg-[#1627b1]/90"
        >
          Aplicar
        </button>
      </div>

      {/* KPIs principales */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
        <MetricaCard label="Órdenes de trabajo" delta={data.ordenesTotales} />
        <MetricaCard label="Piezas pintadas" delta={data.piezasPintadas} />
        <MetricaCard
          label="Órdenes incumplidas (>15%)"
          delta={data.ordenesIncumplidas}
          invertir
        />
        <MetricaCard label="Cambios de color" delta={data.cambiosColor} invertir />
        <MetricaCard label="Cambios de percha" delta={data.cambiosPercha} invertir />
        <MetricaCard label="Piezas lavadas" delta={data.piezasLavadas} />
      </div>

      {/* Horas disponibles MO (Turnos) vs Horas cargadas en órdenes */}
      <HorasCapacidadCard
        capacidad={data.horasCapacidad}
        deltaDisponibles={data.horasDisponibles}
        deltaCargadas={data.horasCargadas}
      />

      {/* Gráficos de torta con Piezas + m² + Totales */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <PieChartCard
          data={data.piezasPorColor}
          title="Piezas por color"
          modo="piezas"
        />
        <PieChartCard
          data={data.m2PorColor}
          title="m² pintados por color"
          modo="m2"
        />
      </div>

      {/* Producción por cliente con m², cantidad de colores y desglose desplegable por color */}
      <ClientesCard
        data={data.piezasPorCliente}
        totalColoresUnicos={data.piezasPorColor.length}
      />

      {/* Última tabla: Detalle de Órdenes de Trabajo Finalizadas */}
      <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-slate-800 leading-snug">
              Detalle de Órdenes de Trabajo Finalizadas
            </h2>
            <p className="text-xs text-slate-500">
              Hacé clic en el título de cualquier columna para ordenar · los encabezados quedan fijos al desplazarte.
            </p>
          </div>
          <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
            Mostrando {fmtInt(filas.length)} de {fmtInt(data.detalle.length)} órdenes
          </span>
        </div>

        {/* Buscador general + Columnas visibles */}
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar por cualquier columna…"
              className="pl-10"
            />
          </div>
          {hayFiltrosActivos && (
            <button
              type="button"
              onClick={limpiarFiltros}
              className="h-11 px-3.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-medium inline-flex items-center gap-1.5 hover:bg-red-100"
            >
              <X className="h-4 w-4" />
              Limpiar filtros
            </button>
          )}
          <details className="relative">
            <summary className="cursor-pointer h-11 px-4 rounded-xl border border-slate-300 bg-white inline-flex items-center text-sm font-medium hover:bg-slate-50">
              Columnas visibles
            </summary>
            <div className="absolute right-0 top-full mt-1 bg-white rounded-xl border border-slate-200 shadow-lg p-3 z-20 min-w-[200px]">
              {Object.entries(columnas).map(([k, v]) => (
                <label key={k} className="flex items-center gap-2 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={v}
                    onChange={(e) =>
                      setColumnas((c) => ({ ...c, [k]: e.target.checked }))
                    }
                  />
                  <span className="text-sm">{labelColumna(k)}</span>
                </label>
              ))}
            </div>
          </details>
        </div>

        {/* Filtros tipo Excel */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 mb-4">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
            <Filter className="h-3.5 w-3.5" />
            Filtros por columna
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-600">Cliente</span>
              <select
                value={filtroCliente}
                onChange={(e) => setFiltroCliente(e.target.value)}
                className="h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800"
              >
                <option value="TODOS">Todos los clientes</option>
                {clientesOpciones.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-600">Color</span>
              <select
                value={filtroColor}
                onChange={(e) => setFiltroColor(e.target.value)}
                className="h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800"
              >
                <option value="TODOS">Todos los colores</option>
                {coloresOpciones.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-600">Desvío (Δ%)</span>
              <select
                value={filtroDesvio}
                onChange={(e) => setFiltroDesvio(e.target.value as DesvioFiltro)}
                className="h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800"
              >
                <option value="TODOS">Todos los desvíos</option>
                <option value="NEGATIVOS">Negativos (&lt; 0% · más rápido)</option>
                <option value="POSITIVOS">Positivos (&gt; 0% · con demora)</option>
                <option value="INCUMPLIDOS">Incumplidos (&gt; 15%)</option>
                <option value="EN_TERMINO">En término (≤ 15%)</option>
                <option value="EXACTOS">Exacto (= 0%)</option>
                <option value="PERSONALIZADO">Rango numérico personalizado…</option>
              </select>
            </label>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-600">Cantidad (piezas)</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  value={cantMin}
                  onChange={(e) => setCantMin(e.target.value)}
                  placeholder="Mín."
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800"
                />
                <span className="text-slate-400 text-xs">a</span>
                <input
                  type="number"
                  value={cantMax}
                  onChange={(e) => setCantMax(e.target.value)}
                  placeholder="Máx."
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800"
                />
              </div>
            </div>
          </div>

          {filtroDesvio === "PERSONALIZADO" && (
            <div className="mt-3 pt-3 border-t border-slate-200 flex flex-wrap items-center gap-3">
              <span className="text-xs font-medium text-slate-600">Rango Δ% (%):</span>
              <input
                type="number"
                value={desvioMin}
                onChange={(e) => setDesvioMin(e.target.value)}
                placeholder="Desde % (ej. -50)"
                className="h-9 w-40 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800"
              />
              <span className="text-slate-400 text-xs">hasta</span>
              <input
                type="number"
                value={desvioMax}
                onChange={(e) => setDesvioMax(e.target.value)}
                placeholder="Hasta % (ej. 0)"
                className="h-9 w-40 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800"
              />
            </div>
          )}
        </div>

        {/* Tabla con encabezado fijo y totales por columna fijos abajo */}
        <div className="overflow-auto max-h-[65vh] rounded-xl border border-slate-200">
          <table className="w-full text-sm border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100 text-xs uppercase text-slate-600 shadow-[0_1px_0_0_#cbd5e1]">
              <tr>
                {columnas.fecha && (
                  <SortableTh
                    label="Fecha"
                    active={sortCol === "fecha"}
                    dir={sortDir}
                    onClick={() => toggleSort("fecha")}
                  />
                )}
                {columnas.cliente && (
                  <SortableTh
                    label="Cliente"
                    active={sortCol === "cliente"}
                    dir={sortDir}
                    onClick={() => toggleSort("cliente")}
                  />
                )}
                {columnas.articulo && (
                  <SortableTh
                    label="Artículo"
                    active={sortCol === "articulo"}
                    dir={sortDir}
                    onClick={() => toggleSort("articulo")}
                  />
                )}
                {columnas.color && (
                  <SortableTh
                    label="Color"
                    active={sortCol === "color"}
                    dir={sortDir}
                    onClick={() => toggleSort("color")}
                  />
                )}
                {columnas.cantidad && (
                  <SortableTh
                    label="Cantidad"
                    active={sortCol === "cantidad"}
                    dir={sortDir}
                    onClick={() => toggleSort("cantidad")}
                  />
                )}
                {columnas.m2 && (
                  <SortableTh
                    label="m²"
                    active={sortCol === "m2"}
                    dir={sortDir}
                    onClick={() => toggleSort("m2")}
                  />
                )}
                {columnas.duracionTeoricaMin && (
                  <SortableTh
                    label="Teórica (min)"
                    active={sortCol === "duracionTeoricaMin"}
                    dir={sortDir}
                    onClick={() => toggleSort("duracionTeoricaMin")}
                  />
                )}
                {columnas.duracionRealMin && (
                  <SortableTh
                    label="Real (min)"
                    active={sortCol === "duracionRealMin"}
                    dir={sortDir}
                    onClick={() => toggleSort("duracionRealMin")}
                  />
                )}
                {columnas.desviacionPct && (
                  <SortableTh
                    label="Δ%"
                    active={sortCol === "desviacionPct"}
                    dir={sortDir}
                    onClick={() => toggleSort("desviacionPct")}
                  />
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filas.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(1, visibleColsCount)}
                    className="px-3 py-6 text-center text-slate-500"
                  >
                    Sin datos para los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                filas.map((f, i) => (
                  <tr key={i} className="hover:bg-slate-50/80">
                    {columnas.fecha && (
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        {fmtFechaYMD(f.fecha)}
                      </td>
                    )}
                    {columnas.cliente && (
                      <td className="px-3 py-2 text-center font-medium text-slate-800">
                        {f.cliente}
                      </td>
                    )}
                    {columnas.articulo && (
                      <td className="px-3 py-2 text-center text-slate-700">{f.articulo}</td>
                    )}
                    {columnas.color && (
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          {f.tipo === "PINTURA" && (
                            <span
                              className="h-2.5 w-2.5 rounded-sm border border-slate-300 shrink-0"
                              style={{ backgroundColor: COLOR_TO_HEX[f.color] ?? "#94a3b8" }}
                            />
                          )}
                          <span>{f.color}</span>
                        </span>
                      </td>
                    )}
                    {columnas.cantidad && (
                      <td className="px-3 py-2 text-center tabular-nums">
                        {fmtInt(f.cantidad)}
                      </td>
                    )}
                    {columnas.m2 && (
                      <td className="px-3 py-2 text-center tabular-nums text-slate-600">
                        {f.m2 > 0 ? `${fmtInt(f.m2)} m²` : "—"}
                      </td>
                    )}
                    {columnas.duracionTeoricaMin && (
                      <td className="px-3 py-2 text-center tabular-nums">
                        {fmtInt(f.duracionTeoricaMin)}
                      </td>
                    )}
                    {columnas.duracionRealMin && (
                      <td className="px-3 py-2 text-center tabular-nums">
                        {fmtInt(f.duracionRealMin)}
                      </td>
                    )}
                    {columnas.desviacionPct && (
                      <td
                        className={
                          "px-3 py-2 text-center font-semibold tabular-nums " +
                          (f.desviacionPct > 15
                            ? "text-red-700"
                            : f.desviacionPct < 0
                              ? "text-emerald-700"
                              : "text-slate-700")
                        }
                      >
                        {fmtSignedInt(f.desviacionPct)}%
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
            {filas.length > 0 && (
              <tfoot className="sticky bottom-0 z-10 bg-slate-100 text-slate-900 font-bold shadow-[0_-1px_0_0_#cbd5e1]">
                <tr>
                  {columnas.fecha && (
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      {primeraColTexto === "fecha" ? `TOTAL (${fmtInt(filas.length)})` : ""}
                    </td>
                  )}
                  {columnas.cliente && (
                    <td className="px-3 py-2.5 text-center">
                      {primeraColTexto === "cliente" ? `TOTAL (${fmtInt(filas.length)})` : ""}
                    </td>
                  )}
                  {columnas.articulo && (
                    <td className="px-3 py-2.5 text-center">
                      {primeraColTexto === "articulo" ? `TOTAL (${fmtInt(filas.length)})` : ""}
                    </td>
                  )}
                  {columnas.color && (
                    <td className="px-3 py-2.5 text-center">
                      {primeraColTexto === "color" ? `TOTAL (${fmtInt(filas.length)})` : ""}
                    </td>
                  )}
                  {columnas.cantidad && (
                    <td className="px-3 py-2.5 text-center tabular-nums">
                      {fmtInt(totalesDetalle.cantidad)}
                    </td>
                  )}
                  {columnas.m2 && (
                    <td className="px-3 py-2.5 text-center tabular-nums">
                      {fmtInt(totalesDetalle.m2)} m²
                    </td>
                  )}
                  {columnas.duracionTeoricaMin && (
                    <td className="px-3 py-2.5 text-center tabular-nums">
                      <div>{fmtInt(totalesDetalle.duracionTeoricaMin)}</div>
                      <div className="text-[11px] font-normal text-slate-500">
                        ({fmtInt(totalesDetalle.duracionTeoricaMin / 60)} hs)
                      </div>
                    </td>
                  )}
                  {columnas.duracionRealMin && (
                    <td className="px-3 py-2.5 text-center tabular-nums">
                      <div>{fmtInt(totalesDetalle.duracionRealMin)}</div>
                      <div className="text-[11px] font-normal text-slate-500">
                        ({fmtInt(totalesDetalle.duracionRealMin / 60)} hs)
                      </div>
                    </td>
                  )}
                  {columnas.desviacionPct && (
                    <td
                      className={
                        "px-3 py-2.5 text-center tabular-nums " +
                        (totalesDetalle.desviacionPct > 15
                          ? "text-red-700"
                          : totalesDetalle.desviacionPct < 0
                            ? "text-emerald-700"
                            : "text-slate-800")
                      }
                    >
                      {fmtSignedInt(totalesDetalle.desviacionPct)}%
                    </td>
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </section>
  );
}

// =============================================================================
// Tarjeta KPI principal
// =============================================================================

function MetricaCard({
  label,
  delta,
  invertir,
  sufijo,
}: {
  label: string;
  delta: Delta;
  invertir?: boolean;
  sufijo?: string;
}) {
  const sube = delta.delta > 0;
  const baja = delta.delta < 0;
  // Por defecto subir es bueno (verde). Para métricas tipo "incumplidas" o
  // "cambios" subir es malo → `invertir` cambia los colores.
  const subeColor = invertir ? "text-red-700" : "text-emerald-700";
  const bajaColor = invertir ? "text-emerald-700" : "text-red-700";

  return (
    <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-4 sm:p-5">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 leading-snug">
        {label}
      </p>
      <p className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-800 mt-1.5 tabular-nums">
        {fmtInt(delta.actual)}
        {sufijo ? <span className="text-lg font-medium text-slate-500 ml-1">{sufijo}</span> : null}
      </p>
      <p
        className={
          "mt-1.5 text-sm font-medium flex items-center gap-1 tabular-nums " +
          (sube ? subeColor : baja ? bajaColor : "text-slate-500")
        }
      >
        {sube ? (
          <ArrowUp className="h-4 w-4 shrink-0" />
        ) : baja ? (
          <ArrowDown className="h-4 w-4 shrink-0" />
        ) : (
          <ArrowRight className="h-4 w-4 shrink-0" />
        )}
        {delta.pct === null
          ? `${fmtSignedInt(delta.delta)} (período previo: 0)`
          : `${fmtSignedInt(delta.delta)} (${fmtSignedInt(delta.pct)}%)`}
      </p>
    </div>
  );
}

// =============================================================================
// Capacidad de Horas MO (Turnos) vs Horas Cargadas en Órdenes
// =============================================================================

type HorasSortKey =
  | "fecha"
  | "detalleTurnos"
  | "ordenesCount"
  | "horasNormales"
  | "horasExtras"
  | "horasDisponibles"
  | "horasCargadas"
  | "horasReales"
  | "ocupacionPct";

function HorasCapacidadCard({
  capacidad,
  deltaDisponibles,
  deltaCargadas,
}: {
  capacidad: HorasCapacidad;
  deltaDisponibles: Delta;
  deltaCargadas: Delta;
}) {
  const [mostrarDetalle, setMostrarDetalle] = React.useState(false);
  const [sortKey, setSortKey] = React.useState<HorasSortKey>("fecha");
  const [sortDir, setSortDir] = React.useState<SortDir>("asc");

  const toggleSort = (k: HorasSortKey) => {
    if (sortKey === k) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(k);
      setSortDir(k === "fecha" || k === "detalleTurnos" ? "asc" : "desc");
    }
  };

  const diasOrdenados = React.useMemo(() => {
    const mult = sortDir === "asc" ? 1 : -1;
    return [...capacidad.porDia].sort((a, b) => compareHorasDia(a, b, sortKey) * mult);
  }, [capacidad.porDia, sortDir, sortKey]);

  const totalOrdenesDias = React.useMemo(
    () => capacidad.porDia.reduce((acc, d) => acc + d.ordenesCount, 0),
    [capacidad.porDia],
  );

  const barraPct = Math.min(100, Math.max(0, capacidad.ocupacionPct));
  const barraColor =
    capacidad.ocupacionPct > 100
      ? "bg-red-600"
      : capacidad.ocupacionPct >= 80
        ? "bg-emerald-600"
        : "bg-[#1627b1]";

  return (
    <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-4 sm:p-5 mb-6">
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3 mb-4">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <Clock className="h-5 w-5 text-[#1627b1] shrink-0 mt-0.5 sm:mt-0" />
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold tracking-wide text-slate-800 uppercase leading-snug">
              Horas disponibles de MO (Turnos) vs. Horas cargadas en órdenes
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Calculado día por día según los turnos configurados en el menú Turnos.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMostrarDetalle((v) => !v)}
          className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50 shrink-0"
        >
          {mostrarDetalle ? (
            <>
              <ChevronDown className="h-4 w-4" />
              Ocultar detalle por día
            </>
          ) : (
            <>
              <ChevronRight className="h-4 w-4" />
              Ver detalle por día ({fmtInt(capacidad.porDia.length)} días)
            </>
          )}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
          <p className="text-xs uppercase font-semibold tracking-wider text-slate-500 leading-snug">
            Hs disponibles (Turnos)
          </p>
          <p className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-800 mt-1.5 tabular-nums">
            {fmtInt(capacidad.disponibles)}{" "}
            <span className="text-sm font-medium text-slate-500">hs</span>
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums">
            <span className="inline-flex items-center rounded-md bg-slate-200/80 px-2 py-0.5 font-semibold text-slate-700">
              Normales: {fmtInt(capacidad.normales)} hs
            </span>
            <span
              className={
                "inline-flex items-center rounded-md px-2 py-0.5 font-semibold " +
                (capacidad.extras > 0
                  ? "bg-amber-100 text-amber-800"
                  : "bg-slate-200/60 text-slate-500")
              }
            >
              Extras: {fmtInt(capacidad.extras)} hs
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
            vs período anterior:{" "}
            <span className="font-semibold text-slate-700">
              {fmtSignedInt(deltaDisponibles.delta)} hs
            </span>
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
          <p className="text-xs uppercase font-semibold tracking-wider text-slate-500 leading-snug">
            Hs cargadas en órdenes
          </p>
          <p className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1627b1] mt-1.5 tabular-nums">
            {fmtInt(capacidad.cargadas)}{" "}
            <span className="text-sm font-medium text-slate-500">hs</span>
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            vs período anterior:{" "}
            <span className="font-semibold text-slate-700">
              {fmtSignedInt(deltaCargadas.delta)} hs
            </span>
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
          <p className="text-xs uppercase font-semibold tracking-wider text-slate-500 leading-snug">
            Ocupación de planta
          </p>
          <p
            className={
              "text-2xl sm:text-3xl font-bold tracking-tight mt-1.5 tabular-nums " +
              (capacidad.ocupacionPct > 100
                ? "text-red-700"
                : capacidad.ocupacionPct >= 80
                  ? "text-emerald-700"
                  : "text-slate-800")
            }
          >
            {fmtInt(capacidad.ocupacionPct)}%
          </p>
          <div className="h-2 bg-slate-200 rounded-full mt-2 overflow-hidden">
            <div className={`h-2 ${barraColor} rounded-full`} style={{ width: `${barraPct}%` }} />
          </div>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
          <p className="text-xs uppercase font-semibold tracking-wider text-slate-500 leading-snug">
            Hs reales / Saldo libre
          </p>
          <p className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-800 mt-1.5 tabular-nums">
            {fmtInt(capacidad.reales)}{" "}
            <span className="text-sm font-medium text-slate-500">hs reales</span>
          </p>
          <p
            className={
              "text-xs font-medium mt-1 tabular-nums " +
              (capacidad.libres < 0 ? "text-red-700" : "text-emerald-700")
            }
          >
            {capacidad.libres >= 0
              ? `${fmtInt(capacidad.libres)} hs disponibles sin cargar`
              : `${fmtInt(Math.abs(capacidad.libres))} hs por encima de turnos`}
          </p>
        </div>
      </div>

      {mostrarDetalle && (
        <div className="overflow-auto max-h-[45vh] rounded-xl border border-slate-200">
          <table className="w-full text-sm border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100 text-xs uppercase text-slate-600 shadow-[0_1px_0_0_#cbd5e1]">
              <tr>
                <SortableTh
                  label="Fecha"
                  active={sortKey === "fecha"}
                  dir={sortDir}
                  onClick={() => toggleSort("fecha")}
                />
                <SortableTh
                  label="Turnos configurados"
                  active={sortKey === "detalleTurnos"}
                  dir={sortDir}
                  onClick={() => toggleSort("detalleTurnos")}
                  align="left"
                />
                <SortableTh
                  label="Órdenes"
                  active={sortKey === "ordenesCount"}
                  dir={sortDir}
                  onClick={() => toggleSort("ordenesCount")}
                />
                <SortableTh
                  label="Hs normales"
                  active={sortKey === "horasNormales"}
                  dir={sortDir}
                  onClick={() => toggleSort("horasNormales")}
                />
                <SortableTh
                  label="Hs extras"
                  active={sortKey === "horasExtras"}
                  dir={sortDir}
                  onClick={() => toggleSort("horasExtras")}
                />
                <SortableTh
                  label="Hs disponibles"
                  active={sortKey === "horasDisponibles"}
                  dir={sortDir}
                  onClick={() => toggleSort("horasDisponibles")}
                />
                <SortableTh
                  label="Hs cargadas"
                  active={sortKey === "horasCargadas"}
                  dir={sortDir}
                  onClick={() => toggleSort("horasCargadas")}
                />
                <SortableTh
                  label="Hs reales"
                  active={sortKey === "horasReales"}
                  dir={sortDir}
                  onClick={() => toggleSort("horasReales")}
                />
                <SortableTh
                  label="Ocupación %"
                  active={sortKey === "ocupacionPct"}
                  dir={sortDir}
                  onClick={() => toggleSort("ocupacionPct")}
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {diasOrdenados.map((d) => (
                <tr
                  key={d.fecha}
                  className={
                    "hover:bg-slate-50/80 " + (d.esFeriado ? "bg-rose-50/40" : "")
                  }
                >
                  <td className="px-3 py-2 text-center whitespace-nowrap font-medium text-slate-800">
                    {d.diaSemana} {fmtFechaYMD(d.fecha)}
                  </td>
                  <td className="px-3 py-2 text-left text-slate-600">
                    {d.esFeriado ? (
                      <span className="inline-flex items-center rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                        {d.detalleTurnos}
                      </span>
                    ) : (
                      d.detalleTurnos
                    )}
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums text-slate-700">
                    {fmtInt(d.ordenesCount)}
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums text-slate-700">
                    {fmtInt(d.horasNormales)} hs
                  </td>
                  <td
                    className={
                      "px-3 py-2 text-center tabular-nums font-medium " +
                      (d.horasExtras > 0 ? "text-amber-700" : "text-slate-400")
                    }
                  >
                    {fmtInt(d.horasExtras)} hs
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums font-semibold text-slate-900">
                    {fmtInt(d.horasDisponibles)} hs
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums font-semibold text-[#1627b1]">
                    {fmtInt(d.horasCargadas)} hs
                  </td>
                  <td className="px-3 py-2 text-center tabular-nums text-slate-700">
                    {fmtInt(d.horasReales)} hs
                  </td>
                  <td
                    className={
                      "px-3 py-2 text-center tabular-nums font-semibold " +
                      (d.ocupacionPct > 100
                        ? "text-red-700"
                        : d.ocupacionPct >= 80
                          ? "text-emerald-700"
                          : "text-slate-700")
                    }
                  >
                    {fmtInt(d.ocupacionPct)}%
                  </td>
                </tr>
              ))}
            </tbody>
            {diasOrdenados.length > 1 && (
              <tfoot className="sticky bottom-0 z-10 bg-slate-100 font-bold text-slate-900 shadow-[0_-1px_0_0_#cbd5e1]">
                <tr>
                  <td className="px-3 py-2.5 text-center">
                    TOTAL ({fmtInt(diasOrdenados.length)} días)
                  </td>
                  <td className="px-3 py-2.5 text-left text-xs font-medium text-slate-500">
                    Suma del período seleccionado
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {fmtInt(totalOrdenesDias)}
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {fmtInt(capacidad.normales)} hs
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums text-amber-800">
                    {fmtInt(capacidad.extras)} hs
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {fmtInt(capacidad.disponibles)} hs
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums text-[#1627b1]">
                    {fmtInt(capacidad.cargadas)} hs
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {fmtInt(capacidad.reales)} hs
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {fmtInt(capacidad.ocupacionPct)}%
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}

// =============================================================================
// Gráficos de torta: Piezas por color y m² pintados por color (ambos datos + Total)
// =============================================================================

function PieChartCard({
  data,
  title,
  modo,
}: {
  data: ColorResumen[];
  title: string;
  modo: "piezas" | "m2";
}) {
  const totalPzs = data.reduce((acc, d) => acc + d.cantidad, 0);
  const totalM2 = data.reduce((acc, d) => acc + d.m2, 0);
  const totalPrimario = modo === "piezas" ? totalPzs : totalM2;

  if (totalPrimario === 0) {
    return (
      <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-5">
        <p className="text-sm uppercase tracking-wide text-slate-500 font-semibold">{title}</p>
        <p className="text-slate-500 mt-4">Sin datos.</p>
      </div>
    );
  }

  // SVG pie chart manual (soporta 1 solo color con <circle>).
  const R = 80;
  const cx = 100;
  const cy = 100;
  let angle = -Math.PI / 2;
  const slices = data.map((d) => {
    const valor = modo === "piezas" ? d.cantidad : d.m2;
    const portion = valor / totalPrimario;
    const next = angle + portion * Math.PI * 2;
    const x1 = cx + R * Math.cos(angle);
    const y1 = cy + R * Math.sin(angle);
    const x2 = cx + R * Math.cos(next);
    const y2 = cy + R * Math.sin(next);
    const largeArc = portion > 0.5 ? 1 : 0;
    const path = `M ${cx} ${cy} L ${x1} ${y1} A ${R} ${R} 0 ${largeArc} 1 ${x2} ${y2} Z`;
    const slice = { color: d.color, valor, path, hex: COLOR_TO_HEX[d.color] ?? "#94a3b8" };
    angle = next;
    return slice;
  });

  return (
    <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-4 sm:p-5 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p className="text-xs sm:text-sm uppercase tracking-wider text-slate-500 font-semibold leading-snug">
          {title}
        </p>
        <span className="text-xs font-medium text-slate-600 bg-slate-100 rounded-full px-2.5 py-0.5 tabular-nums">
          {modo === "piezas"
            ? `Total: ${fmtInt(totalPzs)} pzs · ${fmtInt(totalM2)} m²`
            : `Total: ${fmtInt(totalM2)} m² · ${fmtInt(totalPzs)} pzs`}
        </span>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-4 sm:gap-5 flex-1">
        <svg viewBox="0 0 200 200" className="h-36 w-36 sm:h-44 sm:w-44 shrink-0">
          {slices.length === 1 ? (
            <circle cx={cx} cy={cy} r={R} fill={slices[0].hex} stroke="white" strokeWidth="1.5" />
          ) : (
            slices.map((s, i) => (
              <path key={i} d={s.path} fill={s.hex} stroke="white" strokeWidth="1.5" />
            ))
          )}
        </svg>

        <div className="flex-1 w-full min-w-0">
          <ul className="space-y-1.5 text-sm max-h-60 overflow-y-auto pr-1">
            {data.map((d) => {
              const valorPrim = modo === "piezas" ? d.cantidad : d.m2;
              const pct = Math.round((valorPrim / totalPrimario) * 100);
              return (
                <li
                  key={d.color}
                  className="flex items-center justify-between gap-2 py-0.5 border-b border-slate-100 last:border-b-0"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-3 w-3 rounded-sm border border-slate-300 shrink-0"
                      style={{ backgroundColor: COLOR_TO_HEX[d.color] ?? "#94a3b8" }}
                    />
                    <span className="text-slate-700 truncate">{d.color}</span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0 tabular-nums">
                    {modo === "piezas" ? (
                      <>
                        <span className="font-semibold text-slate-800">
                          {fmtInt(d.cantidad)} pzs
                        </span>
                        <span className="text-xs text-slate-500">
                          {fmtInt(d.m2)} m²
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="font-semibold text-slate-800">
                          {fmtInt(d.m2)} m²
                        </span>
                        <span className="text-xs text-slate-500">
                          {fmtInt(d.cantidad)} pzs
                        </span>
                      </>
                    )}
                    <span className="text-xs font-medium text-slate-500 w-9 text-right">
                      {fmtInt(pct)}%
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>

          {data.length > 1 && (
            <div className="mt-2 pt-2 border-t-2 border-slate-200 flex items-center justify-between gap-2 text-sm font-bold text-slate-900 tabular-nums">
              <span>TOTAL ({fmtInt(data.length)} colores)</span>
              <span className="flex items-center gap-2 shrink-0">
                {modo === "piezas" ? (
                  <>
                    <span>{fmtInt(totalPzs)} pzs</span>
                    <span className="text-xs font-semibold text-slate-600">
                      {fmtInt(totalM2)} m²
                    </span>
                  </>
                ) : (
                  <>
                    <span>{fmtInt(totalM2)} m²</span>
                    <span className="text-xs font-semibold text-slate-600">
                      {fmtInt(totalPzs)} pzs
                    </span>
                  </>
                )}
                <span className="text-xs w-9 text-right">100%</span>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// Tabla Producción por Cliente (Piezas, m², cantidad de colores y desglose)
// =============================================================================

type ClienteSortKey = "cliente" | "cantidadColores" | "cantidad" | "m2";

function ClientesCard({
  data,
  totalColoresUnicos,
}: {
  data: ClienteResumen[];
  totalColoresUnicos: number;
}) {
  const [sortKey, setSortKey] = React.useState<ClienteSortKey>("cantidad");
  const [sortDir, setSortDir] = React.useState<SortDir>("desc");
  const [expandidos, setExpandidos] = React.useState<Record<string, boolean>>({});

  const totalPzs = React.useMemo(
    () => data.reduce((acc, d) => acc + d.cantidad, 0),
    [data],
  );
  const totalM2 = React.useMemo(
    () => data.reduce((acc, d) => acc + d.m2, 0),
    [data],
  );
  const maxPzs = React.useMemo(
    () => data.reduce((m, d) => (d.cantidad > m ? d.cantidad : m), 1),
    [data],
  );

  const ordenados = React.useMemo(() => {
    const mult = sortDir === "asc" ? 1 : -1;
    return [...data].sort((a, b) => {
      if (sortKey === "cliente") {
        return a.cliente.localeCompare(b.cliente, "es") * mult;
      }
      return (a[sortKey] - b[sortKey]) * mult;
    });
  }, [data, sortDir, sortKey]);

  const toggleSort = (k: ClienteSortKey) => {
    if (sortKey === k) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(k);
      setSortDir(k === "cliente" ? "asc" : "desc");
    }
  };

  const toggleCliente = (nombre: string) => {
    setExpandidos((prev) => ({ ...prev, [nombre]: !prev[nombre] }));
  };

  const todosExpandidos =
    data.length > 0 && data.every((c) => Boolean(expandidos[c.cliente]));

  const toggleTodos = () => {
    if (todosExpandidos) {
      setExpandidos({});
    } else {
      const next: Record<string, boolean> = {};
      for (const c of data) next[c.cliente] = true;
      setExpandidos(next);
    }
  };

  return (
    <div className="rounded-2xl bg-white shadow-sm border border-slate-200 p-4 sm:p-5 mb-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-sm sm:text-base font-semibold tracking-wider text-slate-800 uppercase leading-snug">
            Producción por Cliente (Piezas, m² y Colores)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Hacé clic en un cliente para ver el detalle de piezas y m² pintados de cada color.
          </p>
        </div>
        {data.length > 0 && (
          <button
            type="button"
            onClick={toggleTodos}
            className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {todosExpandidos ? "Contraer todos" : "Expandir todos"}
          </button>
        )}
      </div>

      {data.length === 0 ? (
        <p className="text-slate-500">Sin datos.</p>
      ) : (
        <div className="overflow-auto max-h-[60vh] rounded-xl border border-slate-200">
          <table className="w-full text-sm border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-100 text-xs uppercase text-slate-600 shadow-[0_1px_0_0_#cbd5e1]">
              <tr>
                <SortableTh
                  label="Cliente"
                  active={sortKey === "cliente"}
                  dir={sortDir}
                  onClick={() => toggleSort("cliente")}
                  align="left"
                />
                <SortableTh
                  label="Colores"
                  active={sortKey === "cantidadColores"}
                  dir={sortDir}
                  onClick={() => toggleSort("cantidadColores")}
                />
                <SortableTh
                  label="Piezas"
                  active={sortKey === "cantidad"}
                  dir={sortDir}
                  onClick={() => toggleSort("cantidad")}
                />
                <th className="px-3 py-2.5 text-center whitespace-nowrap">% Pzs</th>
                <SortableTh
                  label="m²"
                  active={sortKey === "m2"}
                  dir={sortDir}
                  onClick={() => toggleSort("m2")}
                />
                <th className="px-3 py-2.5 text-center whitespace-nowrap">% m²</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {ordenados.map((c) => {
                const abierto = Boolean(expandidos[c.cliente]);
                const pctPzs = totalPzs > 0 ? Math.round((c.cantidad / totalPzs) * 100) : 0;
                const pctM2 = totalM2 > 0 ? Math.round((c.m2 / totalM2) * 100) : 0;
                const anchoBarra = Math.round((c.cantidad / maxPzs) * 100);

                return (
                  <React.Fragment key={c.cliente}>
                    <tr
                      onClick={() => toggleCliente(c.cliente)}
                      className="cursor-pointer hover:bg-slate-50 transition-colors"
                    >
                      <td className="px-3 py-2.5 text-left">
                        <div className="flex items-center gap-2 font-semibold text-slate-800">
                          {abierto ? (
                            <ChevronDown className="h-4 w-4 text-[#1627b1] shrink-0" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
                          )}
                          <span>{c.cliente}</span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full mt-1.5 ml-6 max-w-xs">
                          <div
                            className="h-1.5 bg-[#1627b1] rounded-full"
                            style={{ width: `${anchoBarra}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums">
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                          {fmtInt(c.cantidadColores)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums font-bold text-slate-800">
                        {fmtInt(c.cantidad)}
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums text-slate-500">
                        {fmtInt(pctPzs)}%
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums font-bold text-slate-800">
                        {fmtInt(c.m2)} m²
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums text-slate-500">
                        {fmtInt(pctM2)}%
                      </td>
                    </tr>

                    {abierto && (
                      <tr className="bg-slate-50/90">
                        <td colSpan={6} className="px-4 py-3">
                          <div className="ml-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
                            <table className="w-full text-xs">
                              <thead className="bg-slate-100/80 text-slate-600 uppercase">
                                <tr>
                                  <th className="px-3 py-2 text-left">Color pintado</th>
                                  <th className="px-3 py-2 text-center">Piezas</th>
                                  <th className="px-3 py-2 text-center">% del cliente</th>
                                  <th className="px-3 py-2 text-center">m²</th>
                                  <th className="px-3 py-2 text-center">% m² del cliente</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {c.porColor.map((col) => {
                                  const colPctPzs =
                                    c.cantidad > 0
                                      ? Math.round((col.cantidad / c.cantidad) * 100)
                                      : 0;
                                  const colPctM2 =
                                    c.m2 > 0 ? Math.round((col.m2 / c.m2) * 100) : 0;
                                  return (
                                    <tr key={col.color}>
                                      <td className="px-3 py-1.5 text-left">
                                        <span className="inline-flex items-center gap-2 font-medium text-slate-700">
                                          <span
                                            className="h-2.5 w-2.5 rounded-sm border border-slate-300 shrink-0"
                                            style={{
                                              backgroundColor:
                                                COLOR_TO_HEX[col.color] ?? "#94a3b8",
                                            }}
                                          />
                                          {col.color}
                                        </span>
                                      </td>
                                      <td className="px-3 py-1.5 text-center tabular-nums font-semibold text-slate-800">
                                        {fmtInt(col.cantidad)}
                                      </td>
                                      <td className="px-3 py-1.5 text-center tabular-nums text-slate-500">
                                        {fmtInt(colPctPzs)}%
                                      </td>
                                      <td className="px-3 py-1.5 text-center tabular-nums font-semibold text-slate-800">
                                        {fmtInt(col.m2)} m²
                                      </td>
                                      <td className="px-3 py-1.5 text-center tabular-nums text-slate-500">
                                        {fmtInt(colPctM2)}%
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                              {c.porColor.length > 1 && (
                                <tfoot className="bg-slate-50 font-bold text-slate-800 border-t border-slate-200">
                                  <tr>
                                    <td className="px-3 py-1.5 text-left">
                                      Total {c.cliente} ({fmtInt(c.cantidadColores)} colores)
                                    </td>
                                    <td className="px-3 py-1.5 text-center tabular-nums">
                                      {fmtInt(c.cantidad)}
                                    </td>
                                    <td className="px-3 py-1.5 text-center tabular-nums">100%</td>
                                    <td className="px-3 py-1.5 text-center tabular-nums">
                                      {fmtInt(c.m2)} m²
                                    </td>
                                    <td className="px-3 py-1.5 text-center tabular-nums">100%</td>
                                  </tr>
                                </tfoot>
                              )}
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
            {data.length > 1 && (
              <tfoot className="sticky bottom-0 z-10 bg-slate-100 font-bold text-slate-900 shadow-[0_-1px_0_0_#cbd5e1]">
                <tr>
                  <td className="px-3 py-2.5 text-left">
                    TOTAL GENERAL ({fmtInt(data.length)} clientes)
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {fmtInt(totalColoresUnicos)} colores
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {fmtInt(totalPzs)}
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">100%</td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {fmtInt(totalM2)} m²
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">100%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}

// =============================================================================
// Helpers de encabezado ordenable y formateo numérico sin decimales
// =============================================================================

function SortableTh({
  label,
  active,
  dir,
  onClick,
  align = "center",
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
  align?: "left" | "center";
}) {
  return (
    <th
      className={
        "px-3 py-2.5 whitespace-nowrap select-none " +
        (align === "left" ? "text-left" : "text-center")
      }
    >
      <button
        type="button"
        onClick={onClick}
        className={
          "inline-flex items-center gap-1 font-semibold uppercase tracking-wide hover:text-[#1627b1] transition-colors " +
          (active ? "text-[#1627b1]" : "text-slate-600")
        }
      >
        <span>{label}</span>
        {active ? (
          dir === "asc" ? (
            <ArrowUp className="h-3.5 w-3.5" />
          ) : (
            <ArrowDown className="h-3.5 w-3.5" />
          )
        ) : (
          <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />
        )}
      </button>
    </th>
  );
}

function compareDetalle(
  a: DetalleOrdenMetrica,
  b: DetalleOrdenMetrica,
  col: DetalleSortKey,
): number {
  switch (col) {
    case "fecha":
      return a.fecha.localeCompare(b.fecha);
    case "cliente":
      return a.cliente.localeCompare(b.cliente, "es");
    case "articulo":
      return a.articulo.localeCompare(b.articulo, "es", { numeric: true });
    case "color":
      return a.color.localeCompare(b.color, "es");
    case "cantidad":
      return a.cantidad - b.cantidad;
    case "m2":
      return a.m2 - b.m2;
    case "duracionTeoricaMin":
      return a.duracionTeoricaMin - b.duracionTeoricaMin;
    case "duracionRealMin":
      return a.duracionRealMin - b.duracionRealMin;
    case "desviacionPct":
      return a.desviacionPct - b.desviacionPct;
  }
}

function compareHorasDia(
  a: HorasDiaDetalle,
  b: HorasDiaDetalle,
  col: HorasSortKey,
): number {
  switch (col) {
    case "fecha":
      return a.fecha.localeCompare(b.fecha);
    case "detalleTurnos":
      return a.detalleTurnos.localeCompare(b.detalleTurnos, "es");
    case "ordenesCount":
      return a.ordenesCount - b.ordenesCount;
    case "horasNormales":
      return a.horasNormales - b.horasNormales;
    case "horasExtras":
      return a.horasExtras - b.horasExtras;
    case "horasDisponibles":
      return a.horasDisponibles - b.horasDisponibles;
    case "horasCargadas":
      return a.horasCargadas - b.horasCargadas;
    case "horasReales":
      return a.horasReales - b.horasReales;
    case "ocupacionPct":
      return a.ocupacionPct - b.ocupacionPct;
  }
}

/** Formatea un número redondeado a entero con separador de miles '.' (sin decimales). */
function fmtInt(n: number): string {
  const r = Math.round(n);
  const neg = r < 0 ? "-" : "";
  const s = Math.abs(r)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg}${s}`;
}

/** Igual que fmtInt pero antepone '+' a números positivos. */
function fmtSignedInt(n: number): string {
  const r = Math.round(n);
  if (r > 0) return `+${fmtInt(r)}`;
  return fmtInt(r);
}

/** Formatea 'YYYY-MM-DD' como 'DD/MM/YY' sin desfasaje de zona horaria UTC. */
function fmtFechaYMD(ymd: string): string {
  const parts = ymd.split("-");
  if (parts.length !== 3) return formatFecha(ymd);
  return `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}`;
}

function labelColumna(k: string) {
  const map: Record<string, string> = {
    fecha: "Fecha",
    cliente: "Cliente",
    articulo: "Artículo",
    color: "Color",
    cantidad: "Cantidad",
    m2: "m²",
    duracionTeoricaMin: "Teórica (min)",
    duracionRealMin: "Real (min)",
    desviacionPct: "Δ%",
  };
  return map[k] ?? k;
}

function fmtFecha(iso: string) {
  return formatFecha(iso);
}
function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}
function toYMD(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function pad(n: number) {
  return n.toString().padStart(2, "0");
}
