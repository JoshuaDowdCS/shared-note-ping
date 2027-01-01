export const preferenceName = "Vault Chime Preferences.md";
export type Preference = {
  name: string;
  editors: string[];
  folders: string[];
};
const prefix = "# Vault Chime preferences\n\n```json\n";
const suffix = "\n```";
function validName(x: unknown): x is string {
  return typeof x === "string" && !!x && x === x.trim() && !/[|\r\n]/.test(x);
}
function validPath(x: unknown): x is string {
  return (
    validName(x) &&
    !x.includes("\\") &&
    x.split("/").every((part) => part && part !== "." && part !== "..")
  );
}
export function parsePreferences(source: string): Preference[] {
  const text = source.replace(/\r\n/g, "\n").trim();
  if (!text.startsWith(prefix) || !text.endsWith(suffix))
    throw Error("Invalid preferences note.");
  const rows = JSON.parse(text.slice(prefix.length, -suffix.length));
  const names = new Set<string>();
  if (!Array.isArray(rows)) throw Error("Expected a preferences list.");
  for (const row of rows) {
    if (
      !validName(row?.name) ||
      names.has(row.name.toLowerCase()) ||
      !Array.isArray(row.editors) ||
      !row.editors.every(validName) ||
      !Array.isArray(row.folders) ||
      !row.folders.every(validPath) ||
      Object.keys(row).some((k) => !["name", "editors", "folders"].includes(k))
    )
      throw Error("Check member names and relative paths in preferences.");
    names.add(row.name.toLowerCase());
  }
  return rows;
}
export function updatePreference(
  source: string | undefined,
  name: string,
  change: (row: Preference) => void,
) {
  const rows = source === undefined ? [] : parsePreferences(source);
  let row = findPreference(rows, name);
  if (!row) rows.push((row = { name, editors: [], folders: [] }));
  change(row);
  const result = prefix + JSON.stringify(rows, null, 2) + suffix + "\n";
  parsePreferences(result);
  return result;
}
export function findPreference(rows: Preference[], name: string) {
  return rows.find((r) => r.name.toLowerCase() === name.toLowerCase());
}
export function accepts(
  row: Preference | undefined,
  editor: string,
  path: string,
) {
  if (!row) return true;
  return (
    (!row.editors.length ||
      row.editors.some((e) => e.toLowerCase() === editor.toLowerCase())) &&
    (!row.folders.length || row.folders.some((f) => path.startsWith(f + "/")))
  );
}
