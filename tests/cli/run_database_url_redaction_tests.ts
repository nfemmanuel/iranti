import assert from 'assert';
import { REDACTED_PASSWORD, redactDatabaseUrl, redactDatabaseUrlsInText } from '../../src/lib/databaseUrlRedaction';

const SECRET = 's3cr3t-Pa55';

const cases: Array<[string, () => void]> = [
    ['masks the password and keeps user, host, port, database', () => {
        const out = redactDatabaseUrl(`postgresql://postgres:${SECRET}@localhost:5432/iranti`);
        assert.strictEqual(out, `postgresql://postgres:${REDACTED_PASSWORD}@localhost:5432/iranti`);
    }],
    ['handles the postgres: scheme and query params', () => {
        const out = redactDatabaseUrl(`postgres://app:${SECRET}@db.example.com/iranti?sslmode=require`);
        assert.ok(!out.includes(SECRET));
        assert.match(out, /app:\*\*\*\*@db\.example\.com\/iranti\?sslmode=require$/);
    }],
    ['masks a password passed as a query parameter', () => {
        const out = redactDatabaseUrl(`postgresql://localhost/iranti?user=app&password=${SECRET}&sslmode=disable`);
        assert.ok(!out.includes(SECRET));
        assert.match(out, /password=\*\*\*\*&sslmode=disable/);
    }],
    ['masks percent-encoded and special-character passwords', () => {
        const out = redactDatabaseUrl('postgresql://u:p%40ss%3Aword@host/db');
        assert.ok(!out.includes('p%40ss'));
        assert.ok(out.includes(`u:${REDACTED_PASSWORD}@host`));
    }],
    ['leaves URLs without a password unchanged', () => {
        assert.strictEqual(redactDatabaseUrl('postgresql://localhost:5432/iranti'), 'postgresql://localhost:5432/iranti');
        assert.strictEqual(redactDatabaseUrl('postgresql://postgres@localhost/iranti'), 'postgresql://postgres@localhost/iranti');
    }],
    ['does not leak on strings that are not valid URLs', () => {
        const out = redactDatabaseUrl(`postgresql://postgres:${SECRET}@local host:bad/iranti`);
        assert.ok(!out.includes(SECRET), `leaked: ${out}`);
    }],
    ['passes through null, undefined, and empty values', () => {
        assert.strictEqual(redactDatabaseUrl(null), null);
        assert.strictEqual(redactDatabaseUrl(undefined), undefined);
        assert.strictEqual(redactDatabaseUrl(''), '');
    }],
    ['redacts every connection string embedded in free text', () => {
        const text = `primary postgresql://a:${SECRET}@h1/db and replica 'postgres://b:${SECRET}@h2/db' failed`;
        const out = redactDatabaseUrlsInText(text);
        assert.ok(!out.includes(SECRET), `leaked: ${out}`);
        assert.ok(out.includes('a:****@h1/db') && out.includes('b:****@h2/db'));
    }],
];

let failed = 0;
for (const [name, run] of cases) {
    try {
        run();
        console.log(`  PASS  ${name}`);
    } catch (error) {
        failed += 1;
        console.error(`  FAIL  ${name}\n${error instanceof Error ? error.stack : String(error)}`);
    }
}
console.log(`\ndatabase-url-redaction tests: ${cases.length - failed}/${cases.length} passed`);
process.exit(failed === 0 ? 0 : 1);
