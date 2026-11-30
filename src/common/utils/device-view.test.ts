import { CLIENT_APP_LABELS } from '@/common/utils/device-view';
import { CLIENT_APPS } from '@/common/utils/request-meta';

// The two lists are kept in sync by hand (there is no shared constant), so this is the
// only thing that notices when one of them is edited without the other.
describe('client app registry', () => {
  it('labels every app the API will store', () => {
    for (const app of CLIENT_APPS) {
      expect(CLIENT_APP_LABELS[app]).toBeTruthy();
    }
  });

  it('accepts the current portal id', () => {
    expect(CLIENT_APPS).toContain('nafri-portal');
  });

  it('keeps the pre-rename ids, which historical session rows still carry', () => {
    for (const legacy of ['hankha-vendor-portal', 'hankha-admin-platform']) {
      expect(CLIENT_APPS).toContain(legacy);
      expect(CLIENT_APP_LABELS[legacy]).toBeTruthy();
    }
  });
});
