export const preferenceName = "Vault Chime Preferences.md";
export type Preference = {
  name: string;
  editors: string[];
  folders: string[];
  mutes?: { path: string; until: string }[];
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
      (row.mutes !== undefined &&
        (!Array.isArray(row.mutes) || !row.mutes.every(validMute))) ||
      Object.keys(row).some(
        (k) => !["name", "editors", "folders", "mutes"].includes(k),
      )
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
  now = Date.now(),
) {
  if (!row) return true;
  return (
    !row.mutes?.some((m) => m.path === path && Date.parse(m.until) > now) &&
    (!row.editors.length ||
      row.editors.some((e) => e.toLowerCase() === editor.toLowerCase())) &&
    (!row.folders.length || row.folders.some((f) => path.startsWith(f + "/")))
  );
}

function validMute(m: { path: string; until: string }) {
  return (
    validPath(m?.path) &&
    /\.md$/i.test(m.path) &&
    typeof m.until === "string" &&
    Number.isFinite(Date.parse(m.until)) &&
    new Date(m.until).toISOString() === m.until
  );
}
export type Duration = "hour" | "tomorrow" | "unmute";
export function setMute(
  row: Preference,
  path: string,
  duration: Duration,
  now = Date.now(),
) {
  row.mutes = (row.mutes ?? []).filter(
    (m) => m.path !== path && Date.parse(m.until) > now,
  );
  if (duration === "unmute") return;
  const until = new Date(now);
  if (duration === "hour") until.setTime(now + 3600000);
  else until.setHours(24, 0, 0, 0);
  row.mutes.push({ path, until: until.toISOString() });
}
