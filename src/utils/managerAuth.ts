const TOKEN_STORAGE_KEY = "timeclock_manager_token";

export function getManagerToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setManagerToken(token: string): void {
  try {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    // Remove from localStorage to prevent lingering sessions across tabs/restarts
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {}
}

export function clearManagerToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {}
}

/**
 * Explicitly log out the manager on both client and server side.
 */
export async function logoutManager(): Promise<void> {
  clearManagerToken();
  try {
    await fetch("/api/manager/logout", {
      method: "POST",
      credentials: "include",
    });
  } catch (err) {
    console.error("Manager logout request failed", err);
  }
}

export async function resilientApiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  maxRetries = 4
): Promise<Response> {
  let attempt = 0;
  let lastError: any = null;

  while (attempt <= maxRetries) {
    try {
      const res = await fetch(input, init);

      const contentType = res.headers.get("content-type") || "";
      const isHtmlResponse = contentType.includes("text/html");
      const urlStr = typeof input === "string" ? input : input.toString();

      // If server is initializing or restarting:
      // Express API routes might transiently return 502/503/504, 404 (route not mounted yet), or Vite's HTML index fallback
      const isTransientError =
        [502, 503, 504].includes(res.status) ||
        (res.status === 404 && urlStr.includes("/api/") && isHtmlResponse) ||
        (res.status === 503 && urlStr.includes("/api/")) ||
        (res.ok && isHtmlResponse && urlStr.includes("/api/"));

      if (isTransientError && attempt < maxRetries) {
        attempt++;
        // Progressive backoff: 400ms, 800ms, 1200ms, 1600ms
        await new Promise((r) => setTimeout(r, Math.min(attempt * 450, 2000)));
        continue;
      }

      return res;
    } catch (err: any) {
      lastError = err;
      attempt++;
      if (attempt <= maxRetries) {
        await new Promise((r) => setTimeout(r, Math.min(attempt * 450, 2000)));
      } else {
        throw lastError;
      }
    }
  }

  throw lastError || new Error("Connection failed after retries.");
}

export async function managerFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  maxRetries = 4
): Promise<Response> {
  const token = getManagerToken();
  const headers = new Headers(init?.headers || {});

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
    headers.set("x-manager-token", token);
  }

  const res = await resilientApiFetch(
    input,
    {
      ...init,
      headers,
      credentials: "include",
    },
    maxRetries
  );

  if (res.status === 401) {
    clearManagerToken();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("manager-auth-unauthorized"));
    }
  }

  return res;
}

export async function safeJsonParse<T = any>(res: Response): Promise<T> {
  try {
    const text = await res.text();
    if (!text || text.trim() === "") return {} as T;

    const trimmed = text.trim();
    if (trimmed.startsWith("<!DOCTYPE") || trimmed.startsWith("<html") || trimmed.startsWith("<head")) {
      return { error: "Connecting to the time clock system... Please wait a few seconds and try again." } as T;
    }

    const data = JSON.parse(text) as T;

    // Filter out confusing technical errors like "API route not found" or "Cannot POST"
    if ((data as any)?.error && typeof (data as any).error === "string") {
      const errLower = (data as any).error.toLowerCase();
      if (
        errLower.includes("api route not found") ||
        errLower.includes("api not found") ||
        errLower.includes("cannot post") ||
        errLower.includes("cannot get")
      ) {
        (data as any).error = "The time clock system is connecting. Please tap 'Try Again'.";
      }
    }

    return data;
  } catch (err) {
    console.error("Failed to parse response as JSON:", err);
    return { error: "Connecting took a moment longer than expected. Please tap 'Try Again'." } as T;
  }
}
