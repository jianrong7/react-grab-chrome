export interface ElementBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ElementSnapshot {
  tagName: string;
  text: string;
  selector: string;
  attributes: Record<string, string>;
  bounds: ElementBounds;
  url: string;
  capturedAt: string;
}

const TEXT_LIMIT = 600;
const ATTRIBUTE_VALUE_LIMIT = 240;
const MAX_ATTRIBUTES = 24;
const MAX_SELECTOR_DEPTH = 7;

const staticAllowedAttributes = new Set(['id', 'name', 'role', 'title']);

const toSafeText = (value: string | null | undefined, limit: number): string => {
  if (!value) {
    return '';
  }

  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= limit) {
    return normalized;
  }
  return normalized.slice(0, limit);
};

const cssEscape = (value: string): string => {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
};

const isAllowedAttribute = (name: string): boolean => {
  if (name.startsWith('on')) {
    return false;
  }
  if (staticAllowedAttributes.has(name)) {
    return true;
  }
  return name.startsWith('aria-') || name.startsWith('data-');
};

const getNodeIndexInType = (element: Element): number => {
  let index = 1;
  let sibling = element.previousElementSibling;
  while (sibling) {
    if (sibling.tagName === element.tagName) {
      index += 1;
    }
    sibling = sibling.previousElementSibling;
  }
  return index;
};

export const buildStableSelector = (element: Element): string => {
  if (element.id) {
    return `#${cssEscape(element.id)}`;
  }

  const parts: string[] = [];
  let current: Element | null = element;
  let depth = 0;

  while (current && current.tagName.toLowerCase() !== 'html' && depth < MAX_SELECTOR_DEPTH) {
    const tag = current.tagName.toLowerCase();

    if (current.id) {
      parts.unshift(`#${cssEscape(current.id)}`);
      break;
    }

    const index = getNodeIndexInType(current);
    const needsIndex = index > 1;
    parts.unshift(needsIndex ? `${tag}:nth-of-type(${index})` : tag);
    current = current.parentElement;
    depth += 1;
  }

  if (parts.length === 0) {
    return element.tagName.toLowerCase();
  }

  return parts.join(' > ');
};

const collectAttributes = (element: Element): Record<string, string> => {
  const result: Record<string, string> = {};
  const attrs = Array.from(element.attributes);

  for (const attribute of attrs) {
    const lowerName = attribute.name.toLowerCase();
    if (!isAllowedAttribute(lowerName)) {
      continue;
    }

    if (Object.keys(result).length >= MAX_ATTRIBUTES) {
      break;
    }

    result[lowerName] = toSafeText(attribute.value, ATTRIBUTE_VALUE_LIMIT);
  }

  return result;
};

export const serializeElement = (
  element: Element,
  options?: {
    url?: string;
    capturedAt?: string;
  }
): ElementSnapshot => {
  const rect = element.getBoundingClientRect();
  const candidateText = element instanceof HTMLElement ? element.innerText : element.textContent;

  return {
    tagName: element.tagName.toLowerCase(),
    text: toSafeText(candidateText, TEXT_LIMIT),
    selector: buildStableSelector(element),
    attributes: collectAttributes(element),
    bounds: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    },
    url: options?.url ?? window.location.href,
    capturedAt: options?.capturedAt ?? new Date().toISOString()
  };
};
