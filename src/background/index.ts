import type { PickErrorMessage, PickResultMessage, RuntimeMessage } from '../shared/messages';
import { isRuntimeMessage } from '../shared/messages';

const activePickTabs = new Set<number>();
const pickTimeouts = new Map<number, number>();
const PICK_TIMEOUT_MS = 120000;

const broadcastMessage = async (message: RuntimeMessage): Promise<void> => {
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // Ignore when no side panel listener is active.
  }
};

const clearPickTracking = (tabId: number): void => {
  activePickTabs.delete(tabId);
  const timeoutId = pickTimeouts.get(tabId);
  if (timeoutId) {
    clearTimeout(timeoutId);
    pickTimeouts.delete(tabId);
  }
};

const emitPickError = async (tabId: number, code: string, message: string): Promise<void> => {
  clearPickTracking(tabId);
  await broadcastMessage({
    type: 'PICK_ERROR',
    tabId,
    code,
    message
  });
};

const configureSidePanelBehavior = async (): Promise<void> => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Ignore in browsers that do not support this behavior.
  }
};

chrome.runtime.onInstalled.addListener(() => {
  void configureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  void configureSidePanelBehavior();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (!activePickTabs.has(tabId)) {
    return;
  }

  void emitPickError(tabId, 'TAB_CLOSED', 'The tab was closed before selection completed.');
});

const schedulePickTimeout = (tabId: number): void => {
  const timeout = setTimeout(() => {
    void emitPickError(tabId, 'PICK_TIMEOUT', 'Selection timed out. Please try again.');
  }, PICK_TIMEOUT_MS);

  pickTimeouts.set(tabId, timeout as unknown as number);
};

const startPickMode = async (tabId: number): Promise<void> => {
  if (activePickTabs.has(tabId)) {
    await emitPickError(tabId, 'PICK_ALREADY_ACTIVE', 'Selection is already active for this tab.');
    return;
  }

  activePickTabs.add(tabId);
  schedulePickTimeout(tabId);

  const candidates = ['picker.js', 'assets/picker.js'];
  let lastError: unknown;

  for (const file of candidates) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [file]
      });
      return;
    } catch (error) {
      lastError = error;
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'Cannot run picker on this page.';
  await emitPickError(tabId, 'INJECTION_FAILED', message);
};

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isRuntimeMessage(message)) {
    return;
  }

  if (message.type === 'PICK_START') {
    void startPickMode(message.tabId)
      .then(() => sendResponse({ ok: true }))
      .catch((error: unknown) => {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      });
    return true;
  }

  if (message.type === 'PICK_RESULT') {
    if (sender.tab?.id === undefined) {
      return;
    }

    const tabId = sender.tab.id;
    clearPickTracking(tabId);

    const resolved: PickResultMessage = {
      ...message,
      tabId
    };

    void broadcastMessage(resolved);
    return;
  }

  if (message.type === 'PICK_ERROR') {
    if (sender.tab?.id === undefined) {
      return;
    }

    const tabId = sender.tab.id;
    clearPickTracking(tabId);

    const resolved: PickErrorMessage = {
      ...message,
      tabId
    };

    void broadcastMessage(resolved);
    return;
  }
});
