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
