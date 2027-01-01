import { HistoryPanel } from "./history-panel";
import { cleanHistory, reference, type Entry, lifetime } from "./history";
import { Filters } from "./filters";
import {
  accepts,
  setMute,
  type Duration,
  findPreference,
  parsePreferences,
  preferenceName,
  updatePreference,
  type Preference,
} from "./preferences";
import { Members } from "./members";
import {
  groupFolder,
  rosterPath,
  join,
  header,
  peers,
  memberRow,
} from "./group";
import { generateTopic } from "./topic";
import {
  Plugin,
  PluginSettingTab,
  type ToggleComponent,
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
  exclusions,
  target,
  payload,
  schedule,
  retry,
} from "./core";

export default class Ping extends Plugin {
  settings = { ...defaults };
  history: Entry[] = [];
  jobs = new Map<string, Job>();
  timer?: number;
  busy = false;
  stopped = false;
  status = "No requests this session.";
  async onload() {
    try {
      const data = this.app.loadLocalStorage(this.manifest.id);
      const stored = restore(data);
      this.history = cleanHistory(data?.history);
      this.settings = stored.settings;
      if (this.settings.enabled) {
        for (const job of stored.jobs)
          if (
            job.first > Date.now() - 86400000 &&
            target(this.settings, job.path)
          )
            this.jobs.set(job.path, job);
      }
      if (data?.history !== undefined) this.persist();
    } catch {
      this.settings.enabled = false;
      this.jobs.clear();
      new Notice("Vault Chime paused. Check settings.");
    }
    this.registerInterval(window.setInterval(() => this.pruneHistory(), 60000));
    this.addCommand({
      id: "delivery-history",
      name: "Show delivery history",
      callback: () => new HistoryPanel(this).open(),
    });
    const actions = [
      ["hour", "Mute this note for one hour"],
      ["tomorrow", "Mute this note until tomorrow"],
      ["unmute", "Unmute this note"],
    ] as const;
    for (const [duration, name] of actions) {
      this.addCommand({
        id: "note-" + duration,
        name,
        checkCallback: (checking) => {
          const file = this.app.workspace.getActiveFile();
          if (!this.canMute(file)) return false;
          if (!checking) void this.mute(file.path, duration);
          return true;
        },
      });
    }
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!this.canMute(file)) return;
        for (const [duration, name] of actions)
          menu.addItem((item) =>
            item.setTitle(name).onClick(() => this.mute(file.path, duration)),
          );
      }),
    );
    this.addCommand({
      id: "show-delivery-status",
      name: "Show delivery status",
      callback: () => {
        new Notice(this.deliveryStatus(), 8000);
      },
    });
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
        this.forget(file.path);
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
      if (!this.jobs.size && !this.history.some((e) => e.path)) return;
      for (const entry of this.history)
        if (entry.path === path || entry.path?.startsWith(path + "/"))
          delete entry.path;
      for (const key of this.jobs.keys())
        if (key === path || key.startsWith(path + "/")) this.jobs.delete(key);
      this.persist();
      this.arm();
    };
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        cancel(file.path);
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (_, old) => {
        cancel(old);
      }),
    );
    this.app.workspace.onLayoutReady(() => {
      if (!this.stopped) this.arm();
    });
  }
  canMute(file: unknown): file is TFile {
    const s = this.settings;
    if (!s.group || !(file instanceof TFile)) return false;
    try {
      return !!target({ ...s, exclude: "" }, file.path);
    } catch {
      return false;
    }
  }
  async mute(path: string, duration: Duration) {
    const s = this.settings;
    try {
      const relative = path.slice(groupFolder(s).length + 1);
      await this.changePreference(s, (row) => setMute(row, relative, duration));
      new Notice(
        duration === "unmute" ? "Note unmuted." : "Note muted for your inbox.",
      );
    } catch (e) {
      new Notice(String(e));
    }
  }
  onunload() {
    this.stopped = true;
    window.clearTimeout(this.timer);
  }
  pruneHistory() {
    if (this.history.some((e) => e.time <= Date.now() - lifetime))
      this.persist();
  }
  forget(path: string, recipient?: string) {
    for (const entry of this.history)
      if (entry.path === path && (!recipient || entry.recipient === recipient))
        delete entry.path;
  }
  recordAttempt(
    path: string,
    recipient: string,
    code: number,
    automatic: boolean,
  ) {
    this.forget(path, recipient);
    const outcome =
      code === 200 ? "accepted" : automatic ? "retrying" : "failed";
    this.history.unshift({
      time: Date.now(),
      outcome,
      recipient,
      ...(outcome === "failed" ? { path } : {}),
    });
    this.persist();
  }
  async retryFailed() {
    const s = this.settings;
    if (this.busy) throw Error("Delivery in progress. Try again shortly.");
    if (this.stopped || !s.enabled) return;
    this.check(s);
    this.busy = true;
    try {
      for (const entry of [...this.history]) {
        const path = entry.path;
        if (!path) continue;
        const queued = this.jobs.get(path);
        if (queued && !queued.remaining) continue;
        const current = () =>
          !this.stopped &&
          this.settings === s &&
          s.enabled &&
          this.jobs.get(path) === queued &&
          this.history.includes(entry) &&
          entry.path === path &&
          entry.time > Date.now() - lifetime;
        if (!current()) continue;
        const file = target(s, path);
        if (
          !file ||
          !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)
        ) {
          delete entry.path;
          continue;
        }
        const candidates = await this.destinations(s, path);
        let match;
        for (const m of candidates)
          if ((await reference(s, m)) === entry.recipient) {
            match = m;
            break;
          }
        if (!match) {
          delete entry.path;
          continue;
        }
        const m = match;
        if (queued?.remaining?.includes(m.topic)) continue;
        if (!current()) continue;
        const fresh = (await this.destinations(s, path)).find(
          (x) => x.topic === m.topic && x.name === m.name,
        );
        if (!current()) continue;
        if (
          !fresh ||
          !(this.app.vault.getAbstractFileByPath(path) instanceof TFile) ||
          !target(s, path)
        ) {
          delete entry.path;
          continue;
        }
        const mapped = s.group
          ? fresh.folder + file.slice(groupFolder(s).length)
          : file;
        const code = await this.send(
          { ...s, topic: fresh.topic, vault: fresh.vault },
          mapped,
        );
        if (current()) this.recordAttempt(path, entry.recipient, code, false);
      }
    } finally {
      this.busy = false;
      if (!this.stopped) {
        this.persist();
        this.arm();
      }
    }
  }
  persist() {
    try {
      this.history = this.history
        .filter((e) => e.time > Date.now() - lifetime)
        .slice(0, 100);
      this.app.saveLocalStorage(this.manifest.id, {
        settings: this.settings,
        history: this.history,
        jobs: Array.from(this.jobs.values()),
      });
    } catch {
      this.settings.enabled = false;
      this.jobs.clear();
      new Notice(
        "Vault Chime could not save local settings. Sending paused for this session.",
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
      const s = this.settings;
      const current = () =>
        !this.stopped &&
        this.jobs.get(job.path) === job &&
        this.settings === s &&
        s.enabled;
      try {
        const recipients = await this.destinations(s, job.path);
        if (!current()) return;
        const pending = recipients.filter(
          (m) => !job.remaining || job.remaining.includes(m.topic),
        );
        job.remaining = pending.map((m) => m.topic);
        let failed = 0;
        for (const m of pending) {
          const recipient = await reference(s, m);
          if (!current()) return;
          if (
            s.group &&
            !(await this.destinations(s, job.path)).some(
              (x) =>
                x.topic === m.topic &&
                x.name === m.name &&
                x.vault === m.vault &&
                x.folder === m.folder,
            )
          ) {
            job.remaining = job.remaining.filter((topic) => topic !== m.topic);
            continue;
          }
          if (!current()) return;
          const path = s.group
            ? m.folder + file.slice(groupFolder(s).length)
            : file;
          const code = await this.send(
            { ...s, topic: m.topic, vault: m.vault },
            path,
          );
          if (!current()) return;
          if (code !== 200) failed++;
          const automatic = code !== 200 && !!retry(job, code, Date.now());
          if (!automatic)
            job.remaining = job.remaining.filter((topic) => topic !== m.topic);
          this.recordAttempt(job.path, recipient, code, automatic);
        }
        if (!pending.length) this.status = "No other active members to notify.";
        if (failed && s.group)
          this.status =
            failed +
            " group deliveries failed. " +
            job.remaining.length +
            " scheduled for retry.";
        if (failed && (!job.tries || !job.remaining.length))
          new Notice(this.status);
        this.jobs.delete(job.path);
        const next = job.remaining.length
          ? retry(job, 0, Date.now())
          : undefined;
        if (next) this.jobs.set(job.path, next);
      } catch {
        if (!current()) return;
        this.jobs.delete(job.path);
        this.status =
          "Delivery skipped. Check the group and preferences notes, name and inbox.";
        new Notice(this.status);
      }
    } finally {
      this.busy = false;
      if (!this.stopped) {
        this.persist();
        this.arm();
      }
    }
  }
  async preferences(s: Config) {
    const file = this.app.vault.getAbstractFileByPath(
      groupFolder(s) + "/" + preferenceName,
    );
    if (!file) return [];
    if (!(file instanceof TFile)) throw Error("Expected a preferences note.");
    return parsePreferences(await this.app.vault.read(file));
  }
  async changePreference(s: Config, change: (row: Preference) => void) {
    if (!s.group) throw Error("Join a group first.");
    await this.destinations(s);
    if (this.settings !== s || this.stopped)
      throw Error("Reopen group settings.");
    const path = groupFolder(s) + "/" + preferenceName;
    const file = this.app.vault.getAbstractFileByPath(path);
    const edit = (source?: string) =>
      updatePreference(source, s.member, change);
    if (file instanceof TFile) await this.app.vault.process(file, edit);
    else await this.app.vault.create(path, edit());
  }
  async destinations(s: Config, path?: string) {
    if (!s.group)
      return [{ name: "", topic: s.topic, vault: s.vault, folder: "" }];
    const file = this.app.vault.getAbstractFileByPath(rosterPath(s));
    if (!(file instanceof TFile))
      throw Error("Group note missing. Wait for sync or join the group.");
    const others = peers(await this.app.vault.read(file), s);
    if (!path) return others;
    const rows = await this.preferences(s);
    const relative = path.slice(groupFolder(s).length + 1);
    return others.filter((m) =>
      accepts(findPreference(rows, m.name), s.member, relative),
    );
  }
  async joinGroup(s: Config) {
    if (!s.group) throw Error("Enable group mode first.");
    this.check(s);
    memberRow(s);
    const path = rosterPath(s);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile)
      await this.app.vault.process(file, (source) => join(source, s));
    else await this.app.vault.create(path, join(header, s));
  }
  async testDelivery(s: Config) {
    const recipients = await this.destinations(s);
    if (!recipients.length)
      throw Error("No other members yet. Ask a teammate to join first.");
    let accepted = 0;
    for (const m of recipients) {
      if (this.stopped) break;
      if (
        s.group &&
        !(await this.destinations(s)).some((x) => x.topic === m.topic)
      )
        continue;
      if ((await this.send({ ...s, topic: m.topic, vault: m.vault })) === 200)
        accepted++;
    }
    if (s.group)
      this.status =
        "Test accepted for " +
        accepted +
        " of " +
        recipients.length +
        " teammates.";
  }
  deliveryStatus() {
    const pending = Array.from(this.jobs.values());
    const retries = pending.filter((j) => j.tries > 0).length;
    return [
      this.settings.enabled ? "Sending enabled." : "Sending off.",
      pending.length + " pending, " + retries + " retrying.",
      this.status,
    ].join(" ");
  }
  check(s: Config) {
    validate(s);
    for (const r of routes(s))
      if (!(this.app.vault.getAbstractFileByPath(r.from) instanceof TFolder))
        throw Error("Folder not found in this vault — " + r.from);
    for (const path of exclusions(s)) {
      const entry = this.app.vault.getAbstractFileByPath(path);
      if (
        !(entry instanceof TFolder) &&
        !(entry instanceof TFile && entry.extension.toLowerCase() === "md")
      )
        throw Error("Excluded path not found. Include .md for notes — " + path);
    }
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
    if (s.group && !s.vault) s.vault = p.app.vault.getName();
    let vaultInput: HTMLInputElement | undefined,
      topicInput: HTMLInputElement | undefined,
      enabledToggle: ToggleComponent | undefined;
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
      "Enable only with the editor’s consent. By default, ntfy receives the title, recipient vault and note path. Anyone with access to the topic can read them.",
      (setting) => {
        setting.addToggle((t) => {
          enabledToggle = t;
          t.setValue(s.enabled).onChange((v) => {
            s.enabled = v;
          });
        });
      },
    );
    const field = (
      key: "server" | "secret" | "vault" | "member",
      name: string,
      desc: string,
    ) => {
      row(name, desc, (setting) => {
        setting.addText((t) => {
          if (key === "vault") vaultInput = t.inputEl;
          t.setValue(s[key]).onChange((v) => {
            s[key] = v.trim();
          });
        });
      });
    };
    row(
      "Group mode",
      "Everyone subscribes to their own inbox in ntfy. Turn off for one-way delivery to a single topic.",
      (setting) => {
        setting.addToggle((t) =>
          t.setValue(s.group).onChange((value) => {
            if (s.group !== value) {
              s.group = value;
              s.topic = "";
              s.vault = value ? p.app.vault.getName() : "";
              if (vaultInput) vaultInput.value = s.vault;
              if (topicInput) topicInput.value = "";
              s.enabled = false;
              enabledToggle?.setValue(false);
            }
          }),
        );
      },
    );
    field(
      "member",
      "Your name",
      "Group only. Use the same unique name and inbox on all your devices.",
    );
    field("server", "ntfy server", "Use a trusted HTTPS origin.");
    row(
      "Topic",
      "Group mode uses your personal inbox. Generate once and subscribe to it in ntfy. One-way mode uses the destination topic. Anyone who knows a public topic can read and post.",
      (setting) => {
        let input: HTMLInputElement;
        setting
          .addText((t) => {
            input = t.inputEl;
            topicInput = input;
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
      "Vault name",
      "Your phone’s vault in group mode. In one-way mode enter the destination vault.",
    );
    row(
      "Watched folders",
      "Group mode uses one shared folder. One-way mode accepts one per line and Local => Recipient mappings.",
      (setting) => {
        setting.addTextArea((t) => {
          t.inputEl.rows = 4;
          t.setValue(s.folders).onChange((v) => {
            s.folders = v;
          });
        });
      },
    );
    row(
      "Excluded notes and folders",
      "Optional. One local path per line, such as Projects/Private or Projects/Draft.md. Exclusions take precedence.",
      (setting) => {
        setting.addTextArea((t) => {
          t.inputEl.rows = 3;
          t.setValue(s.exclude).onChange((v) => {
            s.exclude = v;
          });
        });
      },
    );
    row(
      "Include my name",
      "Group edits only. Send your group name to ntfy with note alerts. Generic alerts always hide it.",
      (setting) => {
        setting.addToggle((t) =>
          t.setValue(s.identify).onChange((v) => {
            s.identify = v;
          }),
        );
      },
    );
    row(
      "Generic alerts",
      "Hide the title, vault and path from ntfy. Alerts and tests will have no link to open.",
      (setting) => {
        setting.addToggle((t) =>
          t.setValue(s.generic).onChange((v) => {
            s.generic = v;
          }),
        );
      },
    );
    row("Quiet time in seconds", "3–300 seconds per note.", (setting) => {
      setting.addText((t) =>
        t.setValue(String(s.seconds)).onChange((v) => {
          s.seconds = Number(v);
        }),
      );
    });
    row(
      "Group membership",
      "Join writes your name, topic, vault and folder to Vault Chime.md in the shared folder. Everyone who can edit that note controls membership. Join only trusted groups.",
      (setting) => {
        setting.addButton((b) =>
          b.setButtonText("Join group").onClick(async () => {
            b.setDisabled(true);
            try {
              const snapshot = { ...s };
              await p.joinGroup(snapshot);
              s.enabled = false;
              enabledToggle?.setValue(false);
              p.settings = { ...snapshot, enabled: false };
              p.jobs.clear();
              p.persist();
              p.arm();
              new Notice(
                "Membership saved. Turn on sending and press Save when ready.",
              );
            } catch (e) {
              new Notice(String(e));
            } finally {
              b.setDisabled(false);
            }
          }),
        );
      },
    );
    row(
      "Manage group",
      "View the saved group, remove a member or leave.",
      (setting) => {
        setting.addButton((b) =>
          b.setButtonText("Members").onClick(() => {
            new Members(p, () => {
              s.enabled = false;
              enabledToggle?.setValue(false);
            }).open();
          }),
        );
      },
    );
    row(
      "My group alerts",
      "Choose which editors and subfolders can trigger alerts for you in the saved group.",
      (setting) => {
        setting.addButton((b) =>
          b.setButtonText("Edit filters").onClick(() => new Filters(p).open()),
        );
      },
    );
    row(
      "Delivery history",
      "Review local edit attempts or retry failed deliveries.",
      (setting) => {
        setting.addButton((b) =>
          b.setButtonText("History").onClick(() => new HistoryPanel(p).open()),
        );
      },
    );
    row("Apply settings", "", (setting) => {
      const status = () => {
        setting.setDesc(
          p.deliveryStatus() +
            " Saving clears pending alerts. Test alerts all other members even when sending is off.",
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
              await p.testDelivery({ ...s });
              status();
              new Notice(p.status);
            } catch (e) {
              new Notice(String(e));
            } finally {
              b.setDisabled(false);
            }
          }),
        )
        .addButton((b) =>
          b
            .setButtonText("Save")
            .setCta()
            .onClick(async () => {
              const snapshot = { ...s };
              try {
                if (snapshot.enabled) {
                  p.check(snapshot);
                  await p.destinations(snapshot);
                }
              } catch (e) {
                new Notice(String(e));
                return;
              }
              p.settings = snapshot;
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
