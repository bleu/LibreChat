import { createChatGPTPlanFetch } from './responses';

it('sends the selected account token only to the official stateless Responses endpoint', async () => {
  const request = jest.fn(
    async () => new Response('data: {"type":"response.completed","response":{"id":"done"}}\n\n'),
  );
  const transport = createChatGPTPlanFetch(async () => 'selected-account-token', request);
  const body = {
    stream: false,
    store: true,
    previous_response_id: 'ignored',
    input: [{ role: 'system', content: 'System instructions' }],
    tools: [{ type: 'function', name: 'receipt' }],
  };
  const completed = await transport('https://api.openai.com/v1/responses', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  await expect(completed.json()).resolves.toEqual({ id: 'done' });
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(
    'https://api.openai.com/v1/responses',
    expect.objectContaining({
      headers: {
        Authorization: 'Bearer selected-account-token',
        'Content-Type': 'application/json',
      },
      redirect: 'error',
    }),
  );
  const init = (request.mock.calls as unknown as [string, RequestInit][])[0][1];
  expect(JSON.parse(init.body as string)).toEqual({
    stream: true,
    store: false,
    input: [
      { type: 'additional_tools', role: 'developer', tools: body.tools },
      { role: 'developer', content: 'System instructions' },
    ],
  });
  await expect(
    transport('https://other.example/v1/responses', { method: 'POST' }),
  ).rejects.toMatchObject({
    code: 'unsupported_plan_request',
  });
  expect(request).toHaveBeenCalledTimes(1);
});

it('rejects a clean EOF before response.completed', async () => {
  const request = jest.fn(
    async () => new Response('data: {"type":"response.output_text.delta"}\n\n'),
  );
  const transport = createChatGPTPlanFetch(async () => 'account-token', request);
  const response = await transport('https://api.openai.com/v1/responses', {
    method: 'POST',
    body: JSON.stringify({ input: [], stream: true }),
  });
  await expect(response.text()).rejects.toMatchObject({ code: 'incomplete_response' });
});
