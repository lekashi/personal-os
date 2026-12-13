export const MIC_ENABLED_KEY = "personal_os_chat_mic_enabled";
export const MIC_DEVICE_ID_KEY = "personal_os_preferred_mic_device_id";
export const VOICE_AUTO_LISTEN_KEY = "personal_os_voice_auto_listen";

export interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

export interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export function getSpeechRecognitionCtor():
  | (new () => BrowserSpeechRecognitionInstance)
  | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognitionInstance;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function getCachedMicEnabled(): boolean {
  try {
    const v = localStorage.getItem(MIC_ENABLED_KEY);
    return v === null ? true : v === "true";
  } catch {
    return true;
  }
}

export function setCachedMicEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(MIC_ENABLED_KEY, String(enabled));
  } catch {
    // ignore
  }
}

export function getCachedMicDeviceId(): string {
  try {
    return localStorage.getItem(MIC_DEVICE_ID_KEY) || "";
  } catch {
    return "";
  }
}

export function setCachedMicDeviceId(deviceId: string): void {
  try {
    localStorage.setItem(MIC_DEVICE_ID_KEY, deviceId);
  } catch {
    // ignore
  }
}

export function getCachedVoiceAutoListen(): boolean {
  try {
    const v = localStorage.getItem(VOICE_AUTO_LISTEN_KEY);
    return v === null ? true : v === "true";
  } catch {
    return true;
  }
}

export function setCachedVoiceAutoListen(enabled: boolean): void {
  try {
    localStorage.setItem(VOICE_AUTO_LISTEN_KEY, String(enabled));
  } catch {
    // ignore
  }
}

export function checkMicrophoneSecureContext(): { ok: boolean; message?: string } {
  if (typeof window === "undefined") {
    return { ok: false, message: "Mikrofon ist in dieser Umgebung nicht verfügbar." };
  }
  if (!window.isSecureContext) {
    return {
      ok: false,
      message: "Mikrofon erfordert HTTPS (z. B. über Tailscale Serve).",
    };
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return {
      ok: false,
      message:
        "Mikrofon erfordert HTTPS (z. B. über Tailscale Serve) und einen modernen Browser.",
    };
  }
  return { ok: true };
}

/**
 * Wählt gezielt eine saubere deutsche Hochdeutsch-Stimme (de-DE) aus dem Browser.
 */
export function selectBestGermanVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const deDeVoices = voices.filter((v) => v.lang.toLowerCase().replace("_", "-") === "de-de");
  const pool =
    deDeVoices.length > 0
      ? deDeVoices
      : voices.filter((v) => v.lang.toLowerCase().startsWith("de"));

  if (pool.length === 0) return null;

  const preferredPatterns = [/google\s*deutsch/i, /natural/i, /neural/i, /deutsch/i];
  for (const rx of preferredPatterns) {
    const match = pool.find((v) => rx.test(v.name));
    if (match) return match;
  }
  return pool[0];
}
