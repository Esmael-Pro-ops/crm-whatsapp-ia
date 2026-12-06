"use client";

import { useEffect, useState } from "react";

// Si las entregas a domicilio están activas (E.I Store): entonces la agenda de citas no se usa y el
// panel la esconde. Se pregunta una vez por carga de página.

let cache: boolean | null = null;
let pendiente: Promise<boolean> | null = null;

function preguntar(): Promise<boolean> {
  pendiente ??= fetch("/api/entregas/catalogo", { cache: "no-store" })
    .then((r) => r.json())
    .then((c: { activo?: boolean }) => (cache = c.activo === true))
    .catch(() => false);
  return pendiente;
}

export function useEntregasActivas(): boolean {
  const [activas, setActivas] = useState(cache ?? false);
  useEffect(() => {
    let vivo = true;
    void preguntar().then((v) => vivo && setActivas(v));
    return () => {
      vivo = false;
    };
  }, []);
  return activas;
}
