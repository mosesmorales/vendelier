"use client";

import {
  api,
  errorIssues,
  errorMessage,
  errorStatus,
  studioThemePreviewUrl,
  websiteLoginUrl,
  type Product,
  type ThemeConfig,
  type ThemeEditorState,
  type ThemeIssue,
  type ThemeSectionTree,
  type ThemeSettingValue,
} from "@vendelier/api-client";
import { actionClass, fieldClass, Notice, panelClass, secondaryClass } from "@vendelier/ui";
import { ArrowDown, ArrowUp, ArrowUpRight, History, Monitor, Plus, Settings2, Smartphone, Tablet, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { SettingControl } from "./theme-controls";

const AUTOSAVE_DELAY_MS = 900;
const templateLabels: Record<string, string> = { index: "Inicio", product: "Producto" };
const groupLabels: Record<string, string> = { header: "Encabezado", footer: "Pie de página" };
const viewports = [
  { id: "desktop", label: "Vista de escritorio", Icon: Monitor, className: "max-w-full" },
  { id: "tablet", label: "Vista de tableta", Icon: Tablet, className: "max-w-[34rem]" },
  { id: "phone", label: "Vista móvil", Icon: Smartphone, className: "max-w-[23rem]" },
] as const;
const segmentedClass = "flex shrink-0 gap-0.5 rounded-lg bg-inset p-0.5";
const segmentClass = "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md px-2.5 text-xs font-semibold text-muted hover:text-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-9 sm:min-w-9";
const rowClass = "flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-inset aria-pressed:bg-inset aria-pressed:font-semibold";

type Selection =
  | { kind: "settings" }
  | { kind: "section"; tree: "templates" | "groups"; treeId: string; sectionId: string };

type SaveStatus = "saved" | "dirty" | "saving" | "invalid" | "conflict" | "expired";

interface ThemeEditorProps {
  products: Product[];
  publicUrl?: string;
}

export function ThemeEditor({ products, publicUrl }: ThemeEditorProps) {
  const [state, setState] = useState<ThemeEditorState>();
  const [config, setConfig] = useState<ThemeConfig>();
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [issues, setIssues] = useState<ThemeIssue[]>([]);
  const [template, setTemplate] = useState("index");
  const [productId, setProductId] = useState("");
  const [selection, setSelection] = useState<Selection>({ kind: "settings" });
  const [viewport, setViewport] = useState<(typeof viewports)[number]["id"]>("desktop");
  const [previewKey, setPreviewKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState("");

  // What the server holds, as JSON, to tell edits from saved content.
  const savedJson = useRef("");
  const failedJson = useRef("");
  const versionRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    api.theme(controller.signal).then((data) => {
      adopt(data, true);
      setLoading(false);
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      setError(errorMessage(cause, "No pudimos cargar el editor de temas.", {
        401: "Tu sesión terminó. Inicia sesión de nuevo para editar el tema.",
      }));
      if (errorStatus(cause) === 401) setStatus("expired");
      setLoading(false);
    });
    return () => controller.abort();
  }, []);

  function adopt(data: Omit<ThemeEditorState, "descriptor"> & { descriptor?: ThemeEditorState["descriptor"] }, replaceConfig: boolean) {
    setState((current) => {
      const descriptor = data.descriptor ?? current?.descriptor;
      return descriptor ? { ...data, descriptor } : current;
    });
    versionRef.current = data.version;
    if (replaceConfig) {
      savedJson.current = JSON.stringify(data.draft.config);
      setConfig(data.draft.config);
      setStatus("saved");
      setIssues([]);
    }
  }

  const configJson = useMemo(() => (config ? JSON.stringify(config) : ""), [config]);
  const dirty = configJson !== "" && configJson !== savedJson.current;

  // Autosave: the preview shows the saved draft, so edits are saved shortly after the user stops typing.
  useEffect(() => {
    if (!config || !state || !dirty || importing || working || status === "saving" || status === "conflict" || status === "expired") return;
    if (configJson === failedJson.current) return;
    const snapshot = config;
    const timer = window.setTimeout(async () => {
      setStatus("saving");
      try {
        const saved = await api.saveThemeDraft(versionRef.current, snapshot);
        failedJson.current = "";
        setIssues([]);
        // The editor keeps its own copy (the user may have kept typing); only the counters move.
        adopt(saved, false);
        savedJson.current = JSON.stringify(snapshot);
        setPreviewKey((key) => key + 1);
        setStatus("saved");
      } catch (cause) {
        failedJson.current = JSON.stringify(snapshot);
        const code = errorStatus(cause);
        if (code === 409) setStatus("conflict");
        else if (code === 401) setStatus("expired");
        else if (code === 400) {
          setIssues(errorIssues(cause));
          setStatus("invalid");
        } else {
          setStatus("dirty");
          setError(errorMessage(cause, "No pudimos guardar el borrador. Se volverá a intentar al editar.", {
            403: "Tu cuenta no tiene permiso para cambiar el tema.",
            404: "Una imagen ya no está disponible. Quítala o vuelve a importarla.",
          }));
        }
      }
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configJson, dirty, importing, working, status]);

  const descriptor = state?.descriptor;
  const previewProduct = productId || products[0]?.id || "";
  const previewSrc = useMemo(
    () => `${studioThemePreviewUrl(template, template === "product" ? previewProduct : undefined)}&v=${previewKey}`,
    [template, previewProduct, previewKey],
  );

  function edit(update: (draft: ThemeConfig) => void) {
    setConfig((current) => {
      if (!current) return current;
      const next = structuredClone(current);
      update(next);
      return next;
    });
    setNotice("");
    setError("");
    if (status === "invalid" || status === "saved") setStatus("dirty");
  }

  function setSetting(selected: Selection, id: string, value: ThemeSettingValue) {
    edit((draft) => {
      if (selected.kind === "settings") draft.settings[id] = value;
      else {
        const section = draft[selected.tree][selected.treeId]?.sections[selected.sectionId];
        if (section) section.settings[id] = value;
      }
    });
  }

  function moveSection(treeId: string, index: number, delta: -1 | 1) {
    edit((draft) => {
      const order = draft.templates[treeId]?.order;
      const target = index + delta;
      if (!order || target < 0 || target >= order.length) return;
      [order[index], order[target]] = [order[target] as string, order[index] as string];
    });
  }

  function removeSection(treeId: string, sectionId: string) {
    edit((draft) => {
      const tree = draft.templates[treeId];
      if (!tree) return;
      tree.order = tree.order.filter((id) => id !== sectionId);
      delete tree.sections[sectionId];
    });
    setSelection({ kind: "settings" });
  }

  function addSection(treeId: string, type: string) {
    if (!descriptor) return;
    const schema = descriptor.sections[type];
    if (!schema) return;
    const base = type.replaceAll("-", "_");
    let counter = 1;
    const existing = new Set(config?.templates[treeId]?.order ?? []);
    while (existing.has(`${base}_${String(counter).padStart(2, "0")}`)) counter += 1;
    const sectionId = `${base}_${String(counter).padStart(2, "0")}`;
    edit((draft) => {
      const tree = draft.templates[treeId];
      if (!tree) return;
      const settings: Record<string, ThemeSettingValue> = {};
      for (const field of schema.settings) settings[field.id] = field.default ?? (field.type === "image_picker" ? null : "");
      tree.sections[sectionId] = { type, settings };
      tree.order.push(sectionId);
    });
    setSelection({ kind: "section", tree: "templates", treeId, sectionId });
    setAdding("");
  }

  async function reload() {
    setWorking(true);
    setError("");
    try {
      const data = await api.theme();
      failedJson.current = "";
      adopt(data, true);
      setPreviewKey((key) => key + 1);
      setNotice("Borrador actualizado desde el servidor.");
    } catch (cause) {
      setError(errorMessage(cause, "No pudimos recargar el tema.", { 401: "Tu sesión terminó. Inicia sesión de nuevo." }));
    } finally {
      setWorking(false);
    }
  }

  async function publish() {
    if (!state || dirty) return;
    setWorking(true);
    setConfirming(false);
    setError("");
    try {
      adopt(await api.publishTheme(versionRef.current), true);
      setPreviewKey((key) => key + 1);
      setNotice("Tema publicado. Tu tienda ya muestra esta versión.");
    } catch (cause) {
      reportAction(cause, "No pudimos publicar el tema.");
    } finally {
      setWorking(false);
    }
  }

  async function restore(id: string, number: number) {
    setWorking(true);
    setError("");
    try {
      const data = await api.restoreThemeRevision(id, versionRef.current);
      adopt(data, false);
      setPreviewKey((key) => key + 1);
      setHistoryOpen(false);
      setNotice(`Se publicó de nuevo la versión ${number}. Tu borrador no cambió.`);
    } catch (cause) {
      reportAction(cause, "No pudimos restaurar esa versión.");
    } finally {
      setWorking(false);
    }
  }

  function reportAction(cause: unknown, fallback: string) {
    if (errorStatus(cause) === 409) setStatus("conflict");
    else if (errorStatus(cause) === 401) setStatus("expired");
    else {
      setError(errorMessage(cause, fallback, {
        400: "El borrador tiene errores. Revisa los campos marcados antes de publicar.",
        403: "Tu cuenta no tiene permiso para esta acción.",
        404: "Esa versión o una imagen ya no está disponible.",
        422: "Esa versión ya no es compatible con el tema actual.",
      }));
      const found = errorIssues(cause);
      if (found.length > 0) setIssues(found);
    }
  }

  const blocked = working || importing || status === "conflict" || status === "expired";
  const canPublish = !blocked && !dirty && status !== "saving" && status !== "invalid";
  const statusText: Record<SaveStatus, string> = {
    saved: state?.published ? `Publicado: versión ${state.published.number}` : "Sin tema publicado",
    dirty: "Cambios sin guardar…",
    saving: "Guardando borrador…",
    invalid: "Hay campos con errores; corrígelos para guardar",
    conflict: "Otra sesión cambió el tema",
    expired: "Sesión terminada",
  };

  const draftIsPublished = Boolean(state?.published && JSON.stringify(state.published.config) === configJson);
  const header = config?.groups.header;
  const footer = config?.groups.footer;
  const tree = config?.templates[template];

  const sectionTypes = useMemo(() => {
    if (!descriptor) return [];
    return Object.entries(descriptor.sections)
      .filter(([type, schema]) => {
        if (!schema.enabledOn.includes(template)) return false;
        const used = tree?.order.filter((id) => tree.sections[id]?.type === type).length ?? 0;
        return schema.limit === undefined || used < schema.limit;
      })
      .map(([type, schema]) => ({ type, name: schema.name }));
  }, [descriptor, template, tree]);

  const selected = (() => {
    if (!config || !descriptor) return undefined;
    if (selection.kind === "settings") {
      return { title: descriptor.settings.name, fields: descriptor.settings.settings, values: config.settings, path: "settings" };
    }
    const instance = config[selection.tree][selection.treeId]?.sections[selection.sectionId];
    const schema = instance && descriptor.sections[instance.type];
    if (!instance || !schema) return undefined;
    return {
      title: schema.name,
      fields: schema.settings,
      values: instance.settings,
      path: `${selection.tree}.${selection.treeId}.sections.${selection.sectionId}.settings`,
    };
  })();

  if (loading) return <p role="status" className={panelClass}>Cargando editor de tema…</p>;

  return (
    <section aria-label="Editor de tema y secciones" className="grid min-w-0 gap-4">
      {error && <Notice kind="error">{error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}
      {status === "expired" && <div><Link href={websiteLoginUrl()} className={actionClass}>Volver a iniciar sesión</Link></div>}
      {status === "conflict" && (
        <div className="grid justify-items-start gap-2">
          <Notice kind="error">Otra sesión actualizó este tema. Recárgalo para continuar. Se descartarán tus cambios sin guardar.</Notice>
          <button type="button" className={secondaryClass} disabled={working} onClick={reload}>Recargar tema</button>
        </div>
      )}

      {state && config && descriptor && status !== "expired" && (
        <>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
            <div className="grid gap-0.5">
              <h2 className="text-base font-semibold tracking-tight">Tema {descriptor.manifest.name}</h2>
              <p className="text-xs font-medium text-muted" role="status" aria-live="polite">
                {statusText[status]}{status === "saved" && state.published && !draftIsPublished ? " · el borrador tiene cambios sin publicar" : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={secondaryClass} aria-expanded={historyOpen} disabled={working} onClick={() => setHistoryOpen((open) => !open)}>
                <History size={16} aria-hidden="true" /> Historial
              </button>
              <button type="button" className={actionClass} disabled={!canPublish} onClick={() => setConfirming(true)}>
                <Upload size={16} aria-hidden="true" /> Publicar tema
              </button>
            </div>
          </div>

          {confirming && (
            <div className={`${panelClass} grid gap-3`} role="group" aria-label="Confirmar publicación del tema">
              <p className="font-semibold">¿Publicar el borrador como la versión {state.nextVersion} de tu tienda?</p>
              <p className="text-sm text-muted">Las secciones, su orden y los ajustes guardados se mostrarán a tus clientes. Podrás volver a una versión anterior desde el historial.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" autoFocus className={actionClass} onClick={publish}>Confirmar publicación</button>
                <button type="button" className={secondaryClass} onClick={() => setConfirming(false)}>Cancelar</button>
              </div>
            </div>
          )}

          {historyOpen && (
            <section className={panelClass + " grid gap-2"} aria-label="Historial de versiones publicadas">
              <h3 className="text-sm font-semibold">Versiones publicadas</h3>
              {state.history.length === 0 && <p className="text-sm text-muted">Todavía no has publicado una versión.</p>}
              <ul className="grid gap-1.5">
                {state.history.map((revision) => {
                  const live = revision.id === state.published?.id;
                  return (
                    <li key={revision.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
                      <span>
                        <strong>Versión {revision.number}</strong>
                        {revision.restoredFromNumber ? ` (restauró la ${revision.restoredFromNumber})` : ""}
                        {revision.publishedAt ? ` · ${new Date(revision.publishedAt).toLocaleString("es-MX")}` : ""}
                        {live ? " · en línea" : ""}
                      </span>
                      <button type="button" className={secondaryClass} disabled={blocked || live} onClick={() => restore(revision.id, revision.number)}>
                        Volver a esta versión
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[18rem_minmax(0,1fr)_19rem]">
            <nav aria-label="Secciones de la página" className={panelClass + " grid gap-3"}>
              <div className={segmentedClass + " grid grid-cols-2"} role="group" aria-label="Página">
                {descriptor.manifest.templates.map((id) => (
                  <button key={id} type="button" aria-pressed={id === template} className={segmentClass + " flex-1"} onClick={() => { setTemplate(id); setSelection({ kind: "settings" }); }}>
                    {templateLabels[id] ?? id}
                  </button>
                ))}
              </div>

              <ul className="grid gap-0.5">
                <li><SectionRow label="Ajustes del tema" icon={<Settings2 size={15} aria-hidden="true" />} active={selection.kind === "settings"} onSelect={() => setSelection({ kind: "settings" })} /></li>
              </ul>

              <TreeList title={groupLabels.header ?? "Encabezado"} tree={header} kind="groups" treeId="header" descriptorNames={descriptor.sections} selection={selection} onSelect={setSelection} />

              <div className="grid gap-1">
                <h3 className="px-2.5 text-xs font-semibold uppercase tracking-wide text-muted">Secciones de {templateLabels[template]?.toLowerCase() ?? template}</h3>
                <ul className="grid gap-0.5">
                  {tree?.order.map((sectionId, index) => {
                    const instance = tree.sections[sectionId];
                    if (!instance) return null;
                    const name = descriptor.sections[instance.type]?.name ?? instance.type;
                    const active = selection.kind === "section" && selection.treeId === template && selection.sectionId === sectionId;
                    return (
                      <li key={sectionId} className="grid gap-0.5">
                        <SectionRow label={name} detail={summary(instance.settings)} active={active} onSelect={() => setSelection({ kind: "section", tree: "templates", treeId: template, sectionId })} />
                        {active && (
                          <div className="flex flex-wrap gap-1 px-1.5 pb-1" role="group" aria-label={`Acciones de ${name}`}>
                            <button type="button" className={secondaryClass} aria-label={`Subir ${name}`} disabled={blocked || index === 0} onClick={() => moveSection(template, index, -1)}><ArrowUp size={15} aria-hidden="true" /> Subir</button>
                            <button type="button" className={secondaryClass} aria-label={`Bajar ${name}`} disabled={blocked || index === tree.order.length - 1} onClick={() => moveSection(template, index, 1)}><ArrowDown size={15} aria-hidden="true" /> Bajar</button>
                            <button type="button" className={secondaryClass} aria-label={`Quitar ${name}`} disabled={blocked} onClick={() => removeSection(template, sectionId)}><Trash2 size={15} aria-hidden="true" /> Quitar</button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                  {tree?.order.length === 0 && <li className="px-2.5 py-1 text-sm text-muted">Esta página no tiene secciones.</li>}
                </ul>
                {sectionTypes.length > 0 && (
                  <div className="mt-1 grid gap-2 px-1">
                    <label className="grid min-w-0 gap-1 text-xs font-semibold">
                      <span>Agregar sección</span>
                      <select className={fieldClass} value={adding} disabled={blocked} onChange={(event) => setAdding(event.target.value)}>
                        <option value="">Elige una…</option>
                        {sectionTypes.map(({ type, name }) => <option key={type} value={type}>{name}</option>)}
                      </select>
                    </label>
                    <button type="button" className={secondaryClass} disabled={blocked || !adding} onClick={() => addSection(template, adding)}>
                      <Plus size={15} aria-hidden="true" /> Agregar
                    </button>
                  </div>
                )}
              </div>

              <TreeList title={groupLabels.footer ?? "Pie de página"} tree={footer} kind="groups" treeId="footer" descriptorNames={descriptor.sections} selection={selection} onSelect={setSelection} />
            </nav>

            <section className="min-w-0 rounded-panel bg-inset p-2.5 sm:p-3.5 xl:sticky xl:top-[5.25rem]" aria-labelledby="theme-preview-title">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
                  <h3 id="theme-preview-title" className="text-sm font-semibold">Vista previa</h3>
                  {template === "product" && products.length > 0 && (
                    <label className="flex items-center gap-1.5 text-xs font-semibold">
                      <span>Producto</span>
                      <select className={fieldClass + " max-w-48"} value={previewProduct} onChange={(event) => setProductId(event.target.value)}>
                        {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
                      </select>
                    </label>
                  )}
                  {publicUrl && (
                    <a href={publicUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-1 rounded-sm text-xs text-muted underline-offset-4 hover:underline">
                      Abrir tienda <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  )}
                </div>
                <div className={segmentedClass + " border border-border bg-surface"} role="group" aria-label="Tamaño de vista previa">
                  {viewports.map(({ id, label, Icon }) => (
                    <button type="button" key={id} title={label} aria-label={label} aria-pressed={id === viewport} className={segmentClass + " size-9 px-0"} onClick={() => setViewport(id)}>
                      <Icon size={16} aria-hidden="true" strokeWidth={1.8} />
                    </button>
                  ))}
                </div>
              </div>
              {template === "product" && products.length === 0 ? (
                <p className="rounded-lg border border-border bg-surface p-3 text-sm text-muted">Agrega un producto al catálogo para previsualizar esta página.</p>
              ) : (
                <iframe
                  key={template}
                  title="Vista previa del borrador guardado"
                  src={previewSrc}
                  className={"mx-auto block h-[min(70dvh,52rem)] w-full rounded-panel border border-border bg-surface " + (viewports.find((item) => item.id === viewport)?.className ?? "")}
                />
              )}
            </section>

            <aside aria-label="Propiedades" className={panelClass + " grid gap-4"}>
              {selected ? (
                <>
                  <h3 className="border-b border-border pb-3 text-base font-semibold tracking-tight">{selected.title}</h3>
                  {selected.fields.length === 0 && <p className="text-sm text-muted">Esta sección no tiene ajustes.</p>}
                  {selected.fields.map((field) => (
                    <SettingControl
                      key={`${selected.path}.${field.id}`}
                      field={field}
                      value={selected.values[field.id]}
                      path={`${selected.path}.${field.id}`}
                      issues={issues}
                      disabled={blocked}
                      onChange={(value) => setSetting(selection, field.id, value)}
                      onPending={setImporting}
                    />
                  ))}
                  {issues.some((issue) => !issue.path.startsWith(selected.path)) && (
                    <Notice kind="error">Hay errores en otras secciones: {issues.filter((issue) => !issue.path.startsWith(selected.path)).map((issue) => issue.message).slice(0, 3).join(" ")}</Notice>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted">Elige una sección para editar sus propiedades.</p>
              )}
            </aside>
          </div>
        </>
      )}
    </section>
  );
}

function summary(settings: Record<string, ThemeSettingValue>) {
  const text = settings.title ?? settings.heading ?? settings.tagline;
  return typeof text === "string" ? text : "";
}

function SectionRow({ label, detail, active, icon, onSelect }: {
  label: string;
  detail?: string;
  active: boolean;
  icon?: React.ReactNode;
  onSelect: () => void;
}) {
  return (
    <button type="button" className={rowClass} aria-pressed={active} onClick={onSelect}>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {detail && <span className="block truncate text-xs font-normal text-muted">{detail}</span>}
      </span>
    </button>
  );
}

function TreeList({ title, tree, kind, treeId, descriptorNames, selection, onSelect }: {
  title: string;
  tree: ThemeSectionTree | undefined;
  kind: "groups";
  treeId: string;
  descriptorNames: Record<string, { name: string }>;
  selection: Selection;
  onSelect: (selection: Selection) => void;
}) {
  if (!tree || tree.order.length === 0) return null;
  return (
    <div className="grid gap-1">
      <h3 className="px-2.5 text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <ul className="grid gap-0.5">
        {tree.order.map((sectionId) => {
          const instance = tree.sections[sectionId];
          if (!instance) return null;
          const active = selection.kind === "section" && selection.treeId === treeId && selection.sectionId === sectionId;
          return (
            <li key={sectionId}>
              <SectionRow
                label={descriptorNames[instance.type]?.name ?? instance.type}
                detail={summary(instance.settings)}
                active={active}
                onSelect={() => onSelect({ kind: "section", tree: kind, treeId, sectionId })}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
