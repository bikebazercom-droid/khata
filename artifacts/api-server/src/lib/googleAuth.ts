import { OAuth2Client } from "google-auth-library";

export type GoogleIdentity = {
  sub: string;
  email: string;
  displayName?: string;
  picture?: string;
};

const googleClient = new OAuth2Client();

export async function verifyGoogleIdToken(
  idToken: string,
  clientId: string,
): Promise<GoogleIdentity | null> {
  const ticket = await googleClient.verifyIdToken({ idToken, audience: clientId });
  const payload = ticket.getPayload();
  const email = payload?.email?.trim().toLowerCase();
  const issuerIsGoogle = payload?.iss === "accounts.google.com"
    || payload?.iss === "https://accounts.google.com";

  if (
    !payload
    || payload.aud !== clientId
    || !issuerIsGoogle
    || !payload.sub
    || !email
    || payload.email_verified !== true
  ) {
    return null;
  }

  return {
    sub: payload.sub,
    email,
    ...(payload.name ? { displayName: payload.name } : {}),
    ...(payload.picture ? { picture: payload.picture } : {}),
  };
}
