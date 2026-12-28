import { expect, test } from '@playwright/test';
import { cleanupAgent, closeMobileDrawer } from '../agents.helpers';
import {
  composerApprovalPanel,
  clearApprovalInvocations,
  createAndSelectApprovalAgent,
  expectApprovalInvocationCount,
  isResumeRequest,
  uniqueLabel,
} from '../approvals.helpers';
import { messagesView, sendMessage } from '../helpers';

test('COR-836 publication approval preview and change', async ({ page }, info) => {
  test.setTimeout(process.env.COR836_PREVIEW === '1' ? 0 : 120_000);
  const agent = await createAndSelectApprovalAgent(page, {
    server: 'publication',
    tool: 'publish_file_mcp_publication',
    name: 'Corbellini — publicação simulada',
    additionalTools: ['preview_publication_mcp_publication'],
  });

  try {
    await closeMobileDrawer(page);
    const response = await sendMessage(
      page,
      'Salve Novos_compradores_R2.xlsx na pasta de testes da publicação.',
    );
    expect(response.ok()).toBeTruthy();

    const panel = composerApprovalPanel(page);
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await page.waitForURL(/\/c\/(?!new)/);
    await page.evaluate(() => {
      localStorage.setItem('lang', JSON.stringify('pt-BR'));
      document.cookie = 'lang=pt-BR; path=/';
    });
    await page.reload();
    await expect(panel.getByRole('heading', { name: 'Salvar arquivo no servidor?' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(panel).toContainText('Novos_compradores_R2.xlsx');
    await expect(panel).toContainText('Planilha do Excel · 14 KB');
    await expect(panel).toContainText('G:\\TESTES\\Publicacao\\');
    await expect(panel.getByText('publish_file_mcp_publication', { exact: true })).toBeHidden();
    const details = panel.getByRole('button', { name: 'Ver detalhes técnicos' });
    const content = panel.locator('[data-state][id]').filter({
      has: page.getByText('publish_file_mcp_publication', { exact: true }),
    });
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await details.focus();
    await details.press('Enter');
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(content).toHaveCSS('animation-name', 'collapsible-down');
    await expect(panel.getByText('publish_file_mcp_publication', { exact: true })).toBeVisible();
    await expect(panel).toContainText('a'.repeat(64));
    await content.evaluate((element) =>
      Promise.all(element.getAnimations().map((animation) => animation.finished)).then(
        () => undefined,
      ),
    );
    await details.press('Space');
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    await expect(panel.getByText('publish_file_mcp_publication', { exact: true })).toBeHidden();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const paint = () =>
      page.evaluate(async () => {
        for (let index = 0; index < 5; index++) {
          await new Promise(requestAnimationFrame);
        }
      });
    await paint();
    await details.press('Enter');
    await expect(content).toHaveCSS('animation-name', 'none');
    await paint();
    await details.press('Space');
    await expect(content).toBeHidden();
    await paint();
    await details.click();
    await panel.screenshot({ path: info.outputPath('cor-836-details.png') });
    await details.click();
    await details.blur();

    const screenshot = info.outputPath('cor-836.png');
    await panel.screenshot({ path: screenshot, animations: 'disabled' });
    await info.attach('COR-836 approval panel', { path: screenshot, contentType: 'image/png' });

    const desktop = page.viewportSize();
    if (desktop) {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(
        panel.getByRole('button', { name: 'Salvar no servidor', exact: true }),
      ).toBeVisible();
      await panel.screenshot({ path: info.outputPath('cor-836-mobile.png') });
      await page.setViewportSize(desktop);
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    if (process.env.COR836_PREVIEW === '1') {
      await page.pause();
      return;
    }

    await panel.getByRole('button', { name: 'Solicitar alteração' }).click();
    const send = panel.getByRole('button', { name: 'Enviar pedido de alteração' });
    await expect(send).toBeDisabled();
    await panel
      .getByRole('textbox', { name: 'O que você quer alterar?' })
      .fill('Mude para Revisoes e renomeie a cópia.');
    await page.route('**/api/agents/chat/resume', (route) => route.fulfill({ status: 503 }), {
      times: 1,
    });
    await send.click();
    await expect(panel.getByRole('alert')).toContainText('Ocorreu um erro ao enviar sua decisão.');
    await expect(panel.getByRole('textbox')).toHaveValue('Mude para Revisoes e renomeie a cópia.');
    const [rejection] = await Promise.all([page.waitForRequest(isResumeRequest), send.click()]);
    const first = rejection.postDataJSON();
    expect(first.decisions[0]).toMatchObject({
      decision: 'reject',
      reason: 'Mude para Revisoes e renomeie a cópia.',
    });
    await expect(panel).toContainText('Compradores_revisado.xlsx', { timeout: 30_000 });
    const folder = panel.locator('dd').first();
    await expect(folder).toHaveCSS('white-space', 'pre-wrap');
    expect(await folder.textContent()).toContain('Planilhas  revisadas');
    await expect(page.getByText(/^Arquivo salvo em/)).toHaveCount(0);
    const [approval] = await Promise.all([
      page.waitForRequest(isResumeRequest),
      panel.getByRole('button', { name: 'Salvar no servidor', exact: true }).click(),
    ]);
    const second = approval.postDataJSON();
    expect(second.actionId).not.toBe(first.actionId);
    expect(second.decisions).toEqual([{ tool_call_id: expect.any(String), decision: 'approve' }]);
    const saved = page.getByText(/^Arquivo salvo em .*Compradores_revisado\.xlsx$/);
    await expect(saved).toBeVisible({
      timeout: 30_000,
    });
    await expect(saved).toHaveCSS('white-space', 'pre-wrap');
    expect(await saved.textContent()).toContain('Planilhas  revisadas');
  } finally {
    await cleanupAgent(page, agent);
  }
});

for (const collision of [false, true]) {
  test(`COR-836 ${collision ? 'collision' : 'cancel'}`, async ({ page }) => {
    test.setTimeout(90_000);
    const version = `e2e-cor-836-${uniqueLabel()}`;
    const agent = await createAndSelectApprovalAgent(page, {
      server: 'publication',
      tool: 'publish_file_mcp_publication',
      name: 'Corbellini — publicação simulada',
      additionalTools: ['preview_publication_mcp_publication'],
    });
    try {
      await closeMobileDrawer(page);
      const response = await sendMessage(
        page,
        `Salve Novos_compradores_R2.xlsx na pasta de testes da publicação. ${version}${collision ? ' Colisao' : ''}`,
      );
      expect(response.ok()).toBeTruthy();
      const button = composerApprovalPanel(page).getByRole('button', {
        name: collision ? 'Save to server' : 'Cancel',
        exact: true,
      });
      const [request] = await Promise.all([page.waitForRequest(isResumeRequest), button.click()]);
      expect(request.postDataJSON().decisions).toEqual([
        { tool_call_id: expect.any(String), decision: collision ? 'approve' : 'reject' },
      ]);
      await expect(
        page.getByText(collision ? /^This destination already exists/ : 'Publication cancelled.'),
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText(/^File saved to/)).toHaveCount(0);
      await expect(messagesView(page).getByText('Pedido de publicação encerrado.')).toBeVisible({
        timeout: 30_000,
      });
      await expectApprovalInvocationCount(version, collision ? 1 : 0);
    } finally {
      clearApprovalInvocations(version);
      await cleanupAgent(page, agent);
    }
  });
}
