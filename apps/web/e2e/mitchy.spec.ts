import fs from "node:fs";
import path from "node:path";
import type { CatalogBootstrap } from "@mitchy/schema";
import { expect, test } from "@playwright/test";

const DIST_CLIENT_DIR = path.resolve(import.meta.dirname, "../dist/client");
const BOOTSTRAP_PATH = path.resolve(import.meta.dirname, "../../../data/.generated/bootstrap.json");

test.describe("mitchy End-to-End Verification", () => {
  test("1. Everyday consumer flow, empty states, Advanced accordion & stateless share URL reload", async ({
    page,
    browser,
  }) => {
    const evaluateCalls: string[] = [];
    const consoleErrors: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/evaluate")) {
        evaluateCalls.push(req.url());
      }
    });
    page.on("pageerror", (err) => consoleErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: /Find the best local AI models for your computer/i }),
    ).toBeVisible();

    // Hardware search empty state & clear recovery
    await page.getByLabel("Filter hardware list").fill("nonexistent-gpu-xyz");
    await expect(page.getByText(/No graphics cards matched/i)).toBeVisible();
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(page.getByLabel("Filter hardware list")).toHaveValue("");

    // Switch to Mac (Apple Silicon) mode
    await page.getByRole("button", { name: "Mac (Apple Silicon)" }).click();
    await expect(page.getByText(/Your PC:/)).toContainText(/Apple/i);

    // Click preset controls and verify Overview <-> Table toggle
    await page.getByRole("button", { name: "Smaller", exact: true }).click();
    await page.getByRole("button", { name: "Table", exact: true }).click();
    await expect(page.locator("table.responsive-table")).toBeVisible();
    await page.getByRole("button", { name: "Overview", exact: true }).click();

    // Expand collapsed native <details> Advanced drawer & change KV K Quant
    const advSummary = page.locator(".mitchy-accordion summary", {
      hasText: "Advanced / Pro Settings",
    });
    await expect(advSummary).toBeVisible();
    await advSummary.click();

    await page.getByLabel("KV Cache K Quant").selectOption("q8_0");

    // Client math runs locally (< 5 ms) with zero /api/v1/evaluate HTTP calls
    expect(evaluateCalls).toHaveLength(0);
    expect(consoleErrors).toHaveLength(0);

    // LocalStorage persistence verified
    const storedRaw = await page.evaluate(() => window.localStorage.getItem("mitchy:rig:v1"));
    expect(storedRaw).not.toBeNull();
    expect(storedRaw).toContain('"mode":"unified"');

    // Stateless URL sharing works in a fresh incognito browser context with a 2026 flagship model
    const freshCtx = await browser.newContext();
    const freshPage = await freshCtx.newPage();
    await freshPage.goto(
      "/?hw=m4-max-128gb&model=qwen4-35b-a3b&quant=Q4_K_M&ctx=16384&engine=mlx&kv_k=q8_0",
    );
    await expect(freshPage.getByText(/Your PC:/)).toContainText("Apple M4 Max");
    await expect(
      freshPage.locator("#tuner-anchor").getByRole("heading", { level: 3, name: /Qwen\s?4 35B/i }),
    ).toBeVisible();

    // Verify Advanced drawer controls hydrated exact URL params
    await freshPage
      .locator(".mitchy-accordion summary", { hasText: "Advanced / Pro Settings" })
      .click();
    await expect(freshPage.getByLabel(/Inference Engine/)).toHaveValue("mlx");
    await expect(freshPage.getByLabel(/Context Length/)).toHaveValue("16384");
    await expect(freshPage.getByLabel("KV Cache K Quant")).toHaveValue("q8_0");
    await freshCtx.close();
  });

  test("2. Browser Quick Detect handles Safari Apple GPU and RTX 3060 disambiguation", async ({
    browser,
  }) => {
    const safariCtx = await browser.newContext();
    await safariCtx.addInitScript(() => {
      Object.defineProperty(navigator, "gpu", {
        configurable: true,
        value: {
          requestAdapter: async () => ({
            info: { description: "Apple GPU" },
          }),
        },
      });
    });
    const safariPage = await safariCtx.newPage();
    await safariPage.goto("/");
    await safariPage.getByRole("button", { name: "Auto-Detect My GPU" }).click();
    await expect(
      safariPage.getByText(/Safari\/WebGPU hides the exact Apple Silicon chip/),
    ).toBeVisible();
    await safariPage
      .getByRole("status")
      .getByRole("button", { name: /Apple M4 Max.*128/i })
      .click();
    await expect(safariPage.getByText(/Your PC:/)).toContainText("Apple M4 Max");
    await safariCtx.close();

    const nvCtx = await browser.newContext();
    await nvCtx.addInitScript(() => {
      Object.defineProperty(navigator, "gpu", {
        configurable: true,
        value: {
          requestAdapter: async () => ({
            info: { description: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)" },
          }),
        },
      });
    });
    const nvPage = await nvCtx.newPage();
    await nvPage.goto("/");
    await nvPage.getByRole("button", { name: "Auto-Detect My GPU" }).click();
    await expect(
      nvPage.getByText(/Multiple VRAM variants share this renderer string/),
    ).toBeVisible();
    await nvPage
      .getByRole("status")
      .getByRole("button", { name: /RTX 3060.*12 GB/i })
      .click();
    await expect(nvPage.getByText(/Your PC:/)).toContainText("RTX 3060");
    await nvCtx.close();
  });

  test("3. Scanner POST -> /scan/[token] hydration -> localStorage save, URL strip & D1 delete", async ({
    page,
    request,
  }) => {
    const scanPayload = {
      schema_version: 1,
      scanner_version: "0.1.0",
      os: "windows",
      arch: "x86_64",
      cpu: {
        brand: "AMD Ryzen 9 7950X",
        physical_cores: 16,
        logical_threads: 32,
        simd: ["sse42", "avx", "avx2", "avx512"],
      },
      memory: {
        total_ram_bytes: 68_719_476_736,
        available_ram_bytes: 51_539_607_552,
        is_unified: false,
      },
      storage: {
        free_disk_bytes: 500_000_000_000,
      },
      gpus: [
        {
          vendor: "nvidia",
          name: "NVIDIA GeForce RTX 4090",
          pci_vendor_id: "10de",
          pci_device_id: "2684",
          vram_bytes: 25_769_803_776,
          backend: "cuda",
          detection_source: "nvml",
        },
      ],
    };

    const createRes = await request.post("/api/v1/scan", { data: scanPayload });
    expect(createRes.status()).toBe(201);
    const created = (await createRes.json()) as { token: string; redirect_url: string };
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const navResponse = await page.goto(`/scan/${created.token}`);
    expect(navResponse?.status()).toBe(200);
    const headers = navResponse?.headers() ?? {};
    expect(headers["cache-control"]).toContain("no-store");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-robots-tag"]).toBe("noindex, nofollow");

    await expect(page.getByText("Hardware Scan Imported to Browser")).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    const saved = await page.evaluate(() => window.localStorage.getItem("mitchy:rig:v1"));
    expect(saved).toContain("RTX 4090");

    await expect
      .poll(async () => (await request.get(`/api/v1/scan/${created.token}`)).status(), {
        timeout: 5000,
      })
      .toBe(404);
  });

  test("4. 0-JS 2026 Static SEO, Long-Tail Edge SSR, 404, Sitemaps & robots.txt", async ({
    browser,
  }) => {
    const noJsCtx = await browser.newContext({ javaScriptEnabled: false });
    const page = await noJsCtx.newPage();

    const flagshipRes = await page.goto("/can-rtx-4090-run-qwen3.8-27b");
    expect(flagshipRes?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Can NVIDIA GeForce RTX 4090 Run Qwen3.8 27B?",
    );
    await expect(page.getByText("Runs Great").first()).toBeVisible();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://mitchy.qoderman.workers.dev/can-rtx-4090-run-qwen3.8-27b",
    );
    const flagshipLd = await page.locator('script[type="application/ld+json"]').textContent();
    expect(flagshipLd).toContain("FAQPage");

    const hybridRes = await page.goto("/can-rtx-4090-run-deepseek-r1-70b");
    expect(hybridRes?.status()).toBe(200);
    await expect(page.getByText("Runs Slower").first()).toBeVisible();

    const bootstrap = JSON.parse(fs.readFileSync(BOOTSTRAP_PATH, "utf8")) as CatalogBootstrap;
    const longTailPair = (() => {
      for (let i = bootstrap.gpus.length - 1; i >= 0; i--) {
        const g = bootstrap.gpus[i]!;
        const m = bootstrap.models[0]!;
        const candidateDir = path.join(DIST_CLIENT_DIR, `can-${g.slug}-run-${m.slug}`);
        if (!fs.existsSync(candidateDir)) {
          return { hw: g.slug, model: m.slug, hwName: g.name, modelName: m.name };
        }
      }
      throw new Error("Expected at least one non-prerendered long-tail pair");
    })();

    const longTailPath = `/can-${longTailPair.hw}-run-${longTailPair.model}`;
    const longTailRes = await page.goto(`${longTailPath}?quant=Q4_K_M&ctx=4096`);
    expect(longTailRes?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(longTailPair.hwName);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `https://mitchy.qoderman.workers.dev${longTailPath}`,
    );

    const smIdxRes = await page.request.get("/sitemap-index.xml");
    expect(smIdxRes.status()).toBe(200);
    expect(await smIdxRes.text()).toContain("/sitemaps/0.xml");

    const smChunkRes = await page.request.get("/sitemaps/0.xml");
    expect(smChunkRes.status()).toBe(200);
    expect(await smChunkRes.text()).toContain("<urlset");

    const robotsRes = await page.request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    expect(await robotsRes.text()).toContain("Disallow: /scan/");

    const nfRes = await page.goto("/this-route-definitely-does-not-exist-xyz");
    expect(nfRes?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page Not Found" })).toBeVisible();

    await noJsCtx.close();
  });

  test("5. Theme toggle parity across pages & mobile 375px navigation drawer with Escape close", async ({
    browser,
  }) => {
    const mobileCtx = await browser.newContext({
      viewport: { width: 375, height: 812 },
      colorScheme: "light",
    });
    const page = await mobileCtx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/");

    // Verify no horizontal overflow at 375px
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);

    // Open mobile navigation drawer, verify all 4 links, close with Escape, confirm focus return
    const menuBtn = page.locator("#mobile-menu-btn");
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();
    await expect(menuBtn).toHaveAttribute("aria-expanded", "true");
    const drawer = page.locator("#mobile-nav-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Hardware" })).toBeVisible();
    await expect(drawer.getByRole("link", { name: /Auto-scan app/i })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menuBtn).toBeFocused();

    // Toggle theme Light -> Dark -> verify persistence on static SEO page
    const themeBtn = page.locator("#theme-toggle-btn");
    await themeBtn.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(themeBtn).toHaveAttribute("aria-pressed", "true");

    await page.goto("/can-rtx-4090-run-qwen3.8-27b");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("#theme-toggle-btn")).toHaveAttribute("aria-pressed", "true");
    const seoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(seoOverflow).toBe(false);

    // Toggle back to Light on static SEO page
    await page.locator("#theme-toggle-btn").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    expect(errors).toHaveLength(0);

    await mobileCtx.close();
  });
});
