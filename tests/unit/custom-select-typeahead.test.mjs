import './setup.mjs';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initCustomSelect } from '../../frontend/javascript/utils/selects.js';

class ClassList {
  constructor() {
    this._set = new Set();
  }
  add(...classes) {
    classes.forEach((c) => this._set.add(c));
  }
  remove(...classes) {
    classes.forEach((c) => this._set.delete(c));
  }
  contains(cls) {
    return this._set.has(cls);
  }
  toggle(cls, force) {
    if (force !== undefined) {
      if (force) this._set.add(cls);
      else this._set.delete(cls);
      return force;
    }
    if (this._set.has(cls)) {
      this._set.delete(cls);
      return false;
    }
    this._set.add(cls);
    return true;
  }
  has(cls) {
    return this._set.has(cls);
  }
}

class MockElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.id = '';
    this.name = '';
    this.attributes = new Map();
    this.classList = new ClassList();
    this.children = [];
    this.parentNode = null;
    this.nextSibling = null;
    this._listeners = new Map();
    this.disabled = false;
    this.dataset = {};
    const properties = new Map();
    this.style = {
      removeProperty: (key) => properties.delete(key),
      setProperty: (key, value) => properties.set(key, value),
      getPropertyValue: (key) => properties.get(key),
    };
    this._value = '';
    this._text = '';
    this._textContent = '';
    this._innerHTML = '';
    this.selectedIndex = 0;
    this.labels = [];
  }

  get value() {
    if (this.tagName === 'SELECT') {
      const selected = this.options.find((o) => o.selected);
      return selected ? selected.value : (this.options[0]?.value || '');
    }
    return this._value;
  }

  set value(val) {
    this._value = String(val);
    if (this.tagName === 'SELECT') {
      this.options.forEach((opt, idx) => {
        opt.selected = String(opt.value) === String(val);
        if (opt.selected) this.selectedIndex = idx;
      });
    }
  }

  get text() {
    return this._text || this._textContent;
  }

  set text(val) {
    this._text = val;
    this._textContent = val;
  }

  get textContent() {
    if (this.children.length) {
      return this.children.map((c) => c.textContent).join(' ');
    }
    return this._textContent;
  }

  set textContent(val) {
    this._textContent = val;
    this._text = val;
    this.children = [];
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(val) {
    this._innerHTML = val;
    if (val === '') {
      this.children = [];
    }
  }

  replaceChildren(...nodes) {
    this._innerHTML = '';
    this.children = [];
    nodes.forEach((node) => this.appendChild(node));
  }

  get options() {
    if (this.tagName !== 'SELECT') return [];
    const opts = [];
    const collect = (node) => {
      node.children.forEach((c) => {
        if (c.tagName === 'OPTION') opts.push(c);
        else if (c.tagName === 'OPTGROUP') collect(c);
      });
    };
    collect(this);
    return opts;
  }

  setAttribute(name, val) {
    this.attributes.set(name, String(val));
    if (name === 'id') this.id = String(val);
    if (name === 'class') {
      this.classList = new ClassList();
      String(val).split(' ').filter(Boolean).forEach((c) => this.classList.add(c));
    }
  }

  get className() {
    return this.attributes.get('class') || '';
  }

  set className(val) {
    this.setAttribute('class', val);
  }

  getBoundingClientRect() {
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  }

  getAttribute(name) {
    if (name === 'id') return this.id || null;
    if (name === 'label') return this.attributes.get('label') || null;
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  appendChild(child) {
    child.parentNode = this;
    const last = this.children[this.children.length - 1];
    if (last) last.nextSibling = child;
    child.nextSibling = null;
    this.children.push(child);
    return child;
  }

  insertBefore(newNode, refNode) {
    newNode.parentNode = this;
    const idx = this.children.indexOf(refNode);
    if (idx === -1) {
      return this.appendChild(newNode);
    }
    this.children.splice(idx, 0, newNode);
    newNode.nextSibling = refNode;
    return newNode;
  }

  addEventListener(event, fn) {
    if (!this._listeners.has(event)) {
      this._listeners.set(event, []);
    }
    this._listeners.get(event).push(fn);
  }

  removeEventListener(event, fn) {
    const list = this._listeners.get(event) || [];
    this._listeners.set(event, list.filter((l) => l !== fn));
  }

  dispatchEvent(event) {
    const list = this._listeners.get(event.type) || [];
    list.forEach((fn) => fn(event));
  }

  querySelector(selector) {
    const all = this.querySelectorAll(selector);
    return all.length ? all[0] : null;
  }

  querySelectorAll(selector) {
    const results = [];
    const match = (el) => {
      if (selector.startsWith('.') && el.classList?.has(selector.slice(1))) return true;
      if (selector.startsWith('#') && el.id === selector.slice(1)) return true;
      if (selector === '.custom-option:not(.is-disabled)') {
        return el.classList?.has('custom-option') && !el.classList?.has('is-disabled');
      }
      if (selector === '.custom-option.selected') {
        return el.classList?.has('custom-option') && el.classList?.has('selected');
      }
      if (selector === '.custom-option.is-highlighted') {
        return el.classList?.has('custom-option') && el.classList?.has('is-highlighted');
      }
      if (selector === '.custom-option') return el.classList?.has('custom-option');
      if (selector === '.custom-optgroup-label') return el.classList?.has('custom-optgroup-label');
      if (selector === '.custom-select-trigger') return el.classList?.has('custom-select-trigger');
      if (selector === '.custom-options') return el.classList?.has('custom-options');
      return false;
    };

    const traverse = (node) => {
      node.children.forEach((child) => {
        if (match(child)) results.push(child);
        traverse(child);
      });
    };
    traverse(this);
    return results;
  }

  closest(selector) {
    let curr = this;
    while (curr) {
      if (selector.startsWith('.') && curr.classList?.has(selector.slice(1))) return curr;
      curr = curr.parentNode;
    }
    return null;
  }

  contains(node) {
    let curr = node;
    while (curr) {
      if (curr === this) return true;
      curr = curr.parentNode;
    }
    return false;
  }

  scrollIntoView() {}

  focus() {}
}

function createSelectWithOptgroups() {
  const container = new MockElement('div');
  const select = new MockElement('select');
  select.id = 'currencyTestSelect';
  select.name = 'currency';
  container.appendChild(select);

  // Group 1: Central Asia & CIS
  const group1 = new MockElement('optgroup');
  group1.setAttribute('label', 'Central Asia & CIS');
  const optKzt = new MockElement('option');
  optKzt.value = 'KZT';
  optKzt.text = 'Kazakhstani Tenge (KZT, ₸)';
  const optRub = new MockElement('option');
  optRub.value = 'RUB';
  optRub.text = 'Russian Ruble (RUB, ₽)';
  const optUzs = new MockElement('option');
  optUzs.value = 'UZS';
  optUzs.text = 'Uzbekistani Som (UZS, soʻm)';
  group1.appendChild(optKzt);
  group1.appendChild(optRub);
  group1.appendChild(optUzs);
  select.appendChild(group1);

  // Group 2: Americas
  const group2 = new MockElement('optgroup');
  group2.setAttribute('label', 'Americas');
  const optUsd = new MockElement('option');
  optUsd.value = 'USD';
  optUsd.text = 'US Dollar (USD, $)';
  optUsd.selected = true;
  const optCad = new MockElement('option');
  optCad.value = 'CAD';
  optCad.text = 'Canadian Dollar (CAD, CA$)';
  group2.appendChild(optUsd);
  group2.appendChild(optCad);
  select.appendChild(group2);

  select.value = 'USD';
  return { container, select };
}

describe('custom-select-typeahead and optgroups', () => {
  let docElements;

  beforeEach(() => {
    global.window.getComputedStyle = () => ({ marginBlockStart: '0px' });
    docElements = new Map();
    global.document.createElement = (tag) => new MockElement(tag);
    global.document.createDocumentFragment = () => new MockElement('fragment');
    global.document.getElementById = (id) => docElements.get(id) || null;
    global.document.querySelectorAll = () => [];
  });

  it('renders optgroup presentation labels that cannot be selected', () => {
    const { select } = createSelectWithOptgroups();
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    assert.ok(wrapper.classList.has('custom-select-wrapper'));

    const customOptions = wrapper.querySelector('.custom-options');
    assert.ok(customOptions);

    const optgroupLabels = customOptions.querySelectorAll('.custom-optgroup-label');
    assert.equal(optgroupLabels.length, 2);
    assert.equal(optgroupLabels[0].textContent, 'Central Asia & CIS');
    assert.equal(optgroupLabels[0].getAttribute('role'), 'presentation');
    assert.equal(optgroupLabels[1].textContent, 'Americas');

    const options = customOptions.querySelectorAll('.custom-option');
    assert.equal(options.length, 5);

    // Clicking an optgroup label does not change selection
    optgroupLabels[0].dispatchEvent({ type: 'click', target: optgroupLabels[0] });
    assert.equal(select.value, 'USD');
  });

  it('uses an associated label as the custom combobox accessible name', () => {
    const { select } = createSelectWithOptgroups();
    const label = new MockElement('label');
    label.textContent = 'Country';
    select.labels = [label];
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const trigger = select.parentNode.querySelector('.custom-select-trigger');
    assert.equal(trigger.getAttribute('aria-label'), 'Country');
    label.textContent = 'Country name';
    select.dispatchEvent({ type: 'change' });
    assert.equal(trigger.getAttribute('aria-label'), 'Country name');
  });

  it('releases language listeners and observers when a dynamic select is removed', () => {
    const originalAdd = window.addEventListener;
    const originalRemove = window.removeEventListener;
    const originalObserver = global.MutationObserver;
    const listeners = new Set();
    let disconnects = 0;
    window.addEventListener = (type, handler) => { if (type === 'languageChanged') listeners.add(handler); };
    window.removeEventListener = (type, handler) => { if (type === 'languageChanged') listeners.delete(handler); };
    global.MutationObserver = class { observe() {} disconnect() { disconnects += 1; } };
    try {
      const { select } = createSelectWithOptgroups();
      docElements.set(select.id, select);
      const dispose = initCustomSelect(select.id);
      initCustomSelect(select.id);
      assert.equal(listeners.size, 1);
      dispose();
      dispose();
      assert.equal(listeners.size, 0);
      assert.equal(disconnects, 1);
      const disposeAgain = initCustomSelect(select.id);
      assert.equal(listeners.size, 1);
      disposeAgain();
      assert.equal(listeners.size, 0);
      assert.equal(disconnects, 2);
    } finally {
      window.addEventListener = originalAdd;
      window.removeEventListener = originalRemove;
      global.MutationObserver = originalObserver;
    }
  });

  it('navigates with single character typeahead when closed and updates select.value', async () => {
    const { select } = createSelectWithOptgroups();
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');
    assert.equal(select.value, 'USD');

    // Press 'k' -> matches 'Kazakhstani Tenge'
    trigger.dispatchEvent({
      type: 'keydown',
      key: 'k',
      preventDefault: () => {},
    });

    assert.equal(select.value, 'KZT');

    // Wait for buffer to clear before pressing 'r'
    await new Promise((resolve) => setTimeout(resolve, 850));

    // Press 'r' -> matches 'Russian Ruble'
    trigger.dispatchEvent({
      type: 'keydown',
      key: 'r',
      preventDefault: () => {},
    });

    assert.equal(select.value, 'RUB');
  });

  it('cycles through matches when pressing the same key repeatedly', () => {
    const { select } = createSelectWithOptgroups();
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');
    assert.equal(select.value, 'USD');

    // First 'u' -> jumps from USD forward: wraps or next starts with 'u' (UZS or USD)
    trigger.dispatchEvent({
      type: 'keydown',
      key: 'u',
      preventDefault: () => {},
    });
    const firstVal = select.value;
    assert.ok(firstVal === 'UZS' || firstVal === 'USD');

    // Second 'u' -> cycles to the other 'u' currency
    trigger.dispatchEvent({
      type: 'keydown',
      key: 'u',
      preventDefault: () => {},
    });
    const secondVal = select.value;
    assert.notEqual(firstVal, secondVal);
    assert.ok(secondVal === 'UZS' || secondVal === 'USD');

    // Third 'u' -> wraps back to firstVal
    trigger.dispatchEvent({
      type: 'keydown',
      key: 'u',
      preventDefault: () => {},
    });
    assert.equal(select.value, firstVal);
  });

  it('matches multi-character buffer within typing interval', () => {
    const { select } = createSelectWithOptgroups();
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');

    // Type 'c', then 'a' -> matches 'Canadian Dollar'
    trigger.dispatchEvent({
      type: 'keydown',
      key: 'c',
      preventDefault: () => {},
    });
    assert.equal(select.value, 'CAD');

    trigger.dispatchEvent({
      type: 'keydown',
      key: 'a',
      preventDefault: () => {},
    });
    assert.equal(select.value, 'CAD');
  });

  it('highlights matching option when open without immediately committing value', () => {
    const { select } = createSelectWithOptgroups();
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');
    const customOptions = wrapper.querySelector('.custom-options');

    // Open dropdown via click
    trigger.dispatchEvent({
      type: 'click',
      stopPropagation: () => {},
    });
    assert.ok(wrapper.classList.has('open'));

    // Press 'k' when open
    trigger.dispatchEvent({
      type: 'keydown',
      key: 'k',
      preventDefault: () => {},
    });

    // Option for KZT is highlighted
    const highlighted = customOptions.querySelector('.custom-option.is-highlighted');
    assert.ok(highlighted);
    assert.equal(highlighted.getAttribute('data-value'), 'KZT');

    // select.value has NOT changed yet (still USD until Enter/click)
    assert.equal(select.value, 'USD');

    // Press Enter to commit selection
    trigger.dispatchEvent({
      type: 'keydown',
      key: 'Enter',
      preventDefault: () => {},
    });
    assert.equal(select.value, 'KZT');
    assert.ok(!wrapper.classList.has('open'));
  });

  it('adds open-up when space below is limited and keeps it until the next open recalculates', () => {
    const { select } = createSelectWithOptgroups();
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');

    trigger.getBoundingClientRect = () => ({
      top: 400,
      bottom: 440,
      left: 10,
      right: 200,
      width: 190,
      height: 40,
    });

    global.window.innerHeight = 540;
    global.window.getComputedStyle = () => ({ marginBlockStart: '0px' });
    const panel = wrapper.querySelector('.custom-options');
    panel.offsetHeight = 160;

    trigger.dispatchEvent({
      type: 'click',
      stopPropagation: () => {},
    });

    assert.ok(wrapper.classList.has('open'));
    assert.ok(wrapper.classList.has('open-up'));
    assert.equal(panel.style.getPropertyValue('--dropdown-available-height'), '400px');

    trigger.dispatchEvent({
      type: 'click',
      stopPropagation: () => {},
    });

    // The closing panel must exit toward its trigger, so the direction class outlives `open`.
    assert.ok(!wrapper.classList.has('open'));
    assert.ok(wrapper.classList.has('open-up'));
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');

    trigger.getBoundingClientRect = () => ({
      top: 20,
      bottom: 60,
      left: 10,
      right: 200,
      width: 190,
      height: 40,
    });
    trigger.dispatchEvent({
      type: 'click',
      stopPropagation: () => {},
    });

    assert.ok(wrapper.classList.has('open'));
    assert.ok(!wrapper.classList.has('open-up'));
  });

  it('opens a short panel below the trigger if it fits', () => {
    const { select } = createSelectWithOptgroups();
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');

    trigger.getBoundingClientRect = () => ({
      top: 400,
      bottom: 440,
      left: 10,
      right: 200,
      width: 190,
      height: 40,
    });

    global.window.innerHeight = 540;
    global.window.getComputedStyle = () => ({ marginBlockStart: '0px' });
    const panel = wrapper.querySelector('.custom-options');
    panel.offsetHeight = 80;

    trigger.dispatchEvent({
      type: 'click',
      stopPropagation: () => {},
    });

    assert.ok(wrapper.classList.has('open'));
    assert.ok(!wrapper.classList.has('open-up'));
    assert.equal(panel.style.getPropertyValue('--dropdown-available-height'), '100px');
  });

  it('measures clipping ancestors before opening and panel height after display becomes visible', () => {
    const { select } = createSelectWithOptgroups();
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');
    const panel = wrapper.querySelector('.custom-options');

    let parentMeasuredWhileClosed = false;
    const scrollParent = {
      parentElement: null,
      clientTop: 0,
      get clientHeight() {
        parentMeasuredWhileClosed = !wrapper.classList.has('open');
        return 400;
      },
      getBoundingClientRect: () => ({ top: 100, bottom: 500, left: 0, right: 320, width: 320, height: 400 }),
    };
    wrapper.parentElement = scrollParent;

    trigger.getBoundingClientRect = () => ({
      top: 400,
      bottom: 440,
      left: 10,
      right: 200,
      width: 190,
      height: 40,
    });

    Object.defineProperty(panel, 'offsetHeight', {
      configurable: true,
      get() {
        return wrapper.classList.has('open') ? 160 : 0;
      },
    });

    global.window.innerHeight = 900;
    global.window.getComputedStyle = (node) => (node === scrollParent ? { overflowY: 'auto' } : { marginBlockStart: '0px' });

    trigger.dispatchEvent({
      type: 'click',
      stopPropagation: () => {},
    });

    assert.equal(parentMeasuredWhileClosed, true);
    assert.ok(wrapper.classList.has('open'));
    assert.ok(wrapper.classList.has('open-up'));
    assert.equal(panel.style.getPropertyValue('--dropdown-available-height'), '300px');
  });

  it('ignores Enter in searchable select while IME composition is active', () => {
    const { select } = createSelectWithOptgroups();
    select.dataset.searchable = 'true';
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');
    const searchInput = wrapper.querySelector('.custom-select-search');
    assert.ok(searchInput);

    trigger.dispatchEvent({ type: 'click', stopPropagation: () => {} });
    assert.ok(wrapper.classList.has('open'));

    searchInput.value = 'Kaz';
    searchInput.dispatchEvent({ type: 'input' });

    searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', isComposing: true, preventDefault: () => {} });
    assert.equal(select.value, 'USD');
    assert.ok(wrapper.classList.has('open'));

    searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', keyCode: 229, preventDefault: () => {} });
    assert.equal(select.value, 'USD');
    assert.ok(wrapper.classList.has('open'));

    searchInput.dispatchEvent({ type: 'keydown', key: 'Enter', isComposing: false, keyCode: 13, preventDefault: () => {} });
    assert.equal(select.value, 'KZT');
    assert.ok(!wrapper.classList.has('open'));
  });

  it('uses a native button trigger, focuses trigger on associated label click, and ignores Space synthetic click', () => {
    const { select } = createSelectWithOptgroups();
    const label = new MockElement('label');
    select.labels = [label];
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');
    assert.equal(trigger.tagName, 'BUTTON');
    assert.equal(trigger.type, 'button');
    assert.equal(select.tabIndex, -1);
    assert.equal(select.getAttribute('aria-hidden'), 'true');

    let triggerFocusCount = 0;
    trigger.focus = () => { triggerFocusCount += 1; };

    let labelDefaultPrevented = false;
    label.dispatchEvent({
      type: 'click',
      preventDefault: () => { labelDefaultPrevented = true; },
    });
    assert.equal(labelDefaultPrevented, true);
    assert.equal(triggerFocusCount, 1);

    select.dispatchEvent({ type: 'focus' });
    assert.equal(triggerFocusCount, 2);

    trigger.dispatchEvent({ type: 'keydown', key: ' ', preventDefault: () => {} });
    assert.ok(wrapper.classList.has('open'));
    trigger.dispatchEvent({ type: 'click', stopPropagation: () => {} });
    assert.ok(wrapper.classList.has('open'));
    trigger.dispatchEvent({ type: 'keyup', key: ' ', preventDefault: () => {} });
    trigger.dispatchEvent({ type: 'pointerdown' });
    trigger.dispatchEvent({ type: 'click', stopPropagation: () => {} });
    assert.ok(!wrapper.classList.has('open'));
  });

  it('renders the shared chevron on the language select and swaps it for .ui-spinner while loading', () => {
    const parent = new MockElement('div');
    const select = new MockElement('select');
    select.id = 'languageSelect';
    const optEng = new MockElement('option');
    optEng.value = 'eng';
    optEng.text = 'English (US)';
    optEng.selected = true;
    select.appendChild(optEng);
    parent.appendChild(select);
    docElements.set(select.id, select);

    initCustomSelect(select.id);

    const wrapper = select.parentNode;
    const trigger = wrapper.querySelector('.custom-select-trigger');
    assert.match(trigger.innerHTML, /custom-select-chevron/);
    assert.doesNotMatch(trigger.innerHTML, /ui-spinner/);

    select.dataset.loading = '1';
    initCustomSelect(select.id);
    assert.match(trigger.innerHTML, /ui-spinner ui-spinner--xs custom-select-spinner/);
    assert.doesNotMatch(trigger.innerHTML, /custom-select-chevron/);

    select.dataset.loading = '0';
    initCustomSelect(select.id);
    assert.match(trigger.innerHTML, /custom-select-chevron/);
    assert.doesNotMatch(trigger.innerHTML, /ui-spinner/);
  });
});
