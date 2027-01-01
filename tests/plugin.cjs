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
  addSettingTab(tab) {
    this.tab = tab;
  }
  addCommand(command) {
    this.command = command;
  }
}
class TFile {}
const buttons = new Map();
const calls = [];
let stored,
  code = 503;
const obsidian = {
  Plugin,
  TFile,
  editorInfoField,
  Notice: class {},
  TFolder: class {},
  Modal: class {
    contentEl = { createEl() {} };
    setTitle() {}
    open() {
      return this.onOpen();
    }
    close() {}
  },
  Setting: class {
    setName(name) {
      this.name = name;
      return this;
    }
    setDesc() {
      return this;
    }
    addButton(fn) {
      fn({
        setButtonText: (label) => ({ onClick: (cb) => buttons.set(label, cb) }),
        setDisabled() {},
      });
      return this;
    }
  },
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
      getAbstractFileByPath: (path) =>
        path.endsWith("Preferences.md") ? null : new TFile(),
    },
    workspace: {
      on: (name, fn) => (events[name] = fn),
      onLayoutReady: (f) => f(),
    },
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

async function disposable(t) {
  stored = null;
  calls.length = 0;
  const root = fs.mkdtempSync(
    require("node:path").join(require("node:os").tmpdir(), "chime-"),
  );
  fs.mkdirSync(root + "/Shared");
  fs.writeFileSync(root + "/Shared/My Note.md", "private");
  const p = await load();
  t.after(() => {
    p.onunload();
    fs.rmSync(root, { recursive: true });
  });
  Object.assign(p.app.vault, {
    getAbstractFileByPath(path) {
      if (!fs.existsSync(root + "/" + path)) return null;
      return Object.assign(
        path === "Shared" ? new obsidian.TFolder() : new TFile(),
        { path },
      );
    },
    read: async (f) => fs.readFileSync(root + "/" + f.path, "utf8"),
    process: async (f, fn) =>
      fs.writeFileSync(root + "/" + f.path, fn(await p.app.vault.read(f))),
    create: async (path, text) =>
      fs.writeFileSync(root + "/" + path, text, { flag: "wx" }),
  });
  Object.assign(p.settings, {
    enabled: true,
    group: true,
    member: "Me",
    topic: "mine",
    folders: "Shared",
    vault: "Local",
    identify: true,
  });
  const other = { ...p.settings, member: "Lee", topic: "lee" };
  await p.joinGroup(p.settings);
  await p.joinGroup(other);
  const queue = () =>
    p.jobs.set("Shared/My Note.md", {
      path: "Shared/My Note.md",
      first: Date.now(),
      due: 0,
      tries: 0,
    });
  const flush = async () => {
    [...p.jobs.values()][0].due = 0;
    await p.flush();
  };
  obsidian.requestUrl = async (req) => {
    calls.push(JSON.parse(req.body));
    return { status: code, json: { event: "message" } };
  };
  return { p, queue, flush, root, other };
}
test("disposable vault joins, confirms removal and leaves with sending paused", async (t) => {
  const { p, queue } = await disposable(t);
  const open = () =>
    p.tab
      .getSettingDefinitions()
      .find((x) => x.name === "Manage group")
      .render(new obsidian.Setting());
  const panel = async () => {
    open();
    await buttons.get("Members")();
    await new Promise((resolve) => setImmediate(resolve));
  };
  await panel();
  const remove = buttons.get("Remove");
  await remove();
  assert.equal((await p.destinations(p.settings)).length, 1);
  await remove();
  assert.equal((await p.destinations(p.settings)).length, 0);
  queue();
  await panel();
  const leave = buttons.get("Leave");
  await leave();
  assert.ok(p.settings.enabled);
  await leave();
  assert.equal(stored.settings.enabled, false);
  assert.deepEqual(stored.jobs, []);
  await assert.rejects(p.destinations(p.settings));
});
test("changed filters suppress retries and malformed preferences stop delivery", async (t) => {
  const { p, queue, flush, root, other } = await disposable(t);
  code = 503;
  p.settings.generic = true;
  queue();
  await flush();
  assert.deepEqual(calls, [
    { topic: "lee", title: "Vault Chime", message: "Shared note updated" },
  ]);
  const me = p.settings;
  p.settings = other;
  await p.changePreference(other, (r) => (r.editors = ["Third"]));
  p.settings = me;
  await flush();
  assert.equal(p.jobs.size, 0);
  fs.writeFileSync(root + "/Shared/Vault Chime Preferences.md", "bad");
  queue();
  await flush();
  assert.equal(calls.length, 1);
});
test("recipient mute persists across restart and drops only muted retries", async (t) => {
  const { p, queue, flush, other } = await disposable(t);
  await p.joinGroup({ ...other, member: "Third", topic: "third" });
  code = 503;
  queue();
  await flush();
  const me = p.settings;
  p.settings = other;
  await p.mute("Shared/My Note.md", "hour");
  p.settings = me;
  p.onunload();
  const next = await load();
  t.after(() => next.onunload());
  next.app.vault = p.app.vault;
  code = 200;
  [...next.jobs.values()][0].due = 0;
  await next.flush();
  assert.deepEqual(
    calls.map((c) => c.topic),
    ["lee", "third", "third"],
  );
  assert.equal(next.jobs.size, 0);
  next.settings = other;
  await next.mute("Shared/My Note.md", "unmute");
  next.settings = me;
  assert.equal((await next.destinations(me, "Shared/My Note.md")).length, 2);
  assert.equal(next.jobs.size, 0);
});
