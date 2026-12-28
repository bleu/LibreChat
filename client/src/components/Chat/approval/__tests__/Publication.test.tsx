import { render, screen } from '@testing-library/react';
import PublicationReview from '../PublicationReview';
import PublicationStatus from '../PublicationStatus';
import { PUBLISH } from '../publication';

const proposal = {
  source: 'Novos  compradores.xlsx',
  version_id: 'v1',
  destination: 'G:\\TESTES\\A  B\\Copia  revisada.xlsx',
  size: 14336,
  sha256: 'a'.repeat(64),
};

const review = {
  approval: { actionId: 'action', allowed_decisions: ['approve', 'reject'] as const },
  toolCallId: 'call',
  locked: false,
  submit: jest.fn(),
};

function renderReview(args: string | Record<string, unknown>, truncated = false) {
  return render(
    <PublicationReview
      {...review}
      approval={{ ...review.approval, allowed_decisions: [...review.approval.allowed_decisions] }}
      args={args}
      preview={{ body: JSON.stringify(args), truncated }}
    />,
  );
}

test.each([
  ['invalid JSON', '{'],
  ['a relative destination', { ...proposal, destination: 'TESTES\\copia.xlsx' }],
  ['control characters in the path', { ...proposal, destination: 'G:\\TEST\u202eES\\copia.xlsx' }],
  ['an unsupported extension', { ...proposal, source: 'program.exe' }],
  ['a missing file size', { ...proposal, size: undefined }],
  ['an invalid checksum', { ...proposal, sha256: 'invalid' }],
  ['an invalid version', { ...proposal, version_id: '../other' }],
  ['an unexpected proof', { ...proposal, proof: 'unexpected' }],
])('blocks saving a preview with %s', (_label, args) => {
  renderReview(args);
  expect(screen.getByRole('button', { name: 'Save to server' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Show technical details' })).not.toBeInTheDocument();
});

test('blocks saving a truncated preview even when the arguments are valid', () => {
  renderReview(proposal, true);
  expect(screen.getByRole('button', { name: 'Save to server' })).toBeDisabled();
});

test('shows the exact name and folder, including consecutive spaces', () => {
  renderReview(JSON.stringify(proposal));
  for (const value of [proposal.source, 'G:\\TESTES\\A  B\\', 'Copia  revisada.xlsx']) {
    expect(screen.getByText(value, { normalizer: (text) => text })).toBeVisible();
  }
  expect(screen.getByRole('button', { name: 'Save to server' })).toBeEnabled();
});

test.each([
  ['version', { version_id: 'v2' }],
  ['destination', { destination: 'G:\\TESTES\\A B\\Copia  revisada.xlsx' }],
  ['checksum', { sha256: 'b'.repeat(64) }],
  ['source', { source: 'Outro.xlsx' }],
  ['size', { size: 10 }],
  ['publication time', { published_at: undefined }],
  ['service status', { status: 'pending' }],
])('withholds success when the %s does not confirm the reviewed file', (_label, change) => {
  const output = JSON.stringify({ ...proposal, status: 'publicado', published_at: 1, ...change });
  render(<PublicationStatus call={{ name: PUBLISH, args: proposal, output }} running={false} />);
  expect(screen.getByRole('status')).toHaveTextContent(
    'The service has not confirmed the publication.',
  );
});

test('shows success and the exact destination after a matching service result', () => {
  const output = JSON.stringify({ ...proposal, status: 'publicado', published_at: 1 });
  render(<PublicationStatus call={{ name: PUBLISH, args: proposal, output }} running={false} />);
  expect(screen.getByRole('status').textContent).toBe(`File saved to ${proposal.destination}`);
});

test('accepts a confirmed legacy publication without a version when the input used null', () => {
  const args = { ...proposal, version_id: null };
  const output = JSON.stringify({
    ...args,
    version_id: undefined,
    status: 'publicado',
    published_at: 1,
  });
  render(<PublicationStatus call={{ name: PUBLISH, args, output }} running={false} />);
  expect(screen.getByRole('status').textContent).toBe(`File saved to ${proposal.destination}`);
});
