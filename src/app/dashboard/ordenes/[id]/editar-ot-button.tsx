"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { EditarOTModal, type OrdenEditable, type PendienteResumen } from "../editar-ot-modal";

export function EditarOTButton({
  orden,
  pendientes = [],
}: {
  orden: OrdenEditable;
  pendientes?: PendienteResumen[];
}) {
  const router = useRouter();
  const [abierto, setAbierto] = React.useState(false);

  return (
    <>
      <button
        onClick={() => setAbierto(true)}
        className="inline-flex items-center gap-2 rounded-xl border-2 border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
      >
        <Pencil className="h-4 w-4" />
        Editar
      </button>
      {abierto && (
        <EditarOTModal
          orden={orden}
          pendientes={pendientes}
          onClose={() => setAbierto(false)}
          onDone={() => {
            setAbierto(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
