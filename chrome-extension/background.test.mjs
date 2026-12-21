import assert from "node:assert/strict";
import test, { before } from "node:test";

const EXTENSION_ORIGIN = "chrome-extension://test";

let listener;

before(async () => {
  globalThis.chrome = {
    runtime: { getURL: (path) => `${EXTENSION_ORIGIN}/${path}` },
    action: { onClicked: { addListener() {} } },
    tabs: {
      onUpdated: { addListener() {} },
      query: async () => [],
      update: async () => ({}),
      get: async () => ({}),
      remove: async () => {},
      create: async () => ({}),
    },
    windows: { update: async () => {} },
    storage: {
      local: { get: async () => ({}) },
      session: { set: async () => {}, get: async () => ({}), remove: async () => {} },
      onChanged: { addListener() {} },
    },
    scripting: {
      // 用当前测试页面的 document 执行真实的注入函数
      executeScript: async ({ func }) => [{ result: await func() }],
    },
  };

  const { ChromeExtensionListener } = await import("./background.js");
  listener = new ChromeExtensionListener();
  await listener.initialize();
});

function setPage({
  contentType,
  innerText = "",
  textContent = innerText,
  title = "",
  url = "https://example.test/",
}) {
  globalThis.document = {
    contentType,
    title,
    body: { innerText, textContent },
    querySelector: () => null,
  };
  globalThis.window = { location: { href: url } };
}

const openCodeState = JSON.stringify({
  build: "482a0fcaea30",
  en: {
    "rune.web.loading": "Loading…",
    "rune.web.needsWasm":
      "Update your browser to use OpenCode: Chrome or Edge 114, Firefox 112, Safari 17.4 or newer. On iPhone and iPad every browser needs iOS 17.4.",
    "rune.web.signOut": "Sign out",
    "server.connect.address.invalid": "Enter a valid HTTP or HTTPS server address.",
  },
});

test("canvas HTML 页面里的 JSON 状态脚本不会被当成 JSON 响应", async () => {
  // OpenCode 首页：页面由 canvas 渲染，innerText 为空，
  // 尾部 `<script id="page" type="application/json">` 的 textContent 恰好是合法 JSON。
  setPage({
    contentType: "text/html",
    innerText: "",
    textContent: openCodeState,
    title: "OpenCode",
    url: "http://127.0.0.1:28894/",
  });

  assert.equal(await listener.checkPageForJson(1), false);
  assert.equal(await listener.extractJsonFromPage(1), null);
});

test("HTML 页面里可见的 JSON 文本也不会触发自动打开", async () => {
  setPage({
    contentType: "text/html",
    innerText: openCodeState,
    textContent: openCodeState,
    title: "JSON viewer",
    url: "https://example.test/viewer.json",
  });

  assert.equal(await listener.checkPageForJson(1), false);
  assert.equal(await listener.extractJsonFromPage(1), null);
});

test("JSON 响应文档仍会被识别并提取", async () => {
  const body = JSON.stringify({ success: true, data: { users: [{ id: 1 }] } }, null, 2);
  setPage({
    contentType: "application/json",
    innerText: body,
    textContent: body,
    title: "",
    url: "https://example.test/api/users",
  });

  assert.equal(await listener.checkPageForJson(1), true);
  assert.deepEqual(await listener.extractJsonFromPage(1), {
    data: { success: true, data: { users: [{ id: 1 }] } },
    // 提取时会移除控制字符（包括 JSON 的换行缩进）
    rawContent: body.replace(/[\u0000-\u001F\u007F-\u009F]/g, "").trim(),
    url: "https://example.test/api/users",
    title: "",
  });
});

test("+json MIME 与 text/plain JSON 文档仍会被识别", async () => {
  setPage({
    contentType: "application/problem+json; charset=utf-8",
    innerText: '{"title":"Bad Request","status":400}',
    title: "Bad Request",
    url: "https://example.test/problems/1",
  });
  assert.equal(await listener.checkPageForJson(1), true);

  setPage({
    contentType: "text/plain",
    innerText: "[\n  1,\n  2,\n  3\n]",
    title: "",
    url: "https://example.test/numbers.txt",
  });
  assert.equal(await listener.checkPageForJson(1), true);
});

test("HTML 源码文本和非 JSON 的 text/plain 页面不会被识别", async () => {
  setPage({
    contentType: "text/plain",
    innerText: "<!doctype html><html><body>{}</body></html>",
    title: "JSON example",
    url: "https://example.test/example.json",
  });
  assert.equal(await listener.checkPageForJson(1), false);

  setPage({
    contentType: "text/html",
    innerText: "Just a regular page",
    textContent: '{"hidden":true}',
    title: "JSON API docs",
    url: "https://example.test/api/docs",
  });
  assert.equal(await listener.checkPageForJson(1), false);
});
