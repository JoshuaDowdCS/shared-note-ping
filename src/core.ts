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
export function validate(s: Config) {
  if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(s.server) || !URLsafe(s.server))
    throw Error("Enter an HTTPS server origin without a path or credentials.");
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(s.topic))
    throw Error(
      "Enter an ntfy topic of 1–64 letters, numbers, hyphens or underscores.",
    );
  if (!s.vault.trim() || !routes(s).length)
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
    !/\.md$/i.test(path) ||
    path.split("/").some((p) => !p || p === ".." || p === ".")
  )
    return;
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
  const title = file
    ? file.slice(file.lastIndexOf("/") + 1, -3)
    : "Shared Note Ping";
  const fileParam = file
    ? "&file=" + encodeLinkPart(file.replace(/\.md$/i, ""))
    : "";
  return {
    topic: s.topic,
    title,
    message: file ? "Shared note updated" : "Test notification",
    click: "obsidian://open?vault=" + encodeLinkPart(s.vault) + fileParam,
  };
}

export type Job = { path: string; first: number; due: number; tries: number };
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
    typeof value.enabled === "boolean" &&
    typeof value.server === "string" &&
    typeof value.topic === "string" &&
    typeof value.secret === "string" &&
    typeof value.vault === "string" &&
    typeof value.folders === "string" &&
    typeof value.seconds === "number"
  );
}

function isJob(value: unknown): value is Job {
  return (
    record(value) &&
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
  if (value == null) return { settings: { ...defaults }, jobs: [] };
  if (!record(value) || !isConfig(value.settings))
    throw Error("Invalid saved settings");
  const settings = value.settings;
  if (settings.enabled) validate(settings);
  const jobs: unknown[] = Array.isArray(value.jobs) ? value.jobs : [];
  return { settings, jobs: settings.enabled ? jobs.filter(isJob) : [] };
}
