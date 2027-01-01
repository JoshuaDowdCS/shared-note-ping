import { Transaction } from "@codemirror/state";

export function localEdit(tr: Transaction) {
  return (
    tr.docChanged &&
    !tr.annotation(Transaction.remote) &&
    ["input", "delete", "move", "undo", "redo"].some((event) =>
      tr.isUserEvent(event),
    )
  );
}

export const defaults = {
  enabled: false,
  server: "https://ntfy.sh",
  topic: "",
  secret: "",
  vault: "",
  folders: "",
  seconds: 20,
  exclude: "",
  generic: false,
  identify: false,
  group: false,
  member: "",
};
export type Config = typeof defaults;
export function routes(s: Config) {
  return s.folders
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const pair = line.split("=>").map((x) => x.trim().replace(/\/+$/, ""));
      if (
        pair.length > 2 ||
        pair.some(
          (p) =>
            !p ||
            p.split("/").some((seg) => !seg || seg === "." || seg === "..") ||
            /[\\\r\n]/.test(p),
        )
      )
        throw Error("Use vault-relative folder names, one per line.");
      return { from: pair[0], to: pair[1] ?? pair[0] };
    })
    .sort((a, b) => b.from.length - a.from.length);
}
export function exclusions(s: Config) {
  return s.exclude
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const path = line.replace(/\/+$/, "");
      if (
        path.includes("=>") ||
        path.includes("\\") ||
        path.split("/").some((part) => !part || part === "." || part === "..")
      )
        throw Error("Use local vault-relative paths for exclusions.");
      return path;
    });
}
export function validate(s: Config) {
  exclusions(s);
  if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(s.server) || !URLsafe(s.server))
    throw Error("Enter an HTTPS server origin without a path or credentials.");
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(s.topic))
    throw Error(
      "Enter an ntfy topic of 1–64 letters, numbers, hyphens or underscores.",
    );
  if (
    s.group &&
    (!s.member.trim() ||
      !s.vault.trim() ||
      routes(s).length !== 1 ||
      s.folders.includes("=>"))
  )
    throw Error("Enter your name, vault and one shared folder for group mode.");
  if ((!s.generic && !s.vault.trim()) || !routes(s).length)
    throw Error("Enter the recipient vault and at least one folder.");
  if (!Number.isInteger(s.seconds) || s.seconds < 3 || s.seconds > 300)
    throw Error("Choose a delay of 3–300 seconds.");
}
function URLsafe(value: string) {
  try {
    return !!new URL(value).hostname;
  } catch {
    return false;
  }
}
export function target(s: Config, path: string) {
  if (
    /^vault chime(?: preferences)?\.md$/i.test(path.split("/").pop() ?? "") ||
    !/\.md$/i.test(path) ||
    path.split("/").some((p) => !p || p === ".." || p === ".")
  )
    return;
  if (exclusions(s).some((x) => path === x || path.startsWith(x + "/"))) return;
  const route = routes(s).find((r) => path.startsWith(r.from + "/"));
  if (route) return route.to + path.slice(route.from.length);
}
function encodeLinkPart(value: string) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

export function payload(s: Config, file?: string) {
  if (s.generic)
    return {
      topic: s.topic,
      title: "Vault Chime",
      message: file ? "Shared note updated" : "Test notification",
    };
  const title = file
    ? file.slice(file.lastIndexOf("/") + 1, -3)
    : "Vault Chime";
  const fileParam = file
    ? "&file=" + encodeLinkPart(file.replace(/\.md$/i, ""))
    : "";
  return {
    topic: s.topic,
    title,
    message: !file
      ? "Test notification"
      : s.group && s.identify && s.member.trim()
        ? s.member.trim() + " updated this note"
        : "Shared note updated",
    click: "obsidian://open?vault=" + encodeLinkPart(s.vault) + fileParam,
  };
}

export type Job = {
  remaining?: string[];
  path: string;
  first: number;
  due: number;
  tries: number;
};
export function schedule(
  prev: Job | undefined,
  path: string,
  now: number,
  seconds: number,
): Job {
  const first = prev && !prev.tries ? prev.first : now;
  return {
    path,
    first,
    due: Math.min(now + seconds * 1000, first + Math.max(120, seconds) * 1000),
    tries: 0,
  };
}
export function retry(job: Job, status: number, now: number) {
  if (status !== 0 && status !== 408 && status !== 429 && status < 500) return;
  const delay = [15, 60, 300, 900, 3600][job.tries];
  if (delay) return { ...job, tries: job.tries + 1, due: now + delay * 1000 };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isMessage(value: unknown) {
  return record(value) && value.event === "message";
}

function isConfig(value: unknown): value is Config {
  return (
    record(value) &&
    typeof value.group === "boolean" &&
    typeof value.member === "string" &&
    typeof value.enabled === "boolean" &&
    typeof value.server === "string" &&
    typeof value.topic === "string" &&
    typeof value.secret === "string" &&
    typeof value.vault === "string" &&
    typeof value.folders === "string" &&
    typeof value.seconds === "number" &&
    typeof value.identify === "boolean" &&
    typeof value.generic === "boolean" &&
    typeof value.exclude === "string"
  );
}

function isJob(value: unknown): value is Job {
  return (
    record(value) &&
    (value.remaining === undefined ||
      (Array.isArray(value.remaining) &&
        value.remaining.every((v: unknown) => typeof v === "string"))) &&
    typeof value.path === "string" &&
    typeof value.first === "number" &&
    Number.isSafeInteger(value.first) &&
    typeof value.due === "number" &&
    Number.isSafeInteger(value.due) &&
    typeof value.tries === "number" &&
    Number.isInteger(value.tries) &&
    value.tries >= 0 &&
    value.tries <= 5
  );
}

export function restore(value: unknown): { settings: Config; jobs: Job[] } {
  if (value == null)
    return { settings: { ...defaults, group: true }, jobs: [] };
  if (!record(value) || !record(value.settings))
    throw Error("Invalid saved settings");
  const settings: unknown = {
    group: false,
    member: "",
    generic: false,
    identify: false,
    exclude: "",
    ...value.settings,
  };
  if (!isConfig(settings)) throw Error("Invalid saved settings");
  if (settings.enabled) validate(settings);
  const jobs: unknown[] = Array.isArray(value.jobs) ? value.jobs : [];
  return { settings, jobs: settings.enabled ? jobs.filter(isJob) : [] };
}
