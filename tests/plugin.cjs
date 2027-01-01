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
  registerInterval(timer) {
    timer.unref();
  }
  registerEvent() {}
  addSettingTab(tab) {
    this.tab = tab;
  }
  commands = new Map();
  addCommand(command) {
    this.commands.set(command.id, command);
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
    contentEl = { createEl() {}, empty() {} };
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
        setButtonText(label) {
          this.label = label;
          return this;
        },
        setDisabled() {
          return this;
        },
        onClick(cb) {
          buttons.set(this.label, cb);
          return this;
        },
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
        { path, extension: "md" },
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

test("manual retry isolates a terminal failure from accepted and queued peers", async (t) => {
  const { p, queue, flush, other } = await disposable(t);
  for (const name of ["Auto", "Done"])
    await p.joinGroup({ ...other, member: name, topic: name });
  const status = { Auto: 503, Done: 200, lee: 403 };
  obsidian.requestUrl = async (req) => {
    const body = JSON.parse(req.body);
    calls.push(body);
    return { status: status[body.topic], json: { event: "message" } };
  };
  queue();
  await flush();
  assert.deepEqual(
    p.history.map((e) => e.outcome),
    ["accepted", "retrying", "failed"],
  );
  assert.deepEqual(
    p.history.filter((e) => e.path).map((e) => e.path),
    ["Shared/My Note.md"],
  );
  assert.doesNotMatch(
    JSON.stringify(stored.history),
    /lee|Auto|Done|mine|private|token|body|headers/,
  );
  status.lee = 200;
  await p.retryFailed();
  await p.retryFailed();
  assert.deepEqual(
    calls.map((c) => c.topic),
    ["lee", "Auto", "Done", "lee"],
  );
  assert.ok(p.history.every((e) => !e.path));
  status.Auto = 200;
  await flush();
  await p.retryFailed();
  assert.deepEqual(
    calls.map((c) => c.topic),
    ["lee", "Auto", "Done", "lee", "Auto"],
  );
  assert.equal(p.jobs.size, 0);
});
test("all group controls together across restart, unmute and successful retry", async (t) => {
  const { p, queue, flush, other } = await disposable(t);
  const me = p.settings;
  p.settings = other;
  await p.changePreference(other, (r) => (r.editors = ["Me"]));
  await p.mute("Shared/My Note.md", "hour");
  p.settings = me;
  queue();
  await flush();
  assert.equal(calls.length, 0);
  p.settings = other;
  await p.mute("Shared/My Note.md", "unmute");
  p.settings = me;
  code = 403;
  queue();
  await flush();
  assert.equal(calls[0].message, "Me updated this note");
  p.onunload();
  const next = await load();
  t.after(() => next.onunload());
  next.app.vault = p.app.vault;
  assert.deepEqual(next.settings, me);
  next.settings.generic = true;
  code = 200;
  await next.retryFailed();
  await next.retryFailed();
  assert.deepEqual(calls.slice(1), [
    { topic: "lee", title: "Vault Chime", message: "Shared note updated" },
  ]);
  assert.ok(stored.history.every((e) => !e.path));
});
for (const change of [
  "removed",
  "excluded",
  "deleted",
  "muted",
  "filtered",
  "disabled",
  "changed server",
]) {
  test("manual retry respects " + change, async (t) => {
    const { p, queue, flush, other, root } = await disposable(t);
    code = 403;
    queue();
    await flush();
    assert.ok(p.history[0].path);
    const me = p.settings;
    if (change === "removed") {
      const path = root + "/Shared/Vault Chime.md";
      fs.writeFileSync(
        path,
        fs.readFileSync(path, "utf8").replace(/^- Lee .*$/m, ""),
      );
    }
    if (change === "excluded") {
      me.exclude = "Shared/My Note.md";
    }
    if (change === "deleted") fs.unlinkSync(root + "/Shared/My Note.md");
    if (change === "disabled") me.enabled = false;
    if (change === "changed server") me.server = "https://example.org";
    p.settings = other;
    if (change === "muted") await p.mute("Shared/My Note.md", "hour");
    if (change === "filtered")
      await p.changePreference(other, (r) => (r.folders = ["Elsewhere"]));
    p.settings = me;
    code = 200;
    await p.retryFailed();
    assert.equal(calls.length, 1);
    if (change === "muted") {
      p.settings = other;
      await p.mute("Shared/My Note.md", "unmute");
      p.settings = me;
      await p.retryFailed();
      assert.equal(calls.length, 1);
    }
  });
}
test("history panel clears local data without cancelling automatic retries", async (t) => {
  const { p, queue, flush } = await disposable(t);
  code = 503;
  queue();
  await flush();
  p.commands.get("delivery-history").callback();
  assert.equal(stored.history[0].outcome, "retrying");
  buttons.get("Clear")();
  assert.deepEqual(stored.history, []);
  assert.equal(stored.jobs.length, 1);
  code = 200;
  await flush();
  assert.equal(stored.history.length, 1);
  stored.history[0].time -= 86400001;
  p.onunload();
  const next = await load();
  t.after(() => next.onunload());
  assert.deepEqual(stored.history, []);
});
test("mute commands and context menu work with sending off and sender exclusions", async (t) => {
  const { p } = await disposable(t);
  const file = p.app.vault.getAbstractFileByPath("Shared/My Note.md");
  p.settings.enabled = false;
  p.settings.exclude = "Shared";
  p.app.workspace.getActiveFile = () => file;
  const items = new Map();
  events["file-menu"](
    {
      addItem: (fn) =>
        fn({ setTitle: (name) => ({ onClick: (cb) => items.set(name, cb) }) }),
    },
    file,
  );
  assert.equal(items.size, 3);
  for (const id of ["hour", "tomorrow", "unmute"])
    assert.ok(p.commands.get("note-" + id).checkCallback(true));
  await items.get("Mute this note until tomorrow")();
  assert.equal(
    (await p.preferences(p.settings))[0].mutes[0].path,
    "My Note.md",
  );
  await items.get("Unmute this note")();
  assert.deepEqual((await p.preferences(p.settings))[0].mutes, []);
});
test("group rechecks filters between recipients of the same edit", async (t) => {
  const { p, queue, flush, other, root } = await disposable(t);
  await p.joinGroup({ ...other, member: "Third", topic: "third" });
  obsidian.requestUrl = async (req) => {
    calls.push(JSON.parse(req.body));
    fs.writeFileSync(
      root + "/Shared/Vault Chime Preferences.md",
      '# Vault Chime preferences\n\n```json\n[{"name":"Third","editors":["Lee"],"folders":[]}]\n```\n',
    );
    return { status: 200, json: { event: "message" } };
  };
  queue();
  await flush();
  assert.deepEqual(
    calls.map((c) => c.topic),
    ["lee"],
  );
});
