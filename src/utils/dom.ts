export function isDomNode(value: unknown): value is Node {
  return (
    typeof value === "object" &&
    value !== null &&
    "nodeType" in value &&
    typeof value.nodeType === "number"
  );
}

export function isHtmlElement(value: unknown): value is HTMLElement {
  return (
    isDomNode(value) &&
    value.nodeType === Node.ELEMENT_NODE &&
    "offsetWidth" in value
  );
}
