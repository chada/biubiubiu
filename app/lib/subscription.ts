// Compare the complete delivery tuple without returning capability URLs or keys from /me.
export async function subscriptionHash(endpoint: string, p256dh: string, auth: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([endpoint, p256dh, auth]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
