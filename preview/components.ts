import { brainblastBundle } from "../web/generated/bundle.js";
import { DomComponent, themeColorResolver, themeTextStyle, type Document, type PropValue, type RGBA, type TextStyle } from "../web/src/index.js";

const theme = brainblastBundle().theme;

function textStyle(token: string): TextStyle {
  const style = themeTextStyle(theme, token, "web");
  return style
    ? { fontFamily: style.family, fontSize: style.size, fontWeight: style.weight, lineHeight: style.lineHeight }
    : { fontFamily: "system-ui, sans-serif", fontSize: 15, fontWeight: 400, lineHeight: 20 };
}

function css([red, green, blue, alpha]: RGBA): string {
  return `rgba(${Math.round(red * 255)}, ${Math.round(green * 255)}, ${Math.round(blue * 255)}, ${alpha})`;
}

/** A component on a Light and a Dark surface, colored and set in type by the bundle theme, with its props, a state switcher and live readouts. */
export class ComponentView {
  private components: DomComponent[] = [];
  private props: Record<string, PropValue> = {};
  private forced: string | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly controls: HTMLElement,
    private readonly readout: HTMLElement,
  ) {}

  show(doc: Document): void {
    this.clear();
    const component = doc.component!;
    this.props = {};
    for (const [name, prop] of Object.entries(component.props ?? {})) {
      if (prop.type === "text") this.props[name] = prop.default ?? (name === "title" || name === "label" ? "UNLOCK NOW" : "Text");
    }
    for (const theme of ["light", "dark"] as const) {
      const surface = document.createElement("div");
      surface.className = "component-surface";
      surface.dataset.theme = theme;
      const colors = themeColorResolver(brainblastBundle().theme, theme);
      surface.style.background = css(colors("shared.surfaces.page"));
      const label = document.createElement("span");
      label.className = "component-theme";
      label.textContent = theme === "light" ? "Light" : "Dark";
      label.style.color = css(colors("shared.text.primary"));
      const slot = document.createElement("div");
      slot.className = "component-slot";
      surface.append(label, slot);
      this.root.append(surface);
      const instance = new DomComponent(doc, {
        props: this.props,
        theme: brainblastBundle().theme,
        resolveColor: colors,
        resolveTextStyle: textStyle,
      });
      instance.on("tap", () => this.note(`tap (${theme})`));
      instance.onState(() => this.renderReadout());
      instance.mount(slot);
      this.components.push(instance);
    }
    this.renderControls(doc);
    this.renderReadout();
  }

  clear(): void {
    for (const instance of this.components) instance.destroy();
    this.components = [];
    this.forced = null;
    this.root.replaceChildren();
    this.controls.replaceChildren();
    this.readout.textContent = "";
  }

  private set(name: string, value: PropValue): void {
    this.props[name] = value;
    for (const instance of this.components) instance.setProps({ [name]: value });
  }

  private renderControls(doc: Document): void {
    const component = doc.component!;
    for (const [name, prop] of Object.entries(component.props ?? {})) {
      const label = document.createElement("label");
      label.textContent = name;
      label.title = prop.doc ?? "";
      let input: HTMLInputElement | HTMLSelectElement;
      if (prop.type === "enum") {
        input = document.createElement("select");
        for (const value of prop.values ?? []) input.append(new Option(value, value));
        input.value = String(prop.default ?? prop.values?.[0] ?? "");
        input.addEventListener("change", () => this.set(name, input.value));
      } else if (prop.type === "bool") {
        input = document.createElement("input");
        input.type = "checkbox";
        input.checked = Boolean(prop.default ?? false);
        input.addEventListener("change", () => this.set(name, (input as HTMLInputElement).checked));
      } else {
        input = document.createElement("input");
        input.type = prop.type === "number" ? "number" : "text";
        input.value = String(this.props[name] ?? prop.default ?? "");
        input.addEventListener("input", () => this.set(name, prop.type === "number" ? Number(input.value) : input.value));
      }
      input.dataset.prop = name;
      label.append(input);
      this.controls.append(label);
    }
    const states = document.createElement("div");
    states.className = "state-chips";
    const chip = (text: string, state: string | null) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.dataset.state = state ?? "live";
      button.classList.toggle("on", this.forced === state);
      button.addEventListener("click", () => {
        this.forced = state;
        for (const instance of this.components) instance.showState(state);
        states.querySelectorAll("button").forEach((other) => other.classList.toggle("on", other === button));
        this.renderReadout();
      });
      states.append(button);
    };
    chip("Live", null);
    for (const state of Object.keys(component.states)) chip(state, state);
    this.controls.append(states);
  }

  private renderReadout(): void {
    const state = this.components[0]?.state ?? "";
    this.readout.dataset.state = state;
    const last = this.readout.dataset.event ? ` · last event: ${this.readout.dataset.event}` : "";
    this.readout.textContent = `state: ${state}${this.forced ? " (forced)" : ""}${last}`;
  }

  private note(event: string): void {
    this.readout.dataset.event = event;
    this.renderReadout();
  }
}
