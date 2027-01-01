import { type Config, routes } from "./core";

export const rosterName = "Vault Chime.md";
export const header =
  "# Vault Chime members\n\nEach row is a name | inbox topic | vault | shared folder. Only trusted group members should edit this note. Remove a member by deleting their entire row.\n";
export type Member = {
  name: string;
  topic: string;
  vault: string;
  folder: string;
};

export function groupFolder(s: Config) {
  const entries = routes(s);
  if (entries.length !== 1 || s.folders.includes("=>"))
    throw Error(
      "Choose one local shared folder for the group, without a mapping.",
    );
  return entries[0].from;
}
export function rosterPath(s: Config) {
  return groupFolder(s) + "/" + rosterName;
}
function parseRow(line: string): Member {
  const [name, topic, vault, folder, ...extra] = line
    .slice(2)
    .split("|")
    .map((v) => v.trim());
  if (
    !line.startsWith("- ") ||
    extra.length ||
    !name ||
    !vault ||
    !folder ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(topic ?? "") ||
    /[\\\r\n]/.test(folder) ||
    folder.split("/").some((x) => !x || x === "." || x === "..") ||
    /[\r\n]/.test(line)
  )
    throw Error(
      "Invalid member row. Use name | topic | vault | shared folder.",
    );
  return { name, topic, vault, folder };
}
export function memberRow(s: Config) {
  const row = "- " + [s.member, s.topic, s.vault, groupFolder(s)].join(" | ");
  parseRow(row);
  return row;
}
export function parseMembers(source: string) {
  const lines = source
    .replace(/\r\n/g, "\n")
    .trim()
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.shift() !== "# Vault Chime members")
    throw Error("Unrecognized group note.");
  if (lines[0] === header.split("\n")[2]) lines.shift();
  const names = new Set<string>(),
    topics = new Set<string>();
  return lines.map((line) => {
    const person = parseRow(line);
    const name = person.name.toLowerCase();
    if (names.has(name) || topics.has(person.topic))
      throw Error("Duplicate name or inbox in group note.");
    names.add(name);
    topics.add(person.topic);
    return person;
  });
}
export function join(source: string, s: Config) {
  const row = memberRow(s);
  const members = parseMembers(source);
  const existing = members.find(
    (m) => m.name.toLowerCase() === s.member.toLowerCase(),
  );
  if (existing) {
    if (existing.topic !== s.topic)
      throw Error(
        "Name already taken. Use your existing inbox on each device or choose another name.",
      );
    return source;
  }
  const next = source.trimEnd() + "\n\n" + row + "\n";
  parseMembers(next);
  return next;
}
export function peers(source: string, s: Config) {
  const members = parseMembers(source);
  if (
    !members.some(
      (m) =>
        m.name.toLowerCase() === s.member.toLowerCase() && m.topic === s.topic,
    )
  )
    throw Error(
      "Your name and inbox must match a member row. Join the group before sending.",
    );
  return members.filter((m) => m.topic !== s.topic);
}

export function removeMember(source: string, s: Config, member: Member) {
  peers(source, s);
  if (
    !parseMembers(source).some(
      (m) => m.name === member.name && m.topic === member.topic,
    )
  )
    throw Error("Membership changed. Reopen the group.");
  return source
    .split("\n")
    .filter(
      (line) =>
        !line.trim().startsWith("- ") ||
        parseRow(line.trim()).topic !== member.topic,
    )
    .join("\n");
}
