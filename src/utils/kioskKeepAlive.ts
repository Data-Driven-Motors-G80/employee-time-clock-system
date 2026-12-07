/**
 * Kiosk Keep-Alive & Anti-Sleep Engine
 * 
 * Solves:
 * 1. Cloud Run cold-starts / idle sleep by sending background pings every 25 seconds.
 * 2. Browser tab throttling when inactive/minimized by running inside a separate Web Worker thread.
 * 3. Operating system sleep / screen dimming using Screen Wake Lock API and a silent HTML5 audio loop.
 * 
 * Requires NO accounts, NO external tools, and works entirely in the browser.
 */

class KioskKeepAliveService {
  private worker: Worker | null = null;
  private wakeLockSentinel: any = null;
  private silentAudio: HTMLAudioElement | null = null;
  private isRunning = false;
  private onStatusChangeCallbacks: Array<(online: boolean) => void> = [];

  constructor() {
    this.initSilentAudio();
  }

  // Tiny 1-second base64 encoded silent WAV audio
  private initSilentAudio() {
    try {
      const silentWav =
        "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
      this.silentAudio = new Audio(silentWav);
      this.silentAudio.loop = true;
      this.silentAudio.volume = 0.001; // inaudible
    } catch {
      this.silentAudio = null;
    }
  }

  public start() {
    if (this.isRunning) return;
    this.isRunning = true;

    // 1. Start background Web Worker (runs in separate OS thread, never throttled by browser)
    this.startWorker();

    // 2. Request Screen Wake Lock
    this.requestWakeLock();

    // 3. Play silent audio on first user touch/interaction
    this.bindAudioActivation();

    // 4. Listen for visibility changes to re-acquire wake lock if tab regains focus
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  public stop() {
    this.isRunning = false;
    if (this.worker) {
      this.worker.postMessage("stop");
      this.worker.terminate();
      this.worker = null;
    }
    if (this.wakeLockSentinel) {
      this.wakeLockSentinel.release().catch(() => {});
      this.wakeLockSentinel = null;
    }
    if (this.silentAudio) {
      this.silentAudio.pause();
    }
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
  }

  public onStatusChange(callback: (online: boolean) => void) {
    this.onStatusChangeCallbacks.push(callback);
    return () => {
      this.onStatusChangeCallbacks = this.onStatusChangeCallbacks.filter((cb) => cb !== callback);
    };
  }

  private emitStatus(online: boolean) {
    this.onStatusChangeCallbacks.forEach((cb) => {
      try {
        cb(online);
      } catch {}
    });
  }

  private startWorker() {
    try {
      // Inline Worker code: handles interval pings even if main browser tab is hidden/locked
      // A blob: worker cannot resolve relative URLs, so hand it an absolute one.
      const healthUrl = `${window.location.origin}/api/health`;
      const workerCode = `
        let timer = null;
        const HEALTH_URL = ${JSON.stringify(healthUrl)};
        async function sendPing() {
          try {
            const res = await fetch(HEALTH_URL + '?t=' + Date.now(), { cache: 'no-store' });
            self.postMessage({ type: 'ping-result', success: res.ok });
          } catch (e) {
            self.postMessage({ type: 'ping-result', success: false });
          }
        }

        self.onmessage = function(e) {
          if (e.data === 'start') {
            sendPing();
            if (!timer) {
              // Ping every 25 seconds to keep Cloud Run container 100% warm
              timer = setInterval(sendPing, 25000);
            }
          } else if (e.data === 'stop') {
            if (timer) {
              clearInterval(timer);
              timer = null;
            }
          }
        };
      `;

      const blob = new Blob([workerCode], { type: "application/javascript" });
      const workerUrl = URL.createObjectURL(blob);
      this.worker = new Worker(workerUrl);

      this.worker.onmessage = (e) => {
        if (e.data?.type === "ping-result") {
          this.emitStatus(Boolean(e.data.success));
        }
      };

      this.worker.postMessage("start");
    } catch (err) {
      console.warn("Web Worker keep-alive unavailable, falling back to window interval", err);
      // Fallback if workers are blocked
      setInterval(async () => {
        try {
          const res = await fetch(`/api/health?t=${Date.now()}`, { cache: "no-store" });
          this.emitStatus(res.ok);
        } catch {
          this.emitStatus(false);
        }
      }, 25000);
    }
  }

  private async requestWakeLock() {
    try {
      if ("wakeLock" in navigator && document.visibilityState === "visible") {
        this.wakeLockSentinel = await (navigator as any).wakeLock.request("screen");
        this.wakeLockSentinel.addEventListener("release", () => {
          this.wakeLockSentinel = null;
        });
      }
    } catch {
      // Ignored if wake lock is denied or unsupported
    }
  }

  private handleVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      this.requestWakeLock();
      this.tryPlaySilentAudio();
    }
  };

  private bindAudioActivation() {
    const activate = () => {
      this.tryPlaySilentAudio();
      this.requestWakeLock();
    };

    window.addEventListener("click", activate, { once: true, passive: true });
    window.addEventListener("touchstart", activate, { once: true, passive: true });
    window.addEventListener("keydown", activate, { once: true, passive: true });
  }

  private tryPlaySilentAudio() {
    if (this.silentAudio && this.silentAudio.paused) {
      this.silentAudio.play().catch(() => {
        // Autoplay may be blocked until user interacts with screen
      });
    }
  }
}

export const kioskKeepAlive = new KioskKeepAliveService();
