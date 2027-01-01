import type { Config } from "./core";
import type { Member } from "./group";

export type Entry = {
  time: number;
  outcome: "accepted" | "failed" | "retrying";
  recipient: string;
  path?: string;
};
export const lifetime = 86400000;
export function cleanHistory(value: unknown, now = Date.now()): Entry[] {
  if (!Array.isArray(value)) return [];
  const entries: Entry[] = [];
  for (const item of value) {
    if (
      !item ||
      !Number.isSafeInteger(item.time) ||
      item.time <= now - lifetime ||
      item.time > now ||
      !["accepted", "failed", "retrying"].includes(item.outcome) ||
      typeof item.recipient !== "string" ||
      !/^[a-f0-9]{32}$/.test(item.recipient)
    )
      continue;
    const { time, outcome, recipient, path } = item;
    const entry: Entry = { time, outcome, recipient };
    if (outcome === "failed" && typeof path === "string" && /\.md$/i.test(path))
      entry.path = path;
    entries.push(entry);
    if (entries.length === 100) break;
  }
  return entries;
}
// Bind retries to the original identity and server without copying inbox topics into history.
export async function reference(s: Config, m: Member) {
  const identity = [
    new URL(s.server).origin,
    s.group,
    s.group ? [s.member, s.topic, s.folders] : null,
    m.name,
    m.topic,
  ];
  const bytes = new TextEncoder().encode(JSON.stringify(identity));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest, 0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
