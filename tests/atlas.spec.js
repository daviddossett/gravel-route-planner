// @ts-check
// Browser smoke tests for Gravel Atlas (variants/atlas). Run with `npm test`.
const { test, expect } = require("@playwright/test");

const PAGE = "/variants/atlas/index.html";

// Routes only run in some months (none in Dec–Feb), and the month filter defaults to
// today's month. Pin the date so the suite doesn't go red every winter.
const FIXED_DATE = new Date("2026-07-15T12:00:00");

// Map tiles and CDN assets depend on the network; their failures aren't app bugs.
function isNetworkNoise(msg) {
  const text = msg.text();
  const url = msg.location().url || "";
  return /Failed to load resource|net::ERR_/.test(text) || /tile\.opentopomap\.org/.test(url + text);
}

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isNetworkNoise(msg)) errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

// On phones the route list is an overlay behind the "Routes" button.
test("Saved and Ridden marks export to JSON and import back, and bad files change nothing", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#list .route").first()).toBeAttached();
  await page.locator("#save").click();
  await page.locator("#ridden").click();
  const id = await page.evaluate(() => JSON.parse(localStorage.getItem("atlas.saved"))[0]);
  await openList(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#export-marks").click()]);
  expect(download.suggestedFilename()).toBe("gravel-atlas-routes.json");
  const exported = JSON.parse(require("fs").readFileSync(await download.path(), "utf8"));
  expect(exported).toEqual({ version: 1, saved: [id], ridden: [id], notes: {} });

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#saved-toggle")).toBeHidden();
  await page.locator("#import-file").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 1, saved: [id, "nope", 7], ridden: [id] })) });
  await expect(page.locator("#saved-toggle")).toHaveText("Saved (1)");
  await expect(page.locator("#list .saved-tag")).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem("atlas.saved"))).toBe(JSON.stringify([id]));

  await page.locator("#import-file").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from("not json") });
  await expect(page.locator("#toast")).toContainText("Nothing changed");
  await expect(page.locator("#saved-toggle")).toHaveText("Saved (1)");
});

test("private route notes persist, mark the list row, and round-trip through backup", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#list .route").first()).toBeAttached();
  const note = "Gate code 1234 <b>x</b>";
  await page.locator("#route-notes").fill(note);
  const id = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("atlas.notes")))[0]);
  await expect(page.locator("#list .route", { hasText: "Has notes" })).toHaveCount(1);
  await expect(page.locator("#list b")).toHaveCount(await page.locator("#list .route .nums b").count());
  await page.reload();
  await expect(page.locator("#route-notes")).toHaveValue(note);

  await openList(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#export-marks").click()]);
  const exported = JSON.parse(require("fs").readFileSync(await download.path(), "utf8"));
  expect(exported.notes).toEqual({ [id]: note });

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator("#import-file").setInputFiles({ name: "n.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 1, saved: [], ridden: [], notes: { [id]: "other", nope: "x" } })) });
  await expect(page.locator("#toast")).toContainText("1 note");
  await expect(page.locator("#route-notes")).toHaveValue("other");
  // Existing notes are kept when an import differs.
  await page.locator("#import-file").setInputFiles({ name: "n2.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 1, saved: [], ridden: [], notes: { [id]: "different" } })) });
  await expect(page.locator("#toast")).toContainText("Kept your existing text");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("atlas.notes")))).toEqual({ [id]: "other" });
  // Old backups without notes still import.
  await page.locator("#import-file").setInputFiles({ name: "old.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 1, saved: [id], ridden: [] })) });
  await expect(page.locator("#saved-toggle")).toHaveText("Saved (1)");

  await page.locator("#route-notes").fill("");
  expect(await page.evaluate(() => localStorage.getItem("atlas.notes"))).toBeNull();
  await expect(page.locator("#list .route", { hasText: "Has notes" })).toHaveCount(0);
});

async function openList(page) {
  const toggle = page.locator("#panel-toggle");
  if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: FIXED_DATE });
});

test("saving and marking a route ridden restyles its map pin", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#save")).toBeVisible();
  const pin = page.locator(".start-pin.on");
  await expect(pin).toHaveCount(1);
  await expect(pin).not.toHaveClass(/saved/);
  await page.locator("#save").click();
  await expect(pin).toHaveClass(/saved/);
  await page.locator("#ridden").click();
  await expect(pin).toHaveClass(/ridden/);
  const rust = await page.evaluate(() => {
    const t = document.createElement("i");
    t.style.color = "var(--rust)";
    document.body.append(t);
    const c = getComputedStyle(t).color;
    t.remove();
    return c;
  });
  await expect(pin).toHaveCSS("border-top-color", rust);
  await page.locator("#save").click();
  await expect(pin).not.toHaveClass(/saved/);
});

test("demo loads with routes, a visible drawer, and Esc closes it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${PAGE}?demo`);

  await expect(page.locator("#list .route").first()).toBeAttached();

  const drawer = page.locator("#drawer");
  await expect(drawer).toHaveClass(/\bopen\b/);
  await expect(drawer.locator("h2")).not.toBeEmpty();

  // The drawer must be what's actually painted where it sits, not covered by the list or map.
  const covered = await drawer.evaluate((d) => {
    const r = d.getBoundingClientRect();
    const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
    const left = Math.max(r.left, 0), right = Math.min(r.right, innerWidth);
    if (bottom - top < 20 || right - left < 20) return [`drawer is off screen (${JSON.stringify(r)})`];
    const x = (left + right) / 2;
    const describe = (el) => el ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
      (typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).join(".") : "") : "nothing";
    return [0.25, 0.5, 0.75].flatMap((f) => {
      const y = top + (bottom - top) * f;
      const hit = document.elementFromPoint(x, y);
      return hit && d.contains(hit) ? [] : [`(${Math.round(x)}, ${Math.round(y)}) hits ${describe(hit)}`];
    });
  });
  expect(covered, "drawer should be the topmost element at its own position").toEqual([]);

  await page.keyboard.press("Escape");
  await expect(drawer).not.toHaveClass(/\bopen\b/);

  expect(errors, "page and console errors").toEqual([]);
});

test("drawer says in plain text whether the route is in season today", async ({ page }) => {
  await page.clock.setSystemTime(FIXED_DATE);
  await page.goto(`${PAGE}?demo&route=gales-creek`);
  await expect(page.locator("#drawer #season-now")).toHaveText("In season now (through November)");
  await page.goto(`${PAGE}?demo&route=fort-rock`);
  await expect(page.locator("#drawer #season-now")).toHaveText("Out of season \u2014 next window starts September");
  await page.clock.setSystemTime(new Date("2026-12-15T12:00:00"));
  await page.goto(`${PAGE}?demo&route=gales-creek`);
  await expect(page.locator("#drawer #season-now")).toHaveText("Out of season \u2014 next window starts April");
});

test("drawer season strip fills one cell per season month and outlines the filter month", async ({ page }) => {
  await page.goto(`${PAGE}?demo&month=7`);
  const strip = page.locator("#drawer .season-strip");
  await expect(strip).toHaveAttribute("role", "img");
  await expect(strip).toHaveAttribute("aria-label", /^In season: /);
  const months = await page.evaluate(() => {
    const name = document.querySelector("#drawer h2").textContent.trim();
    return window.PNW_ROUTES.find((r) => r.name === name).months;
  });
  await expect(strip.locator("span.on")).toHaveCount(months.length);
  await expect(strip.locator("span.sel")).toHaveCount(1);
});

test("web app manifest and icons are linked and served", async ({ page, request }) => {
  await page.goto(PAGE);
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBe("manifest.webmanifest");
  const base = new URL(href, page.url());
  const res = await request.get(base.href);
  expect(res.ok()).toBe(true);
  const manifest = JSON.parse(await res.text());
  expect(manifest.display).toBe("standalone");
  expect(manifest.name).toBe("Gravel Atlas");
  expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  for (const icon of manifest.icons) expect((await request.get(new URL(icon.src, base).href)).ok(), icon.src).toBe(true);
  const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect((await request.get(new URL(touch, page.url()).href)).ok()).toBe(true);
});

test("route list still renders offline after the first visit", async ({ page, context }) => {
  const errors = watchErrors(page);
  await page.goto(PAGE);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();

  // Wait until the service worker controls the page and has saved the route data.
  await expect.poll(() => page.evaluate(async () => {
    if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return "no controlling service worker";
    return (await caches.match(new URL("../../data/routes.js", location.href).href)) ? "ready" : "routes.js not cached";
  }), { message: "service worker should control the page and cache the route data", timeout: 10_000 }).toBe("ready");

  await context.setOffline(true);
  try {
    // Prove the network is really gone, including for the service worker.
    const reachable = await page.evaluate(() => fetch("/README.md", { cache: "no-store" }).then(() => true, () => false));
    expect(reachable, "uncached files should fail to load while offline").toBe(false);

    await page.reload();
    await openList(page);
    await expect(page.locator("#list .route").first()).toBeVisible();
    await expect(page.locator("#net-status")).toContainText("Offline");
  } finally {
    await context.setOffline(false);
  }

  expect(errors, "page and console errors").toEqual([]);
});

test("empty state keeps the listbox free of non-option children and reset works", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();

  await page.locator("#dist").fill("25");
  await page.locator("#gain").fill("1500");
  await page.locator("#grav").fill("100");
  await expect(page.locator("#empty")).toBeVisible();
  expect(await page.locator("#list").getAttribute("role")).toBe("listbox");
  expect(await page.locator("#list > :not([role=option])").count()).toBe(0);

  await page.locator("#reset2").click();
  await expect(page.locator("#empty")).toBeHidden();
  await expect(page.locator("#list .route").first()).toBeVisible();
  await expect(page.locator("#count")).toHaveText(/^(\d+) of \1 routes$/);
});

test("Max fun type filter limits the list, round-trips through the URL and resets", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();
  await expect(page.locator("#fun")).toHaveValue("5");
  await expect(page.locator("#fun-out")).toHaveText("any");
  const total = await page.locator("#list .route").count();
  const labels = () => page.locator("#list .route .fun").allTextContents();

  await page.locator("#fun").fill("2");
  await expect(page.locator("#fun-out")).toHaveText("≤ Cruisy");
  const shown = await labels();
  expect(shown.length).toBeGreaterThan(0);
  expect(shown.length).toBeLessThan(total);
  for (const l of shown) expect(["Chill", "Cruisy"]).toContain(l);
  expect(page.url()).toContain("fun=2");

  await page.goto(PAGE + "?fun=2");
  await openList(page);
  await expect(page.locator("#fun")).toHaveValue("2");
  expect(await labels()).toEqual(shown);

  await page.goto(PAGE + "?fun=bogus");
  await expect(page.locator("#fun")).toHaveValue("5");

  await page.goto(PAGE + "?fun=2");
  await openList(page);
  await page.locator("#reset").click();
  await expect(page.locator("#fun")).toHaveValue("5");
  expect(page.url()).not.toContain("fun=");
});

test("Route type filter limits the list, round-trips through the URL and resets", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();
  await expect(page.locator("#type")).toHaveValue("all");
  const total = await page.locator("#list .route").count();
  const kinds = () => page.locator("#list .route .where").evaluateAll((els) => els.map((e) => e.textContent.split(" · ")[0].trim()));

  await page.locator("#type").selectOption("loop");
  await expect(page.locator("#list .route")).not.toHaveCount(total);
  const shown = await kinds();
  expect(shown.length).toBeGreaterThan(0);
  for (const k of shown) expect(k).toBe("Loop");
  expect(page.url()).toContain("type=loop");

  await page.goto(PAGE + "?type=loop");
  await openList(page);
  await expect(page.locator("#type")).toHaveValue("loop");
  expect(await kinds()).toEqual(shown);

  await page.goto(PAGE + "?type=bogus");
  await expect(page.locator("#type")).toHaveValue("all");

  await page.goto(PAGE + "?type=loop");
  await openList(page);
  await page.locator("#reset").click();
  await expect(page.locator("#type")).toHaveValue("all");
  expect(page.url()).not.toContain("type=");
});

test("Region options show static route counts and keep plain values", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  const opts = await page.locator("#region option").evaluateAll((els) => els.map((e) => ({ value: e.value, text: e.textContent })));
  const counts = await page.evaluate(() => {
    const c = {};
    window.PNW_ROUTES.forEach((r) => { if (r.region) c[r.region] = (c[r.region] || 0) + 1; });
    return { c, total: window.PNW_ROUTES.length };
  });
  expect(opts[0]).toEqual({ value: "all", text: `Any (${counts.total})` });
  expect(opts.length - 1).toBe(Object.keys(counts.c).length);
  for (const o of opts.slice(1)) expect(o.text).toBe(`${o.value} (${counts.c[o.value]})`);
  await page.locator("#region").selectOption("Cascades");
  expect((await page.locator("#region option").first().textContent())).toBe(`Any (${counts.total})`);
});

test("Region filter limits the list, round-trips through the URL and resets", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();
  await expect(page.locator("#region")).toHaveValue("all");
  const total = await page.locator("#list .route").count();
  const regions = () => page.locator("#list .route .where").evaluateAll((els) => els.map((e) => e.textContent.split(" · ")[1].split(",")[0].trim()));

  await page.locator("#region").selectOption("Cascades");
  await expect(page.locator("#list .route")).not.toHaveCount(total);
  const shown = await regions();
  expect(shown.length).toBeGreaterThan(0);
  for (const k of shown) expect(k).toBe("Cascades");
  expect(page.url()).toContain("region=Cascades");

  await page.goto(PAGE + "?region=Cascades");
  await openList(page);
  await expect(page.locator("#region")).toHaveValue("Cascades");
  expect(await regions()).toEqual(shown);

  await page.goto(PAGE + "?region=Bogus");
  await expect(page.locator("#region")).toHaveValue("all");

  await page.goto(PAGE + "?region=Cascades");
  await openList(page);
  await page.locator("#reset").click();
  await expect(page.locator("#region")).toHaveValue("all");
  expect(page.url()).not.toContain("region=");
});

test("sort control reorders the route list", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();
  const miles = async () => page.locator("#list .route .nums b:first-child").allTextContents().then((a) => a.map(Number));

  await page.locator("#sort").selectOption("miles");
  const byMiles = await miles();
  expect(byMiles.length).toBeGreaterThan(1);
  expect(byMiles).toEqual([...byMiles].sort((a, b) => a - b));

  await page.locator("#sort").selectOption("drive");
  expect(await miles()).not.toEqual(byMiles);

  await page.locator("#sort").selectOption("gravel");
  const gravel = await page.evaluate(() => [...document.querySelectorAll("#list .route")].map((r) => r.dataset.id));
  const pct = await page.evaluate((ids) => ids.map((id) => window.PNW_ROUTES.find((r) => r.id === id).gravel), gravel);
  expect(pct).toEqual([...pct].sort((a, b) => b - a));
});

test("Longest distance and Most climbing sort descending", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();
  for (const [key, field] of [["miles-desc", "miles"], ["gain-desc", "gain"]]) {
    await page.locator("#sort").selectOption(key);
    await expect.poll(() => new URL(page.url()).searchParams.get("sort")).toBe(key);
    const vals = await page.evaluate((f) => [...document.querySelectorAll("#list .route")].map((r) => window.PNW_ROUTES.find((x) => x.id === r.dataset.id)[f]), field);
    expect(vals.length).toBeGreaterThan(1);
    expect(vals[0]).toBe(Math.max(...vals));
    expect(vals).toEqual([...vals].sort((a, b) => b - a));
    await page.goto(`${PAGE}?month=any&sort=${key}`);
    await expect(page.locator("#sort")).toHaveValue(key);
    await openList(page);
  }
});

test("Steepest per mile sort shows the climbing rate on rows and follows Units", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const nums = page.locator("#list .route .nums").first();
  await expect(nums).not.toContainText("/mi");
  await page.locator("#sort").selectOption("steep");
  await expect(nums).toContainText(/~\d+ ft\/mi/);
  await page.locator("#units").selectOption("metric");
  await expect(nums).toContainText(/~\d+ m\/km/);
  await page.locator("#sort").selectOption("drive");
  await expect(page.locator("#list .route .nums").first()).not.toContainText(/\/km|\/mi/);
});

test("on phones the route list is a toggleable overlay over a full-height map", async ({ page }) => {
  test.skip(!(page.viewportSize() && page.viewportSize().width <= 760), "phone layout only");
  await page.goto(PAGE);
  const toggle = page.locator("#panel-toggle");
  await expect(page.locator("#list")).toBeHidden();
  const mapBox = await page.locator("#map").boundingBox();
  expect(mapBox.height).toBeGreaterThan(page.viewportSize().height - 2);

  // The toggle must be a real touch target painted above the map tiles (stand in a tile-sized block for them) and the open list.
  const onTop = () => toggle.evaluate((el) => {
    const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { w: r.width, h: r.height, onTop: !!hit && el.contains(hit) };
  });
  await expect(toggle).toHaveAttribute("aria-controls", "panel");
  await page.locator("#map .leaflet-tile-pane").evaluate((pane) => {
    pane.append(Object.assign(document.createElement("div"), { style: "position:absolute;left:-2000px;top:-2000px;width:4000px;height:4000px;background:#fff;pointer-events:auto" }));
  });
  const closed = await onTop();
  expect(closed.onTop, "Routes toggle should not be covered by the map").toBe(true);
  expect(Math.min(closed.w, closed.h)).toBeGreaterThanOrEqual(44);

  await toggle.click();
  await expect(page.locator("#list .route").first()).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect((await onTop()).onTop, "toggle should stay visible over the open list").toBe(true);
  await expect(page.locator("#theme")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.locator("#list")).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  await page.locator("#list .route").first().click();
  await expect(page.locator("#list")).toBeHidden();
  await expect(page.locator("#drawer")).toHaveClass(/\bopen\b/);
});

test("theme picker switches themes and remembers the choice", async ({ page }) => {
  await page.clock.setFixedTime(FIXED_DATE);
  await page.goto(`${PAGE}?demo`);
  await openList(page);
  await page.locator("#theme").selectOption("midnight");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "midnight");
  await page.reload();
  await expect(page.locator("#theme")).toHaveValue("midnight");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "midnight");
});

test("IDE themes apply and set dark mode flag", async ({ page }) => {
  await page.clock.setFixedTime(FIXED_DATE);
  await page.goto(`${PAGE}?demo`);
  await openList(page);
  for (const [theme, dark] of [["dracula", "1"], ["solarizedlight", "0"], ["tokyonight", "1"]]) {
    await page.locator("#theme").selectOption(theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.locator("html")).toHaveAttribute("data-dark", dark);
  }
});

test("saving a route keeps it across reloads and the Saved filter narrows the list", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeAttached();
  const total = await rows.count();
  await expect(page.locator("#saved-toggle")).toBeHidden();

  const save = page.locator("#save");
  await expect(save).toHaveAttribute("aria-pressed", "false");
  await save.click();
  await expect(save).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#list .saved-tag")).toHaveCount(1);

  await page.reload();
  const toggle = page.locator("#saved-toggle");
  await expect(toggle).toHaveText("Saved (1)");
  await page.keyboard.press("Escape"); // close the route drawer
  await openList(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(1);

  await page.locator("#reset").click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(await rows.count()).toBeGreaterThan(total - 1);
});

test("printing shows only the route drawer, not the map or list", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#drawer.open")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#drawer h2")).toBeVisible();
  await expect(page.locator("#pack")).toBeVisible();
  await expect(page.locator("#map")).toBeHidden();
  await expect(page.locator("#list")).toBeHidden();
  await expect(page.locator("#drawer .close")).toBeHidden();
});

test("state and month filters narrow the list and the count", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();

  await page.locator("#months button[aria-label=January]").click();
  await expect(page.locator("#month-out")).toHaveText("January");
  await expect(page.locator("#empty")).toBeVisible();

  // Clicking the active month again clears it.
  await page.locator("#months button[aria-label=January]").click();
  await expect(page.locator("#month-out")).toHaveText("Any month");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();

  await page.locator('#state button[data-v="WA"]').click();
  await expect(page.locator('#state button[data-v="WA"]')).toHaveAttribute("aria-pressed", "true");
  await expect(rows.first()).toBeVisible();
  await expect(rows.locator(".where", { hasText: ", OR" })).toHaveCount(0);
  const wa = await rows.count();
  expect(wa).toBeGreaterThan(0);
  expect(wa).toBeLessThan(total);
  await expect(page.locator("#count")).toHaveText(new RegExp(`^${wa} of \\d+ routes$`));
});

test("search box narrows the list, lands in the URL, restores from it and resets", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();
  const box = page.getByRole("searchbox", { name: "Search routes" });
  expect((await box.boundingBox()).height).toBeGreaterThanOrEqual(24);

  await box.fill("  IRON horse ");
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThan(total);
  await expect(rows.first()).toContainText(/iron horse/i);
  await expect(page.locator("#count")).toHaveText(new RegExp(`^${n} of ${total} routes$`));
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("IRON horse");

  await box.fill("zzzz-no-such-route");
  await expect(page.locator("#empty")).toBeVisible();

  await page.reload();
  await openList(page);
  await expect(box).toHaveValue("zzzz-no-such-route");
  await page.locator("#reset2").click();
  await expect(box).toHaveValue("");
  await expect(rows).toHaveCount(total);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
});

test("search also matches a route's area", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const rows = page.locator("#list .route");
  await page.getByRole("searchbox", { name: "Search routes" }).fill("siuslaw");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Mary's Peak Backside");
});

test("search matches apostrophes when they are omitted from the query", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const rows = page.locator("#list .route");
  const box = page.getByRole("searchbox", { name: "Search routes" });

  await box.fill("mary's peak");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Mary's Peak Backside");
  await box.fill("marys peak");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Mary's Peak Backside");
  await expect(box).toHaveValue("marys peak");
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("marys peak");
});

test("search also matches reward stops", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const rows = page.locator("#list .route");
  const box = page.getByRole("searchbox", { name: "Search routes" });
  await expect(box).toHaveAttribute("placeholder", /reward.*press \//);
  await box.fill("TAPROOM");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Gales Creek to Reehers Loop" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Capitol Forest Ridge Loop" })).toHaveCount(1);
  await box.fill("pie");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Mary's Peak Backside" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Big Summit Prairie" })).toHaveCount(1);
});

test("units toggle shows km and m in filters, list and drawer, and leaves the URL alone", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const first = page.locator("#list .route").first();
  await expect(first.locator(".nums")).toContainText(/mi · .*ft/);
  await expect(page.locator("#dist-out")).toContainText("mi");
  await first.click();
  await expect(page.locator("#drawer .stats")).toContainText("miles");
  const url = page.url();

  await openList(page);
  await page.locator("#units").selectOption("metric");
  await expect(first.locator(".nums")).toContainText(/km · .*m\b/);
  await expect(first.locator(".nums")).not.toContainText(" mi ");
  await expect(page.locator("#dist-out")).toContainText("km");
  await expect(page.locator("#gain-out")).toContainText(/ m$/);
  await expect(page.locator("#drawer .stats")).toContainText("kilometers");
  await expect(page.locator("#drawer .stats")).not.toContainText("miles");
  await expect(page.locator("#drawer .profile svg")).toHaveAttribute("aria-label", /meters$/);
  expect(page.url()).toBe(url);
  expect(await page.locator("#dist").inputValue()).toBe("70");

  await page.reload();
  await expect(page.locator("#units")).toHaveValue("metric");
  await expect(page.locator("#dist-out")).toContainText("km");
});

test("map scale bar follows the Units setting", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  const scale = page.locator(".leaflet-control-scale-line");
  await expect(scale).toHaveCount(1);
  await expect(scale.first()).toHaveText(/\d+ (mi|ft)$/);
  await openList(page);
  await page.locator("#units").selectOption("metric");
  await expect(scale.first()).toHaveText(/\d+ (km|m)$/);
  await page.locator("#units").selectOption("imperial");
  await expect(scale.first()).toHaveText(/\d+ (mi|ft)$/);

  const a = await scale.first().boundingBox();
  const b = await page.locator(".leaflet-control-attribution").boundingBox();
  const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  expect(apart).toBe(true);
});

test("drive origin changes the listed drive times and is remembered", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const nums = page.locator("#list .route .nums");
  await expect(nums.first()).toContainText("from SEA");

  await page.locator('#origin button[data-v="pdx"]').click();
  await expect(nums.first()).toContainText("from PDX");
  await expect(nums.filter({ hasText: "from SEA" })).toHaveCount(0);

  await page.goto(`${PAGE}?month=any`);
  await expect(page.locator('#origin button[data-v="pdx"]')).toHaveAttribute("aria-pressed", "true");
  await expect(nums.first()).toContainText("from PDX");
});

test("drawer shows both drive times regardless of origin", async ({ page }) => {
  await page.goto(`${PAGE}?route=iron-horse&month=any&origin=sea`);
  const drive = page.locator("#drawer dt").filter({ hasText: /^Drive$/ }).locator("+ dd");
  await expect(drive).toHaveText("Seattle 48m · Portland 3h 48m");
  await expect(page.locator("#est")).toContainText("plus 48m driving each way from SEA");

  for (const origin of ["pdx", "any"]) {
    await openList(page);
    await page.locator(`#origin button[data-v="${origin}"]`).click();
    const toggle = page.locator("#panel-toggle");
    if (await toggle.isVisible()) await toggle.click();
    await expect(page.locator("#drawer")).toHaveClass(/\bopen\b/);
    await expect(drive).toHaveText("Seattle 48m · Portland 3h 48m");
  }
  await expect(page.locator("#est")).toContainText("plus 48m driving each way from SEA");
});

test("route rows show drive time as hours and minutes, not decimals", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const texts = await page.locator("#list .route .nums").allTextContents();
  expect(texts.length).toBeGreaterThan(0);
  for (const t of texts) expect(t).toMatch(/(\d+h( \d+m)?|\d+m) from (PDX|SEA)/);
});

test("route list is keyboard operable: arrows move focus, Enter opens the drawer, Esc returns focus", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  const last = rows.last();
  const second = rows.nth(1);

  // Roving tabindex: exactly one row is in the tab order.
  await expect(page.locator('#list .route[tabindex="0"]')).toHaveCount(1);

  await rows.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute("tabindex", "0");
  await page.keyboard.press("End");
  await expect(last).toBeFocused();
  await page.keyboard.press("Home");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(rows.first()).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(second).toBeFocused();
  await page.keyboard.press("Enter");
  const drawer = page.locator("#drawer");
  await expect(drawer).toHaveClass(/\bopen\b/);
  await expect(second).toHaveAttribute("aria-selected", "true");

  await page.keyboard.press("Escape");
  await expect(drawer).not.toHaveClass(/\bopen\b/);
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute("aria-selected", "false");
});

test("deep link opens the linked route with its filters, and the URL follows the selection", async ({ page }) => {
  await page.goto(`${PAGE}?route=klickitat&month=any&origin=pdx&state=WA`);
  const drawer = page.locator("#drawer");
  await expect(drawer).toHaveClass(/\bopen\b/);
  await expect(drawer.locator("h2")).toContainText("Klickitat Trail");
  await expect(page.locator('#list .route[aria-selected="true"]')).toHaveCount(1);
  await expect(page.locator('#state button[data-v="WA"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('#origin button[data-v="pdx"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#month-out")).toHaveText("Any month");

  expect(new URL(page.url()).searchParams.get("route")).toBe("klickitat");
  await page.keyboard.press("Escape");
  await expect(drawer).not.toHaveClass(/\bopen\b/);
  await expect.poll(() => new URL(page.url()).searchParams.has("route")).toBe(false);
  expect(new URL(page.url()).searchParams.get("state")).toBe("WA");
});

test("deep link to a route hidden by the default filters loosens them and says so", async ({ page }) => {
  // Klickitat is a WA route not ridden in January, so both month=1 and state=OR hide it.
  await page.goto(`${PAGE}?route=klickitat&month=1&state=OR`);
  await expect(page.locator("#toast")).toHaveText("Filters loosened to show the linked route");
  await expect(page.locator("#drawer")).toHaveClass(/\bopen\b/);
  await expect(page.locator("#drawer h2")).toContainText("Klickitat Trail");
  await expect(page.locator('#state button[data-v="all"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#month-out")).toHaveText("Any month");
});

test("drawer shows a ride-time estimate that follows and remembers the chosen pace", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${PAGE}?demo`);
  const est = page.locator("#drawer #est");
  await expect(est).toContainText(/About \d+h.* riding at a steady pace, plus .* driving each way/);
  const steady = await est.textContent();

  await page.locator("#pace").getByRole("button", { name: "Fast" }).click();
  await expect(est).toContainText("fast pace");
  expect(await est.textContent()).not.toBe(steady);
  await expect(page.locator("#pace button[aria-pressed='true']")).toHaveText("Fast");

  await page.reload();
  await expect(page.locator("#pace button[aria-pressed='true']")).toHaveText("Fast");
  expect(errors).toEqual([]);
});

test("drawer suggests a start-by time from sunset and follows the pace", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${PAGE}?demo`);
  const sun = page.locator("#drawer #daylight");
  await expect(sun).toContainText(/Sunset is about [89]:\d\d PM today\. Start by \d{1,2}:\d\d [AP]M to finish with 30 minutes/);
  const steady = await sun.textContent();
  await page.locator("#pace").getByRole("button", { name: "Relaxed" }).click();
  expect(await sun.textContent()).not.toBe(steady);

  await page.clock.setSystemTime(new Date("2026-12-15T12:00:00"));
  await page.locator("#drawer .close").click();
  await openList(page);
  await page.locator("#list [role=option]").first().click();
  await expect(sun).toContainText(/Sunset is about 4:\d\d PM today/);
  expect(errors).toEqual([]);
});

test("drawer lists what to pack, scaled to the chosen pace", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${PAGE}?demo`);
  const pack = page.locator("#drawer #pack");
  await expect(page.locator("#drawer").getByRole("heading", { name: "Pack for it" })).toBeVisible();
  await expect(pack).toContainText(/\d+ L|water/i);
  await expect(pack).toContainText("Signal is spotty");

  await page.locator("#pace").getByRole("button", { name: "Relaxed" }).click();
  const relaxed = await pack.textContent();
  await page.locator("#pace").getByRole("button", { name: "Fast" }).click();
  expect(await pack.textContent()).not.toBe(relaxed);
  expect(errors).toEqual([]);
});

test("drawer links to driving directions for the route's start", async ({ page }) => {
  await page.goto(`${PAGE}?route=gales-creek`);
  const link = page.locator("#drawer #directions");
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  expect(href).toContain("https://www.google.com/maps/dir/?api=1");
  expect(href).toContain("destination=45.594,-123.199");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
  await expect(link).toHaveAccessibleName(/Gales Creek/);
});

test("drawer links to the weather forecast for the route's start", async ({ page }) => {
  await page.goto(`${PAGE}?route=gales-creek`);
  const link = page.locator("#drawer #forecast");
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  expect(href).toContain("https://forecast.weather.gov/MapClick.php");
  expect(href).toContain("lat=45.594");
  expect(href).toContain("lon=-123.199");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
  await expect(link).toHaveAccessibleName(/Gales Creek/);
});

test("drawer describes climbing per mile from the route's stats", async ({ page }) => {
  await page.goto(`${PAGE}?route=gales-creek`);
  // 4,300 ft over 42 mi is about 102 ft per mile
  await expect(page.locator("#drawer #climb-feel")).toHaveText("Climbing feel: Hilly, about 102 ft of climbing per mile.");
});

test("drawer links meet the 24px minimum target height", async ({ page }) => {
  await page.goto(`${PAGE}?route=gales-creek`);
  for (const id of ["#directions", "#forecast"]) {
    const box = await page.locator(`#drawer ${id}`).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
});

test("drawer checks the route against my tire width and remembers it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${PAGE}?demo`);
  const fit = page.locator("#drawer #tire-fit");
  await expect(fit).toContainText("Pick yours to check the fit");

  await page.locator("#my-tire").selectOption("50");
  await expect(fit).toContainText("good fit");
  await page.locator("#my-tire").selectOption("32");
  await expect(fit).toContainText("too narrow");

  await page.reload();
  await expect(page.locator("#my-tire")).toHaveValue("32");
  await expect(fit).toContainText("too narrow");
  expect(errors).toEqual([]);
});

test("drawer copies and downloads a ride brief with the surface and pack list", async ({ page, context }) => {
  const errors = watchErrors(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${PAGE}?route=gales-creek`);
  await page.locator("#copy").click();
  await expect(page.locator("#toast")).toContainText("Ride brief copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Surface: Hardpack logging roads, some fresh 1" rock');
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#download-brief").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/-ride-brief\.txt$/);
  const text = require("fs").readFileSync(await download.path(), "utf8");
  expect(text).toContain(`${copied}\n\nPack for it:`);
  expect(text).toContain("Pack for it:");
  expect(text).toContain("Signal is spotty");
  expect(text).toContain("Water:");
  expect(text).toContain("Pass:");
  expect(text).toContain("Watch for:");
  expect(text).toContain("Map:");
  await expect(page.locator("#toast")).toContainText("saved");
  expect(errors).toEqual([]);
});

test("drawer downloads an approximate GPX of the route path", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${PAGE}?demo`);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#download-gpx").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.gpx$/);
  const text = require("fs").readFileSync(await download.path(), "utf8");
  expect(text).toContain("<trkpt lat=");
  expect(text).toContain("Approximate path only");
  expect(errors).toEqual([]);
});

test("drawer compares the route with another and keeps the lower value marked", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${PAGE}?demo`);
  const out = page.locator("#drawer #compare-out");
  await expect(out).toBeEmpty();
  await expect(page.locator("#compare-with option[value]:not([value=''])").first()).toBeAttached();
  const other = await page.locator("#compare-with option").nth(1).getAttribute("value");
  await page.locator("#compare-with").selectOption(other);
  await expect(out.locator("tbody tr")).toHaveCount(7);
  await expect(out.locator("tbody th").first()).toHaveText("Distance");
  await page.locator("#compare-with").selectOption("");
  await expect(out).toBeEmpty();
  expect(errors).toEqual([]);
});

test("drawer copies a ride plan for a friend using the chosen start time", async ({ page, context }) => {
  const errors = watchErrors(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${PAGE}?demo`);
  await page.locator("#plan-start").fill("08:00");
  await page.locator("#copy-plan").click();
  await expect(page.locator("#toast")).toContainText("Ride plan copied");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("around 8:00 AM");
  expect(text).toContain("Expect me back by about");
  expect(text).toContain("google.com/maps/dir");
  expect(text).toContain("haven't heard from me");
  expect(errors).toEqual([]);
});

test("distance and climbing sliders narrow the list, update the count and land in the URL", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();

  await page.locator("#dist").fill("40");
  await expect(page.locator("#dist-out")).toContainText("40");
  await expect(rows).not.toHaveCount(total);
  const n = await rows.count();
  expect(n).toBeLessThan(total);
  await expect(page.locator("#count")).toHaveText(new RegExp(`^${n} of ${total} routes$`));
  await expect.poll(() => new URL(page.url()).searchParams.get("dist")).toBe("40");

  await page.locator("#gain").fill("3000");
  await expect.poll(() => new URL(page.url()).searchParams.get("gain")).toBe("3000");
  await expect.poll(() => rows.count()).toBeLessThanOrEqual(n);

  await page.locator("#dist").fill("70");
  await page.locator("#gain").fill("6000");
  await expect(rows).toHaveCount(total);
  await expect.poll(() => new URL(page.url()).searchParams.has("dist")).toBe(false);
});

test("Min distance hides short routes, can't cross Max, and shows in chip, URL and reset", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();

  await page.locator("#mind").fill("50");
  await expect(page.locator("#mind-out")).toContainText("50 mi");
  await expect.poll(() => rows.count()).toBeLessThan(total);
  await expect.poll(() => new URL(page.url()).searchParams.get("mind")).toBe("50");
  const chips = page.locator("#chips");
  await expect(chips).toContainText("Min distance: 50 mi");
  await page.locator("#units").selectOption("metric");
  await expect(chips).toContainText("Min distance: 80 km");
  await page.locator("#units").selectOption("imperial");

  await page.locator("#dist").fill("30");
  expect(await page.locator("#mind").inputValue()).toBe("30");
  await page.locator("#mind").fill("60");
  expect(await page.locator("#dist").inputValue()).toBe("60");

  await chips.getByRole("button", { name: "Remove filter: Min distance 60 mi" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.has("mind")).toBe(false);

  await page.locator("#mind").fill("50");
  await page.getByRole("button", { name: /reset filters/i }).first().click();
  expect(await page.locator("#mind").inputValue()).toBe("25");
  await expect.poll(() => rows.count()).toBe(total);
});

test("Copy coordinates puts the trailhead lat, lon on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${PAGE}?route=gales-creek`);
  const btn = page.locator("#copy-coords");
  await expect(btn).toHaveAttribute("aria-label", /Copy trailhead coordinates for /);
  expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(24);
  await btn.click();
  await expect(page.locator("#toast")).toContainText("Coordinates copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^-?\d+\.\d{5}, -?\d+\.\d{5}$/);
});

test("Copy link puts a shareable URL with the route and filters on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${PAGE}?route=klickitat&month=any&origin=pdx&state=WA`);
  await page.locator("#copy-link").click();
  await expect(page.locator("#toast")).toContainText("Link copied");

  const link = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(link.pathname).toBe(PAGE);
  expect(link.searchParams.get("route")).toBe("klickitat");
  expect(link.searchParams.get("state")).toBe("WA");
  expect(link.searchParams.get("origin")).toBe("pdx");
  expect(link.searchParams.get("month")).toBe("any");

  // The copied link reopens the same view in a fresh visit.
  await page.goto(link.pathname + link.search);
  await expect(page.locator("#drawer h2")).toContainText("Klickitat Trail");
  await expect(page.locator('#state button[data-v="WA"]')).toHaveAttribute("aria-pressed", "true");
});

test("Share button appears only with navigator.share and shares the route link", async ({ page }) => {
  await page.goto(`${PAGE}?route=klickitat&month=any&state=WA`);
  await expect(page.locator("#drawer h2")).toContainText("Klickitat Trail");
  await expect(page.locator("#share")).toHaveCount(0);

  await page.addInitScript(() => { window.__shared = []; navigator.share = (data) => { window.__shared.push(data); return Promise.resolve(); }; });
  await page.goto(`${PAGE}?route=klickitat&month=any&state=WA`);
  const btn = page.locator("#share");
  await expect(btn).toBeVisible();
  expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(24);
  await btn.focus();
  await page.keyboard.press("Enter");
  const shared = await page.evaluate(() => window.__shared);
  expect(shared).toHaveLength(1);
  expect(shared[0].title).toContain("Klickitat Trail");
  expect(new URL(shared[0].url).searchParams.get("route")).toBe("klickitat");
});

test("Share is silent on cancel and falls back to copying the link on other errors", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => { navigator.share = () => Promise.reject(new DOMException("cancelled", "AbortError")); });
  await page.goto(`${PAGE}?route=klickitat&month=any&state=WA`);
  await page.locator("#share").click();
  await page.waitForTimeout(300);
  await expect(page.locator("#toast")).not.toHaveClass(/show/);

  await page.evaluate(() => { navigator.share = () => Promise.reject(new Error("nope")); });
  await page.locator("#share").click();
  await expect(page.locator("#toast")).toContainText("Link copied");
});

test("Spin picks a different matching route, opens it and announces it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`${PAGE}?route=klickitat&month=any&state=WA`);
  await expect(page.locator("#drawer")).toHaveClass(/\bopen\b/);
  const start = new URL(page.url()).searchParams.get("route");

  // Spin jumps via setTimeout, which the pinned clock holds back until it runs again.
  await page.clock.resume();
  await openList(page);
  await page.locator("#spin").click();
  await expect(page.locator("#toast")).toContainText("The compass says:");
  await expect.poll(() => new URL(page.url()).searchParams.get("route")).not.toBe(start);
  // Spin only draws from the routes that match the current filters.
  const picked = page.locator('#list .route[aria-selected="true"]');
  await expect(picked).toHaveCount(1);
  await expect(page.locator("#drawer h2")).toContainText(
    (await page.locator("#toast").innerText()).replace("The compass says: ", "").trim(),
  );
  await expect(page.locator("#drawer .area")).toContainText(", WA");
  expect(errors).toEqual([]);
});

test("Spin with nothing matching says so and keeps the current selection", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  await page.locator("#dist").fill("25");
  await page.locator("#gain").fill("1500");
  await page.locator("#grav").fill("100");
  await expect(page.locator("#empty")).toBeVisible();

  await page.locator("#spin").click();
  await expect(page.locator("#toast")).toContainText("Nothing to spin to");
  await expect(page.locator("#drawer")).not.toHaveClass(/\bopen\b/);
});

test("marking a route as ridden tags it, persists, and Not ridden yet hides it", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeAttached();
  const total = await rows.count();
  await expect(page.locator("#ridden-toggle")).toBeHidden();

  const ridden = page.locator("#ridden");
  await expect(ridden).toHaveAttribute("aria-pressed", "false");
  await ridden.click();
  await expect(ridden).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#list .saved-tag", { hasText: "Ridden" })).toHaveCount(1);

  await page.reload();
  const toggle = page.locator("#ridden-toggle");
  await page.keyboard.press("Escape"); // close the route drawer
  await openList(page);
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(total - 1);

  await page.locator("#reset").click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(await rows.count()).toBeGreaterThan(total - 1);
});

test("badges earned tally follows Ridden marks, ignores filters, and expands", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#list .route").first()).toBeAttached();
  const tally = page.locator("#badges-toggle");
  await expect(tally).toBeHidden();

  await page.locator("#ridden").click();
  const badge = (await page.locator("#drawer .sticker b").textContent()).trim();
  await page.keyboard.press("Escape"); // close the route drawer
  await openList(page);
  await expect(tally).toBeVisible();
  await expect(tally).toHaveText(/^Badges earned: 1 of \d+$/);
  await expect(tally).toHaveAttribute("aria-expanded", "false");
  await tally.click();
  await expect(tally).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#badges-list li")).toHaveCount(1);
  await expect(page.locator("#badges-list li")).toContainText(badge);
  await expect(page.locator("#badges-list li")).toContainText(/\(.+\)$/);

  await page.reload();
  await page.locator("#ridden").click();
  await page.keyboard.press("Escape");
  await openList(page);
  await expect(tally).toBeHidden();
  await expect(page.locator("#badges-list")).toBeHidden();
});

test("Ridden totals line sums miles and climbing, follows units, and hides when empty", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#list .route").first()).toBeAttached();
  const line = page.locator("#ridden-totals");
  await expect(line).toBeHidden();
  const ids = await page.evaluate(() => window.PNW_ROUTES.slice(0, 2).map((r) => ({ id: r.id, miles: r.miles, gain: r.gain })));
  const mi = ids[0].miles + ids[1].miles, ft = ids[0].gain + ids[1].gain;
  for (const { id } of ids) {
    await page.goto(`${PAGE}?demo&route=${id}`);
    await page.locator("#ridden").click();
    await page.keyboard.press("Escape");
  }
  await openList(page);
  await expect(line).toHaveText(`Ridden: 2 routes · ${mi.toLocaleString("en-US")} mi · ${ft.toLocaleString("en-US")} ft climbed`);
  await page.locator("#units").selectOption("metric");
  await expect(line).toHaveText(`Ridden: 2 routes · ${Math.round(mi * 1.609344).toLocaleString("en-US")} km · ${(Math.round(ft * 0.3048 / 10) * 10).toLocaleString("en-US")} m climbed`);
  for (const { id } of ids) {
    await page.goto(`${PAGE}?demo&route=${id}`);
    await page.locator("#ridden").click();
    await page.keyboard.press("Escape");
  }
  await openList(page);
  await expect(line).toBeHidden();
});

test("empty state offers one-step loosening with counts and applies it", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  await page.locator("#dist").fill("25");
  await page.locator("#grav").fill("90");
  await expect(page.locator("#empty")).toBeVisible();
  const hint = page.locator("#empty-hints button").first();
  await expect(hint).toHaveText(/\(\d+ routes?\)/);
  await hint.click();
  await expect(page.locator("#empty")).toBeHidden();
  await expect(page.locator("#list .route").first()).toBeVisible();
  await expect(page.locator("#list .route[tabindex='0']")).toBeFocused();
});

test("link-preview image URLs are absolute", async ({ page }) => {
  await page.goto(PAGE);
  for (const sel of ['meta[property="og:image"]', 'meta[name="twitter:image"]', 'meta[property="og:url"]']) {
    await expect(page.locator(sel)).toHaveAttribute("content", /^https:\/\//);
  }
});

test("Steepest per mile sorts by gain/miles, persists and reloads", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  await page.locator("#sort").selectOption({ label: "Steepest per mile" });
  await expect.poll(() => new URL(page.url()).searchParams.get("sort")).toBe("steep");
  const ratios = await page.evaluate(() => [...document.querySelectorAll("#list .route")].map((r) => { const x = window.PNW_ROUTES.find((y) => y.id === r.dataset.id); return x.gain / x.miles; }));
  expect(ratios.length).toBeGreaterThan(1);
  expect(ratios).toEqual([...ratios].sort((a, b) => b - a));
  await page.reload();
  await expect(page.locator("#sort")).toHaveValue("steep");
});

test("Name (A–Z) sorts by route name and persists", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  await page.locator("#sort").selectOption({ label: "Name (A–Z)" });
  await expect.poll(() => new URL(page.url()).searchParams.get("sort")).toBe("name");
  const names = () => page.evaluate(() => [...document.querySelectorAll("#list .route")].map((r) => window.PNW_ROUTES.find((x) => x.id === r.dataset.id).name));
  const got = await names();
  expect(got.length).toBeGreaterThan(1);
  expect(got).toEqual([...got].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })));
  await page.reload();
  await expect(page.locator("#sort")).toHaveValue("name");
  await openList(page);
  expect(await names()).toEqual(got);
});

test("sort order lands in the URL and is restored from a link", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  await page.locator("#sort").selectOption("miles");
  await expect.poll(() => new URL(page.url()).searchParams.get("sort")).toBe("miles");
  await page.locator("#sort").selectOption("drive");
  await expect.poll(() => new URL(page.url()).searchParams.has("sort")).toBe(false);

  await page.goto(`${PAGE}?month=any&sort=gain`);
  await expect(page.locator("#sort")).toHaveValue("gain");
  await page.goto(`${PAGE}?month=any&sort=bogus`);
  await expect(page.locator("#sort")).toHaveValue("drive");
});

test("Fits my tires filters the list by the saved tire size and clears with it", async ({ page }) => {
  await page.goto(`${PAGE}?demo&month=any`);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeAttached();
  const total = await rows.count();
  const toggle = page.locator("#tire-toggle");
  await expect(toggle).toBeHidden();

  await page.locator("#my-tire").selectOption("42");
  await page.keyboard.press("Escape"); // close the route drawer
  await openList(page);
  await expect(toggle).toBeVisible();
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const fitting = await page.evaluate(() => window.PNW_ROUTES.filter((r) => r.tire <= 42).length);
  await expect(page.locator("#count")).toContainText(`${fitting} of`);
  const shown = await rows.count();
  expect(shown).toBeLessThan(total);
  expect(shown).toBeLessThanOrEqual(fitting);

  await rows.first().focus();
  await page.keyboard.press("Enter");
  await page.locator("#my-tire").selectOption("50");
  await page.keyboard.press("Escape");
  await openList(page);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const fitting50 = await page.evaluate(() => window.PNW_ROUTES.filter((r) => r.tire <= 50).length);
  await expect(page.locator("#count")).toContainText(`${fitting50} of`);

  await toggle.click();
  await expect(rows).toHaveCount(total);
  await toggle.click();
  await page.locator("#reset").click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  await toggle.click();
  await rows.first().focus();
  await page.keyboard.press("Enter");
  await page.locator("#my-tire").selectOption("0");
  await expect(toggle).toBeHidden();
  await expect(rows).toHaveCount(total);
});

test("Fit map to results zooms to the filtered routes and Reset re-fits all", async ({ page }) => {
  await page.goto(`${PAGE}?demo&month=any`);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();
  const btn = page.getByRole("button", { name: "Fit map to results" });
  await expect(btn).toBeVisible();
  expect((await btn.boundingBox()).height).toBeGreaterThanOrEqual(24);

  const span = () => page.locator("#map .start-pin").evaluateAll((pins) => {
    const xs = pins.map((p) => p.getBoundingClientRect()).map((r) => r.left);
    return xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
  });
  await page.locator('#state button[data-v="WA"]').click();
  const closeList = async () => {
    const toggle = page.locator("#panel-toggle");
    if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
  };
  await closeList();
  await page.locator(".leaflet-control-zoom-out").click();
  await page.locator(".leaflet-control-zoom-out").click();
  await page.waitForTimeout(600);
  const before = await span();
  await btn.click();
  await expect.poll(span).toBeGreaterThan(before);
  const box = await page.locator("#map").boundingBox();
  const inView = await page.locator("#map .start-pin").evaluateAll((pins, b) => pins.every((p) => {
    const r = p.getBoundingClientRect();
    return r.left >= b.x && r.right <= b.x + b.width && r.top >= b.y && r.bottom <= b.y + b.height;
  }), box);
  expect(inView).toBe(true);

  await openList(page);
  await page.locator("#reset").click();
  await closeList();
  const total = await page.locator("#list .route").count();
  await expect.poll(() => page.locator("#map .start-pin").count()).toBe(total);
});

test("elevation profile shows a hover and keyboard readout and Esc hides it without closing the drawer", async ({ page }) => {
  await page.goto(`${PAGE}?month=any&demo`);
  await openList(page);
  await page.locator("#list .route").first().click();
  const drawer = page.locator("#drawer");
  await expect(drawer).toHaveClass(/\bopen\b/);
  const svg = drawer.locator(".profile svg");
  const readout = drawer.locator("#profile-readout");
  await svg.scrollIntoViewIfNeeded();
  const box = await svg.boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await expect(readout).toHaveText(/^Mile \d+ · [\d,]+ ft/);
  await expect(svg.locator(".guide")).toHaveAttribute("visibility", "visible");

  await page.mouse.move(0, 0);
  await expect(readout).toHaveText("");
  await svg.focus();
  await page.keyboard.press("ArrowRight");
  await expect(readout).toHaveText(/^Mile 0 · [\d,]+ ft/);
  const first = await readout.textContent();
  await page.keyboard.press("ArrowRight");
  await expect(readout).not.toHaveText(first);
  await expect(svg).toHaveAttribute("aria-valuetext", /^Mile \d+ · /);

  await page.keyboard.press("Escape");
  await expect(readout).toHaveText("");
  await expect(drawer).toHaveClass(/\bopen\b/);
});

test("route rows show their minimum tire width without horizontal overflow", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  const expected = await page.evaluate(() => Object.fromEntries(window.PNW_ROUTES.map((r) => [r.id, r.tire])));
  const actual = await rows.evaluateAll((elements) => elements.map((row) => {
    const tires = row.querySelector(".tires");
    return {
      id: row.dataset.id,
      text: tires?.textContent,
      overflows: !tires || tires.scrollWidth > tires.clientWidth || row.scrollWidth > row.clientWidth,
    };
  }));
  expect(actual.length).toBeGreaterThan(0);
  for (const row of actual) {
    expect(row.text).toBe(`Tires: ${expected[row.id]} mm+`);
    expect(row.overflows).toBe(false);
  }
  const cue = rows.first().locator(".tires");
  await cue.scrollIntoViewIfNeeded();
  await expect(cue).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("route rows show each water status in text without horizontal overflow", async ({ page }) => {
  await page.goto(`${PAGE}?month=any`);
  await openList(page);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  const expected = await page.evaluate(() => Object.fromEntries(window.PNW_ROUTES.map((r) => [r.id, r.water])));
  const actual = await rows.evaluateAll((elements) => elements.map((row) => {
    const water = row.querySelector(".water");
    return { id: row.dataset.id, text: water?.textContent, overflows: water && water.scrollWidth > water.clientWidth };
  }));
  const labels = { reliable: "Reliable", limited: "Limited", none: "None" };
  expect(new Set(actual.map((row) => expected[row.id]))).toEqual(new Set(Object.keys(labels)));
  for (const row of actual) {
    expect(row.text).toBe(`Water: ${labels[expected[row.id]]}`);
    expect(row.overflows).toBe(false);
  }
  for (const status of Object.values(labels)) {
    const water = page.locator("#list .route .water", { hasText: `Water: ${status}` }).first();
    await water.scrollIntoViewIfNeeded();
    await expect(water).toBeVisible();
  }
});

test("Has water on route hides routes with no water, round-trips through the URL and resets", async ({ page }) => {
  await page.goto(PAGE + "?month=any");
  await openList(page);
  const toggle = page.locator("#water-toggle");
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const total = await rows.count();
  const noWater = await page.evaluate(() => window.PNW_ROUTES.filter((r) => r.water === "none").length);
  expect(noWater).toBeGreaterThan(0);
  expect(page.url()).not.toContain("water=");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(total - noWater);
  await expect(page.locator("#count")).toHaveText(`${total - noWater} of ${total} routes`);
  expect(page.url()).toContain("water=1");

  await page.goto(PAGE + "?month=any&water=1");
  await openList(page);
  await expect(page.locator("#water-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(total - noWater);

  await page.locator("#reset").click();
  await expect(page.locator("#water-toggle")).toHaveAttribute("aria-pressed", "false");
  expect(page.url()).not.toContain("water=");
});

test("No pass needed shows only pass-free routes, round-trips through the URL and resets", async ({ page }) => {
  await page.goto(PAGE + "?month=any");
  await openList(page);
  const toggle = page.locator("#nopass-toggle");
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const total = await rows.count();
  const free = await page.evaluate(() => window.PNW_ROUTES.filter((r) => !r.pass).length);
  expect(free).toBeGreaterThan(0);
  expect(free).toBeLessThan(total);
  expect(page.url()).not.toContain("nopass=");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(free);
  await expect(page.locator("#count")).toHaveText(`${free} of ${total} routes`);
  expect(page.url()).toContain("nopass=1");

  await page.goto(PAGE + "?month=any&nopass=1");
  await openList(page);
  await expect(page.locator("#nopass-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(free);

  await page.locator("#reset").click();
  await expect(page.locator("#nopass-toggle")).toHaveAttribute("aria-pressed", "false");
  expect(page.url()).not.toContain("nopass=");
});

test("Route rows flag routes that need a pass and leave pass-free routes untagged", async ({ page }) => {
  await page.goto(PAGE + "?month=any");
  await openList(page);
  const rows = page.locator("#list .route");
  await expect(rows.first()).toBeVisible();
  const { total, passCount, free } = await page.evaluate(() => ({
    total: window.PNW_ROUTES.length,
    passCount: window.PNW_ROUTES.filter((r) => r.pass).length,
    free: window.PNW_ROUTES.filter((r) => !r.pass).length,
  }));
  expect(passCount).toBeGreaterThan(0);
  expect(free).toBeGreaterThan(0);
  await expect(rows).toHaveCount(total);
  const tags = page.locator("#list .route .pass-tag");
  await expect(tags).toHaveCount(passCount);
  await expect(tags.first()).toContainText("Pass needed");
  await expect(tags.first().locator("[aria-hidden='true']")).toHaveText("🎫");
  await expect(tags.first()).toHaveAttribute("title", /Pass needed: \S+/);

  await page.locator("#nopass-toggle").click();
  await expect(rows).toHaveCount(free);
  await expect(tags).toHaveCount(0);
});

test("Saved and Not ridden yet toggles persist in the URL and restore on load", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await page.locator("#save").click();
  await page.locator("#ridden").click();
  await page.keyboard.press("Escape");
  await openList(page);
  const params = () => new URL(page.url()).searchParams;
  expect(params().has("saved")).toBe(false);
  expect(params().has("unridden")).toBe(false);

  await page.locator("#saved-toggle").click();
  await expect.poll(() => params().get("saved")).toBe("1");
  await page.locator("#ridden-toggle").click();
  await expect.poll(() => params().get("unridden")).toBe("1");

  await page.goto(page.url());
  await page.keyboard.press("Escape");
  await openList(page);
  await expect(page.locator("#saved-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#ridden-toggle")).toHaveAttribute("aria-pressed", "true");

  await page.locator("#saved-toggle").click();
  await page.locator("#ridden-toggle").click();
  await expect.poll(() => params().has("saved") || params().has("unridden")).toBe(false);
});

test("drawer Prev/Next step through the filtered list, wrap, and update the URL", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#drawer")).toHaveClass(/\bopen\b/);
  const ids = await page.locator("#list .route").evaluateAll((els) => els.map((e) => e.dataset.id));
  expect(ids.length).toBeGreaterThan(2);
  const routeParam = () => new URL(page.url()).searchParams.get("route");
  const first = page.locator(`#list .route[data-id="${ids[0]}"]`);
  await first.evaluate((el) => el.click());
  await expect.poll(routeParam).toBe(ids[0]);

  await page.locator("#route-next").click();
  await expect.poll(routeParam).toBe(ids[1]);
  await expect(page.locator("#drawer-title")).toBeFocused();

  await page.locator("#route-prev").click();
  await expect.poll(routeParam).toBe(ids[0]);
  await page.locator("#route-prev").click();
  await expect.poll(routeParam).toBe(ids[ids.length - 1]);
});

test("j / k step through routes like Next / Prev and are ignored while typing", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  const ids = await page.locator("#list .route").evaluateAll((els) => els.map((e) => e.dataset.id));
  expect(ids.length).toBeGreaterThan(2);
  const routeParam = () => new URL(page.url()).searchParams.get("route");
  await page.locator(`#list .route[data-id="${ids[0]}"]`).evaluate((el) => el.click());
  await expect.poll(routeParam).toBe(ids[0]);

  await page.keyboard.press("j");
  await expect.poll(routeParam).toBe(ids[1]);
  await page.keyboard.press("k");
  await expect.poll(routeParam).toBe(ids[0]);
  await expect(page.locator("#route-next")).toHaveAttribute("aria-keyshortcuts", "j");
  await expect(page.locator("#route-prev")).toHaveAttribute("aria-keyshortcuts", "k");

  await openList(page);
  await page.locator("#q").focus();
  await page.keyboard.type("jkjk");
  await expect(page.locator("#q")).toHaveValue("jkjk");
  expect([ids[1], ids[ids.length - 1]]).not.toContain(routeParam());
});

test("s saves and r marks ridden for the selected route, and are ignored while typing or with modifiers", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  const id = await page.locator("#list .route").first().evaluate((el) => el.dataset.id);
  await page.locator(`#list .route[data-id="${id}"]`).evaluate((el) => el.click());
  const save = page.locator("#save");
  const ridden = page.locator("#ridden");
  await expect(save).toHaveAttribute("aria-keyshortcuts", "s");
  await expect(ridden).toHaveAttribute("aria-keyshortcuts", "r");
  await expect(save).toHaveAttribute("aria-pressed", "false");

  await page.keyboard.press("s");
  await expect(save).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("r");
  await expect(ridden).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.locator("#save")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#ridden")).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.press("Control+s");
  await expect(page.locator("#save")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("s");
  await expect(page.locator("#save")).toHaveAttribute("aria-pressed", "false");

  await openList(page);
  await page.locator("#q").focus();
  await page.keyboard.type("sr");
  await expect(page.locator("#q")).toHaveValue("sr");
  await expect(page.locator("#ridden")).toHaveAttribute("aria-pressed", "true");

  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("?");
  await expect(page.locator("#help")).toContainText("Save or unsave");
  await page.keyboard.press("r");
  await page.keyboard.press("Escape");
  await expect(page.locator("#ridden")).toHaveAttribute("aria-pressed", "true");
});

test("j selects the first route when nothing is selected and k does nothing", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await page.keyboard.press("Escape");
  await expect(page.locator("#drawer")).not.toHaveClass(/\bopen\b/);
  const routeParam = () => new URL(page.url()).searchParams.get("route");
  await page.keyboard.press("k");
  await expect.poll(routeParam).toBe(null);
  const first = await page.locator("#list .route").first().getAttribute("data-id");
  await page.keyboard.press("j");
  await expect.poll(routeParam).toBe(first);
});

test("Pressing / focuses the search box without typing it, and is ignored inside text fields", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#list .route").first()).toBeAttached();
  await page.keyboard.press("/");
  await expect(page.locator("#q")).toBeFocused();
  await expect(page.locator("#q")).toHaveValue("");
  await page.keyboard.type("a/b");
  await expect(page.locator("#q")).toHaveValue("a/b");
});

test("page title follows the selected route and resets when the drawer closes", async ({ page }) => {
  const DEFAULT = "Gravel Atlas · Pacific Northwest";
  await page.goto(`${PAGE}?route=gales-creek`);
  const name = (await page.locator("#drawer-title").innerText()).trim();
  await expect(page).toHaveTitle(`${name} · Gravel Atlas`);
  await page.keyboard.press("Escape");
  await expect(page).toHaveTitle(DEFAULT);
  await page.goto(`${PAGE}?route=no-such-route`);
  await expect(page).toHaveTitle(DEFAULT);
  await page.goto(`${PAGE}?demo`);
  await openList(page);
  await page.locator("#list .route").nth(1).click();
  const first = (await page.locator("#drawer-title").innerText()).trim();
  await expect(page).toHaveTitle(`${first} · Gravel Atlas`);
  await page.locator("#route-next").click();
  const second = (await page.locator("#drawer-title").innerText()).trim();
  expect(second).not.toBe(first);
  await expect(page).toHaveTitle(`${second} · Gravel Atlas`);
});

test("filters and sort persist between visits, the URL wins, and Reset clears them", async ({ page }) => {
  await page.goto(PAGE);
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();
  await page.locator("#region").selectOption("Cascades");
  await page.locator("#sort").selectOption("miles");
  await page.locator("#water-toggle").click();
  const stored = await page.evaluate(() => localStorage.getItem("atlas.filters"));
  expect(stored).toContain("region=Cascades");
  expect(stored).not.toContain("route=");

  await page.goto(PAGE);
  await expect(page.locator("#region")).toHaveValue("Cascades");
  await expect(page.locator("#sort")).toHaveValue("miles");
  expect(page.url()).toContain("region=Cascades");

  // Any filter param in the URL wins over the saved state.
  await page.goto(PAGE + "?state=WA");
  await expect(page.locator("#region")).toHaveValue("all");
  await expect(page.locator("#sort")).toHaveValue("drive");

  // The selected route is not persisted.
  await page.goto(PAGE);
  await expect(page.locator("#region")).toHaveValue("Cascades");
  await openList(page);
  await page.locator("#list .route").first().click();
  expect(await page.evaluate(() => localStorage.getItem("atlas.filters"))).not.toContain("route=");

  await page.keyboard.press("Escape");
  await openList(page);
  await page.locator("#reset").click();
  expect(await page.evaluate(() => localStorage.getItem("atlas.filters"))).toBeNull();
  await page.goto(PAGE);
  await expect(page.locator("#region")).toHaveValue("all");
  await expect(page.locator("#sort")).toHaveValue("drive");
});

test("active filter chips appear, honor units, and remove one filter at a time", async ({ page }) => {
  for (const size of [{ width: 1440, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await page.goto(PAGE);
    await openList(page);
    const chips = page.locator("#chips");
    await expect(chips).toBeHidden();
    await expect(page.locator("#list .route").first()).toBeVisible();

    await page.locator("#region").selectOption("Cascades");
    await page.locator("#water-toggle").click();
    await expect(chips).toBeVisible();
    await expect(chips).toHaveAttribute("aria-label", "Active filters");
    await expect(chips.locator("button")).toHaveCount(2);
    await expect(chips.getByRole("button", { name: "Remove filter: Region Cascades" })).toBeVisible();

    await page.goto(`${PAGE}?dist=50&gain=3000`);
    await openList(page);
    await expect(chips).toContainText("Max distance: 50 mi");
    await page.locator("#units").selectOption("metric");
    await expect(chips).toContainText("Max distance: 80 km");
    await expect(chips).toContainText("Max climbing: 910 m");
    await page.locator("#units").selectOption("imperial");

    await page.goto(`${PAGE}?region=Cascades&water=1`);
    await openList(page);
    await chips.getByRole("button", { name: "Remove filter: Region Cascades" }).click();
    await expect(page.locator("#region")).toHaveValue("all");
    expect(page.url()).not.toContain("region=");
    await expect(page.locator("#water-toggle")).toHaveAttribute("aria-pressed", "true");
    await expect(chips.locator("button")).toHaveCount(1);
    await expect(chips.locator("button")).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await chips.locator("button").click();
    await expect(chips).toBeHidden();
    await expect(page.locator("#list .route[tabindex='0']")).toBeFocused();
  }
});

test("mobile Routes toggle shows the active filter count and clears on reset", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(PAGE);
  const label = page.locator("#panel-toggle-label");
  await expect(label).toHaveText("Routes");

  await page.goto(`${PAGE}?state=WA`);
  await expect(label).toHaveText("Routes · 1 filter");

  await page.goto(`${PAGE}?state=WA&water=1`);
  await expect(label).toHaveText("Routes · 2 filters");
  await expect(page.locator("#panel-toggle")).toHaveAccessibleName("Routes · 2 filters");

  await page.locator("#panel-toggle").click();
  await expect(label).toHaveText("Show map");
  await page.locator("#months button[aria-label=January]").click();
  await page.locator("#reset").click();
  await page.locator("#panel-toggle").click();
  await expect(label).toHaveText("Routes");
});

test("drawer lists up to 3 similar rides and opens one, even if filtered out", async ({ page }) => {
  await page.goto(`${PAGE}?demo&route=gales-creek`);
  const items = page.locator("#drawer #similar-list .similar-btn");
  const n = await items.count();
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(3);
  await expect(page.locator("#drawer").getByRole("heading", { name: "Similar rides" })).toBeVisible();
  await expect(page.locator("#drawer #similar-list")).not.toContainText("Gales Creek");
  const name = (await items.first().locator(".similar-name").textContent()).trim();
  await page.locator("#q").evaluate((el) => { el.value = "Gales Creek"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await expect(page.locator(".route")).toHaveCount(1);
  await items.first().click();
  await expect(page.locator("#drawer-title")).toHaveText(name);
  await expect(page.locator("#drawer-title")).toBeFocused();
  expect(page.url()).not.toContain("route=gales-creek");
  expect(page.url()).toContain("route=");
});

test("Escape in the search box clears it first, then closes the drawer on the next press", async ({ page }) => {
  await page.goto(`${PAGE}?demo&route=gales-creek`);
  const drawer = page.locator("#drawer");
  await expect(drawer).toHaveClass(/\bopen\b/);
  const total = await page.locator(".route").count();
  const q = page.locator("#q");
  const panelOpened = !(await q.isVisible());
  if (panelOpened) await page.locator("#panel-toggle").click();
  await q.focus();
  await page.keyboard.type("tilla");
  await expect(page.locator(".route")).not.toHaveCount(total);
  await page.keyboard.press("Escape");
  await expect(q).toHaveValue("");
  await expect(q).toBeFocused();
  await expect(page.locator(".route")).toHaveCount(total);
  await expect(drawer).toHaveClass(/\bopen\b/);
  expect(page.url()).not.toContain("q=");
  if (panelOpened) await page.keyboard.press("Escape"); // closes the mobile panel first
  await page.keyboard.press("Escape");
  await expect(drawer).not.toHaveClass(/\bopen\b/);
});

test("? opens the keyboard shortcuts dialog, Esc closes it, and ? in the search box does not", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  const help = page.locator("#help");
  const q = page.locator("#q");
  await expect(help).toBeHidden();
  await page.locator("#list .route").first().waitFor({ state: "attached" });

  await openList(page);
  await q.focus();
  await page.keyboard.type("?");
  await expect(q).toHaveValue("?");
  await expect(help).toBeHidden();
  await q.fill("");

  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await expect(page.locator("#help-close")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();

  await page.keyboard.press("?");
  await expect(help).toBeVisible();
  await page.keyboard.press("?");
  await expect(help).toBeHidden();
});

test("Esc in the shortcuts dialog does not also close the route drawer", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  const row = page.locator("#list .route").first();
  await row.waitFor({ state: "attached" });
  await row.evaluate((el) => el.click());
  await expect(page.locator("#drawer")).toHaveClass(/open/);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("?");
  await expect(page.locator("#help")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#help")).toBeHidden();
  await expect(page.locator("#drawer")).toHaveClass(/open/);
});

test("the Keyboard shortcuts header button is fully visible inside the viewport", async ({ page }) => {
  await page.goto(`${PAGE}?demo`);
  await openList(page);
  const btn = page.locator("#help-open");
  await expect(btn).toBeVisible();
  const box = await btn.boundingBox();
  const vp = page.viewportSize();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  expect(box.height).toBeLessThan(40);
  await btn.click();
  await expect(page.locator("#help")).toBeVisible();
});

for (const [label, size] of [["desktop", { width: 1280, height: 800 }], ["mobile", { width: 390, height: 844 }]]) {
  test(`route rows show a season line (${label})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(`${PAGE}?demo&month=any`);
    if (label === "mobile") await page.locator("#panel-toggle").click();
    const expected = await page.evaluate(() => {
      const r = window.PNW_ROUTES[0];
      const n = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
      return { id: r.id, text: `Season: ${n[r.months[0] - 1]}–${n[r.months[r.months.length - 1] - 1]}` };
    });
    const row = page.locator(`.route[data-id="${expected.id}"]`);
    await expect(row.locator(".season")).toHaveText(expected.text);
    await expect(page.locator(".route[role='option']").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });
}

test("Copy saved list copies a shortlist of saved routes with links", async ({ page, context }) => {
  const errors = watchErrors(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#copy-saved")).toBeHidden();
  const names = [];
  for (const i of [0, 1]) {
    await openList(page);
    await page.locator("#list .route").nth(i).click();
    names.push(await page.locator("#list .route").nth(i).locator("h2").innerText());
    await page.locator("#save").click();
    await page.keyboard.press("Escape");
  }
  await openList(page);
  const btn = page.locator("#copy-saved");
  await expect(btn).toBeVisible();
  await expect(btn).toHaveAccessibleName("Copy saved list");
  await btn.click();
  await expect(page.locator("#toast")).toContainText("Copied 2 saved routes");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const lines = text.split("\n");
  expect(lines[0]).toBe("My Gravel Atlas shortlist (2 routes)");
  expect(lines).toHaveLength(3);
  for (const n of names) expect(text).toContain(n);
  expect(lines[1]).toMatch(/ — [\d,.]+ mi, [\d,]+ ft, \d+% gravel — .*\?route=/);
  await page.locator("#units").selectOption("metric");
  await btn.click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/ km, [\d,]+ m, /);
  expect(errors).toEqual([]);
});

test("long toasts stay up longer than short ones", async ({ page }) => {
  // Pause the fake clock so only runFor() advances timers; slow CI page loads can't eat the toast's lifetime.
  await page.clock.install({ time: new Date("2026-01-15T11:59:00") });
  await page.clock.pauseAt(new Date("2026-01-15T12:00:00"));
  await page.goto(`${PAGE}?demo`);
  const toast = page.locator("#toast");
  await expect(toast).toContainText("Nothing is in season in January");
  await page.clock.runFor(2500);
  await expect(toast).toHaveClass(/show/);
  await expect(toast).toHaveAttribute("role", "status");

  await page.goto(`${PAGE}?route=klickitat&month=any&state=WA`);
  await page.locator("#save").click();
  await page.locator("#save").click();
  await expect(toast).toHaveText("Removed from saved.");
  await expect(toast).toHaveClass(/show/);
  await page.clock.runFor(2500);
  await expect(toast).not.toHaveClass(/show/);
});

test("in a month with no routes the month filter falls back to Any month, unless set explicitly", async ({ page }) => {
  const errors = watchErrors(page);
  await page.clock.setFixedTime(new Date("2026-01-15T12:00:00"));
  await page.goto(`${PAGE}?demo`);
  await openList(page);
  await expect(page.locator("#month-out")).toHaveText("Any month");
  await expect(page.locator("#list .route").first()).toBeAttached();
  await expect(page.locator("#toast")).toContainText("Nothing is in season in January, so showing all months.");

  await page.goto(`${PAGE}?demo&month=1`);
  await openList(page);
  await expect(page.locator("#month-out")).toHaveText("January");
  await expect(page.locator("#empty")).toBeVisible();
  await expect(page.locator("#toast")).not.toHaveClass(/show/);

  await page.goto(`${PAGE}?demo&month=any`);
  await expect(page.locator("#month-out")).toHaveText("Any month");
  await expect(page.locator("#toast")).not.toHaveClass(/show/);
  expect(errors).toEqual([]);
});

test("Back closes the route drawer, Forward reopens it, and Esc doesn't leave a dead end", async ({ page }) => {
  await page.goto(`${PAGE}?demo&sort=miles`);
  const drawer = page.locator("#drawer");
  await expect(drawer).toHaveClass(/\bopen\b/);
  const id = new URL(page.url()).searchParams.get("route");

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${PAGE}\\?`));
  await expect(drawer).not.toHaveClass(/\bopen\b/);
  expect(new URL(page.url()).searchParams.has("route")).toBe(false);
  expect(new URL(page.url()).searchParams.get("sort")).toBe("miles");
  expect(page.url()).toContain("demo");

  await page.goForward();
  await expect(drawer).toHaveClass(/\bopen\b/);
  expect(new URL(page.url()).searchParams.get("route")).toBe(id);

  // Switching routes replaces the entry, so one Back still closes the drawer.
  await openList(page);
  await page.locator("#list .route").nth(1).click();
  await expect(drawer).toHaveClass(/\bopen\b/);
  await page.goBack();
  await expect(drawer).not.toHaveClass(/\bopen\b/);

  // Esc after opening goes back through history rather than stacking entries.
  await page.goForward();
  await page.keyboard.press("Escape");
  await expect(drawer).not.toHaveClass(/\bopen\b/);
  await expect(page).toHaveURL(new RegExp(`${PAGE}\\?(?!.*route=)`));
});

test("a shared ?route= link adds no history entry", async ({ page }) => {
  await page.goto("about:blank");
  await page.goto(`${PAGE}?demo&route=gales-creek`);
  await expect(page.locator("#drawer")).toHaveClass(/\bopen\b/);
  await page.goBack();
  await expect(page).toHaveURL("about:blank");
});

test("x picks a random route like Surprise me, and is ignored while typing or with modifiers", async ({ page }) => {
  await page.goto(PAGE);
  await page.locator("#list .route").first().waitFor({ state: "attached" });
  await expect(page.locator("#spin")).toHaveAttribute("aria-keyshortcuts", "x");
  await expect(page.locator("#drawer")).toHaveAttribute("inert", "");

  await openList(page);
  await page.locator("#q").focus();
  await page.keyboard.type("x");
  await expect(page.locator("#q")).toHaveValue("x");
  await page.locator("#q").fill("");
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await page.keyboard.press("Control+x");
  await page.waitForTimeout(1200);
  await expect(page.locator("#drawer")).toHaveAttribute("inert", "");

  await page.locator("#q").blur();
  await page.keyboard.press("x");
  await expect(page.locator("#drawer")).not.toHaveAttribute("inert", "");
  await expect(page.locator("#help")).toContainText("Pick a random route");
});

test("State and Route type options show counts that follow the other filters", async ({ page }) => {
  await page.clock.setFixedTime(FIXED_DATE);
  await page.goto(`${PAGE}?demo`);
  await openList(page);
  const num = async (loc) => +(/\((\d+)\)/.exec((await loc.textContent()) || "") || [])[1];
  const all = page.locator('#state button[data-v="all"]');
  const or = page.locator('#state button[data-v="OR"]'), wa = page.locator('#state button[data-v="WA"]');
  await expect(all).toHaveText(/^Both \(\d+\)$/);
  expect(await num(all)).toBe((await num(or)) + (await num(wa)));
  await expect(page.locator('#type option[value="loop"]')).toHaveText(/^Loop \(\d+\)$/);
  const before = await num(all);
  await page.locator('#state button[data-v="WA"]').click();
  expect(await num(all)).toBe(before); // state counts ignore the state filter itself
  await expect(page.locator('#type option[value="all"]')).toHaveText(`Any (${await num(wa)})`);
  await expect(page.locator("#type")).toHaveValue("all");
});

test("forced-colors mode keeps the selected row and pressed toggles visibly marked", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto(`${PAGE}?demo`);
  await expect(page.locator("#list .route").first()).toBeAttached();

  const widths = (sel) => page.locator(sel).first().evaluate((el) => {
    const s = getComputedStyle(el);
    return { border: parseFloat(s.borderTopWidth) || 0, outline: s.outlineStyle === "none" ? 0 : parseFloat(s.outlineWidth) || 0 };
  });
  const row = await widths('#list .route[aria-selected="true"]');
  expect(row.border + row.outline).toBeGreaterThan(0);
  const toggle = await widths('[aria-pressed="true"]');
  expect(toggle.border + toggle.outline).toBeGreaterThan(0);
});

test("Season ending soonest sorts in-season routes by months left, then by months until they open", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-15T12:00:00"));
  await page.goto(`${PAGE}?month=any&sort=season`);
  await expect(page.locator("#sort")).toHaveValue("season");
  await openList(page);
  await expect(page.locator("#list .route").first()).toBeVisible();
  const { ids, expected } = await page.evaluate(() => {
    const m = 10;
    const rank = (r) => {
      const has = (n) => r.months.includes(((n - 1) % 12) + 1);
      if (has(m)) { let e = m; while (e < m + 12 && has(e + 1)) e++; return [0, e - m + 1]; }
      let n = m + 1;
      while (!has(n)) n++;
      return [1, n - m];
    };
    const ids = [...document.querySelectorAll("#list .route")].map((r) => r.dataset.id);
    const ranks = ids.map((id) => rank(window.PNW_ROUTES.find((x) => x.id === id)));
    const sorted = [...ranks].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return { ids, expected: [ranks, sorted] };
  });
  expect(ids.length).toBeGreaterThan(1);
  expect(expected[0]).toEqual(expected[1]);
  expect(expected[0][0][0]).toBe(0);
  expect(expected[0][0][1]).toBe(1);
  await page.locator("#sort").selectOption("drive");
  await expect.poll(() => new URL(page.url()).searchParams.has("sort")).toBe(false);
});
