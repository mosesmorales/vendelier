"use client";

import { api, errorMessage, type CatalogImportFormat, type CatalogImportResult } from "@vendelier/api-client";
import { actionClass, fieldClass, Notice, panelClass, secondaryClass } from "@vendelier/ui";
import { ListChecks, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";

const maxBytes = 1024 * 1024;
const previewRows = 50;

const csvTemplate = [
  "handle,name,description,sku,price,stock,collections,option1_name,option1_value,option2_name,option2_value,option3_name,option3_value,variant_sku",
  "playera-basica,Playera básica,Algodón peinado,PB-001,199.90,0,basicos|verano,Talla,CH,,,,,PB-001-CH",
  "playera-basica,Playera básica,Algodón peinado,PB-001,199.90,4,basicos|verano,Talla,M,,,,,PB-001-M",
  "gorra-lisa,Gorra lisa,,GL-001,249.00,12,accesorios,,,,,,,",
].join("\n");
const csvTemplateUrl = `data:text/csv;charset=utf-8,${encodeURIComponent(csvTemplate)}`;

const actionLabel = { create: "Crear", update: "Actualizar", skip: "Sin cambios" } as const;
const actionTone = { create: "bg-success/10 text-success", update: "bg-accent/15 text-foreground", skip: "bg-inset text-muted" } as const;

/** JSON when it starts like JSON (or the file says so); otherwise CSV. */
export function detectFormat(content: string, fileName = ""): CatalogImportFormat {
  if (/\.json$/i.test(fileName)) return "json";
  if (/\.csv$/i.test(fileName)) return "csv";
  return /^\s*[[{]/.test(content) ? "json" : "csv";
}

function importError(cause: unknown) {
  return errorMessage(cause, "No pudimos revisar el archivo. Inténtalo de nuevo.", {
    400: "La solicitud no es válida. Revisa el formato elegido.",
    401: "Tu sesión expiró. Vuelve a iniciar sesión.",
    403: "Tu rol no permite importar el catálogo. Pide acceso de catálogo a un administrador.",
    413: "El archivo es demasiado grande. El límite es 1 MB.",
    429: "Demasiados intentos. Espera un momento y vuelve a intentarlo.",
  });
}

export function CatalogImport({ disabled, onImported }: { disabled: boolean; onImported: (message: string) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [content, setContent] = useState("");
  const [fileName, setFileName] = useState("");
  const [format, setFormat] = useState<CatalogImportFormat>("csv");
  const [preview, setPreview] = useState<CatalogImportResult>();
  const [working, setWorking] = useState<"preview" | "apply">();
  const [error, setError] = useState("");

  const bytes = new TextEncoder().encode(content).length;
  const tooBig = bytes > maxBytes;
  const changes = preview ? preview.summary.create + preview.summary.update : 0;
  const canApply = Boolean(preview && preview.errors.length === 0 && changes > 0) && !working && !disabled;

  function changeContent(next: string, name = fileName) {
    setContent(next);
    setFormat(detectFormat(next, name));
    setPreview(undefined);
    setError("");
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > maxBytes) {
      setError("El archivo es demasiado grande. El límite es 1 MB.");
      event.target.value = "";
      return;
    }
    setFileName(file.name);
    changeContent(await file.text(), file.name);
  }

  async function submit(dryRun: boolean) {
    setWorking(dryRun ? "preview" : "apply");
    setError("");
    try {
      const result = await api.importCatalog({ format, content, dryRun });
      if (dryRun || !result.applied) {
        setPreview(result);
        return;
      }
      const { create, update } = result.summary;
      onImported(`Catálogo importado: ${create} ${create === 1 ? "producto nuevo" : "productos nuevos"} y ${update} ${update === 1 ? "actualizado" : "actualizados"}.`);
      setPreview(undefined);
      setContent("");
      setFileName("");
      if (fileInput.current) fileInput.current.value = "";
    } catch (cause) {
      setError(importError(cause));
    } finally {
      setWorking(undefined);
    }
  }

  return (
    <section className={panelClass + " grid min-w-0 gap-4"} aria-labelledby="catalog-import-title">
      <div className="grid gap-1">
        <h2 id="catalog-import-title" className="text-lg font-semibold tracking-tight">Importar catálogo</h2>
        <p className="text-sm leading-relaxed text-muted">
          Sube un CSV (una fila por variante) o un JSON con <code>products</code>. Primero verás qué cambiará; nada se guarda hasta que confirmes.
        </p>
        <a href={csvTemplateUrl} download="plantilla-catalogo.csv" className="justify-self-start text-sm font-semibold underline underline-offset-4">Descargar plantilla CSV</a>
      </div>

      <div className="grid gap-3">
        <label className="grid gap-1.5 text-sm">
          <span className="font-semibold">Archivo</span>
          <input ref={fileInput} type="file" accept=".csv,.json,text/csv,application/json" className="text-sm file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:py-2 file:font-semibold" disabled={Boolean(working) || disabled} onChange={readFile} />
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-semibold">Contenido</span>
          <textarea
            className={fieldClass + " min-h-32 font-mono text-xs"}
            spellCheck={false}
            value={content}
            disabled={Boolean(working) || disabled}
            placeholder="O pega aquí el CSV o el JSON"
            aria-describedby="catalog-import-size"
            onChange={(event) => { setFileName(""); changeContent(event.target.value, ""); }}
          />
          <span id="catalog-import-size" className={`text-xs tabular-nums ${tooBig ? "text-danger" : "text-muted"}`}>
            {fileName ? `${fileName} · ` : ""}{(bytes / 1024).toFixed(1)} KB de 1024 KB
          </span>
        </label>
        <fieldset className="flex flex-wrap items-center gap-4 text-sm" disabled={Boolean(working) || disabled}>
          <legend className="sr-only">Formato</legend>
          {(["csv", "json"] as const).map((option) => (
            <label key={option} className="inline-flex min-h-10 items-center gap-2">
              <input type="radio" name="catalog-import-format" value={option} checked={format === option} onChange={() => { setFormat(option); setPreview(undefined); }} />
              {option.toUpperCase()}
            </label>
          ))}
        </fieldset>
        <button type="button" className={secondaryClass + " justify-self-start"} disabled={!content.trim() || tooBig || Boolean(working) || disabled} onClick={() => submit(true)}>
          <ListChecks size={16} aria-hidden="true" /> {working === "preview" ? "Revisando…" : "Revisar archivo"}
        </button>
      </div>

      {error && <Notice kind="error">{error}</Notice>}

      {preview && (
        <div className="grid gap-3 border-t border-border pt-4" aria-labelledby="catalog-import-preview-title">
          <h3 id="catalog-import-preview-title" className="font-semibold">Vista previa</h3>
          <ul className="flex flex-wrap gap-2 text-xs font-semibold" aria-label="Resumen de la importación">
            <li className={`rounded-full px-2.5 py-1 ${actionTone.create}`}>{preview.summary.create} por crear</li>
            <li className={`rounded-full px-2.5 py-1 ${actionTone.update}`}>{preview.summary.update} por actualizar</li>
            <li className={`rounded-full px-2.5 py-1 ${actionTone.skip}`}>{preview.summary.skip} sin cambios</li>
          </ul>

          {preview.errors.length > 0 ? (
            <>
              <Notice kind="error">
                {preview.errors.length === 1 ? "Hay 1 error" : `Hay ${preview.errors.length} errores`}. Corrige el archivo y revísalo de nuevo; no se importará nada mientras haya errores.
              </Notice>
              <div className="max-h-72 overflow-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-left text-xs">
                  <caption className="sr-only">Errores del archivo</caption>
                  <thead className="sticky top-0 bg-surface text-muted">
                    <tr>
                      <th scope="col" className="px-2.5 py-2 font-medium">{format === "csv" ? "Línea" : "Producto"}</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">Campo</th>
                      <th scope="col" className="px-2.5 py-2 font-medium">Problema</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {preview.errors.map((issue, index) => (
                      <tr key={`${issue.row}-${issue.field ?? ""}-${index}`}>
                        <td className="px-2.5 py-2 tabular-nums">{issue.row === 0 ? "Archivo" : issue.row}</td>
                        <td className="px-2.5 py-2 font-mono wrap-anywhere">{issue.field ?? "—"}</td>
                        <td className="px-2.5 py-2 wrap-anywhere">{issue.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : changes === 0 ? (
            <Notice kind="success">El catálogo ya coincide con el archivo. No hay nada que importar.</Notice>
          ) : null}

          {preview.items.length > 0 && (
            <details open={preview.errors.length === 0} className="text-sm">
              <summary className="cursor-pointer font-semibold">Productos del archivo ({preview.items.length})</summary>
              <ul className="mt-2 grid max-h-72 gap-1 overflow-auto">
                {preview.items.slice(0, previewRows).map((item) => (
                  <li key={`${item.row}-${item.sku}`} className="flex min-w-0 items-center justify-between gap-3 rounded-lg px-2 py-1.5 odd:bg-inset/60">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{item.name}</span>
                      <span className="block truncate text-xs text-muted">{item.sku} · {format === "csv" ? "línea" : "producto"} {item.row}</span>
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${actionTone[item.action]}`}>{actionLabel[item.action]}</span>
                  </li>
                ))}
              </ul>
              {preview.items.length > previewRows && <p className="mt-2 text-xs text-muted">Y {preview.items.length - previewRows} más.</p>}
            </details>
          )}

          {(preview.collections?.length ?? 0) > 0 && (
            <div className="grid gap-1.5 text-sm">
              <p className="font-semibold">Colecciones</p>
              <ul className="flex flex-wrap gap-2 text-xs" aria-label="Colecciones del archivo">
                {preview.collections.map((collection) => (
                  <li key={collection.handle} className={`rounded-full px-2.5 py-1 font-semibold ${actionTone[collection.action]}`}>
                    {collection.title} · {actionLabel[collection.action].toLowerCase()}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <button type="button" className={actionClass + " justify-self-start"} disabled={!canApply} onClick={() => submit(false)}>
            <Upload size={16} aria-hidden="true" />
            {working === "apply" ? "Importando…" : `Importar ${changes} ${changes === 1 ? "producto" : "productos"}`}
          </button>
        </div>
      )}
    </section>
  );
}
