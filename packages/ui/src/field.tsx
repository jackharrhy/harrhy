import type { Handle, RemixNode } from "remix/component";
import {
  descriptionStyles,
  errorStyles,
  fieldStyles,
  labelStyles,
} from "./recipes.ts";

export interface FieldProps {
  id: string;
  label: RemixNode;
  description?: RemixNode;
  error?: RemixNode;
  children: RemixNode;
}

export interface FieldContext {
  controlId: string;
  descriptionId?: string;
  errorId?: string;
}

/** One labelled control per Field. Use a native fieldset/legend for groups. */
export function Field(handle: Handle<FieldProps, FieldContext>) {
  return () => {
    const { id, label, description, error, children } = handle.props;
    const hasDescription =
      description != null && description !== false && description !== "";
    const hasError = error != null && error !== false && error !== "";
    const descriptionId = hasDescription ? `${id}-description` : undefined;
    const errorId = hasError ? `${id}-error` : undefined;
    handle.context.set({ controlId: id, descriptionId, errorId });
    return (
      <div data-part="field" mix={fieldStyles}>
        <label htmlFor={id} mix={labelStyles}>
          {label}
        </label>
        {hasDescription && (
          <p id={descriptionId} mix={descriptionStyles}>
            {description}
          </p>
        )}
        {children}
        {hasError && (
          <p id={errorId} mix={errorStyles}>
            {error}
          </p>
        )}
      </div>
    );
  };
}

export function mergeIds(...values: (string | undefined)[]) {
  return (
    [
      ...new Set(
        values.flatMap((value) => value?.split(/\s+/).filter(Boolean) ?? []),
      ),
    ].join(" ") || undefined
  );
}
