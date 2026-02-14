import type { ElementSnapshot } from './elementSnapshot';
import type { ChatMessage } from './messages';

const CHAT_SESSION_KEY = 'chat_sessions';
const OPENAI_API_KEY = 'openai_api_key';
const OPENAI_MODEL = 'openai_model';

const memorySessionStore = new Map<string, ChatSession>();

export interface ChatSession {
  messages: ChatMessage[];
  selectedSnapshot?: ElementSnapshot;
  updatedAt: string;
}

export interface AuthConfig {
  apiKey: string;
  model: string;
}

const tabSessionKey = (tabId: number): string => `tab:${tabId}`;

const sessionStorageAvailable = (): boolean => {
  return typeof chrome !== 'undefined' && !!chrome.storage?.session;
};

const localStorageAvailable = (): boolean => {
  return typeof chrome !== 'undefined' && !!chrome.storage?.local;
};

export const loadChatSession = async (tabId: number): Promise<ChatSession> => {
  const key = tabSessionKey(tabId);

  if (sessionStorageAvailable()) {
    const loaded = await chrome.storage.session.get(CHAT_SESSION_KEY);
    const allSessions = (loaded[CHAT_SESSION_KEY] ?? {}) as Record<string, ChatSession>;
    return (
      allSessions[key] ?? {
        messages: [],
        updatedAt: new Date().toISOString()
      }
    );
  }

  return (
    memorySessionStore.get(key) ?? {
      messages: [],
      updatedAt: new Date().toISOString()
    }
  );
};

export const saveChatSession = async (tabId: number, session: ChatSession): Promise<void> => {
  const key = tabSessionKey(tabId);

  if (sessionStorageAvailable()) {
    const loaded = await chrome.storage.session.get(CHAT_SESSION_KEY);
    const allSessions = (loaded[CHAT_SESSION_KEY] ?? {}) as Record<string, ChatSession>;
    allSessions[key] = {
      ...session,
      updatedAt: new Date().toISOString()
    };
    await chrome.storage.session.set({
      [CHAT_SESSION_KEY]: allSessions
    });
    return;
  }

  memorySessionStore.set(key, {
    ...session,
    updatedAt: new Date().toISOString()
  });
};

export const clearChatSession = async (tabId: number): Promise<void> => {
  const key = tabSessionKey(tabId);

  if (sessionStorageAvailable()) {
    const loaded = await chrome.storage.session.get(CHAT_SESSION_KEY);
    const allSessions = (loaded[CHAT_SESSION_KEY] ?? {}) as Record<string, ChatSession>;
    delete allSessions[key];
    await chrome.storage.session.set({
      [CHAT_SESSION_KEY]: allSessions
    });
    return;
  }

  memorySessionStore.delete(key);
};

export const getAuthConfig = async (): Promise<AuthConfig> => {
  if (localStorageAvailable()) {
    const result = await chrome.storage.local.get([OPENAI_API_KEY, OPENAI_MODEL]);

    return {
      apiKey: (result[OPENAI_API_KEY] as string | undefined) ?? '',
      model: (result[OPENAI_MODEL] as string | undefined) ?? 'gpt-4.1-mini'
    };
  }

  return {
    apiKey: '',
    model: 'gpt-4.1-mini'
  };
};

export const setAuthConfig = async (config: AuthConfig): Promise<void> => {
  if (!localStorageAvailable()) {
    return;
  }

  await chrome.storage.local.set({
    [OPENAI_API_KEY]: config.apiKey,
    [OPENAI_MODEL]: config.model
  });
};

export const clearAuthToken = async (): Promise<void> => {
  if (!localStorageAvailable()) {
    return;
  }

  await chrome.storage.local.remove(OPENAI_API_KEY);
};
