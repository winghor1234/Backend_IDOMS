import { describeIp, normalizeIp, readGeoHeaders } from '@/common/utils/network';

describe('normalizeIp', () => {
  it('unwraps IPv6-mapped IPv4, which is what Node hands back on a dual-stack socket', () => {
    expect(normalizeIp('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });

  it('renders the IPv6 loopback as 127.0.0.1 so the UI is readable', () => {
    expect(normalizeIp('::1')).toBe('127.0.0.1');
  });

  it('strips zone ids and brackets', () => {
    expect(normalizeIp('fe80::1%en0')).toBe('fe80::1');
    expect(normalizeIp('[2001:db8::1]')).toBe('2001:db8::1');
  });

  it('is null for absent input', () => {
    expect(normalizeIp(null)).toBeNull();
    expect(normalizeIp('   ')).toBeNull();
  });
});

describe('describeIp', () => {
  it.each([
    ['127.0.0.1', 'IPV4', 'LOOPBACK'],
    ['10.4.1.7', 'IPV4', 'PRIVATE'],
    ['192.168.1.20', 'IPV4', 'PRIVATE'],
    ['172.16.0.1', 'IPV4', 'PRIVATE'],
    ['172.32.0.1', 'IPV4', 'PUBLIC'], // just outside the /12
    ['100.64.0.1', 'IPV4', 'PRIVATE'], // CGNAT
    ['203.0.113.9', 'IPV4', 'PUBLIC'],
    ['2001:db8::1', 'IPV6', 'PUBLIC'],
    ['fd00::1', 'IPV6', 'PRIVATE'],
    ['fe80::1', 'IPV6', 'PRIVATE'],
  ])('classifies %s', (ip, version, type) => {
    expect(describeIp(ip)).toEqual({ ip_address: ip, ip_version: version, network_type: type });
  });

  it('classifies the normalized loopback, not the raw ::1', () => {
    expect(describeIp('::1')).toEqual({ ip_address: '127.0.0.1', ip_version: 'IPV4', network_type: 'LOOPBACK' });
  });

  it('is all-null when there is no address', () => {
    expect(describeIp(undefined)).toEqual({ ip_address: null, ip_version: null, network_type: null });
  });
});

describe('readGeoHeaders', () => {
  it('reads Cloudflare headers', () => {
    expect(readGeoHeaders({ 'cf-ipcountry': 'LA', 'cf-ipcity': 'Vientiane', 'cf-region': 'Vientiane Prefecture' })).toEqual({
      country_code: 'LA',
      region: 'Vientiane Prefecture',
      city: 'Vientiane',
    });
  });

  it('reads the x-geo-* convention an nginx GeoIP module sets', () => {
    expect(readGeoHeaders({ 'x-geo-country': 'th', 'x-geo-city': 'Bangkok' })).toMatchObject({
      country_code: 'TH',
      city: 'Bangkok',
    });
  });

  it('rejects the XX placeholder and anything that is not a country code', () => {
    expect(readGeoHeaders({ 'cf-ipcountry': 'XX' }).country_code).toBeNull();
    expect(readGeoHeaders({ 'cf-ipcountry': 'Laos' }).country_code).toBeNull();
  });

  it('is all-null with no geo headers at all', () => {
    expect(readGeoHeaders({})).toEqual({ country_code: null, region: null, city: null });
  });
});
