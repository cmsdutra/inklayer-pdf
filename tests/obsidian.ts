export class TFolder {}
export class FileView {}
export class Notice {}
export class Plugin {
  constructor(public app: unknown) {}
  addCommand() {}
  addRibbonIcon() {}
  registerView() {}
  registerExtensions() {}
  registerEvent() {}
  registerDomEvent() {}
  addSettingTab() {}
  async loadData(): Promise<unknown> {
    return null;
  }
  async saveData(data: unknown) {
    void data;
  }
}

export class PluginSettingTab {
  containerEl = document.createElement("div");
  constructor(
    public app: unknown,
    public plugin: unknown,
  ) {}
}

export class Setting {
  constructor(public containerEl: HTMLElement) {}
}

export class Menu {}

export function setIcon(el: HTMLElement, name: string) {
  el.dataset.icon = name;
}

export const apiVersion = "teste";
export const Platform = { isAndroidApp: false, isMobile: false };

export class MarkdownView extends FileView {}

export class Modal {
  contentEl = document.createElement("div");
  titleEl = document.createElement("div");
  constructor(public app: unknown) {}
  open() {}
  close() {}
}

export function normalizePath(path: string) {
  return path.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
}
