const OVERLAY_ID = '__react_grab_extension_overlay__';
const TEXT_LIMIT = 600;
const ATTRIBUTE_VALUE_LIMIT = 240;
const MAX_ATTRIBUTES = 24;
const MAX_SELECTOR_DEPTH = 7;
const STATIC_ALLOWED_ATTRIBUTES = new Set(['id', 'name', 'role', 'title']);

type ElementSnapshot = {
  tagName: string;
  text: string;
  selector: string;
  attributes: Record<string, string>;
  bounds: { x: number; y: number; width: number; height: number };
  url: string;
  capturedAt: string;
};

type Cleanup = () => void;

type PickCallbacks = {
  onSelect: (element: Element) => void;
  onCancel: () => void;
  onError: (message: string) => void;
};

type MaybeReactGrabModule = {
  default?: Record<string, unknown>;
  [key: string]: unknown;
};

declare global {
  interface Window {
    __REACT_GRAB_PICKER_ACTIVE__?: boolean;
  }
}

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
  if (STATIC_ALLOWED_ATTRIBUTES.has(name)) {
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

const buildStableSelector = (element: Element): string => {
  if (element.id) {
    return `#${cssEscape(element.id)}`;
  }

  const parts: string[] = [];
  let current: Element | null = element;
  let depth = 0;

  while (current && current.tagName.toLowerCase() !== 'html' && depth < MAX_SELECTOR_DEPTH) {
    const tag = current.tagName.toLowerCase();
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

  for (const attribute of Array.from(element.attributes)) {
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

const serializeElement = (element: Element): ElementSnapshot => {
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
    url: window.location.href,
    capturedAt: new Date().toISOString()
  };
};

const sendPickResult = async (element: Element): Promise<void> => {
  const snapshot = serializeElement(element);

  await chrome.runtime.sendMessage({
    type: 'PICK_RESULT',
    tabId: -1,
    snapshot
  });
};

const sendPickError = async (code: string, message: string): Promise<void> => {
  await chrome.runtime.sendMessage({
    type: 'PICK_ERROR',
    tabId: -1,
    code,
    message
  });
};

const asElement = (input: unknown): Element | null => {
  if (input instanceof Element) {
    return input;
  }

  if (input && typeof input === 'object' && 'element' in input) {
    const nested = (input as { element?: unknown }).element;
    if (nested instanceof Element) {
      return nested;
    }
  }

  return null;
};

const invokeReactGrabFunction = (
  maybeFunction: unknown,
  callbacks: PickCallbacks
): Cleanup | null => {
  if (typeof maybeFunction !== 'function') {
    return null;
  }

  const call = maybeFunction as (options: {
    onSelect: (target: unknown) => void;
    onCancel: () => void;
    onError: (error: unknown) => void;
  }) => unknown;

  const result = call({
    onSelect: (target: unknown) => {
      const element = asElement(target);
      if (!element) {
        callbacks.onError('React Grab returned an invalid element.');
        return;
      }
      callbacks.onSelect(element);
    },
    onCancel: () => callbacks.onCancel(),
    onError: (error: unknown) => {
      callbacks.onError(error instanceof Error ? error.message : 'React Grab picker failed.');
    }
  });

  if (typeof result === 'function') {
    return result as Cleanup;
  }

  return () => {};
};

const startWithReactGrab = async (callbacks: PickCallbacks): Promise<Cleanup | null> => {
  try {
    const imported = (await import('react-grab')) as MaybeReactGrabModule;
    const candidates: Record<string, unknown>[] = [];

    if (imported.default && typeof imported.default === 'object') {
      candidates.push(imported.default);
    }

    candidates.push(imported as Record<string, unknown>);

    const apiNames = ['startElementSelection', 'startGrab', 'grabElement', 'pickElement'];

    for (const candidate of candidates) {
      for (const apiName of apiNames) {
        const cleanup = invokeReactGrabFunction(candidate[apiName], callbacks);
        if (cleanup) {
          return cleanup;
        }
      }
    }
  } catch {
    // Fallback picker will be used.
  }

  return null;
};

const startNativePicker = (callbacks: PickCallbacks): Cleanup => {
  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.style.position = 'fixed';
  overlay.style.pointerEvents = 'none';
  overlay.style.border = '2px solid #ff4f00';
  overlay.style.background = 'rgba(255, 79, 0, 0.14)';
  overlay.style.zIndex = '2147483647';
  overlay.style.transition = 'all 40ms linear';

  const tooltip = document.createElement('div');
  tooltip.style.position = 'fixed';
  tooltip.style.pointerEvents = 'none';
  tooltip.style.padding = '6px 10px';
  tooltip.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
  tooltip.style.fontSize = '12px';
  tooltip.style.background = '#111';
  tooltip.style.color = '#fff';
  tooltip.style.borderRadius = '6px';
  tooltip.style.zIndex = '2147483647';
  tooltip.textContent = 'Click to capture element. Esc to cancel.';

  document.documentElement.append(overlay, tooltip);

  const updateOverlay = (target: Element): void => {
    const rect = target.getBoundingClientRect();
    overlay.style.left = `${rect.left}px`;
    overlay.style.top = `${rect.top}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
  };

  const updateTooltip = (event: MouseEvent): void => {
    tooltip.style.left = `${event.clientX + 12}px`;
    tooltip.style.top = `${event.clientY + 12}px`;
  };

  const onMove = (event: MouseEvent): void => {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    if (!element || element === overlay || element === tooltip) {
      return;
    }
    updateOverlay(element);
    updateTooltip(event);
  };

  const onClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    callbacks.onSelect(target);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      callbacks.onCancel();
    }
  };

  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKeyDown, true);

  return () => {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
    overlay.remove();
    tooltip.remove();
  };
};

const startPicker = async (): Promise<void> => {
  if (window.__REACT_GRAB_PICKER_ACTIVE__) {
    await sendPickError('PICK_ALREADY_ACTIVE', 'Selection is already active in this tab.');
    return;
  }

  window.__REACT_GRAB_PICKER_ACTIVE__ = true;
  let cleanup: Cleanup = () => {};

  const finish = (): void => {
    cleanup();
    window.__REACT_GRAB_PICKER_ACTIVE__ = false;
  };

  const callbacks: PickCallbacks = {
    onSelect: (element) => {
      void sendPickResult(element).finally(finish);
    },
    onCancel: () => {
      void sendPickError('USER_CANCELLED', 'Element selection was cancelled.').finally(finish);
    },
    onError: (message) => {
      void sendPickError('PICK_RUNTIME_ERROR', message).finally(finish);
    }
  };

  const reactGrabCleanup = await startWithReactGrab(callbacks);
  if (reactGrabCleanup) {
    cleanup = reactGrabCleanup;
    return;
  }

  cleanup = startNativePicker(callbacks);
};

void startPicker();
