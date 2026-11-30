/**
 * Runs before any module is imported (jest `setupFiles`), so config/env's boot-time
 * validation sees a valid test environment. Real values (CI) win; these are fallbacks.
 */
// Entity ids are BigInt and `JSON.stringify` throws on one; unit tests that serialize a DTO
// need the same global handler the app installs. See `@/common/utils/bigint-json`.
import '../src/common/utils/bigint-json';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= 'test-secret-test-secret-test-secret-0123456789';
process.env.DATABASE_URL ||= 'postgresql://bsync:bsync_dev@localhost:5432/business_sync_test?schema=public';
process.env.LOG_LEVEL ||= 'silent';
process.env.STORAGE_DRIVER ||= 'local';
