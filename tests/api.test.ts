import { consumeSseBuffer, parseSseEventBlock } from '../src/shared/api';

describe('sse parsing', () => {
  it('parses sse event blocks', () => {
    const parsed = parseSseEventBlock('event: token\ndata: {"delta":"hello"}');

    expect(parsed).toEqual({
      event: 'token',
      data: '{"delta":"hello"}'
    });
  });

  it('consumes chunked sse buffers with pending state', () => {
    const tokens: string[] = [];
    const errors: string[] = [];
    let doneCount = 0;

    const handlers = {
      onToken: (delta: string) => tokens.push(delta),
      onDone: () => {
        doneCount += 1;
      },
      onError: (message: string) => errors.push(message)
    };

    let pending = '';
    ({ pending } = consumeSseBuffer('event: token\ndata: {"delta":"hel"}\n\n', handlers, pending));
    ({ pending } = consumeSseBuffer('event: token\ndata: {"delta":"lo"}\n\n', handlers, pending));
    ({ pending } = consumeSseBuffer('event: done\ndata: {}\n\n', handlers, pending));

    expect(tokens).toEqual(['hel', 'lo']);
    expect(errors).toEqual([]);
    expect(doneCount).toBe(1);
    expect(pending).toBe('');
  });

  it('handles error events', () => {
    const errors: string[] = [];

    consumeSseBuffer(
      'event: error\ndata: {"message":"bad request"}\n\n',
      {
        onToken: () => undefined,
        onDone: () => undefined,
        onError: (message) => errors.push(message)
      },
      ''
    );

    expect(errors).toEqual(['bad request']);
  });
});
