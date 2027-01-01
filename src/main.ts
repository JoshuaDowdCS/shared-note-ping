import { generateTopic } from "./topic";
import {
  Plugin,
  PluginSettingTab,
  Setting,
  Notice,
  editorInfoField,
  requestUrl,
  TFile,
  TFolder,
} from "obsidian";
import { EditorView } from "@codemirror/view";
import {
  defaults,
  Config,
  Job,
  localEdit,
  validate,
  routes,
  target,
  payload,
  schedule,
  retry,
} from "./core";

export default class Ping extends Plugin {
  settings = { ...defaults };
  jobs = new Map<string, Job>();
  timer?: number;
  busy = false;
  stopped = false;
  status = "No requests this session.";
  async onload() {
    const stored = this.app.loadLocalStorage(this.manifest.id);
    try {
      this.settings = { ...defaults, ...stored?.settings };
      if (this.settings.enabled) {
        validate(this.settings);
        for (const job of stored?.jobs ?? [])
          if (
            job.first > Date.now() - 86400000 &&
            target(this.settings, job.path)
          )
            this.jobs.set(job.path, job);
      }
    } catch {
      this.settings.enabled = false;
      this.jobs.clear();
      new Notice("Shared Note Ping paused. Check settings.");
    }
    this.addSettingTab(new Options(this));
    this.registerEditorExtension(
      EditorView.updateListener.of((update) => {
        if (
          !this.settings.enabled ||
          !update.docChanged ||
          !update.transactions.some(localEdit)
        )
          return;
        const file = update.state.field(editorInfoField, false)?.file;
        if (!file || !target(this.settings, file.path)) return;
        this.jobs.set(
          file.path,
          schedule(
            this.jobs.get(file.path),
            file.path,
            Date.now(),
            this.settings.seconds,
          ),
        );
        this.persist();
        this.arm();
      }),
    );
    const cancel = (path: string) => {
      for (const key of this.jobs.keys())
        if (key === path || key.startsWith(path + "/")) this.jobs.delete(key);
      this.persist();
      this.arm();
    };
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (this.jobs.size) cancel(file.path);
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (_, old) => {
        if (this.jobs.size) cancel(old);
      }),
    );
    this.app.workspace.onLayoutReady(() => {
      if (!this.stopped) this.arm();
    });
  }
  onunload() {
    this.stopped = true;
    window.clearTimeout(this.timer);
  }
  persist() {
    try {
      this.app.saveLocalStorage(this.manifest.id, {
        settings: this.settings,
        jobs: Array.from(this.jobs.values()),
      });
    } catch {
      this.settings.enabled = false;
      this.jobs.clear();
      new Notice(
        "Shared Note Ping could not save local settings. Sending paused for this session.",
      );
    }
  }
  arm() {
    window.clearTimeout(this.timer);
    if (this.busy || this.stopped || !this.settings.enabled || !this.jobs.size)
      return;
    const due = Math.min(...Array.from(this.jobs.values(), (j) => j.due));
    this.timer = window.setTimeout(
      () => void this.flush(),
      Math.max(0, due - Date.now()),
    );
  }
  async flush() {
    if (this.busy || this.stopped || !this.settings.enabled) return;
    const job = Array.from(this.jobs.values()).find((j) => j.due <= Date.now());
    if (!job) return this.arm();
    this.busy = true;
    try {
      const file = target(this.settings, job.path);
      if (
        !file ||
        !(this.app.vault.getAbstractFileByPath(job.path) instanceof TFile) ||
        Date.now() - job.first > 86400000
      ) {
        this.jobs.delete(job.path);
        return;
      }
      const code = await this.send(this.settings, file);
      if (this.stopped || this.jobs.get(job.path) !== job) return;
      this.jobs.delete(job.path);
      if (code !== 200) {
        const next = retry(job, code, Date.now());
        if (next) this.jobs.set(job.path, next);
        if (!next || !job.tries)
          new Notice(
            this.status +
              (next ? " Will retry." : " Check Shared Note Ping settings."),
          );
      }
    } finally {
      this.busy = false;
      if (!this.stopped) {
        this.persist();
        this.arm();
      }
    }
  }
  check(s: Config) {
    validate(s);
    for (const r of routes(s))
      if (!(this.app.vault.getAbstractFileByPath(r.from) instanceof TFolder))
        throw Error("Folder not found in this vault — " + r.from);
    if (s.secret && !this.app.secretStorage.getSecret(s.secret))
      throw Error("Token secret not found.");
  }
  async send(s: Config, file?: string) {
    let code = 0;
    try {
      const token = s.secret
        ? this.app.secretStorage.getSecret(s.secret)
        : null;
      if (s.secret && !token) {
        this.status = "Token secret missing.";
        return 401;
      }
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = "Bearer " + token;
      const res = await requestUrl({
        url: new URL(s.server).origin + "/",
        method: "POST",
        contentType: "application/json",
        headers,
        body: JSON.stringify(payload(s, file)),
        throw: false,
      });
      code = res.status;
      if (code === 200 && res.json?.event !== "message") code = 502;
    } catch {
      code = 0;
    }
    this.status =
      code === 200
        ? "ntfy accepted the notification."
        : code
          ? "ntfy returned HTTP " + code + "."
          : "Could not reach ntfy or read its response.";
    return code;
  }
}
class Options extends PluginSettingTab {
  constructor(private ping: Ping) {
    super(ping.app, ping);
  }
  display() {
    const p = this.ping;
    const s = { ...p.settings };
    const el = this.containerEl;
    el.empty();
    el.createEl("p", {
      text: "Enable only on the editor’s device with their consent. ntfy receives the title, recipient vault and note path. Anyone with access to the topic can read them.",
    });
    new Setting(el).setName("Send local edits on this device").addToggle((t) =>
      t.setValue(s.enabled).onChange((v) => {
        s.enabled = v;
      }),
    );
    let topicInput: HTMLInputElement;
    const field = (
      key: "server" | "topic" | "secret" | "vault",
      name: string,
      desc: string,
    ) =>
      new Setting(el)
        .setName(name)
        .setDesc(desc)
        .addText((t) => {
          if (key === "topic") topicInput = t.inputEl;
          t.setValue(s[key]).onChange((v) => {
            s[key] = v.trim();
          });
        });
    field("server", "ntfy server", "Use a trusted HTTPS origin.");
    field("topic", "Topic", "Use a reserved topic or generate a random name.");
    new Setting(el)
      .setName("Generate topic")
      .setDesc(
        "Generate four lowercase words. Share privately and keep the hyphens. Anyone with the topic can read or send alerts.",
      )
      .addButton((b) =>
        b.setButtonText("Generate").onClick(() => {
          s.topic = generateTopic();
          topicInput.value = s.topic;
        }),
      );
    field(
      "secret",
      "Token secret ID",
      "Optional. Store a publish token in Obsidian’s Secret storage and enter its ID here.",
    );
    field("vault", "Recipient vault", "Exact vault name on the iPhone.");
    new Setting(el)
      .setName("Watched folders")
      .setDesc(
        "One per line, including subfolders. Use Local => Recipient for different paths.",
      )
      .addTextArea((t) => {
        t.inputEl.rows = 4;
        t.setValue(s.folders).onChange((v) => {
          s.folders = v;
        });
      });
    new Setting(el)
      .setName("Quiet time in seconds")
      .setDesc("3–300 seconds per note.")
      .addText((t) =>
        t.setValue(String(s.seconds)).onChange((v) => {
          s.seconds = Number(v);
        }),
      );
    const status = el.createEl("p", {
      text:
        (p.settings.enabled ? "Sending enabled. " : "Sending off. ") +
        p.jobs.size +
        " pending. " +
        p.status,
    });
    new Setting(el)
      .setName("Apply settings")
      .setDesc(
        "Saving clears pending alerts. Test sends one generic push using the fields above, even when sending is off.",
      )
      .addButton((b) =>
        b.setButtonText("Test").onClick(async () => {
          try {
            p.check(s);
          } catch (e) {
            new Notice(String(e));
            return;
          }
          b.setDisabled(true);
          await p.send({ ...s });
          b.setDisabled(false);
          status.setText(p.status);
          new Notice(p.status);
        }),
      )
      .addButton((b) =>
        b
          .setButtonText("Save")
          .setCta()
          .onClick(() => {
            try {
              if (s.enabled) p.check(s);
            } catch (e) {
              new Notice(String(e));
              return;
            }
            p.settings = { ...s };
            p.jobs.clear();
            p.persist();
            p.arm();
            this.display();
          }),
      );
  }
}
