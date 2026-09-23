/**
 * Redacts credentials from database connection strings before they are shown
 * to a user (CLI text, --json output, error messages).
 *
 * Keeps scheme, user, host, port, database, and query so the output is still
 * useful for debugging which database is active; only the password is masked.
 * Anything that cannot be parsed as a URL falls back to a pattern-based mask,
 * so an unparseable string never leaks a password either.
 */
export const REDACTED_PASSWORD = '****';

export function redactDatabaseUrl(value: string): string;
export function redactDatabaseUrl(value: string | null | undefined): string | null | undefined;
export function redactDatabaseUrl(value: string | null | undefined): string | null | undefined {
    if (value === null || value === undefined) return value;
    const trimmed = value.trim();
    if (!trimmed) return value;

    try {
        const parsed = new URL(trimmed);
        if (parsed.password) {
            parsed.password = REDACTED_PASSWORD;
            return parsed.toString();
        }
        return redactQueryPassword(trimmed);
    } catch {
        return redactQueryPassword(trimmed.replace(/(\/\/[^:/?#@\s]*):[^@/?#\s]*@/g, `$1:${REDACTED_PASSWORD}@`));
    }
}

/** libpq also accepts `?password=...` in the query string. */
function redactQueryPassword(value: string): string {
    return value.replace(/([?&]password=)[^&#\s]*/gi, `$1${REDACTED_PASSWORD}`);
}

/** Replace every connection-string occurrence inside free text (e.g. an error message). */
export function redactDatabaseUrlsInText(text: string): string {
    return text.replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, (match) => redactDatabaseUrl(match));
}
