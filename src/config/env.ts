// Loads .env for local development. In Docker the variables are already set, and .env is not in the image.
import 'dotenv/config';

// Reads and checks environment variables once at startup, so a missing secret
// fails the boot instead of the first request.
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}
const list = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export const env = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL'),
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  jwtSecret: required('JWT_SECRET'),
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL ?? '15m',
  refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 60),
  /** Bundle id / service ids allowed as the `aud` of Apple identity tokens. */
  appleAudiences: list(process.env.APPLE_AUDIENCES),
  /** OAuth client ids (iOS, Android, web) allowed as the `aud` of Google id tokens. */
  googleAudiences: list(process.env.GOOGLE_AUDIENCES),
  /** Shared secret RevenueCat sends in the Authorization header of webhooks. */
  revenueCatWebhookSecret: process.env.REVENUECAT_WEBHOOK_SECRET ?? '',
  /** Secret REST API key, used to re-check a subscriber on demand. Optional. */
  revenueCatApiKey: process.env.REVENUECAT_API_KEY ?? '',
  /** RevenueCat entitlement id that means Tariq Plus. */
  plusEntitlement: process.env.PLUS_ENTITLEMENT_ID ?? 'tariq_pro',
  /** Web origins allowed to call the API from a browser (Expo web, an admin page).
   *  The phone apps don't need this. In development, localhost is always allowed. */
  corsOrigins: list(process.env.CORS_ORIGINS),
  /** Dev only: lets POST /auth/dev sign in without Apple/Google. Never set in production. */
  allowDevLogin: process.env.ALLOW_DEV_LOGIN === 'true' && process.env.NODE_ENV !== 'production',
  /** Quran Foundation API client (Developer Console, "backend" app). Word-by-word
   *  meanings are synced from it. Leave empty to turn that sync off. */
  qfClientId: process.env.QF_CLIENT_ID ?? '',
  qfClientSecret: process.env.QF_CLIENT_SECRET ?? '',
  /** "production" or "prelive" (prelive only has surahs 1 and 2). */
  qfEnv: process.env.QF_ENV === 'prelive' ? 'prelive' : 'production',
  /** Optional: the OAuth scope to ask for. Default "content content.sync.read". */
  qfScope: process.env.QF_SCOPE ?? '',
  /** Folder for profile pictures (one small file per user). A volume in Docker. */
  avatarDir: process.env.AVATAR_DIR ?? './data/avatars',
};
