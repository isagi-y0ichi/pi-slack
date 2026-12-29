/** Every way `secret` could be written down, that `text` holds. */
export function leaks(text: string, secret: string): string[] {
	const bytes = Buffer.from(secret);
	const forms = [secret, encodeURIComponent(secret), bytes.toString("base64"), bytes.toString("base64url")];
	forms.push(bytes.toString("hex"), Buffer.from(`Bearer ${secret}`).toString("base64").slice(12, -4));
	return forms.map((form) => form.replace(/=+$/, "")).filter((form) => text.includes(form));
}
