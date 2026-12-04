import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeepScoutPanel } from './DeepScoutPanel';

const RUN = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';
const PATH = `/api/scouting/runs/${RUN}/players/${PLAYER}/deep-scout`;

const completed = {
  status: 'completed',
  refusalReason: null,
  observations: [{ text: 'A central midfielder who links play between the lines.', sourceIds: ['S1'] }],
  sources: [{ id: 'S1', title: 'Profile page', url: 'https://news.example.test/a', publishedDate: null }],
  limitations: ['Only one source page was available.', 'Identity was matched on the player name and team only.'],
  searchCalls: 3,
  generatedAt: '2026-12-04T10:00:00.000Z',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Stubs the network boundary so the real client and contract parsing run. */
function stub(respond: () => Response) {
  const fetchMock = vi.fn(async () => respond());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DeepScoutPanel runId={RUN} playerId={PLAYER} />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('DeepScoutPanel', () => {
  it('makes no request on render: research starts only on an explicit click', () => {
    const fetchMock = stub(() => json({ data: completed, request_id: 'r' }));
    renderPanel();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Research on the web' })).toBeInTheDocument();
  });

  it('posts once to the deep-scout endpoint and shows cited observations, sources and limitations', async () => {
    const fetchMock = stub(() => json({ data: completed, request_id: 'r' }));
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Research on the web' }));

    expect(await screen.findByText(/Notes were written from the sources below/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toContain(PATH);
    expect(init.method).toBe('POST');

    expect(screen.getByText(/links play between the lines/)).toBeInTheDocument();
    expect(screen.getByText('[S1]')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Profile page' });
    expect(link).toHaveAttribute('href', 'https://news.example.test/a');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Only one source page was available.')).toBeInTheDocument();
  });

  it('describes a refusal in plain words and shows no notes', async () => {
    stub(() =>
      json({
        data: { ...completed, status: 'refused', refusalReason: 'gate_b_blocked', observations: [], sources: [] },
        request_id: 'r',
      }),
    );
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Research on the web' }));
    expect(await screen.findByText('Web research is not yet permitted for real player data.')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('explains when the feature is disabled on the server', async () => {
    stub(() => json({ error: { code: 'deep_scout_disabled', message: 'x' }, request_id: 'r' }, 503));
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Research on the web' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Web research is not enabled on this server.');
  });

  it('shows a fixed message on failure and never echoes server text', async () => {
    stub(() => json({ error: { code: 'internal_error', message: 'tvly-SECRET-LEAK stack trace' }, request_id: 'r' }, 500));
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Research on the web' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Web research could not be completed. Try again later.');
    expect(alert.textContent ?? '').not.toMatch(/SECRET|stack/);
  });

  it('rejects a response that breaks the shared contract, such as a non-https source URL', async () => {
    stub(() =>
      json({
        data: { ...completed, sources: [{ id: 'S1', title: 'x', url: 'javascript:alert(1)', publishedDate: null }] },
        request_id: 'r',
      }),
    );
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Research on the web' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
