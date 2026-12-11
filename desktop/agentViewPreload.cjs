const { webFrame } = require('electron');

// Sandboxed, zero-Node-API browser identity alignment for embedded webmail/chat tabs
// and OAuth sign-in popups so Google Sign-In sees consistent Chrome Client Hints & navigator properties.
(function alignChromiumIdentity() {
  try {
    const rawChrome = (typeof process !== 'undefined' && process.versions && process.versions.chrome) || '134.0.6998.179';
    const major = String(rawChrome).split('.')[0] || '134';
    const platformName =
      typeof process !== 'undefined' && process.platform === 'darwin'
        ? 'macOS'
        : typeof process !== 'undefined' && process.platform === 'linux'
          ? 'Linux'
          : 'Windows';
    const platformVersion =
      platformName === 'macOS' ? '14.5.0' : platformName === 'Linux' ? '6.5.0' : '15.0.0';

    const script = `(() => {
      try {
        const major = ${JSON.stringify(major)};
        const fullVersion = ${JSON.stringify(String(rawChrome))};
        const platformName = ${JSON.stringify(platformName)};
        const platformVersion = ${JSON.stringify(platformVersion)};

        // 1. Ensure navigator.webdriver is false (consistent with normal desktop Chrome)
        try {
          Object.defineProperty(Navigator.prototype, 'webdriver', {
            get: () => false,
            configurable: true,
          });
        } catch {}

        // 2. Align navigator.userAgentData brands with HTTP Sec-CH-UA headers
        try {
          const brands = [
            { brand: 'Chromium', version: major },
            { brand: 'Not:A-Brand', version: '24' },
            { brand: 'Google Chrome', version: major },
          ];
          const fullVersionList = [
            { brand: 'Chromium', version: fullVersion },
            { brand: 'Not:A-Brand', version: '24.0.0.0' },
            { brand: 'Google Chrome', version: fullVersion },
          ];
          const uaData = {
            brands,
            mobile: false,
            platform: platformName,
            getHighEntropyValues: (hints) => {
              const out = {
                brands,
                mobile: false,
                platform: platformName,
              };
              const list = Array.isArray(hints) ? hints : [];
              for (const h of list) {
                if (h === 'architecture') out.architecture = 'x86';
                else if (h === 'bitness') out.bitness = '64';
                else if (h === 'fullVersionList') out.fullVersionList = fullVersionList;
                else if (h === 'model') out.model = '';
                else if (h === 'platformVersion') out.platformVersion = platformVersion;
                else if (h === 'uaFullVersion') out.uaFullVersion = fullVersion;
                else if (h === 'wow64') out.wow64 = false;
                else if (h === 'formFactors') out.formFactors = ['Desktop'];
              }
              return Promise.resolve(out);
            },
            toJSON: () => ({
              brands,
              mobile: false,
              platform: platformName,
            }),
          };
          Object.defineProperty(Navigator.prototype, 'userAgentData', {
            get: () => uaData,
            configurable: true,
          });
        } catch {}

        // 3. Ensure window.chrome presence matches standard desktop Chrome
        try {
          if (!window.chrome) {
            Object.defineProperty(window, 'chrome', {
              value: {
                app: { isInstalled: false },
                runtime: {},
              },
              writable: true,
              configurable: true,
            });
          }
        } catch {}
      } catch {}
    })();`;

    if (webFrame && typeof webFrame.executeJavaScript === 'function') {
      void webFrame.executeJavaScript(script, false).catch(() => {});
    }
  } catch {
    // Never block page load if frame injection fails
  }
})();
