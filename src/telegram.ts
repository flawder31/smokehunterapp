// Типы и хелперы Telegram WebApp SDK.
export type TelegramUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
};

type BackButton = {
  show: () => void;
  hide: () => void;
  onClick: (fn: () => void) => void;
  offClick: (fn: () => void) => void;
};

export type TelegramWebApp = {
  initData: string;
  initDataUnsafe?: { user?: TelegramUser };
  ready: () => void;
  expand: () => void;
  close?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  HapticFeedback?: {
    notificationOccurred: (type: "error" | "success" | "warning") => void;
  };
  BackButton?: BackButton;
  openTelegramLink?: (url: string) => void;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function webApp(): TelegramWebApp | undefined {
  return window.Telegram?.WebApp;
}

export function initData(): string {
  return webApp()?.initData ?? "";
}

export function inTelegram(): boolean {
  return initData().length > 0;
}

export function haptic(type: "error" | "success" | "warning" = "success") {
  try {
    webApp()?.HapticFeedback?.notificationOccurred(type);
  } catch {
    /* haptics are optional */
  }
}

export function displayName(user?: TelegramUser | null): string {
  if (!user) return "";
  return [user.first_name, user.last_name].filter(Boolean).join(" ") || `ID ${user.id}`;
}
