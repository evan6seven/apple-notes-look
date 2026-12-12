import { ICONS, setSvgIcon } from "../utils/icons";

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

function enhanceContainer(container: HTMLElement): void {
  const inputWrap = container.querySelector<HTMLElement>(
    ".search-input-container.document-search-input"
  );
  if (inputWrap && !inputWrap.querySelector(":scope > .an-doc-search-icon")) {
    const iconEl = document.createElement("span");
    iconEl.className = "an-doc-search-icon";
    iconEl.setAttribute("aria-hidden", "true");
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
      const sfWrap = document.createElement("span");
      sfWrap.className = `an-doc-search-sf-icon ${mapping.cls}`;
      sfWrap.setAttribute("aria-hidden", "true");
      setSvgIcon(sfWrap, mapping.icon);
      btn.appendChild(sfWrap);
    });
  }
}

export function installDocumentSearchIcons(rootEl: HTMLElement): () => void {
  const scan = (scope: ParentNode = rootEl): void => {
    if (
      scope instanceof HTMLElement &&
      scope.classList.contains("document-search-container")
    ) {
      enhanceContainer(scope);
      return;
    }
    scope
      .querySelectorAll<HTMLElement>(".document-search-container")
      .forEach(enhanceContainer);
  };

  scan();

  const observer = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      for (const node of Array.from(mut.addedNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        if (
          node.classList.contains("document-search-container") ||
          node.querySelector(".document-search-container")
        ) {
          scan(node);
        }
      }
    }
  });
  observer.observe(rootEl, { childList: true, subtree: true });

  return () => {
    observer.disconnect();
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
  };
}
