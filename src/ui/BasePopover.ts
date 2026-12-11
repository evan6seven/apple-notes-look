import { ICONS, setSvgIcon } from "../utils/icons";

function resolveBaseContainer(headerEl: HTMLElement): HTMLElement | null {
  const cmLang = headerEl.closest<HTMLElement>(".cm-lang-base");
  if (cmLang) return cmLang;

  const embed = headerEl.closest<HTMLElement>(
    ".bases-embed, .block-language-base"
  );
  if (embed) return embed;

  return headerEl.closest<HTMLElement>(
    '.workspace-leaf-content[data-type="bases"]'
  );
}

export class BasePopoverController {
  private rootEl: HTMLElement;
  private observer: MutationObserver;
  private scanFrame = 0;

  private activeBaseEl: HTMLElement | null = null;
  private activeHostLeafEl: HTMLElement | null = null;
  private activeBtnEl: HTMLButtonElement | null = null;
  private backdropEl: HTMLElement | null = null;
  private keydownHandler: (e: KeyboardEvent) => void;

  constructor(rootEl: HTMLElement) {
    this.rootEl = rootEl;

    this.keydownHandler = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !this.activeBaseEl) return;
      // Let open Obsidian dropdown menus or modals handle Escape first
      if (document.querySelector(".menu, .modal-container")) return;
      e.preventDefault();
      e.stopPropagation();
      this.close();
    };
    window.addEventListener("keydown", this.keydownHandler, true);

    this.observer = new MutationObserver(() => this.scheduleScan());
    this.observer.observe(this.rootEl, { childList: true, subtree: true });
    this.scan();
  }

  scheduleScan(): void {
    if (this.scanFrame) return;
    this.scanFrame = window.requestAnimationFrame(() => {
      this.scanFrame = 0;
      this.scan();
    });
  }

  scan(): void {
    if (this.activeBaseEl && !this.activeBaseEl.isConnected) {
      this.close();
    }

    const headers = this.rootEl.querySelectorAll<HTMLElement>(".bases-header");
    headers.forEach((header) => {
      if (header.querySelector(":scope > .an-base-pop-btn")) return;
      const container = resolveBaseContainer(header);
      if (!container) return;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "clickable-icon an-base-pop-btn";
      btn.setAttribute("aria-label", "Expand Base");
      btn.setAttribute("title", "Expand Base");
      setSvgIcon(btn, ICONS.expand);

      btn.addEventListener("mousedown", (e) => {
        // Prevent CM6 from treating the button press as an editor selection
        e.stopPropagation();
      });
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const target = resolveBaseContainer(header);
        if (!target) return;
        if (this.activeBaseEl === target) {
          this.close();
        } else {
          this.open(target, btn);
        }
      });

      header.appendChild(btn);
    });
  }

  open(baseEl: HTMLElement, btn: HTMLButtonElement): void {
    if (this.activeBaseEl === baseEl) return;
    if (this.activeBaseEl) {
      this.close();
    }

    const hostLeaf = baseEl.closest<HTMLElement>(".workspace-leaf");
    this.activeBaseEl = baseEl;
    this.activeHostLeafEl = hostLeaf;
    this.activeBtnEl = btn;

    const backdrop = document.createElement("div");
    backdrop.className = "an-base-popover-backdrop";
    backdrop.addEventListener("click", () => this.close());
    document.body.appendChild(backdrop);
    this.backdropEl = backdrop;

    document.body.addClass("an-base-popped-open");
    hostLeaf?.addClass("an-base-popped-host");
    baseEl.addClass("an-base-popped");

    btn.addClass("is-expanded");
    btn.setAttribute("aria-label", "Close Expanded Base");
    btn.setAttribute("title", "Close Expanded Base (Esc)");
    setSvgIcon(btn, ICONS.collapse);

    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  close(): void {
    if (!this.activeBaseEl && !this.backdropEl) return;

    this.activeBaseEl?.removeClass("an-base-popped");
    this.activeHostLeafEl?.removeClass("an-base-popped-host");
    if (this.activeBtnEl) {
      this.activeBtnEl.removeClass("is-expanded");
      this.activeBtnEl.setAttribute("aria-label", "Expand Base");
      this.activeBtnEl.setAttribute("title", "Expand Base");
      setSvgIcon(this.activeBtnEl, ICONS.expand);
    }

    this.backdropEl?.remove();
    this.backdropEl = null;
    this.activeBaseEl = null;
    this.activeHostLeafEl = null;
    this.activeBtnEl = null;
    document.body.removeClass("an-base-popped-open");

    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  destroy(): void {
    this.close();
    this.observer.disconnect();
    if (this.scanFrame) {
      window.cancelAnimationFrame(this.scanFrame);
      this.scanFrame = 0;
    }
    window.removeEventListener("keydown", this.keydownHandler, true);
    this.rootEl
      .querySelectorAll(".an-base-pop-btn")
      .forEach((btn) => btn.remove());
  }
}
