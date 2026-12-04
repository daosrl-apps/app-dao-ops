/**
 * GET    /api/admin/turnos/feriados → lista de días feriados / no laborables
 * POST   /api/admin/turnos/feriados → marca un día como feriado / no laborable { fecha: "YYYY-MM-DD", motivo?: string }
 * DELETE /api/admin/turnos/feriados → quita un día de la lista { fecha: "YYYY-MM-DD" }
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionApi } from "@/lib/auth-guards";
import {
  agregarFeriadoNoLaborable,
  obtenerFeriadosNoLaborables,
  quitarFeriadoNoLaborable,
} from "@/lib/turnos";

const PostBody = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
  motivo: z.string().max(80).optional(),
});

const DeleteBody = z.object({
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida"),
});

export async function GET() {
  const auth = await requireSessionApi();
  if ("response" in auth) return auth.response;

  const feriados = await obtenerFeriadosNoLaborables();
  return NextResponse.json({ feriados });
}

export async function POST(req: NextRequest) {
  const auth = await requireSessionApi(["ADMIN", "SUPERVISOR"]);
  if ("response" in auth) return auth.response;

  const parsed = PostBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Fecha inválida" }, { status: 400 });
  }

  const feriados = await agregarFeriadoNoLaborable(parsed.data.fecha, parsed.data.motivo, {
    id: auth.claims.sub,
    name: auth.claims.name,
  });
  return NextResponse.json({ ok: true, feriados });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSessionApi(["ADMIN", "SUPERVISOR"]);
  if ("response" in auth) return auth.response;

  const parsed = DeleteBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Fecha inválida" }, { status: 400 });
  }

  const feriados = await quitarFeriadoNoLaborable(parsed.data.fecha, {
    id: auth.claims.sub,
    name: auth.claims.name,
  });
  return NextResponse.json({ ok: true, feriados });
}
