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
  const url = new URL(data.click);
  assert.equal(url.protocol, "obsidian:");
  assert.equal(url.host, "open");
  assert.equal(url.searchParams.get("vault"), cfg.vault);
  assert.equal(url.searchParams.get("file"), path.slice(0, -3));
  assert.equal(new URL(payload(cfg).click).searchParams.has("file"), false);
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
