import test from "node:test";
import assert from "node:assert/strict";
import { EditorState, Transaction, Annotation } from "@codemirror/state";
import {
  defaults,
  validate,
  target,
  localEdit,
  payload,
  schedule,
  retry,
} from "../src/core";
const cfg = {
  ...defaults,
  topic: "example",
  folders: "Shared => Us\nShared/Trips => Travel",
  vault: "Me & You",
};
const state = EditorState.create({ doc: "Private content" });
for (const event of [
  "input.type",
  "input.paste",
  "input.type.compose",
  "delete.backward",
  "undo",
  "redo",
  "move.drop",
]) {
  test(event, () =>
    assert.ok(
      localEdit(
        state.update({ changes: { from: 0, insert: "x" }, userEvent: event }),
      ),
    ),
  );
}
test("sync with or without remote marker, selection and programmatic updates", () => {
  const changes = { from: 0, insert: "x" };
  for (const spec of [
    {
      changes,
      annotations: Transaction.remote.of(true),
      userEvent: "input.type",
    },
    { changes, annotations: Annotation.define<boolean>().of(true) },
    { changes },
    { userEvent: "input.type" },
    { changes, userEvent: "select" },
  ])
    assert.equal(localEdit(state.update(spec)), false);
});
test("longest matching path, exact boundaries, Markdown only", () => {
  assert.equal(target(cfg, "Shared/Trips/One.md"), "Travel/One.md");
  assert.equal(target(cfg, "Shared/Other/Two.md"), "Us/Other/Two.md");
  for (const path of [
    "Shared2/One.md",
    "Shared/a.canvas",
    "Shared/../Other.md",
    "Private.md",
  ])
    assert.equal(target(cfg, path), undefined);
});
test("reject unsafe origins, traversal, empty configuration and invalid delay", () => {
  validate(cfg);
  for (const change of [
    { server: "http://example.com" },
    { server: "https://user@example.com" },
    { server: "https://example.com/path" },
    { folders: "." },
    { folders: "A => ../B" },
    { folders: "/" },
    { topic: "a/b" },
    { seconds: 0 },
    { vault: "" },
  ])
    assert.throws(() => validate({ ...cfg, ...change }));
});
test("minimal metadata and round-trip deep link", () => {
  const path = "Us/☕ #1 & 50%.md",
    data = payload(cfg, path);
  assert.deepEqual(Object.keys(data), ["topic", "title", "message", "click"]);
  assert.equal(data.title, "☕ #1 & 50%");
  const url = new URL(data.click ?? "");
  assert.equal(url.protocol, "obsidian:");
  assert.equal(url.host, "open");
  assert.equal(url.searchParams.get("vault"), cfg.vault);
  assert.equal(url.searchParams.get("file"), path.slice(0, -3));
  assert.equal(
    new URL(payload(cfg).click ?? "").searchParams.has("file"),
    false,
  );
});
test("debounce and maximum wait", () => {
  const a = schedule(undefined, "a", 0, 20);
  assert.equal(schedule(a, "a", 8000, 20).due, 28000);
  assert.equal(schedule(a, "a", 119000, 20).due, 120000);
  assert.equal(schedule(undefined, "b", 8000, 300).due, 308000);
});
test("bounded retry for transient failures", () => {
  const a = schedule(undefined, "a", 0, 20);
  for (const code of [0, 408, 429, 503])
    assert.equal(retry(a, code, 100)?.due, 15100);
  for (const code of [400, 401, 403, 404])
    assert.equal(retry(a, code, 100), undefined);
  assert.equal(retry({ ...a, tries: 5 }, 503, 100), undefined);
});

import { generateTopic } from "../src/topic";
import { wordlist } from "@scure/bip39/wordlists/english.js";
test("four lowercase words and ntfy-compatible length", () => {
  assert.equal(new Set(wordlist).size, 2048);
  for (const word of wordlist) assert.match(word, /^[a-z]{2,15}$/);
  for (let i = 0; i < 100; i++) {
    const topic = generateTopic();
    assert.match(topic, /^[a-z]+(-[a-z]+){3}$/);
    validate({ ...cfg, topic });
  }
});

test("iPhone link encodes apostrophes and omits only the final Markdown extension", () => {
  const config = { ...cfg, vault: "Sam's Vault" };
  assert.equal(
    payload(config, "Shared/Notification Test.md").click,
    "obsidian://open?vault=Sam%27s%20Vault&file=Shared%2FNotification%20Test",
  );
  assert.equal(
    payload(config, "Shared/What's New.v2.md").click,
    "obsidian://open?vault=Sam%27s%20Vault&file=Shared%2FWhat%27s%20New.v2",
  );
});

import { restore, isMessage, defaults as initial } from "../src/core";
test("restoring settings rejects malformed opt-ins and drops invalid jobs", () => {
  assert.equal(restore(null).settings.enabled, false);
  assert.throws(() => restore({ settings: { ...initial, enabled: "yes" } }));
  const j = schedule(undefined, "Shared/Note.md", 100, 20);
  const jobs = [
    null,
    {},
    j,
    { ...j, path: 1 },
    { ...j, tries: -1 },
    { ...j, due: "now" },
  ];
  assert.deepEqual(
    restore({ settings: { ...cfg, enabled: true }, jobs }).jobs,
    [j],
  );
  assert.deepEqual(restore({ settings: initial, jobs }).jobs, []);
});
test("ntfy acknowledges a message only with the message event", () => {
  for (const x of [undefined, null, {}, 42, { event: "open" }])
    assert.equal(isMessage(x), false);
  assert.equal(isMessage({ event: "message" }), true);
});
test("local exclusions override mappings and respect exact boundaries", () => {
  const s = { ...cfg, exclude: "Shared/Trips/\nShared/Draft.md" };
  assert.equal(target(s, "Shared/Trips/Today.md"), undefined);
  assert.equal(target(s, "Shared/Draft.md"), undefined);
  assert.equal(target(s, "Shared/Trips2/Today.md"), "Us/Trips2/Today.md");
  assert.equal(target(s, "Shared/Drafts.md"), "Us/Drafts.md");
  for (const exclude of ["/", "../Other", "Shared => Us", "/Private"])
    assert.throws(() => validate({ ...s, exclude }));
});
test("generic edits and tests omit all vault, title and path information", () => {
  const s = { ...cfg, generic: true, vault: "" };
  validate(s);
  for (const file of [undefined, "Private/Secret.md"])
    assert.deepEqual(payload({ ...s, vault: "Sensitive" }, file), {
      title: "Vault Chime",
      topic: s.topic,
      message: file ? "Shared note updated" : "Test notification",
    });
});
test("existing installations keep opt-in and queue across the rename", () => {
  const old = {
    enabled: true,
    topic: "example",
    vault: "Phone",
    server: "https://ntfy.sh",
    folders: "Shared",
    seconds: 20,
    secret: "",
  };
  const job = schedule(undefined, "Shared/Test.md", 1, 20);
  assert.deepEqual(restore({ settings: old, jobs: [job] }), {
    settings: {
      ...old,
      group: false,
      member: "",
      identify: false,
      generic: false,
      exclude: "",
    },
    jobs: [job],
  });
  assert.throws(() => restore({ settings: { ...old, generic: "false" } }));
});

import { header, join, peers, parseMembers, rosterPath } from "../src/group";
const amy = {
  ...cfg,
  member: "Amy",
  group: true,
  topic: "a",
  vault: "Home",
  folders: "Shared",
};
const ben = {
  ...amy,
  member: "Ben",
  topic: "b",
  vault: "Team",
  folders: "Work/Notes",
};
const cam = { ...amy, member: "Cam", topic: "c" };
test("group join is idempotent and each editor skips their own inbox", () => {
  const note = [amy, ben, cam].reduce(join, header);
  assert.equal(join(note, ben), note);
  for (const me of [amy, ben, cam]) {
    assert.deepEqual(
      peers(note, me).map((m) => m.topic),
      ["a", "b", "c"].filter((t) => t !== me.topic),
    );
    assert.equal(target(me, rosterPath(me)), undefined);
  }
  assert.equal(restore(null).settings.group, true);
});
test("reject untrusted instructions, duplicates, unknown identities and folder traversal", () => {
  const note = join(header, amy);
  for (const bad of [
    "https://foo",
    "- B | a | V | Folder",
    "- AMY | z | V | Folder",
    "- D | c | V | ../Other",
    "- D | https://x | V | Foo",
  ])
    assert.throws(() => parseMembers(note + bad));
  assert.throws(() => peers(note, cam));
  assert.throws(() => join(note, { ...amy, topic: "other" }));
  assert.throws(() => validate({ ...amy, folders: "Shared\nOther" }));
});

import { removeMember } from "../src/group";
test("group management removes only the confirmed identity and rechecks membership", () => {
  const source = [amy, ben, cam].reduce(join, header);
  const result = removeMember(source, amy, parseMembers(source)[1]);
  assert.deepEqual(
    peers(result, amy).map((m) => m.name),
    ["Cam"],
  );
  assert.throws(() => removeMember(result, amy, parseMembers(source)[1]));
  assert.throws(() => removeMember(result, ben, parseMembers(source)[0]));
  assert.throws(() =>
    peers(removeMember(result, amy, parseMembers(result)[0]), amy),
  );
});

test("author labels require explicit opt-in and stay out of generic and test alerts", () => {
  const named = { ...amy, identify: true };
  assert.equal(
    payload(named, "Shared/Foo.md").message,
    "Amy updated this note",
  );
  for (const s of [
    amy,
    { ...named, generic: true },
    { ...named, group: false },
  ])
    assert.equal(payload(s, "Shared/Foo.md").message, "Shared note updated");
  assert.equal(payload(named).message, "Test notification");
});

import {
  accepts,
  parsePreferences,
  updatePreference,
} from "../src/preferences";
test("relative recipient filters default open and match complete folder segments", () => {
  assert.ok(accepts(undefined, "Pat", "A.md"));
  const source = updatePreference(undefined, "Me", (r) => {
    r.editors = ["Pat"];
    r.folders = ["Work/Plan"];
  });
  const [row] = parsePreferences(source);
  assert.ok(accepts(row, "pat", "Work/Plan/Sub/A.md"));
  assert.ok(!accepts(row, "pat", "Work/Plans/A.md"));
  assert.ok(!accepts(row, "Sam", "Work/Plan/A.md"));
  for (const bad of ["../Home", "/Home", "A//B", "A/..", "A\\B", ""])
    assert.throws(() =>
      updatePreference(source, "Me", (r) => (r.folders = [bad])),
    );
  for (const bad of [
    "",
    source.replace('"Pat"', "42"),
    source.replace('"editors"', '"other"'),
  ])
    assert.throws(() => parsePreferences(bad));
  assert.equal(
    target(
      { ...defaults, folders: "Shared" },
      "Shared/Vault Chime Preferences.md",
    ),
    undefined,
  );
});
import { setMute, type Preference } from "../src/preferences";
test("mute ends at UTC expiry or next local midnight and can be cleared early", () => {
  const r: Preference = { name: "Me", editors: [], folders: [] };
  const now = new Date(2026, 5, 1, 16).getTime();
  setMute(r, "A.md", "hour", now);
  assert.ok(!accepts(r, "Lee", "A.md", now + 3599999));
  assert.ok(accepts(r, "Lee", "A.md", now + 3600000));
  assert.ok(accepts(r, "Lee", "Sub/A.md", now));
  setMute(r, "A.md", "tomorrow", now);
  assert.equal(r.mutes?.[0].until, new Date(2026, 5, 2).toISOString());
  setMute(r, "A.md", "unmute", now);
  assert.ok(accepts(r, "Lee", "A.md", now));
  assert.throws(() =>
    updatePreference(
      undefined,
      "Me",
      (row) => (row.mutes = [{ path: "A.md", until: "bad" }]),
    ),
  );
});

import { cleanHistory, lifetime } from "../src/history";
test("history drops expired, malformed and excess data and whitelists saved fields", () => {
  const now = Date.now();
  const ok = { time: now, recipient: "a".repeat(32), outcome: "accepted" };
  assert.deepEqual(
    cleanHistory(
      [
        { ...ok, path: "Note.md", body: "private", token: "hidden" },
        null,
        { ...ok, time: now - lifetime },
        { ...ok, recipient: "inbox" },
      ],
      now,
    ),
    [ok],
  );
  assert.equal(cleanHistory(Array(120).fill(ok), now).length, 100);
});
