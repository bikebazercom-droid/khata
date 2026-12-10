export type GoogleSignInResponse = {
  success: true;
  user: {
    userId: string;
    email: string;
    displayName: string | null;
    role: "owner" | "staff";
    businessId: string;
    businessName: string;
  };
};

export async function exchangeGoogleCredential(
  credential: string,
): Promise<GoogleSignInResponse> {
  const response = await fetch("/api/auth/google", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credential }),
  });
  const body = await response.json().catch(() => null) as Partial<GoogleSignInResponse> & {
    error?: string;
  } | null;

  if (!response.ok) {
    throw new Error(body?.error || `Google sign-in failed (HTTP ${response.status}).`);
  }
  if (
    body?.success !== true
    || !body.user
    || typeof body.user.userId !== "string"
    || typeof body.user.email !== "string"
  ) {
    throw new Error("Google sign-in returned an unexpected response. Please try again.");
  }

  return body as GoogleSignInResponse;
}
