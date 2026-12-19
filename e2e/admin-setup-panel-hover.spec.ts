import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// ADM-002 item 6 (#1281): on the setup screen the panel under the pointer gets the title card's gradient, starting from
// the theme's dark green (--setup-panel-hover); moving to another panel restores the first. At phone size (390x844, a
// touch screen) nothing changes. Nothing of our own server is faked (#733): the route sweep's stack runs the real
// server against a fresh, migrated Postgres database seeded with one tournament (`current`).

const expect = baseExpect.configure({ timeout: 15000 });
const SETUP = '/admin/t/current/setup';

const panel = (page: Page, name: string) => page.locator(`section.admin-panel[aria-label="${name}"]`);
const background = (section: Locator) => section.evaluate((el) => getComputedStyle(el).backgroundImage);
/** The theme's hover green as the browser writes a colour, so it can be found inside a computed gradient. */
const hoverGreen = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.color = 'var(--setup-panel-hover)';
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });

test.describe('hovered setup panel', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('ADM-002 AC6: the hovered panel turns green, moving to another panel restores the first, in the dark and light theme', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'tv-webkit', 'the hover effect is for a pointer screen (1920x1080)');
    await signInAdminPage(page, stack.fixture.web);
    // Without the 150 ms fade every read is the settled colour (the theme switch below fades the panel too otherwise);
    // this also covers the Default's "no fade under reduced motion".
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${stack.fixture.web}${SETUP}`);
    const details = panel(page, 'Nastavenie turnaja');
    const registration = panel(page, 'Nastavenie registrácie');
    const lifecycle = panel(page, 'Stav turnaja');
    await expect(details).toBeVisible();
    await expect(registration).toBeVisible();
    await page.mouse.move(0, 0);

    for (const theme of ['dark', 'light'] as const) {
      if (theme === 'light') {
        await page.evaluate(() => {
          document.documentElement.classList.remove('dark');
          document.documentElement.classList.add('light');
        });
      }
      const green = await hoverGreen(page);
      const before = await background(details);
      const rest = await background(registration);
      expect(before).not.toContain(green);
      expect(rest).not.toContain(green);
      const border = await details.evaluate((el) => getComputedStyle(el).borderColor);
      const box = await details.boundingBox();

      await details.getByRole('heading', { name: 'Nastavenie turnaja' }).hover();
      await expect.poll(() => background(details)).toContain(green);
      expect(await background(registration)).toBe(rest);
      // Item 6: only the background changes, never the border or the layout.
      expect(await details.evaluate((el) => getComputedStyle(el).borderColor)).toBe(border);
      expect(await details.boundingBox()).toEqual(box);

      await registration.getByRole('heading', { name: 'Nastavenie registrácie' }).hover();
      await expect.poll(() => background(registration)).toContain(green);
      await expect.poll(() => background(details)).toBe(before);

      // The title card's panel keeps its own look.
      const card = await background(lifecycle);
      await lifecycle.getByRole('heading', { name: 'Stav turnaja' }).hover();
      await expect.poll(() => background(registration)).toBe(rest);
      expect(await background(lifecycle)).toBe(card);
      await page.mouse.move(0, 0);
    }

    // Item 6 Default: keyboard focus inside a panel gives it the same background; the hovered panel wins.
    const green = await hoverGreen(page);
    const before = await background(details);
    await details.getByRole('textbox').first().focus();
    await expect.poll(() => background(details)).toContain(green);
    await registration.getByRole('heading', { name: 'Nastavenie registrácie' }).hover();
    await expect.poll(() => background(registration)).toContain(green);
    await expect.poll(() => background(details)).toBe(before);
  });

  test('ADM-002 AC6 Default: on the phone a tapped panel does not turn green', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'the phone check (390x844)');
    await signInAdminPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${SETUP}`);
    const details = panel(page, 'Nastavenie turnaja');
    const heading = details.getByRole('heading', { name: 'Nastavenie turnaja' });
    await expect(heading).toBeVisible();
    const green = await hoverGreen(page);
    const before = await background(details);
    await heading.tap();
    await page.waitForTimeout(300); // longer than the 150 ms fade
    expect(await background(details)).toBe(before);
    expect(await background(details)).not.toContain(green);
  });
});
