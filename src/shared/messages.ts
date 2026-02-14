import type { ElementSnapshot } from './elementSnapshot';

export type ChatRole = 'system' | 'user' | 'assistant';

export type MessageStatus = 'done' | 'streaming' | 'interrupted' | 'error';

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  status: MessageStatus;
}

export interface PickStartMessage {
  type: 'PICK_START';
  tabId: number;
}

export interface PickResultMessage {
  type: 'PICK_RESULT';
  tabId: number;
  snapshot: ElementSnapshot;
}

export interface PickErrorMessage {
  type: 'PICK_ERROR';
  tabId: number;
  code: string;
  message: string;
}

export interface ChatSendMessage {
  type: 'CHAT_SEND';
  tabId: number;
  messages: ChatMessage[];
  snapshot?: ElementSnapshot;
}

export interface ChatStreamChunkMessage {
  type: 'CHAT_STREAM_CHUNK';
  tabId: number;
  delta: string;
}

export interface ChatStreamEndMessage {
  type: 'CHAT_STREAM_END';
  tabId: number;
}

export type RuntimeMessage =
  | PickStartMessage
  | PickResultMessage
  | PickErrorMessage
  | ChatSendMessage
  | ChatStreamChunkMessage
  | ChatStreamEndMessage;

export const isRuntimeMessage = (value: unknown): value is RuntimeMessage => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const candidate = value as Partial<RuntimeMessage>;
  return typeof candidate.type === 'string';
};

export const isPickResultMessage = (value: unknown): value is PickResultMessage => {
  return isRuntimeMessage(value) && value.type === 'PICK_RESULT';
};

export const isPickErrorMessage = (value: unknown): value is PickErrorMessage => {
  return isRuntimeMessage(value) && value.type === 'PICK_ERROR';
};

export const createChatMessage = (
  role: ChatRole,
  content: string,
  status: MessageStatus = 'done'
): ChatMessage => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
  role,
  content,
  status,
  createdAt: new Date().toISOString()
});
