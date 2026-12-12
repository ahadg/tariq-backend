import 'dotenv/config';
// Test settings, applied before any app code loads. Values already in the
// environment win, and .env fills in the rest (DATABASE_URL, REDIS_URL).
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ??= 'test-secret-that-is-long-enough-0123456789';
process.env.APPLE_AUDIENCES = 'com.test.tariq';
process.env.GOOGLE_AUDIENCES = 'test-google-client.apps.googleusercontent.com';
process.env.ALLOW_DEV_LOGIN = 'true';
process.env.REVENUECAT_API_KEY = ''; // never call RevenueCat from tests
process.env.SENTRY_DSN = ''; // never send test errors to Sentry
process.env.DATABASE_URL ??= 'postgresql://unused-in-unit-tests';
