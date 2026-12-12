import { chatGPTResource, ChatGPTPlanError } from '~/endpoints/chatgpt/oauth.mjs';

const unsupportedFields = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'previous_response_id',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
];

type PlanInput = { type?: string; role?: string };
type PlanTool = {
  type: string;
  name?: string;
  defer_loading?: boolean;
  allowed_callers?: string[];
};

type ResponsesEvent = { type?: string; response?: Record<string, unknown> };

async function completedResponse(response: Response, stream: boolean): Promise<Response> {
  if (!response.ok || !response.body) return response;
  let result: Record<string, unknown> | undefined;
  let pending = '';
  const decoder = new TextDecoder();
  const checked = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        pending += decoder.decode(chunk, { stream: true });
        const events = pending.split(/\r?\n\r?\n/);
        pending = events.pop() ?? '';
        for (const block of events) {
          const data = block
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n');
          if (data && data !== '[DONE]') {
            const event = JSON.parse(data) as ResponsesEvent;
            if (event.type === 'response.completed') result = event.response;
          }
        }
        controller.enqueue(chunk);
      },
      flush() {
        if (!result) throw new ChatGPTPlanError('incomplete_response');
      },
    }),
  );
  if (stream) return new Response(checked, response);
  const reader = checked.getReader();
  try {
    let item = await reader.read();
    while (!item.done) item = await reader.read();
  } finally {
    reader.releaseLock();
  }
  return Response.json(result, { status: response.status });
}

export function createChatGPTPlanFetch(
  getAccessToken: () => Promise<string>,
  request: (url: string, options?: RequestInit) => Promise<Response> = fetch,
): (resource: string | URL | Request, init?: RequestInit) => Promise<Response> {
  return async (resource, init) => {
    const req = new Request(resource, init);
    if (req.url !== chatGPTResource + '/responses' || req.method !== 'POST') {
      throw new ChatGPTPlanError('unsupported_plan_request');
    }
    const body = (await req.json()) as Record<string, unknown>;
    if (!Array.isArray(body.input)) {
      throw new ChatGPTPlanError('unsupported_plan_input');
    }

    const tools = (body.tools ?? []) as PlanTool[];
    const functions = tools.filter(({ type }) => type === 'function' || type === 'custom');
    const providerTools = tools.filter(({ type }) => type === 'web_search');
    if (
      providerTools.length + functions.length !== tools.length ||
      functions.some(
        ({ defer_loading, allowed_callers }) =>
          defer_loading || allowed_callers?.includes('programmatic'),
      )
    ) {
      throw new ChatGPTPlanError('unsupported_plan_tool');
    }

    const input = (body.input as PlanInput[]).map((item) =>
      item.role === 'system' ? { ...item, role: 'developer' } : item,
    );
    if (functions.length) {
      input.unshift({ type: 'additional_tools', role: 'developer', tools: functions } as PlanInput);
    }
    for (const field of unsupportedFields) {
      delete body[field];
    }
    delete body.tools;
    if (providerTools.length) {
      body.tools = providerTools;
    }
    const upstream = await request(chatGPTResource + '/responses', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + (await getAccessToken()),
        'Content-Type': 'application/json',
      },
      redirect: 'error',
      signal: req.signal,
      body: JSON.stringify({ ...body, input, store: false, stream: true }),
    });
    return completedResponse(upstream, body.stream === true);
  };
}
