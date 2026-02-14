import type { ElementSnapshot } from './elementSnapshot';
import type { ChatMessage, ChatRole } from './messages';

interface StreamHandlers {
  onToken: (delta: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

export class UnauthorizedError extends Error {
  constructor(message = 'Unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

export interface ParsedSseBlock {
  event: string;
  data: string;
}

const roleToOpenAiRole = (role: ChatRole): 'system' | 'user' | 'assistant' => {
  if (role === 'system' || role === 'assistant' || role === 'user') {
    return role;
  }
  return 'user';
};

const buildElementContextBlock = (
  snapshot: ElementSnapshot | undefined,
  page: { url?: string; title?: string }
): string => {
  if (!snapshot) {
    return '';
  }

  return [
    '',
    'DOM_CONTEXT_JSON:',
    JSON.stringify(
      {
        page,
        element: snapshot
      },
      null,
      2
    )
  ].join('\n');
};

const buildOpenAiMessages = (params: {
  messages: ChatMessage[];
  snapshot?: ElementSnapshot;
  page: { url?: string; title?: string };
}): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> => {
  const base = params.messages.map((message) => ({
    role: roleToOpenAiRole(message.role),
    content: message.content
  }));

  const contextBlock = buildElementContextBlock(params.snapshot, params.page);
  if (!contextBlock) {
    return base;
  }

  for (let index = base.length - 1; index >= 0; index -= 1) {
    const existing = base[index];
    if (!existing) {
      continue;
    }

    if (existing.role === 'user') {
      base[index] = {
        ...existing,
        content: `${existing.content}${contextBlock}`
      };
      return base;
    }
  }

  base.push({
    role: 'user',
    content: `Please use this page context.\n${contextBlock}`
  });

  return base;
};

export const parseSseEventBlock = (rawBlock: string): ParsedSseBlock | null => {
  const lines = rawBlock.split(/\r?\n/);
  let event = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith(':')) {
      continue;
    }

    if (line.startsWith('event:')) {
      event = line.slice('event:'.length).trim();
      continue;
    }

    if (line.startsWith('data:')) {
      dataLines.push(line.slice('data:'.length).trimStart());
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  return {
    event,
    data: dataLines.join('\n')
  };
};

const tryParseJson = (value: string): Record<string, unknown> | null => {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
};

const hasDeltaFromOpenAi = (payload: Record<string, unknown> | null): string => {
  const choices = payload?.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return '';
  }

  const first = choices[0] as Record<string, unknown> | undefined;
  const delta = first?.delta as Record<string, unknown> | undefined;
  const content = delta?.content;

  return typeof content === 'string' ? content : '';
};

const hasFinishedFromOpenAi = (payload: Record<string, unknown> | null): boolean => {
  const choices = payload?.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return false;
  }

  const first = choices[0] as Record<string, unknown> | undefined;
  return !!first?.finish_reason;
};

const getErrorFromOpenAi = (payload: Record<string, unknown> | null): string => {
  const error = payload?.error as Record<string, unknown> | undefined;
  const message = error?.message;
  return typeof message === 'string' ? message : '';
};

const handleParsedEvent = (parsed: ParsedSseBlock, handlers: StreamHandlers): void => {
  if (parsed.data === '[DONE]') {
    handlers.onDone();
    return;
  }

  const payload = tryParseJson(parsed.data);

  if (parsed.event === 'token') {
    const delta = (payload?.delta as string | undefined) ?? parsed.data;
    handlers.onToken(delta);
    return;
  }

  if (parsed.event === 'done') {
    handlers.onDone();
    return;
  }

  if (parsed.event === 'error') {
    const message = (payload?.message as string | undefined) ?? parsed.data;
    handlers.onError(message);
    return;
  }

  const openAiError = getErrorFromOpenAi(payload);
  if (openAiError) {
    handlers.onError(openAiError);
    return;
  }

  const openAiDelta = hasDeltaFromOpenAi(payload);
  if (openAiDelta) {
    handlers.onToken(openAiDelta);
  }

  if (hasFinishedFromOpenAi(payload)) {
    handlers.onDone();
  }
};

export const consumeSseBuffer = (
  input: string,
  handlers: StreamHandlers,
  pending = ''
): { pending: string } => {
  let buffer = (pending + input).replace(/\r\n/g, '\n');

  while (true) {
    const boundary = buffer.indexOf('\n\n');
    if (boundary < 0) {
      break;
    }

    const block = buffer.slice(0, boundary).trim();
    buffer = buffer.slice(boundary + 2);

    if (!block) {
      continue;
    }

    const parsed = parseSseEventBlock(block);
    if (!parsed) {
      handlers.onToken(block);
      continue;
    }

    handleParsedEvent(parsed, handlers);
  }

  return { pending: buffer };
};

export const streamOpenAiChat = async (params: {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  snapshot?: ElementSnapshot;
  page: { url?: string; title?: string };
  signal?: AbortSignal;
} & StreamHandlers): Promise<void> => {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: params.model,
      stream: true,
      messages: buildOpenAiMessages({
        messages: params.messages,
        snapshot: params.snapshot,
        page: params.page
      })
    }),
    signal: params.signal
  });

  if (response.status === 401) {
    throw new UnauthorizedError('Invalid or expired OpenAI API key');
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`OpenAI request failed (${response.status}): ${text.slice(0, 300)}`);
  }

  if (!response.body) {
    throw new Error('Missing response body for stream');
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  let completed = false;

  const handlers: StreamHandlers = {
    onToken: params.onToken,
    onError: params.onError,
    onDone: () => {
      if (completed) {
        return;
      }
      completed = true;
      params.onDone();
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }

    const chunk = value ?? '';
    const consumed = consumeSseBuffer(chunk, handlers, pending);
    pending = consumed.pending;
  }

  if (pending.trim()) {
    const parsed = parseSseEventBlock(pending.trim());
    if (parsed) {
      handleParsedEvent(parsed, handlers);
    } else {
      handlers.onToken(pending.trim());
    }
  }

  handlers.onDone();
};
