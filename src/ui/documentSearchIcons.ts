import { ICONS, setSvgIcon } from "../utils/icons";
import { isHtmlElement } from "../utils/dom";

interface IconMapping {
  selector: string;
  icon: string;
  cls: string;
}

const BUTTON_ICON_MAPPINGS: IconMapping[] = [
  { selector: "svg.lucide-arrow-up", icon: ICONS.chevronUp, cls: "an-icon-prev" },
  { selector: "svg.lucide-arrow-down", icon: ICONS.chevronDown, cls: "an-icon-next" },
  { selector: "svg.lucide-text-select", icon: ICONS.findAll, cls: "an-icon-find-all" },
  { selector: "svg.lucide-replace", icon: ICONS.replace, cls: "an-icon-replace" },
  { selector: "svg.lucide-replace-all", icon: ICONS.replaceAll, cls: "an-icon-replace-all" },
  { selector: "svg.lucide-x", icon: ICONS.close, cls: "an-icon-close" },
];

function isSearchContainerVisible(container: HTMLElement): boolean {
  if (container.hidden || container.classList.contains("is-hidden")) {
    return false;
  }
  return container.style.display !== "none";
}

function syncSearchContainerState(container: HTMLElement): void {
  const inputWrap = container.querySelector<HTMLElement>(
    ".search-input-container.document-search-input"
  );
  const hasNoMatch = Boolean(container.querySelector(".mod-no-match"));
  container.classList.toggle("an-has-no-match", hasNoMatch);
  if (inputWrap) {
    inputWrap.classList.toggle(
      "an-has-no-match",
      Boolean(inputWrap.querySelector("input.mod-no-match"))
    );
  }

  const hostView = container.closest<HTMLElement>(
    ".markdown-source-view.mod-cm6, .markdown-reading-view"
  );
  if (hostView) {
    const visible = isSearchContainerVisible(container);
    hostView.classList.toggle("an-doc-search-open", visible);
    hostView.classList.toggle(
      "an-doc-search-replace",
      visible && container.classList.contains("mod-replace-mode")
    );
  }
}

function enhanceContainer(container: HTMLElement): void {
  const inputWrap = container.querySelector<HTMLElement>(
    ".search-input-container.document-search-input"
  );
  if (inputWrap && !inputWrap.querySelector(":scope > .an-doc-search-icon")) {
    const iconEl = createSpan({
      cls: "an-doc-search-icon",
      attr: { "aria-hidden": "true" },
    });
    setSvgIcon(iconEl, ICONS.search);
    inputWrap.prepend(iconEl);
  }

  const searchInput = inputWrap?.querySelector<HTMLInputElement>("input");
  if (searchInput && searchInput.dataset.anOrigPlaceholder === undefined) {
    searchInput.dataset.anOrigPlaceholder = searchInput.placeholder;
    searchInput.placeholder = "";
  }

  for (const mapping of BUTTON_ICON_MAPPINGS) {
    const origSvgs = container.querySelectorAll<SVGElement>(mapping.selector);
    origSvgs.forEach((origSvg) => {
      const btn = origSvg.parentElement;
      if (!btn || btn.querySelector(":scope > .an-doc-search-sf-icon")) return;
      origSvg.classList.add("an-doc-search-orig-icon");
      const sfWrap = btn.createSpan({
        cls: `an-doc-search-sf-icon ${mapping.cls}`,
        attr: { "aria-hidden": "true" },
      });
      setSvgIcon(sfWrap, mapping.icon);
    });
  }

  syncSearchContainerState(container);
}

function syncMetadataContainer(container: HTMLElement): void {
  const props = container.querySelectorAll<HTMLElement>(".metadata-property");
  let hasVisibleNonPinned = false;
  props.forEach((prop) => {
    const key = prop.getAttribute("data-property-key")?.toLowerCase();
    if (
      key !== "pinned" &&
      key !== "pinned-in-folder" &&
      !prop.hidden &&
      !prop.classList.contains("is-hidden")
    ) {
      hasVisibleNonPinned = true;
    }
  });
  container.classList.toggle("an-metadata-only-pinned", !hasVisibleNonPinned);
}

export function installDocumentSearchIcons(rootEl: HTMLElement): () => void {
  const syncHostViews = (): void => {
    rootEl
      .querySelectorAll<HTMLElement>(
        ".markdown-source-view.mod-cm6, .markdown-reading-view"
      )
      .forEach((viewEl) => {
        const container = viewEl.querySelector<HTMLElement>(
          ".document-search-container"
        );
        if (!container) {
          viewEl.classList.remove("an-doc-search-open", "an-doc-search-replace");
          return;
        }
        enhanceContainer(container);
      });
    rootEl
      .querySelectorAll<HTMLElement>(".metadata-container")
      .forEach(syncMetadataContainer);
  };

  let pendingSync = 0;
  const scheduleSync = (): void => {
    if (pendingSync) return;
    pendingSync = window.requestAnimationFrame(() => {
      pendingSync = 0;
      syncHostViews();
    });
  };

  syncHostViews();

  const observer = new MutationObserver((mutations) => {
    let shouldSync = false;
    for (const mut of mutations) {
      if (mut.type === "attributes") {
        const target = mut.target;
        if (!isHtmlElement(target)) continue;
        if (
          target.classList.contains("document-search-container") ||
          target.classList.contains("document-search-input") ||
          target.classList.contains("metadata-property") ||
          target.closest(".document-search-container") ||
          target.closest(".metadata-container")
        ) {
          shouldSync = true;
          break;
        }
        continue;
      }

      for (const node of Array.from(mut.addedNodes)) {
        if (!isHtmlElement(node)) continue;
        if (
          node.classList.contains("document-search-container") ||
          node.classList.contains("metadata-container") ||
          node.classList.contains("metadata-property") ||
          node.closest(".document-search-container") ||
          node.closest(".metadata-container") ||
          node.querySelector(".document-search-container, .metadata-container")
        ) {
          shouldSync = true;
          break;
        }
      }
      if (shouldSync) break;

      for (const node of Array.from(mut.removedNodes)) {
        if (!isHtmlElement(node)) continue;
        if (
          node.classList.contains("document-search-container") ||
          node.classList.contains("metadata-property") ||
          node.querySelector(".document-search-container, .metadata-property")
        ) {
          shouldSync = true;
          break;
        }
      }
      if (shouldSync) break;
    }

    if (shouldSync) {
      scheduleSync();
    }
  });
  observer.observe(rootEl, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden", "data-property-key"],
  });

  return () => {
    observer.disconnect();
    if (pendingSync) {
      window.cancelAnimationFrame(pendingSync);
      pendingSync = 0;
    }
    rootEl
      .querySelectorAll<HTMLInputElement>(
        ".document-search-input input[data-an-orig-placeholder]"
      )
      .forEach((input) => {
        input.placeholder = input.dataset.anOrigPlaceholder ?? "";
        delete input.dataset.anOrigPlaceholder;
      });
    rootEl
      .querySelectorAll(".an-doc-search-sf-icon, .an-doc-search-icon")
      .forEach((el) => el.remove());
    rootEl
      .querySelectorAll(".an-doc-search-orig-icon")
      .forEach((el) => el.classList.remove("an-doc-search-orig-icon"));
    rootEl
      .querySelectorAll(".an-has-no-match")
      .forEach((el) => el.classList.remove("an-has-no-match"));
    rootEl
      .querySelectorAll(".an-doc-search-open, .an-doc-search-replace")
      .forEach((el) =>
        el.classList.remove("an-doc-search-open", "an-doc-search-replace")
      );
    rootEl
      .querySelectorAll(".an-metadata-only-pinned")
      .forEach((el) => el.classList.remove("an-metadata-only-pinned"));
  };
}
