import { Children, isValidElement, type ReactNode } from "react";

/** The texts of one language by their English text. `{0}` is the first value in it. A text with a number has one form for each plural. */
export type Texts = Record<string, string | Partial<Record<Intl.LDMLPluralRule, string>>>;

let texts: Texts = {};
let rules = new Intl.PluralRules("en");

/** Before the interface is loaded: many texts are read only once. */
export function setTexts(language: string, table: Texts) {
  texts = table;
  rules = new Intl.PluralRules(language);
}

function textOf(text: string, values: unknown[]): string {
  const known = Object.hasOwn(texts, text) ? texts[text] : text;
  if (typeof known === "string") return known;
  const number = values.find((value): value is number => typeof value === "number") ?? 0;
  return known[rules.select(number)] ?? known.other ?? text;
}

/** The text in the chosen language, or the English one. The build adds these calls. */
export const t = (text: string, ...values: unknown[]): string => textOf(text, values).replace(/\{(\d+)\}/g, (all, index: string) => Number(index) < values.length ? String(values[Number(index)]) : all);

/** The same for a sentence in the page, whose values may be anything React shows. */
export const tx = (text: string, ...values: ReactNode[]): ReactNode[] => Children.toArray(textOf(text, values).split(/(\{\d+\})/).map((part) => {
  const [, index] = part.match(/^\{(\d+)\}$/) ?? [];
  const value = index !== undefined && Number(index) < values.length ? values[Number(index)] : part;
  return isValidElement(value) || typeof value !== "object" ? value : Children.toArray(value);
}));
