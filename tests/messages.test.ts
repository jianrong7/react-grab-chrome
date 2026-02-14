import {
  createChatMessage,
  isPickErrorMessage,
  isPickResultMessage,
  isRuntimeMessage
} from '../src/shared/messages';

describe('message guards', () => {
  it('validates runtime messages by type', () => {
    expect(isRuntimeMessage({ type: 'PICK_START', tabId: 1 })).toBe(true);
    expect(isRuntimeMessage({ tabId: 1 })).toBe(false);
    expect(isRuntimeMessage(null)).toBe(false);
  });

  it('detects specific pick message variants', () => {
    expect(
      isPickResultMessage({
        type: 'PICK_RESULT',
        tabId: 3,
        snapshot: {
          tagName: 'button',
          text: 'Click',
          selector: '#id',
          attributes: {},
          bounds: { x: 0, y: 0, width: 1, height: 1 },
          url: 'https://example.com',
          capturedAt: '2026-01-01T00:00:00.000Z'
        }
      })
    ).toBe(true);

    expect(
      isPickErrorMessage({
        type: 'PICK_ERROR',
        tabId: 3,
        code: 'USER_CANCELLED',
        message: 'cancelled'
      })
    ).toBe(true);
  });

  it('creates chat messages with defaults', () => {
    const message = createChatMessage('user', 'Hello');

    expect(message.role).toBe('user');
    expect(message.content).toBe('Hello');
    expect(message.status).toBe('done');
    expect(message.id).toBeTruthy();
  });
});
