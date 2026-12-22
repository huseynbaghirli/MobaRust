/** Removes every "username" field so an export can be shared without account names. Passwords are never in the export. */
export function stripUsernames(json: string): string {
  const strip = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "username" && key !== "gateway_username").map(([key, inner]) => [key, strip(inner)]));
    }
    return value;
  };
  return JSON.stringify(strip(JSON.parse(json)), null, 2);
}
