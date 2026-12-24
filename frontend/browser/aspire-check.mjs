import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

const origin = process.argv[2];
assert.match(origin ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
const name = `aspire-check-${randomUUID()}`;
const files = ["probe.tsx", "entry.tsx", "style.css"].map((suffix) =>
  resolve("app", `${name}-${suffix}`),
);
const created = [];
const component = (label) => `
import React, { useState } from "react";
export default function Probe() {
  const [count, setCount] = useState(0);
  return <button id="${name}" onClick={() => setCount(count + 1)}>${label}:{count}</button>;
}`;
const browser = await chromium.launch(
  !existsSync(chromium.executablePath()) && process.platform === "win32"
    ? { channel: "msedge" }
    : {},
);
try {
  const page = await browser.newPage();
  const errors = [];
  const wrongOrigins = [];
  page.on("response", (response) => {
    if (response.status() >= 400 && errors.length < 20) {
      errors.push(`${response.status()} ${new URL(response.url()).pathname}`);
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error" && errors.length < 20) {
      errors.push(message.text().slice(0, 500));
    }
  });
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 300)));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/") && url.origin !== origin) {
      wrongOrigins.push(url.origin);
    }
  });
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await expect(
    page
      .getByRole("heading", { level: 1 })
      .or(page.getByRole("heading", { level: 2, name: "Configure your Music library" }))
      .first(),
  )
    .toBeVisible({ timeout: 15_000 })
    .catch((error) => {
      throw new Error(`Connected app failed: ${errors.join("; ")}`, {
        cause: error,
      });
    });
  const session = await page.request.get(`${origin}/api/session`);
  assert.equal(session.status(), 200);
  assert.equal(
    (
      await page.request.get(`${origin}/api/session`, {
        headers: { Host: "invalid.example" },
      })
    ).status(),
    421,
  );
  assert.equal(
    (
      await page.request.post(`${origin}/api/jobs`, {
        headers: { Origin: "http://invalid.example", "x-domus-csrf": "1" },
      })
    ).status(),
    403,
  );
  assert.equal(
    (
      await page.request.post(`${origin}/api/jobs`, {
        headers: { Origin: origin },
      })
    ).status(),
    403,
  );
  assert.equal((await page.request.get(`${origin}/@fs/private-config.json`)).status(), 404);
  assert.equal((await page.request.get(`${origin}/@%66s/private-config.js`)).status(), 404);
  errors.length = 0;

  await writeFile(files[0], component("before"), { flag: "wx" });
  created.push(files[0]);
  await writeFile(
    files[1],
    `import React from "react";
import { createRoot } from "react-dom/client";
import Probe from "./${name}-probe.tsx";
import "./${name}-style.css";
const root = document.createElement("section");
(Array.from(document.querySelectorAll("dialog:modal")).at(-1) ?? document.body).appendChild(root);
createRoot(root).render(<Probe />);`,
    { flag: "wx" },
  );
  created.push(files[1]);
  await writeFile(files[2], `#${name} { color: rgb(1, 2, 3); }`, {
    flag: "wx",
  });
  created.push(files[2]);
  await page.evaluate(async (entry) => {
    await import(/* @vite-ignore */ entry);
    window.domusAspireHmrCheck = "same-document";
  }, `/${name}-entry.tsx`);
  const probe = page.locator(`#${name}`);
  await expect(probe).toHaveText("before:0");
  await probe.click();
  await expect(probe).toHaveText("before:1");
  await writeFile(files[0], component("after"));
  await expect(probe).toHaveText("after:1", { timeout: 15_000 });
  await writeFile(files[2], `#${name} { color: rgb(4, 5, 6); }`);
  await expect(probe).toHaveCSS("color", "rgb(4, 5, 6)", { timeout: 15_000 });
  assert.equal(await page.evaluate(() => window.domusAspireHmrCheck), "same-document");
  assert.deepEqual(errors, []);
  assert.deepEqual(wrongOrigins, []);
  console.log("Connected React and CSS hot reload preserved state and API guards.");
} finally {
  await browser.close();
  for (const file of created) {
    await rm(file, { force: true });
  }
}
