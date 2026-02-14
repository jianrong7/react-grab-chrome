import { useEffect, useMemo, useRef, useState } from 'react';
import type { ElementSnapshot } from '../shared/elementSnapshot';
import { streamOpenAiChat, UnauthorizedError } from '../shared/api';
import { createChatMessage, isPickErrorMessage, isPickResultMessage, type ChatMessage } from '../shared/messages';
import { clearAuthToken, getAuthConfig, loadChatSession, saveChatSession, setAuthConfig } from '../shared/storage';

const DEFAULT_MODEL = 'gpt-4.1-mini';

const getActiveTab = async (): Promise<chrome.tabs.Tab | null> => {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] ?? null;
};

const formatSnapshotLabel = (snapshot: ElementSnapshot): string => {
  const text = snapshot.text ? ` - ${snapshot.text.slice(0, 56)}` : '';
  return `<${snapshot.tagName}> ${snapshot.selector}${text}`;
};

export const App = (): JSX.Element => {
  const [tabId, setTabId] = useState<number | null>(null);
  const [pageTitle, setPageTitle] = useState<string>('');
  const [pageUrl, setPageUrl] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedSnapshot, setSelectedSnapshot] = useState<ElementSnapshot | undefined>(undefined);
  const [input, setInput] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [isPicking, setIsPicking] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const abortRef = useRef<AbortController | null>(null);

  const selectedSnapshotLabel = useMemo(
    () => (selectedSnapshot ? formatSnapshotLabel(selectedSnapshot) : ''),
    [selectedSnapshot]
  );

  useEffect(() => {
    void getAuthConfig().then((config) => {
      setApiKey(config.apiKey);
      setModel(config.model || DEFAULT_MODEL);
    });
  }, []);

  useEffect(() => {
    const syncTabContext = async (): Promise<void> => {
      const tab = await getActiveTab();
      if (!tab?.id) {
        return;
      }

      setTabId(tab.id);
      setPageTitle(tab.title ?? '');
      setPageUrl(tab.url ?? '');

      const session = await loadChatSession(tab.id);
      setMessages(session.messages);
      setSelectedSnapshot(session.selectedSnapshot);
    };

    void syncTabContext();

    const activatedListener = (): void => {
      void syncTabContext();
    };

    const updatedListener = async (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      updatedTab: chrome.tabs.Tab
    ): Promise<void> => {
      if (!(changeInfo.url || changeInfo.title)) {
        return;
      }

      const activeTab = await getActiveTab();
      if (activeTab?.id !== updatedTabId) {
        return;
      }

      setPageUrl(updatedTab.url ?? '');
      setPageTitle(updatedTab.title ?? '');
    };

    chrome.tabs.onActivated.addListener(activatedListener);
    chrome.tabs.onUpdated.addListener(updatedListener);

    return () => {
      chrome.tabs.onActivated.removeListener(activatedListener);
      chrome.tabs.onUpdated.removeListener(updatedListener);
    };
  }, []);

  useEffect(() => {
    if (tabId === null) {
      return;
    }

    void saveChatSession(tabId, {
      messages,
      selectedSnapshot
    });
  }, [messages, selectedSnapshot, tabId]);

  useEffect(() => {
    const listener = (incoming: unknown): void => {
      if (isPickResultMessage(incoming) && incoming.tabId === tabId) {
        setSelectedSnapshot(incoming.snapshot);
        setIsPicking(false);
        setStatusMessage('Element captured and attached to context.');
        return;
      }

      if (isPickErrorMessage(incoming) && incoming.tabId === tabId) {
        setIsPicking(false);
        setStatusMessage(incoming.message);
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [tabId]);

  const persistAuth = async (): Promise<void> => {
    await setAuthConfig({
      apiKey: apiKey.trim(),
      model: model.trim() || DEFAULT_MODEL
    });
    setStatusMessage('Connection settings saved.');
  };

  const handleStartPick = async (): Promise<void> => {
    if (tabId === null) {
      setStatusMessage('No active tab found.');
      return;
    }

    setIsPicking(true);
    setStatusMessage('Selection mode active. Click an element on the page.');

    try {
      await chrome.runtime.sendMessage({
        type: 'PICK_START',
        tabId
      });
    } catch {
      setIsPicking(false);
      setStatusMessage('Failed to start element selection.');
    }
  };

  const stopStreaming = (): void => {
    if (!abortRef.current) {
      return;
    }

    abortRef.current.abort();
  };

  const handleSend = async (): Promise<void> => {
    if (tabId === null) {
      setStatusMessage('No active tab found.');
      return;
    }

    const trimmedInput = input.trim();
    if (!trimmedInput || isStreaming) {
      return;
    }

    if (!apiKey.trim()) {
      setStatusMessage('Set OpenAI API key before sending chat requests.');
      return;
    }

    if (!model.trim()) {
      setStatusMessage('Set a model name before sending chat requests.');
      return;
    }

    const userMessage = createChatMessage('user', trimmedInput, 'done');
    const assistantMessage = createChatMessage('assistant', '', 'streaming');

    setInput('');
    setIsStreaming(true);
    setStatusMessage('');
    setMessages((prev) => [...prev, userMessage, assistantMessage]);

    const controller = new AbortController();
    abortRef.current = controller;

    let completed = false;

    try {
      await streamOpenAiChat({
        apiKey: apiKey.trim(),
        model: model.trim(),
        messages: [...messages, userMessage],
        snapshot: selectedSnapshot,
        page: {
          url: pageUrl,
          title: pageTitle
        },
        signal: controller.signal,
        onToken: (delta) => {
          setMessages((prev) =>
            prev.map((message) =>
              message.id === assistantMessage.id
                ? {
                    ...message,
                    content: message.content + delta,
                    status: 'streaming'
                  }
                : message
            )
          );
        },
        onDone: () => {
          completed = true;
          setMessages((prev) =>
            prev.map((message) =>
              message.id === assistantMessage.id
                ? {
                    ...message,
                    status: 'done'
                  }
                : message
            )
          );
        },
        onError: (message) => {
          setStatusMessage(message);
          setMessages((prev) =>
            prev.map((candidate) =>
              candidate.id === assistantMessage.id
                ? {
                    ...candidate,
                    status: 'error'
                  }
                : candidate
            )
          );
        }
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setStatusMessage('Stream interrupted by user.');
        setMessages((prev) =>
          prev.map((candidate) =>
            candidate.id === assistantMessage.id
              ? {
                  ...candidate,
                  status: 'interrupted'
                }
              : candidate
          )
        );
      } else if (error instanceof UnauthorizedError) {
        await clearAuthToken();
        setApiKey('');
        setStatusMessage('Unauthorized. API key cleared. Please set a new key.');
        setMessages((prev) =>
          prev.map((candidate) =>
            candidate.id === assistantMessage.id
              ? {
                  ...candidate,
                  status: 'error'
                }
              : candidate
          )
        );
      } else {
        setStatusMessage(error instanceof Error ? error.message : 'Stream failed.');
        setMessages((prev) =>
          prev.map((candidate) =>
            candidate.id === assistantMessage.id
              ? {
                  ...candidate,
                  status: 'error'
                }
              : candidate
          )
        );
      }
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
      if (completed) {
        setSelectedSnapshot(undefined);
      }
    }
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <h1>React Grab Agent</h1>
        <p>Side panel DOM context chat</p>
      </header>

      <section className="settings-panel">
        <label>
          OpenAI Model
          <input
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder="gpt-4.1-mini"
          />
        </label>
        <label>
          OpenAI API Key
          <input
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="sk-..."
            type="password"
          />
        </label>
        <button onClick={() => void persistAuth()} type="button">
          Save Settings
        </button>
      </section>

      <section className="controls-panel">
        <button disabled={isPicking} onClick={() => void handleStartPick()} type="button">
          {isPicking ? 'Picking...' : 'Pick Element'}
        </button>
        {selectedSnapshot && <div className="snapshot-chip">{selectedSnapshotLabel}</div>}
      </section>

      <section className="messages-panel">
        {messages.length === 0 ? (
          <p className="muted">No messages yet.</p>
        ) : (
          messages.map((message) => (
            <article className={`message message-${message.role}`} key={message.id}>
              <div className="message-meta">{message.role}</div>
              <div className="message-content">{message.content || '(empty response)'}</div>
              <div className="message-status">{message.status}</div>
            </article>
          ))
        )}
      </section>

      <section className="composer-panel">
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ask the agent..."
        />
        <div className="composer-actions">
          <button disabled={isStreaming} onClick={() => void handleSend()} type="button">
            Send
          </button>
          <button disabled={!isStreaming} onClick={stopStreaming} type="button">
            Stop
          </button>
        </div>
      </section>

      <footer className="status-panel">{statusMessage || 'Ready'}</footer>
    </div>
  );
};
