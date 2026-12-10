import { afterEach, describe, expect, it, vi } from "vitest";

const verifyIdToken = vi.hoisted(() => vi.fn());

vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    verifyIdToken = verifyIdToken;
  },
}));

import { verifyGoogleIdToken } from "./googleAuth";

const clientId = "google-web-client-id";

afterEach(() => {
  verifyIdToken.mockReset();
});

describe("Google Identity Services ID token verification", () => {
  it("checks the configured audience and requires a verified Google email", async () => {
    verifyIdToken.mockResolvedValue({
      getPayload: () => ({
        aud: clientId,
        iss: "https://accounts.google.com",
        sub: "google-sub-1",
        email: "Owner@Example.test",
        email_verified: true,
        name: "Owner",
      }),
    });

    await expect(verifyGoogleIdToken("opaque-test-token", clientId)).resolves.toEqual({
      sub: "google-sub-1",
      email: "owner@example.test",
      displayName: "Owner",
    });
    expect(verifyIdToken).toHaveBeenCalledWith({
      idToken: "opaque-test-token",
      audience: clientId,
    });
  });

  it("rejects an audience mismatch and an unverified email", async () => {
    verifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({
        aud: "another-client-id",
        iss: "accounts.google.com",
        sub: "google-sub-1",
        email: "owner@example.test",
        email_verified: true,
      }),
    });
    await expect(verifyGoogleIdToken("opaque-test-token", clientId)).resolves.toBeNull();

    verifyIdToken.mockResolvedValueOnce({
      getPayload: () => ({
        aud: clientId,
        iss: "accounts.google.com",
        sub: "google-sub-1",
        email: "owner@example.test",
        email_verified: false,
      }),
    });
    await expect(verifyGoogleIdToken("opaque-test-token", clientId)).resolves.toBeNull();
  });
});
