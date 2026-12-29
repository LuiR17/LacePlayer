import { expect, test } from '@playwright/test';

test('navigates from splash to library, player, and settings', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/splash$/);

  await page.waitForURL(/\/library$/, { timeout: 5000 });
  await expect(page.getByRole('button', { name: /TEMAS/ })).toBeVisible();
  await expect(page.locator('.splash')).toBeHidden();

  await page.getByRole('button', { name: 'Reproductor' }).click();
  await expect(page).toHaveURL(/\/player/);
  await expect(page.getByRole('button', { name: 'Minimizar reproductor' })).toBeVisible();

  await page.getByRole('button', { name: 'Ajustes' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('heading', { name: 'AJUSTES' })).toBeVisible();

  await page.getByRole('button', { name: 'Música' }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.getByRole('button', { name: /TEMAS/ })).toBeVisible();
});
