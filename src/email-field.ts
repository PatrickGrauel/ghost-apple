/** The parts of an input that say what it is for. Plain data, so it can be tested without a browser. */
export interface FieldInfo {
  type: string;
  autocomplete: string;
  /** Name, id, placeholder and labels. */
  hints: string[];
  editable: boolean;
}

export function isEmailField({ type, autocomplete, hints, editable }: FieldInfo): boolean {
  if (!editable) return false;
  if (type === "email" || autocomplete.toLowerCase().split(/\s+/).includes("email")) return true;
  if (type !== "text") return false;
  const text = hints.join(" ");
  return /e-?mail/i.test(text) && !/search|subject/i.test(text);
}

export function describeField(input: HTMLInputElement): FieldInfo {
  return {
    type: input.type,
    autocomplete: input.autocomplete,
    hints: [
      input.name,
      input.id,
      input.placeholder,
      input.getAttribute("aria-label") ?? "",
      ...Array.from(input.labels ?? [], (label) => label.textContent ?? ""),
    ],
    editable: !input.disabled && !input.readOnly,
  };
}
