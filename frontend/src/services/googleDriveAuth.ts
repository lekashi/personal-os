import { api } from "./api";
import type { DriveStatus } from "../types";

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    prompt?: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (err: { message?: string; type?: string }) => void;
  }) => {
    requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
  };
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

let gisLoadPromise: Promise<void> | null = null;

function ensureGoogleIdentityScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(
        new Error(
          "Google Identity Services Skript konnte nicht geladen werden. Prüfe deine Internetverbindung."
        )
      );
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function connectGoogleDriveViaPopup(clientId: string): Promise<DriveStatus> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error(
      "Bitte speichere zuerst deine Google Drive OAuth Client-ID unter ‚API & Dienste‘."
    );
  }

  await ensureGoogleIdentityScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error("Google OAuth2-Client konnte im Browser nicht initialisiert werden.");
  }

  const tokenResp = await new Promise<GisTokenResponse>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: cleanId,
      scope: "https://www.googleapis.com/auth/drive",
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                "Google-Anmeldung wurde abgebrochen."
            )
          );
          return;
        }
        resolve(resp);
      },
      error_callback: (err) => {
        reject(
          new Error(
            err?.message ||
              "OAuth-Popup blockiert oder Origin in der Google Cloud Console noch nicht freigegeben."
          )
        );
      },
    });
    client.requestAccessToken({ prompt: "consent" });
  });

  return api.saveDriveBrowserSession({
    access_token: tokenResp.access_token!,
    expires_in: Number(tokenResp.expires_in || 3599),
  });
}
