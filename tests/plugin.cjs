const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { EditorState, StateField, Transaction } = require("@codemirror/state");
const { EditorView } = require("@codemirror/view");
const editorInfoField = StateField.define({
  create: () => ({ file: { path: "Shared/My Note.md" } }),
  update: (v) => v,
});
const state = EditorState.create({
  doc: "sensitive text",
  extensions: [editorInfoField],
});
class Plugin {
  manifest = { id: "shared-note-ping" };
  registerEditorExtension(extension) {
    this.listener = EditorState.create({ extensions: [extension] }).facet(
      EditorView.updateListener,
    )[0];
  }
  registerEvent() {}
  addSettingTab() {}
  addCommand(command) {
    this.command = command;
  }
}
class TFile {}
const calls = [];
let stored,
  code = 503;
const obsidian = {
  Plugin,
  TFile,
  editorInfoField,
  Notice: class {},
  Modal: class {},
  PluginSettingTab: class {},
  requestUrl: async (request) => {
    calls.push(request);
    return { status: code, json: { event: "message" } };
  },
};
const pluginModule = { exports: {} };
new Function("module", "require", fs.readFileSync("main.js", "utf8"))(
  pluginModule,
  (id) => (id === "obsidian" ? obsidian : require(id)),
);
const Ping = pluginModule.exports.default;
global.window = global;
const events = {};
async function load() {
  const p = new Ping();
  p.app = {
    vault: {
      on: (name, fn) => (events[name] = fn),
      getAbstractFileByPath: () => new TFile(),
    },
    workspace: { onLayoutReady: (f) => f() },
    loadLocalStorage: () => stored,
    saveLocalStorage: (_, data) => (stored = structuredClone(data)),
  };
  await p.onload();
  return p;
}
test("built plugin, sender opt-in, restart, retry, HTTP payload, rename and cancellation", async () => {
  let p = await load();
  const edit = (userEvent, remote = false) =>
    p.listener({
      docChanged: true,
      state,
      transactions: [
        state.update({
          changes: { from: 0, insert: "secret" },
          userEvent,
          annotations: Transaction.remote.of(remote),
        }),
      ],
    });
  edit("input.type");
  assert.equal(p.jobs.size, 0);
  Object.assign(p.settings, {
    group: false,
    enabled: true,
    topic: "fixture",
    folders: "Shared => Us",
    vault: "Phone",
  });
  edit("input.type", true);
  edit(undefined);
  assert.equal(p.jobs.size, 0);
  edit("input.type");
  edit("input.paste");
  assert.equal(p.jobs.size, 1);
  p.onunload();
  p = await load();
  const flush = async () => {
    [...p.jobs.values()][0].due = 0;
    await p.flush();
  };
  await flush();
  assert.equal([...p.jobs.values()][0].tries, 1);
  assert.match(p.deliveryStatus(), /1 pending, 1 retrying/);
  assert.equal(p.command.id, "show-delivery-status");
  assert.equal(calls[0].url, "https://ntfy.sh/");
  assert.deepEqual(JSON.parse(calls[0].body), {
    topic: "fixture",
    title: "My Note",
    message: "Shared note updated",
    click: "obsidian://open?vault=Phone&file=Us%2FMy%20Note",
  });
  code = 200;
  await flush();
  assert.equal(p.jobs.size, 0);
  edit("input.type");
  events.rename({}, "Shared");
  assert.equal(p.jobs.size, 0);
  edit("input.type");
  events.delete({ path: "Shared/My Note.md" });
  assert.equal(p.jobs.size, 0);
  assert.equal(calls.length, 2);
  p.onunload();
});

test("real queue routes locally mapped paths to peers, skips self and respects removal on retry", async () => {
  stored = null;
  calls.length = 0;
  const p = await load();
  Object.assign(p.settings, {
    enabled: true,
    group: true,
    member: "Me",
    topic: "mine",
    vault: "Local",
    folders: "Shared",
    seconds: 5,
  });
  const base =
    "# Vault Chime members\n- Me | mine | Local | Shared\n- Other | theirs | Team Space | Team/Docs\n";
  let note = base + "- Third | third | Office | Stuff\n";
  p.app.vault.read = async () => note;
  obsidian.requestUrl = async (req) => {
    const body = JSON.parse(req.body);
    calls.push(body);
    return {
      status: body.topic === "third" ? 503 : 200,
      json: { event: "message" },
    };
  };
  const edit = () =>
    p.listener({
      docChanged: true,
      state,
      transactions: [
        state.update({
          changes: { from: 0, insert: "private" },
          userEvent: "input.type",
        }),
      ],
    });
  const flush = async () => {
    [...p.jobs.values()][0].due = 0;
    await p.flush();
  };
  edit();
  edit();
  await flush();
  assert.deepEqual(
    calls.map((x) => x.topic),
    ["theirs", "third"],
  );
  assert.equal(
    calls[0].click,
    "obsidian://open?vault=Team%20Space&file=Team%2FDocs%2FMy%20Note",
  );
  assert.deepEqual([...p.jobs.values()][0].remaining, ["third"]);
  note = base + "- New | new | Other | Folder\n";
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(p.jobs.size, 0);
  edit();
  await flush();
  assert.deepEqual(
    calls.slice(2).map((x) => x.topic),
    ["theirs", "new"],
  );
  note = "# Vault Chime members\n- Other | theirs | Team Space | Team/Docs\n";
  edit();
  await flush();
  assert.equal(calls.length, 4);
  p.onunload();
});
