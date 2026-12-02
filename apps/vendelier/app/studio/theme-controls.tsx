"use client";

import type { ThemeIssue, ThemeSettingField, ThemeSettingValue } from "@vendelier/api-client";
import { Field, fieldClass } from "@vendelier/ui";
import { useId } from "react";
import { MediaUrlField } from "./media-url-field";

interface SettingControlProps {
  field: ThemeSettingField;
  value: ThemeSettingValue | undefined;
  /** Dotted path of the value inside the configuration, used to attach server-side validation messages. */
  path: string;
  issues: readonly ThemeIssue[];
  disabled: boolean;
  onChange: (value: ThemeSettingValue) => void;
  onPending: (pending: boolean) => void;
}

/** One form control derived from a setting schema field. */
export function SettingControl({ field, value, path, issues, disabled, onChange, onPending }: SettingControlProps) {
  const errorId = useId();
  const hintId = useId();
  const problems = issues.filter((issue) => issue.path === path);
  const describedBy = [problems.length > 0 ? errorId : "", field.info ? hintId : ""].filter(Boolean).join(" ") || undefined;
  const invalid = problems.length > 0 || undefined;
  const text = typeof value === "string" ? value : "";
  const hint = field.info ? { id: hintId, text: field.info } : undefined;

  let control;
  switch (field.type) {
    case "text":
      control = (
        <Field label={field.label} hint={hint}>
          <input className={fieldClass} value={text} maxLength={field.maxLength ?? 200} disabled={disabled} aria-invalid={invalid} aria-describedby={describedBy} onChange={(event) => onChange(event.target.value)} />
        </Field>
      );
      break;
    case "textarea":
      control = (
        <Field label={field.label} hint={hint}>
          <textarea className={fieldClass + " min-h-24 resize-y"} rows={4} value={text} maxLength={field.maxLength ?? 2000} disabled={disabled} aria-invalid={invalid} aria-describedby={describedBy} onChange={(event) => onChange(event.target.value)} />
        </Field>
      );
      break;
    case "url":
      control = (
        <Field label={field.label} hint={hint ?? { id: hintId, text: "Una ruta del sitio (/ruta) o una URL https." }}>
          <input className={fieldClass} inputMode="url" autoCapitalize="none" spellCheck={false} value={text} maxLength={500} disabled={disabled} aria-invalid={invalid} aria-describedby={describedBy ?? hintId} onChange={(event) => onChange(event.target.value)} />
        </Field>
      );
      break;
    case "range": {
      const current = typeof value === "number" ? value : (field.min ?? 0);
      control = (
        <Field label={`${field.label}: ${current}`} hint={hint}>
          <input type="range" className="min-h-11 w-full cursor-pointer accent-accent" min={field.min} max={field.max} step={field.step ?? 1} value={current} disabled={disabled} aria-describedby={describedBy} onChange={(event) => onChange(Number(event.target.value))} />
        </Field>
      );
      break;
    }
    case "select":
      control = (
        <Field label={field.label} hint={hint}>
          <select className={fieldClass} value={text} disabled={disabled} aria-invalid={invalid} aria-describedby={describedBy} onChange={(event) => onChange(event.target.value)}>
            {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </Field>
      );
      break;
    case "checkbox":
      control = (
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold">
          <input type="checkbox" className="size-5 accent-accent" checked={value === true} disabled={disabled} aria-describedby={describedBy} onChange={(event) => onChange(event.target.checked)} />
          <span>{field.label}</span>
        </label>
      );
      break;
    case "color":
      control = (
        <label className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
          <span>{field.label}</span>
          <span className="flex items-center gap-2">
            <span className="text-xs font-semibold text-muted tabular-nums" aria-hidden="true">{text.toUpperCase()}</span>
            <input type="color" className="size-11 cursor-pointer rounded-md border border-border bg-surface p-0.5 sm:size-9" value={text || "#000000"} disabled={disabled} aria-describedby={describedBy} onChange={(event) => onChange(event.target.value)} />
          </span>
        </label>
      );
      break;
    case "image_picker":
      control = (
        <MediaUrlField
          label={field.label}
          target="imagen"
          imageId={typeof value === "string" ? value : null}
          disabled={disabled}
          onChange={(id) => onChange(id)}
          onPending={onPending}
        />
      );
      break;
  }

  return (
    <div className="grid gap-1.5">
      {control}
      {problems.map((problem) => (
        <p key={problem.message} id={errorId} role="alert" className="text-xs font-semibold text-danger">{problem.message}</p>
      ))}
    </div>
  );
}
