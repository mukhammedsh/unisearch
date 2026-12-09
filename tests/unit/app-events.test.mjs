import assert from "node:assert/strict";
import { test } from "node:test";
import { APP_EVENTS, createRouteScope, emitAppEvent, onAppEvent } from "../../frontend/javascript/utils/app-events.js";

test("route disposal aborts listeners, runs cleanups in reverse order, and is idempotent", () => {
  const target = new EventTarget();
  const scope = createRouteScope();
  const calls = [];
  scope.on(target, "change", () => calls.push("change"));
  scope.on(target, "reconnect", () => calls.push("reconnect"), { once: true });
  scope.addCleanup(() => calls.push("first cleanup"));
  scope.addCleanup(() => {
    assert.equal(scope.signal.aborted, true);
    target.dispatchEvent(new Event("change"));
    calls.push("second cleanup");
  });

  assert.equal(scope.isDisposed(), false);
  target.dispatchEvent(new Event("change"));
  target.dispatchEvent(new Event("reconnect"));
  target.dispatchEvent(new Event("reconnect"));
  scope.dispose();
  scope.dispose();
  scope.on(target, "change", () => calls.push("late listener"));
  target.dispatchEvent(new Event("change"));

  assert.equal(scope.isDisposed(), true);
  assert.deepEqual(calls, ["change", "reconnect", "second cleanup", "first cleanup"]);
});

test("route disposal removes listeners from targets that ignore signals", () => {
  const target = new EventTarget();
  const stub = {
    addEventListener: (name, handler) => target.addEventListener(name, handler),
    removeEventListener: (name, handler) => target.removeEventListener(name, handler),
  };
  const scope = createRouteScope();
  const handler = () => assert.fail("disposed listener still attached");
  scope.on(stub, "change", handler);
  scope.dispose();
  target.dispatchEvent(new Event("change"));
});

test("app subscriptions attach the original handler to each event and can unsubscribe", (t) => {
  const target = new EventTarget();
  const attached = t.mock.method(target, "addEventListener");
  const originalWindow = globalThis.window;
  globalThis.window = target;
  t.after(() => { globalThis.window = originalWindow; });
  const seen = [];
  function handleAppChange(event) {
    assert.ok(event instanceof CustomEvent);
    seen.push([event.type, event.detail]);
  }
  const names = [APP_EVENTS.currencyChanged, APP_EVENTS.languageChanged];
  const unsubscribe = onAppEvent(names, handleAppChange);
  assert.deepEqual(attached.mock.calls.map(({ arguments: args }) => args[1]), [handleAppChange, handleAppChange]);
  emitAppEvent(APP_EVENTS.currencyChanged, { currency: "EUR" });
  emitAppEvent(APP_EVENTS.languageChanged);
  unsubscribe();
  emitAppEvent(APP_EVENTS.languageChanged);
  assert.deepEqual(seen, [["currencyChanged", { currency: "EUR" }], ["languageChanged", null]]);

  const controller = new AbortController();
  onAppEvent(names, handleAppChange, { signal: controller.signal });
  assert.equal(attached.mock.calls.at(-1).arguments[2].signal, controller.signal);
  controller.abort();
  emitAppEvent(APP_EVENTS.currencyChanged);
  assert.equal(seen.length, 2);
});
