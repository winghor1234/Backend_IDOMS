import { applyClientHints, deviceLabel, parseUserAgent } from '@/common/utils/user-agent';

// Real strings, copied verbatim from the browsers/tools that actually hit this API.
const UA = {
  chromeMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
  edgeWin:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.3485.94',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
  safariIpad:
    'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
  chromeAndroid:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A.240505.004) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  androidRedacted:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  samsungTablet:
    'Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Safari/537.36',
  curl: 'curl/8.7.1',
  googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
};

describe('parseUserAgent', () => {
  it('reads Chrome on macOS without mistaking it for Safari', () => {
    const p = parseUserAgent(UA.chromeMac);
    expect(p.browser_name).toBe('Chrome');
    expect(p.browser_version).toBe('141');
    expect(p.os_name).toBe('macOS');
    expect(p.engine_name).toBe('Blink');
    expect(p.device_type).toBe('desktop');
  });

  it('reads Safari and takes its version from the Version/ token', () => {
    const p = parseUserAgent(UA.safariMac);
    expect(p.browser_name).toBe('Safari');
    expect(p.browser_version).toBe('18');
    expect(p.engine_name).toBe('WebKit');
  });

  it('drops the frozen macOS 10.15.7 rather than reporting a decade-old version', () => {
    expect(parseUserAgent(UA.chromeMac).os_version).toBeNull();
  });

  it('prefers Edge over the Chrome token its UA also carries', () => {
    const p = parseUserAgent(UA.edgeWin);
    expect(p.browser_name).toBe('Edge');
    expect(p.browser_version).toBe('140');
    expect(p.os_name).toBe('Windows');
    // Chromium cannot distinguish 10 from 11 without client hints; say so.
    expect(p.os_version).toBe('10/11');
  });

  it('reads Firefox on Linux with the Gecko engine', () => {
    const p = parseUserAgent(UA.firefoxLinux);
    expect(p).toMatchObject({ browser_name: 'Firefox', browser_version: '133', os_name: 'Linux', engine_name: 'Gecko' });
  });

  it('classifies iPhone and iPad separately', () => {
    expect(parseUserAgent(UA.safariIphone)).toMatchObject({
      os_name: 'iOS',
      os_version: '18.3',
      device_type: 'mobile',
      device_model: 'iPhone',
    });
    expect(parseUserAgent(UA.safariIpad)).toMatchObject({
      os_name: 'iPadOS',
      os_version: '17.6',
      device_type: 'tablet',
      device_model: 'iPad',
    });
  });

  it('extracts the Android model and ignores the redacted "K" placeholder', () => {
    expect(parseUserAgent(UA.chromeAndroid)).toMatchObject({ os_version: '14', device_model: 'Pixel 8', device_type: 'mobile' });
    expect(parseUserAgent(UA.androidRedacted).device_model).toBeNull();
  });

  it('treats a Mobile-less Android UA as a tablet', () => {
    const p = parseUserAgent(UA.samsungTablet);
    expect(p.browser_name).toBe('Samsung Internet');
    expect(p.device_type).toBe('tablet');
    expect(p.device_model).toBe('SM-X200');
  });

  it('names non-browser clients and flags crawlers', () => {
    expect(parseUserAgent(UA.curl)).toMatchObject({ browser_name: 'curl', browser_version: '8.7.1', is_bot: true });
    expect(parseUserAgent(UA.googlebot).device_type).toBe('bot');
  });

  it('returns unknowns — never a guess — for empty or unrecognized input', () => {
    for (const input of [null, undefined, '', '   ', 'something-nobody-has-ever-sent']) {
      const p = parseUserAgent(input);
      expect(p.browser_name).toBeNull();
      expect(p.os_name).toBeNull();
    }
    expect(parseUserAgent('').device_type).toBe('unknown');
  });
});

describe('applyClientHints', () => {
  it('picks the branded product over Chromium and the decoy brand', () => {
    const p = applyClientHints(parseUserAgent(UA.chromeMac), {
      ua: '"Chromium";v="141", "Not?A_Brand";v="24", "Google Chrome";v="141"',
      platform: '"macOS"',
      platformVersion: '"15.5.0"',
    });
    expect(p.browser_name).toBe('Google Chrome');
    expect(p.os_version).toBe('15.5.0');
  });

  it('resolves Windows 11, which the UA string alone cannot', () => {
    const p = applyClientHints(parseUserAgent(UA.edgeWin), { platform: '"Windows"', platformVersion: '"15.0.0"' });
    expect(p.os_version).toBe('11');
  });

  it('fills in a model the UA redacted', () => {
    const p = applyClientHints(parseUserAgent(UA.androidRedacted), { model: '"Pixel 8 Pro"', mobile: '?1' });
    expect(p.device_model).toBe('Pixel 8 Pro');
    expect(p.device_type).toBe('mobile');
  });

  it('is a no-op when no hints are sent', () => {
    const base = parseUserAgent(UA.chromeMac);
    expect(applyClientHints(base, null)).toEqual(base);
    expect(applyClientHints(base, {})).toEqual(base);
  });
});

describe('deviceLabel', () => {
  it('reads the way a person would say it', () => {
    expect(deviceLabel(parseUserAgent(UA.chromeMac))).toBe('Chrome 141 on macOS');
    expect(deviceLabel(parseUserAgent(UA.safariIphone))).toBe('Safari 18 on iPhone');
    expect(deviceLabel(parseUserAgent(UA.chromeAndroid))).toBe('Chrome 140 on Pixel 8');
  });

  it('degrades to a usable string instead of an empty one', () => {
    expect(deviceLabel(parseUserAgent(''))).toBe('Unknown device');
    expect(deviceLabel(parseUserAgent('Mozilla/5.0 (X11; Linux x86_64)'))).toBe('Linux');
  });
});
