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
  restore,
  isMessage,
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
    try {
      const stored = restore(this.app.loadLocalStorage(this.manifest.id));
      this.settings = stored.settings;
      if (this.settings.enabled) {
        for (const job of stored.jobs)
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
      if (code === 200 && !isMessage(res.json)) code = 502;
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
  getSettingDefinitions() {
    const p = this.ping;
    const s = { ...p.settings };
    const rows: {
      name: string;
      desc: string;
      render: (setting: Setting) => void;
    }[] = [];
    const row = (
      name: string,
      desc: string,
      render: (setting: Setting) => void,
    ) => {
      rows.push({ name, desc, render });
    };
    row(
      "Send local edits on this device",
      "Enable only with the editor’s consent. The ntfy server receives the title, recipient vault and note path. Anyone with access to the topic can read them.",
      (setting) => {
        setting.addToggle((t) =>
          t.setValue(s.enabled).onChange((v) => {
            s.enabled = v;
          }),
        );
      },
    );
    const field = (
      key: "server" | "secret" | "vault",
      name: string,
      desc: string,
    ) => {
      row(name, desc, (setting) => {
        setting.addText((t) =>
          t.setValue(s[key]).onChange((v) => {
            s[key] = v.trim();
          }),
        );
      });
    };
    field("server", "ntfy server", "Use a trusted HTTPS origin.");
    row(
      "Topic",
      "Enter a topic or generate four random words. Anyone who knows a public topic can read or send alerts. Testing cannot verify exclusive access.",
      (setting) => {
        let input: HTMLInputElement;
        setting
          .addText((t) => {
            input = t.inputEl;
            t.setValue(s.topic).onChange((v) => {
              s.topic = v.trim();
            });
          })
          .addButton((b) =>
            b.setButtonText("Generate").onClick(() => {
              s.topic = generateTopic();
              input.value = s.topic;
            }),
          );
      },
    );
    field(
      "secret",
      "Token secret ID",
      "Optional. Store a publish token in Obsidian’s secret storage and enter its ID here.",
    );
    field(
      "vault",
      "Recipient vault",
      "Exact vault name on the receiving device.",
    );
    row(
      "Watched folders",
      "One per line, including subfolders. Use Local => Recipient for different paths.",
      (setting) => {
        setting.addTextArea((t) => {
          t.inputEl.rows = 4;
          t.setValue(s.folders).onChange((v) => {
            s.folders = v;
          });
        });
      },
    );
    row("Quiet time in seconds", "3–300 seconds per note.", (setting) => {
      setting.addText((t) =>
        t.setValue(String(s.seconds)).onChange((v) => {
          s.seconds = Number(v);
        }),
      );
    });
    row("Apply settings", "", (setting) => {
      const status = () => {
        setting.setDesc(
          (p.settings.enabled ? "Sending enabled. " : "Sending off. ") +
            p.jobs.size +
            " pending. " +
            p.status +
            " Saving clears pending alerts. Test sends a vault link even when sending is off. Confirm receipt with the recipient.",
        );
      };
      status();
      setting
        .addButton((b) =>
          b.setButtonText("Test").onClick(async () => {
            try {
              p.check(s);
            } catch (e) {
              new Notice(String(e));
              return;
            }
            b.setDisabled(true);
            try {
              await p.send({ ...s });
              status();
              new Notice(p.status);
            } finally {
              b.setDisabled(false);
            }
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
              status();
            }),
        );
    });
    return rows;
  }
  // Compatibility with hosts before 1.13, which only call display().
  display() {
    this.containerEl.empty();
    for (const row of this.getSettingDefinitions()) {
      row.render(
        new Setting(this.containerEl).setName(row.name).setDesc(row.desc),
      );
    }
  }
}
