const ALLOWED_TAGS = new Set([
  "div",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "main",
  "nav",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "span",
  "strong",
  "em",
  "b",
  "i",
  "u",
  "small",
  "mark",
  "br",
  "hr",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "figure",
  "figcaption",
  "blockquote",
  "a",
  "img",
  "picture",
  "source",
  "svg",
  "g",
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "title",
  "desc",
]);

const DROP_WITH_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "link",
  "meta",
  "base",
]);

const ALLOWED_ATTRS = new Set([
  "class",
  "id",
  "role",
  "href",
  "target",
  "rel",
  "src",
  "srcset",
  "alt",
  "width",
  "height",
  "loading",
  "decoding",
  "draggable",
  "viewbox",
  "fill",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "d",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "points",
  "transform",
  "opacity",
  "offset",
  "stop-color",
  "stop-opacity",
  "xmlns",
  "preserveaspectratio",
]);

function isSafeUrl(raw: string, allowDataImage: boolean): boolean {
  const value = raw.trim();
  if (!value) return true;
  if (value.startsWith("/") || value.startsWith("#")) return true;
  const lower = value.toLowerCase();
  if (lower.startsWith("https://") || lower.startsWith("http://")) return true;
  if (lower.startsWith("mailto:") || lower.startsWith("tel:")) return true;
  if (allowDataImage && lower.startsWith("data:image/")) return true;
  return false;
}

export function sanitizeCustomCss(css: string): string {
  return css
    .replace(/<\/style/gi, "")
    .replace(/@import\b[^;\n]*;?/gi, "")
    .replace(/expression\s*\(/gi, "")
    .replace(/javascript\s*:/gi, "");
}

function cleanNode(node: Node): void {
  const children = Array.from(node.childNodes);
  for (const child of children) {
    if (child.nodeType === 8) {
      child.parentNode?.removeChild(child);
      continue;
    }
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (DROP_WITH_CONTENT_TAGS.has(tag)) {
      el.parentNode?.removeChild(el);
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      cleanNode(el);
      while (el.firstChild) {
        el.parentNode?.insertBefore(el.firstChild, el);
      }
      el.parentNode?.removeChild(el);
      continue;
    }

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
        continue;
      }
      const allowed =
        ALLOWED_ATTRS.has(name) || name.startsWith("aria-") || name.startsWith("data-");
      if (!allowed) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "href" && !isSafeUrl(attr.value, false)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "src" && !isSafeUrl(attr.value, true)) {
        el.removeAttribute(attr.name);
        continue;
      }
    }

    if (tag === "a" && el.getAttribute("target") === "_blank") {
      el.setAttribute("rel", "noopener noreferrer");
    }

    cleanNode(el);
  }
}

export function sanitizeCustomHtml(html: string): string {
  if (!html.trim()) return "";
  if (typeof DOMParser === "undefined") return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  cleanNode(doc.body);
  return doc.body.innerHTML;
}
