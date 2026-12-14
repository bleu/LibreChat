import { dataService } from 'librechat-data-provider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ChatGPTPlanDialog from '../ChatGPTPlanDialog';

jest.mock('~/hooks', () => ({ useLocalize: () => (key: string) => key }));

jest.mock('librechat-data-provider', () => {
  const original = jest.requireActual('librechat-data-provider');
  return {
    ...original,
    dataService: {
      ...original.dataService,
      getChatGPTPlan: jest.fn(),
      startChatGPTPlan: jest.fn(),
    },
  };
});

const ticket = 'T'.repeat(43);
const nonce = 'N'.repeat(43);
const launch = 'L'.repeat(43);

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ChatGPTPlanDialog open onOpenChange={jest.fn()} />
    </QueryClientProvider>,
  );
}

const savedFetch = global.fetch;
afterEach(() => {
  global.fetch = savedFetch;
  jest.restoreAllMocks();
});

it('starts a plan registration at the local connector without putting its ticket in the URL', async () => {
  jest.mocked(dataService.getChatGPTPlan).mockResolvedValue({ connection: null });
  const start = jest.mocked(dataService.startChatGPTPlan).mockResolvedValue({ ticket, nonce });
  const fetcher = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ launch }) });
  global.fetch = fetcher;
  const replace = jest.fn();
  jest.spyOn(window, 'open').mockReturnValue({ location: { replace } } as unknown as Window);

  renderDialog();
  fireEvent.click(await screen.findByRole('button', { name: 'com_endpoint_chatgpt_continue' }));

  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith('http://127.0.0.1:37425/continue?launch=' + launch),
  );
  expect(start).toHaveBeenCalledWith('new');
  expect(fetcher).toHaveBeenCalledWith(
    'http://127.0.0.1:37425/start',
    expect.objectContaining({ method: 'POST', redirect: 'error' }),
  );
  expect(screen.getByText('com_endpoint_chatgpt_waiting')).toBeInTheDocument();
  expect(document.body.textContent).not.toContain(ticket);
});

it('shows the active account and offers a separate authorization for switching accounts', async () => {
  jest.mocked(dataService.getChatGPTPlan).mockResolvedValue({
    connection: { id: 'active', email: 'fixture@example.test', needsReconnect: false },
  });

  renderDialog();

  expect(await screen.findByText('fixture@example.test')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'com_endpoint_chatgpt_switch' })).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'com_endpoint_chatgpt_disconnect' }),
  ).toBeInTheDocument();
});

it('shows shared connection status without exposing owner identity or management actions', async () => {
  jest.mocked(dataService.getChatGPTPlan).mockResolvedValue({
    shared: true,
    connection: { id: 'active', needsReconnect: false },
  });

  renderDialog();

  expect(await screen.findByText('com_endpoint_chatgpt_shared_connected')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'com_endpoint_chatgpt_continue' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'com_endpoint_chatgpt_switch' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'com_endpoint_chatgpt_disconnect' })).toBeNull();
});
