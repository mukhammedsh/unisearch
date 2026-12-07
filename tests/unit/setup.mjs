// setup.mjs
// The default currency follows the device time zone, so tests run in UTC with an en-US browser (USD) on any machine.
process.env.TZ = "UTC";
const mockWindow = {
  location: { protocol: 'http:', hostname: 'localhost', pathname: '/' },
  API_BASE_URL: 'http://localhost:8000',
  AI_FUNCTIONS: {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {},
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
  cancelAnimationFrame: (id) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
};
global.window = mockWindow;
global.document = {
  documentElement: {
    getAttribute: () => 'light',
    setAttribute: () => {},
    style: { colorScheme: 'light' },
    classList: { add: () => {}, remove: () => {} }
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
  body: { appendChild: () => {} },
  createElement: () => {
    const element = {
      className: '',
      setAttribute: () => {},
      appendChild: () => {},
      addEventListener: () => {},
      querySelector: () => null,
      contains: () => false,
      remove: () => {},
      style: {},
    };
    element.classList = {
      contains: (name) => element.className.split(' ').includes(name),
      add: (name) => { element.className = `${element.className} ${name}`.trim(); },
    };
    return element;
  },
  importNode: (n) => n,
};

Object.defineProperty(global, 'navigator', {
  value: { languages: ['en-US'], language: 'en-US' },
  configurable: true,
  writable: true
});

global.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
};
global.sessionStorage = {
    getItem: () => null,
    setItem: () => {},
};
global.CustomEvent = class {};
global.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
global.HTMLElement = class {};
global.HTMLDialogElement = class { get closedBy() { return ""; } };
global.HTMLImageElement = class {};
global.MutationObserver = class { observe() {} disconnect() {} };
