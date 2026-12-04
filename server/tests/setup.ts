// Runs before every test file, before any app code is imported.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.ALLOWED_EMAIL_DOMAINS = 'ufl.edu';
process.env.REVIEW_REPORT_THRESHOLD = '3';
delete process.env.REDIS_URL;
