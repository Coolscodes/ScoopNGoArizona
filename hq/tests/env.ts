// Imported first, because lib/supabase.ts reads its settings at load time.
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_KEY = 'test-key';
process.env.RESEND_API_KEY = 'test-key';
process.env.META_LEAD_WEBHOOK_SECRET = 'test-secret';
delete process.env.LEAD_ALERT_SMS_EMAIL;

export {};
