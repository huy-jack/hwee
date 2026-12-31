import assert from "node:assert/strict";
import { test } from "node:test";
import { bare, checked, homeFilter, homesOf, isHome, isOn, isStep, namesIn, networkEvent, PERMITTED, passesPassword, siteFilter, siteOf, Typed, typedHome, withoutQuery, withoutSecrets, worksWithPassword, worldsIn } from "../extension/src/rules.ts";

test("the name of a site: what you type, and what an address says", () => {
  for (const [text, site] of [["shop.test", "shop.test"], [" https://www.Shop.test/a?b#c ", "shop.test"], ["http://shop.test:8080/", "shop.test"], ["localhost:3000", "localhost"], ["www.test", "www.test"], ["bücher.test", "xn--bcher-kva.test"], ["https://user:pw@evil.test/shop.test", "evil.test"], ["https://shop.test.evil.test", "shop.test.evil.test"]] as const) assert.equal(siteOf(text), site, text);
  for (const text of ["", " ", null, 5, "file:///etc/passwd", "chrome://settings", "javascript:alert(1)", "data:text/html,x", "https://[::1]/", "a b", `https://${"a".repeat(8_000)}.test`]) assert.equal(siteOf(text), null, String(text).slice(0, 40));
  assert.deepEqual(namesIn(["shop.test", "https://www.shop.test/a", 5, null, "file:///etc/passwd", "a b", "extra.test"]), ["shop.test", "extra.test"]); for (const x of [undefined, null, "shop.test", {}]) assert.deepEqual(namesIn(x), []);
  assert.equal(bare("www.shop.test"), "shop.test");
});
test("only the exact names that you allowed", () => {
  const sites = ["shop.test", "accounts.big.test"], yes = (u?: string) => isOn(u, sites);
  for (const u of [undefined, "", "about:blank", "about:srcdoc", "https://shop.test/a", "http://www.shop.test", "blob:https://shop.test/1-2", "https://accounts.big.test"]) assert.ok(yes(u), u);
  for (const u of ["https://mail.big.test", "https://big.test", "https://a.shop.test", "https://shop.test.evil.test", "https://evil.test/shop.test", "https://shop.test@evil.test/", "blob:https://evil.test/1", "blob:null/1", "file:///home", "chrome://settings", "chrome-extension://abc/x.html", "data:text/html,shop.test", "javascript:1", "view-source:https://shop.test", "about:settings"]) assert.ok(!yes(u), u);
  const filter = new RegExp(siteFilter("shop.test")); for (const u of ["https://shop.test/", "http://www.shop.test:80/x"]) assert.match(u, filter); for (const u of ["https://shopxtest/", "https://a.shop.test/", "https://shop.test.evil.test/", "https://evil.test/https://shop.test/", "https://shop.test@evil.test/"]) assert.doesNotMatch(u, filter);
});
test("Hwee itself, by its address and port", () => {
  for (const [text, is] of [["box.example.ts.net", true], ["https://box.example.ts.net/#/x", true], ["box.example.ts.net:3000", false], ["", false], ["a b", false]] as const) assert.equal(typedHome(text, "https://box.example.ts.net"), is, text); assert.ok(typedHome("localhost:5197", "http://127.0.0.1:5197")); assert.ok(!typedHome("localhost:3000", "http://127.0.0.1:5197")); assert.ok(!typedHome("shop.test", undefined));
  const box = homesOf("https://box.example.ts.net"), local = homesOf("http://localhost:5197"); assert.deepEqual(homesOf(undefined), []); assert.deepEqual(local, ["http://localhost:5197", "http://127.0.0.1:5197"]);
  for (const [homes, yes, no] of [[box, ["https://box.example.ts.net/", "https://BOX.example.ts.net:443/#/s/a/1", "https://x:y@box.example.ts.net/a", "blob:https://box.example.ts.net/1-2"], ["https://box.example.ts.net:3000/", "https://a.box.example.ts.net/", "https://box.example.ts.net.evil.test/", "about:blank", undefined]], [local, ["http://127.0.0.1:5197/", "http://localhost:5197/x", "http://127.1:5197/"], ["http://localhost:3000/", "http://localhost/", "http://localhost:51970/"]]] as const) {
    const stops = (u: string) => homes.some((h) => new RegExp(homeFilter(h)).test(new URL(u).href.replace(/\/\/[^/]*@/, "//")));
    for (const u of yes) { assert.ok(isHome(u, homes), u); if (!u.startsWith("blob:")) assert.ok(stops(u), `Chrome's rule: ${u}`); }
    for (const u of no) { assert.ok(!isHome(u, homes), u); if (u) assert.ok(!stops(u), `Chrome's rule: ${u}`); }
  }
});
test("a command that is not on the list is refused, also a new one", () => {
  for (const m of ["Network.getCookies", "Network.getAllCookies", "Network.setCookie", "Storage.getCookies", "Page.setDownloadBehavior", "Browser.getVersion", "Target.createTarget", "Target.attachToTarget", "Target.getTargets", "DOM.setFileInputFiles", "Page.captureSnapshot", "Fetch.enable", "Debugger.enable", "Runtime.compileScript", "IO.read", "Autofill.trigger", "WebAuthn.enable", "Extensions.loadUnpacked", "toString", "__proto__"]) assert.throws(() => checked(m, {}), /not on the list/, m);
  for (const m of PERMITTED) assert.doesNotThrow(() => checked(m, {}), m);
});
test("a permitted command with something bad in it", () => {
  for (const p of [{ commands: ["paste"] }, { commands: ["PasteAndMatchStyle"] }, { commands: ["yank"] }, { modifiers: 2, key: "v" }, { modifiers: 4, key: "V" }, { modifiers: 2, code: "KeyV" }, { modifiers: 10, windowsVirtualKeyCode: 86 }, { modifiers: 8, key: "Insert" }]) assert.throws(() => checked("Input.dispatchKeyEvent", p), /clipboard/, JSON.stringify(p));
  for (const p of [{ key: "v", text: "v" }, { modifiers: 8, key: "V", text: "V" }, { modifiers: 2, key: "a" }, { commands: ["selectAll"] }]) assert.equal(checked("Input.dispatchKeyEvent", p), p);
  assert.throws(() => checked("Input.dispatchMouseEvent", { button: "middle" })); assert.throws(() => checked("Input.dispatchMouseEvent", { buttons: 5 })); assert.throws(() => checked("Input.dispatchDragEvent", { data: { files: ["/etc/passwd"] } }));
  assert.deepEqual(checked("Page.createIsolatedWorld", { frameId: "f", worldName: "w", grantUniveralAccess: true, grantUniversalAccess: true }), { frameId: "f", worldName: "w" });
  assert.deepEqual(checked("Runtime.evaluate", { expression: "1", includeCommandLineAPI: true }), { expression: "1" }); assert.deepEqual(checked("Target.getTargetInfo", { targetId: "another" }), {}); assert.deepEqual(checked("Target.setAutoAttach", { autoAttach: true, filter: [{ type: "page" }], flatten: false }), { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  assert.deepEqual(worldsIn({ contextId: 3, objectId: "-12.7.1", arguments: [{ objectId: "-12.8.4" }, { value: 1 }] }), [3, 7, 8]); assert.deepEqual(worldsIn({ uniqueContextId: "x" }), ["x"]); assert.deepEqual(worldsIn(undefined), []);
});
test("no login cookie and nothing that was sent comes back", () => {
  const got = JSON.stringify(withoutSecrets({ request: { url: "https://shop.test", headers: { Cookie: "S1", Authorization: "S2", accept: "x" }, postData: "S3", hasPostData: true, postDataEntries: [{ bytes: "S4" }] }, headers: [{ name: "Set-Cookie", value: "S5" }, { name: "date", value: "today" }], headersText: "S6", associatedCookies: [{ cookie: { value: "S7" } }] }));
  assert.doesNotMatch(got, /S\d/); assert.match(got, /accept/); assert.match(got, /today/);
  assert.deepEqual(withoutQuery({ a: ["https://shop.test/in?pw=1#x"], b: "what? ever" }), { a: ["https://shop.test/in"], b: "what? ever" });
});
test("the headers of an answer go on only with the address of an allowed site", () => {
  const ok = (u: string) => u.startsWith("https://shop.test/"), headers = { "x-secret": "1" }, get = (method: string, params: object) => networkEvent(`Network.${method}`, { requestId: "1", ...params }, ok);
  // Chrome sends these without an address, and in any order.
  for (const m of ["requestWillBeSentExtraInfo", "responseReceivedExtraInfo", "responseReceivedEarlyHints", "webSocketFrameSent", "requestIntercepted", "reportingApiReportAdded", "somethingNew"]) assert.equal(get(m, { headers }), null, m);
  for (const url of ["https://mail.test/", "", undefined]) { const r = get("responseReceived", { response: { url, headers, requestHeaders: headers, status: 200 }, hasExtraInfo: true }); assert.ok(!JSON.stringify(r).includes("x-secret"), String(url)); assert.equal(r.response.status, 200); assert.equal(r.hasExtraInfo, false); }
  assert.deepEqual(get("responseReceived", { response: { url: "https://shop.test/", headers } }).response.headers, headers);
  // From an allowed site to another one, and back: each answer counts by its own address.
  const via = (url: string) => get("requestWillBeSent", { request: { url: "https://shop.test/b", headers: {} }, redirectResponse: { url, headers }, redirectHasExtraInfo: true }); assert.deepEqual(via("https://shop.test/a").redirectResponse.headers, headers); assert.deepEqual(via("https://mail.test/a").redirectResponse.headers, {}); assert.equal(via("https://shop.test/a").redirectHasExtraInfo, false);
  assert.deepEqual(get("webSocketHandshakeResponseReceived", { response: { status: 101, statusText: "Switching", headers, headersText: "x-secret: 1", requestHeaders: headers } }).response, { status: 101, statusText: "Switching", headers: {} }); assert.deepEqual(get("webSocketWillSendHandshakeRequest", { request: { headers } }).request, { headers: {} });
  assert.ok(get("loadingFinished", {}) && get("webSocketFrameReceived", {}));
});
test("with a password in the page: only leaving it, and nothing to read", () => {
  for (const m of ["Page.captureScreenshot", "Runtime.evaluate", "Runtime.callFunctionOn", "DOM.getDocument", "Accessibility.getFullAXTree", "Input.dispatchKeyEvent", "Network.getResponseBody", "Page.printToPDF", "Runtime.getProperties"]) assert.ok(!worksWithPassword(m, {}), m);
  assert.ok(worksWithPassword("Page.navigate", {})); assert.ok(worksWithPassword("Page.addScriptToEvaluateOnNewDocument", {})); assert.ok(!worksWithPassword("Page.addScriptToEvaluateOnNewDocument", { runImmediately: true }));
  for (const m of ["Runtime.consoleAPICalled", "Log.entryAdded", "Runtime.bindingCalled", "Page.screencastFrame", "Page.javascriptDialogOpening", "DOM.setChildNodes"]) assert.ok(!passesPassword(m), m); assert.ok(passesPassword("Page.frameNavigated"));
  assert.ok(isStep("Input.insertText") && isStep("Page.navigate") && !isStep("Page.screencastFrameAck") && !isStep("Page.startScreencast"));
});
test("what Claude typed itself is no secret", () => {
  const t = new Typed(), key = (k: string, text = k.length === 1 ? k : "") => t.note("Input.dispatchKeyEvent", { type: "keyDown", key: k, text });
  assert.ok(t.has("")); assert.ok(!t.has("abc")); t.note("Input.insertText", { text: "whole" }); assert.ok(t.has("whole") && !t.has("whole1"));
  for (const k of ["a", "b", "x", "Backspace", "c"]) key(k); assert.ok(t.has("abc") && !t.has("abx")); t.note("Input.dispatchKeyEvent", { type: "keyUp", key: "d", text: "d" }); assert.ok(t.has("abc")); key("Tab"); assert.ok(!t.has("abc")); key("q"); t.note("Input.dispatchMouseEvent", { type: "mousePressed" }); assert.ok(!t.has("q"));
});
