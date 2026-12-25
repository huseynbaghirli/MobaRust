import type { Plugin } from "vite";

export const localeFolder: URL;
export function knownTexts(): Set<string>;
export function translate(name: string, source: string, use: (text: string) => boolean): string;
export function translations(): Plugin;
