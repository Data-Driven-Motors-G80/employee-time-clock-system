import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  X,
  Clock,
  Delete,
  CornerDownLeft,
  Shield,
  Coffee,
  LogOut,
  LogIn,
  CheckCircle,
  AlertCircle,
  MapPin,
  Smartphone,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { KioskLookupResponse, ShiftState } from "../../types";
import { formatTimeOnly } from "../../utils/time";
import { getDeviceLocation } from "../../utils/geolocation";
import { safeJsonParse, resilientApiFetch } from "../../utils/managerAuth";
import { kioskKeepAlive } from "../../utils/kioskKeepAlive";

interface KioskViewProps {
  onOpenManagerPortal: () => void;
}

// Auto clock-in for the first punch of a new day when the employee forgets to tap Clock In.
const AUTO_CLOCK_IN_SECONDS = 60;
const AUTO_CLOCK_IN_WARNING_SECONDS = 10;

export const KioskView: React.FC<KioskViewProps> = ({ onOpenManagerPortal }) => {
  // Live clock state
  const [currentTime, setCurrentTime] = useState<Date>(new Date());

  // Connection & server health state
  const [systemOnline, setSystemOnline] = useState<boolean>(true);

  // Kiosk step state: 'pad' | 'greeting' | 'confirming'
  const [step, setStep] = useState<"pad" | "greeting" | "confirming">("pad");
  const [digits, setDigits] = useState<string>("");
  const [isLookingUp, setIsLookingUp] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  // Mode state: Warehouse Kiosk vs Remote Punch
  const [punchMode, setPunchMode] = useState<"kiosk" | "remote">("kiosk");
  const [locationStatus, setLocationStatus] = useState<string | null>(null);

  // Authenticated kiosk session
  const [employeeData, setEmployeeData] = useState<KioskLookupResponse | null>(null);
  const [isPerformingAction, setIsPerformingAction] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Confirmation state
  const [confirmationMessage, setConfirmationMessage] = useState<string>("");
  const [countdown, setCountdown] = useState<number>(5);

  // Live Clock effect
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Dedicated Kiosk Keep-Alive Service
  // Uses a background Web Worker + Wake Lock + Audio keep-alive so it NEVER sleeps even if screen locks
  useEffect(() => {
    kioskKeepAlive.start();
    const unsubscribe = kioskKeepAlive.onStatusChange((isOnline) => {
      setSystemOnline(isOnline);
    });

    return () => {
      unsubscribe();
      kioskKeepAlive.stop();
    };
  }, []);

  // Format 12-hour live clock
  const timeFormatted = currentTime.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  const dateFormatted = currentTime.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  // Reset to initial pad state
  const resetToPad = useCallback(() => {
    setStep("pad");
    setDigits("");
    setLookupError(null);
    setActionError(null);
    setEmployeeData(null);
    setConfirmationMessage("");
    setCountdown(5);
  }, []);

  // Handle digit input
  const handleAddDigit = useCallback((d: string) => {
    setDigits((prev) => {
      if (prev.length >= 6) return prev; // max 6 digits
      return prev + d;
    });
    setLookupError(null);
  }, []);

  // Handle backspace
  const handleBackspace = useCallback(() => {
    setDigits((prev) => prev.slice(0, -1));
    setLookupError(null);
  }, []);

  // Handle clear
  const handleClear = useCallback(() => {
    setDigits("");
    setLookupError(null);
  }, []);

  // Submit passcode
  const handleSubmitPasscode = useCallback(async () => {
    if (digits.length < 4) {
      setLookupError("Passcode must be between 4 and 6 digits.");
      return;
    }

    setIsLookingUp(true);
    setLookupError(null);

    try {
      const res = await resilientApiFetch("/api/kiosk/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: digits }),
      });

      const data: KioskLookupResponse = await safeJsonParse(res);

      if (!res.ok) {
        let errMessage = (data as any).error;
        if (!errMessage || typeof errMessage !== "string") {
          errMessage = "Incorrect passcode. Please check your PIN and try again.";
        }
        setLookupError(errMessage);
        // Wrong, locked-out or throttled PIN: clear it so the next person never sees the last PIN.
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          setDigits("");
        }
      } else {
        if (punchMode === "remote" && !data.employee.allowRemote) {
          setLookupError("Remote punching is not enabled for your account. Use the kiosk punch or speak with your manager.");
          setDigits("");
          return;
        }

        setEmployeeData(data);
        setStep("greeting");
      }
    } catch (err) {
      setLookupError("Unable to connect to the time clock system. Please tap 'Try Again'.");
    } finally {
      setIsLookingUp(false);
    }
  }, [digits, punchMode]);

  // Physical keyboard listener (digits, Backspace, Escape, Enter)
  useEffect(() => {
    if (step !== "pad") return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if user is inside an input/textarea
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;

      if (e.key >= "0" && e.key <= "9") {
        e.preventDefault();
        handleAddDigit(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === "Escape") {
        e.preventDefault();
        handleClear();
      } else if (e.key === "Enter") {
        e.preventDefault();
        handleSubmitPasscode();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [step, handleAddDigit, handleBackspace, handleClear, handleSubmitPasscode]);

  // Handle shift actions (Clock In, Start Lunch, End Lunch, Clock Out)
  const handleAction = async (action: "clock_in" | "start_lunch" | "end_lunch" | "clock_out", auto = false) => {
    if (!employeeData) return;

    setIsPerformingAction(true);
    setActionError(null);
    setLocationStatus(null);

    let locationPayload: { location?: string; lat?: number | null; lng?: number | null; isRemote?: boolean } = {
      isRemote: punchMode === "remote",
    };

    if (punchMode === "remote") {
      setLocationStatus("Fetching GPS location & reverse-geocoding street address...");
      const loc = await getDeviceLocation();
      if (loc.error && loc.address === "Location Permission Required") {
        setActionError(loc.error);
        setIsPerformingAction(false);
        setLocationStatus(null);
        return;
      }
      locationPayload.location = loc.address;
      locationPayload.lat = loc.lat;
      locationPayload.lng = loc.lng;
    } else {
      locationPayload.location = "🏢 Warehouse Kiosk";
    }

    try {
      const res = await resilientApiFetch("/api/kiosk/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: employeeData.employee.id,
          action,
          auto,
          ...locationPayload,
        }),
      });

      const data = await safeJsonParse(res);

      if (!res.ok) {
        setActionError(data.error || "Failed to process shift action.");
      } else {
        setConfirmationMessage(data.message);
        setStep("confirming");
        setCountdown(5);
      }
    } catch (err) {
      setActionError("Network error. Please try again.");
    } finally {
      setIsPerformingAction(false);
      setLocationStatus(null);
    }
  };

  // Auto clock-in: an employee who enters their PIN for the first punch of a new day but never taps
  // Clock In is clocked in automatically after AUTO_CLOCK_IN_SECONDS. Kiosk mode only (remote needs GPS).
  const [autoClockInLeft, setAutoClockInLeft] = useState<number | null>(null);
  const handleActionRef = useRef(handleAction);
  handleActionRef.current = handleAction;

  const autoClockInEligible =
    step === "greeting" &&
    punchMode === "kiosk" &&
    !!employeeData &&
    employeeData.currentState === "not_clocked_in" &&
    (!employeeData.lastPunchAt ||
      new Date(employeeData.lastPunchAt).toDateString() !== new Date().toDateString());

  useEffect(() => {
    if (!autoClockInEligible) {
      setAutoClockInLeft(null);
      return;
    }
    setAutoClockInLeft(AUTO_CLOCK_IN_SECONDS);
    const interval = setInterval(() => {
      setAutoClockInLeft((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [autoClockInEligible, employeeData?.employee.id]);

  useEffect(() => {
    if (autoClockInLeft !== null && autoClockInLeft <= 0) {
      setAutoClockInLeft(null);
      handleActionRef.current("clock_in", true);
    }
  }, [autoClockInLeft]);

  // Anyone else who walks away from the greeting screen (already clocked in, on lunch, or remote):
  // return to the PIN pad with no punch so their name and buttons are not left on display.
  useEffect(() => {
    if (step !== "greeting" || autoClockInEligible || isPerformingAction) return;
    const timer = setTimeout(resetToPad, AUTO_CLOCK_IN_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [step, autoClockInEligible, isPerformingAction, actionError, resetToPad]);

  // 5-second automatic countdown timer on confirmation screen
  useEffect(() => {
    if (step !== "confirming") return;

    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          resetToPad();
          return 5;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [step, resetToPad]);

  // Render shift status description text
  const getStatusDescription = (state: ShiftState, entry: any) => {
    switch (state) {
      case "not_clocked_in":
        return "You are currently clocked out.";
      case "clocked_in":
        return `Clocked in at ${formatTimeOnly(entry?.clock_in || entry?.clockIn)}`;
      case "on_lunch":
        return `On Lunch break since ${formatTimeOnly(entry?.lunch_start || entry?.lunchStart)}`;
      case "back_from_lunch":
        return `Returned from Lunch at ${formatTimeOnly(entry?.lunch_end || entry?.lunchEnd)}`;
      default:
        return "";
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col justify-between select-none">
      {/* Top Header */}
      <header className="px-4 py-3 sm:px-6 flex items-center justify-between border-b border-zinc-800/80 bg-zinc-900/40 backdrop-blur-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold shadow-xs">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-white flex items-center gap-2">
              Time Clock
              <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400 font-normal">
                Kiosk
              </span>
            </h1>
            <p className="text-xs text-zinc-400 hidden sm:block">Employee Attendance & Breaks</p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* Connection status: only shown when there is a problem */}
          {!systemOnline && (
            <div
              id="system-status-indicator"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-950/60 border border-amber-800/70 text-[11px] font-medium text-amber-300"
              title="Connecting to server..."
              role="status"
            >
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              <span>Reconnecting...</span>
            </div>
          )}

          {/* Link to Manager Portal */}
          <button
            id="manager-portal-link"
            onClick={onOpenManagerPortal}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-700/80 text-xs font-medium transition-all shadow-xs cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5 text-emerald-400" />
            <span>Manager Portal</span>
          </button>
        </div>
      </header>

      {/* Main Kiosk Area */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-3 sm:px-6 max-w-xl mx-auto w-full">
        {/* Live Clock Display */}
        <div className="text-center mb-4">
          <div
            id="live-clock-time"
            className="text-4xl sm:text-5xl font-extrabold tracking-tight font-mono text-zinc-50 drop-shadow-sm"
          >
            {timeFormatted}
          </div>
          <p id="live-clock-date" className="text-zinc-400 text-sm sm:text-base mt-1 font-medium">
            {dateFormatted}
          </p>
        </div>

        {/* STEP 1: Passcode Entry Pad */}
        {step === "pad" && (
          <div className="w-full max-w-sm flex flex-col items-center">
            {/* Remote punch notice (only while remote mode is on) */}
            {punchMode === "remote" && (
              <div className="w-full mb-3 px-3.5 py-2 rounded-lg bg-blue-950/40 border border-blue-800/40 text-blue-300 text-xs flex items-center gap-2">
                <MapPin className="w-4 h-4 shrink-0 text-blue-400" />
                <span className="flex-1">Remote punch: your GPS location and address will be recorded.</span>
                <button
                  type="button"
                  id="mode-switch-kiosk"
                  onClick={() => {
                    setPunchMode("kiosk");
                    setDigits("");
                    setLookupError(null);
                  }}
                  className="shrink-0 underline underline-offset-2 text-blue-200 hover:text-white cursor-pointer"
                >
                  Back to kiosk
                </button>
              </div>
            )}

            <p className="text-sm font-medium text-zinc-400 mb-2.5">
              Enter your 4 to 6 digit employee passcode
            </p>

            {/* Digits Display Boxes (Show actual visible digits, NOT masked dots) */}
            <div
              id="passcode-display-container"
              className="flex justify-center gap-2 sm:gap-2.5 mb-4 w-full"
            >
              {[0, 1, 2, 3, 4, 5].map((index) => {
                const char = digits[index] || "";
                const isCurrent = index === digits.length && digits.length < 6;
                return (
                  <div
                    key={index}
                    id={`passcode-box-${index}`}
                    className={`w-11 h-13 sm:w-13 sm:h-14 rounded-xl border flex items-center justify-center text-2xl font-bold font-mono transition-all ${
                      char
                        ? "bg-zinc-900 border-emerald-500/80 text-emerald-400 shadow-sm shadow-emerald-950/40"
                        : isCurrent
                        ? "bg-zinc-900/90 border-zinc-500 text-zinc-500 ring-1 ring-emerald-500/30"
                        : "bg-zinc-900/40 border-zinc-800 text-zinc-700"
                    }`}
                  >
                    {char}
                  </div>
                );
              })}
            </div>

            {/* Error Message Box */}
            {lookupError && (
              <div
                id="lookup-error-message"
                className="w-full mb-4 p-3.5 rounded-xl bg-rose-950/80 border border-rose-800/90 text-rose-200 text-xs sm:text-sm flex flex-col gap-2.5 animate-in fade-in"
              >
                <div className="flex items-center gap-2 font-medium text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{lookupError}</span>
                </div>
                {(lookupError.includes("connect") || lookupError.includes("right now")) && (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSubmitPasscode}
                      className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Tap to Try Again</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClear}
                      className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg text-xs font-medium cursor-pointer"
                    >
                      Clear PIN
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Touch Keypad */}
            <div className="grid grid-cols-3 gap-2.5 sm:gap-3 w-full">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                <button
                  key={num}
                  id={`keypad-digit-${num}`}
                  type="button"
                  onClick={() => handleAddDigit(String(num))}
                  className="h-14 rounded-xl bg-zinc-900 hover:bg-zinc-800 active:bg-zinc-700 border border-zinc-800/90 text-xl sm:text-2xl font-semibold font-mono text-zinc-100 flex items-center justify-center transition-all shadow-xs active:scale-97 cursor-pointer"
                >
                  {num}
                </button>
              ))}

              {/* Clear button */}
              <button
                id="keypad-clear-btn"
                type="button"
                onClick={handleClear}
                className="h-14 rounded-xl bg-zinc-900/80 hover:bg-zinc-800 active:bg-zinc-700 border border-zinc-800 text-zinc-400 hover:text-zinc-200 text-sm font-semibold flex items-center justify-center transition-all active:scale-97 cursor-pointer"
              >
                Clear
              </button>

              {/* Zero */}
              <button
                id="keypad-digit-0"
                type="button"
                onClick={() => handleAddDigit("0")}
                className="h-14 rounded-xl bg-zinc-900 hover:bg-zinc-800 active:bg-zinc-700 border border-zinc-800/90 text-xl sm:text-2xl font-semibold font-mono text-zinc-100 flex items-center justify-center transition-all shadow-xs active:scale-97 cursor-pointer"
              >
                0
              </button>

              {/* Backspace */}
              <button
                id="keypad-backspace-btn"
                type="button"
                onClick={handleBackspace}
                aria-label="Backspace"
                className="h-14 rounded-xl bg-zinc-900/80 hover:bg-zinc-800 active:bg-zinc-700 border border-zinc-800 text-zinc-400 hover:text-zinc-200 flex items-center justify-center transition-all active:scale-97 cursor-pointer"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>

            {/* Explicit On-Screen Enter Button */}
            <button
              id="keypad-enter-btn"
              type="button"
              disabled={digits.length < 4 || isLookingUp}
              onClick={handleSubmitPasscode}
              className={`mt-3 w-full h-13 rounded-xl font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                digits.length >= 4 && !isLookingUp
                  ? "bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white shadow-lg shadow-emerald-950/40"
                  : "bg-zinc-800/60 text-zinc-500 border border-zinc-800 cursor-not-allowed opacity-60"
              }`}
            >
              {isLookingUp ? (
                <div className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                  <span>Checking PIN... Please wait</span>
                </div>
              ) : (
                <>
                  <CornerDownLeft className="w-4 h-4" />
                  <span>Enter</span>
                </>
              )}
            </button>

            {punchMode === "kiosk" && (
              <button
                type="button"
                id="mode-switch-remote"
                onClick={() => {
                  setPunchMode("remote");
                  setDigits("");
                  setLookupError(null);
                }}
                className="mt-3 inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Working remotely? Use Remote Punch</span>
              </button>
            )}
          </div>
        )}

        {/* STEP 2: Greeting & State-Relevant Buttons */}
        {step === "greeting" && employeeData && (
          <div className="w-full max-w-md bg-zinc-900/90 border border-zinc-800 rounded-2xl p-6 sm:p-8 shadow-xl flex flex-col items-center text-center animate-in fade-in">
            <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 text-2xl font-bold mb-4">
              {employeeData.employee.name.charAt(0)}
            </div>

            <h2 id="kiosk-employee-greeting" className="text-2xl sm:text-3xl font-bold text-white">
              Hello, {employeeData.employee.name}
            </h2>

            <div className="mt-2 mb-6 px-3 py-1.5 rounded-full bg-zinc-800/80 border border-zinc-700 text-xs sm:text-sm text-zinc-300 font-medium">
              {getStatusDescription(employeeData.currentState, employeeData.currentEntry)}
            </div>

            {locationStatus && (
              <div className="w-full mb-4 px-4 py-2.5 rounded-lg bg-blue-950/80 border border-blue-800 text-blue-300 text-xs sm:text-sm flex items-center justify-center gap-2 animate-pulse">
                <Loader2 className="w-4 h-4 shrink-0 animate-spin text-blue-400" />
                <span>{locationStatus}</span>
              </div>
            )}

            {actionError && (
              <div className="w-full mb-4 p-3.5 rounded-xl bg-rose-950/80 border border-rose-800 text-rose-200 text-xs sm:text-sm flex flex-col gap-2">
                <div className="flex items-center gap-2 font-medium text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{actionError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActionError(null)}
                  className="self-end px-3 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg text-xs font-semibold cursor-pointer"
                >
                  Dismiss & Try Again
                </button>
              </div>
            )}

            {autoClockInLeft !== null && autoClockInLeft <= AUTO_CLOCK_IN_WARNING_SECONDS && !isPerformingAction && !actionError && (
              <div id="auto-clock-in-countdown" className="w-full mb-4 p-3 rounded-xl bg-emerald-950/60 border border-emerald-800/60 text-center" role="status">
                <p className="text-sm font-semibold text-emerald-200">
                  You will be clocked in automatically in {autoClockInLeft} {autoClockInLeft === 1 ? "second" : "seconds"}.
                </p>
                <p className="text-xs text-emerald-300/80 mt-0.5">Tap Cancel below to stop it.</p>
              </div>
            )}

            {/* State-based Buttons */}
            <div className="w-full space-y-3">
              {/* Not Clocked In: Clock In button only */}
              {employeeData.currentState === "not_clocked_in" && (
                <button
                  id="action-clock-in-btn"
                  type="button"
                  disabled={isPerformingAction}
                  onClick={() => handleAction("clock_in")}
                  className="w-full py-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold text-lg shadow-lg shadow-emerald-950/50 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-75"
                >
                  {isPerformingAction ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Saving Clock In... Please wait</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="w-5 h-5" />
                      <span>Clock In</span>
                    </>
                  )}
                </button>
              )}

              {/* Clocked In, No Lunch: Start Lunch and Clock Out */}
              {employeeData.currentState === "clocked_in" && (
                <>
                  <button
                    id="action-start-lunch-btn"
                    type="button"
                    disabled={isPerformingAction}
                    onClick={() => handleAction("start_lunch")}
                    className="w-full py-4 rounded-xl bg-amber-600 hover:bg-amber-500 active:bg-amber-700 text-white font-bold text-lg shadow-lg shadow-amber-950/50 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-75"
                  >
                    {isPerformingAction ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>Saving Lunch Start... Please wait</span>
                      </>
                    ) : (
                      <>
                        <Coffee className="w-5 h-5" />
                        <span>Start Lunch</span>
                      </>
                    )}
                  </button>

                  <button
                    id="action-clock-out-btn"
                    type="button"
                    disabled={isPerformingAction}
                    onClick={() => handleAction("clock_out")}
                    className="w-full py-4 rounded-xl bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white font-bold text-lg shadow-lg shadow-rose-950/50 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-75"
                  >
                    {isPerformingAction ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>Saving Clock Out... Please wait</span>
                      </>
                    ) : (
                      <>
                        <LogOut className="w-5 h-5" />
                        <span>Clock Out</span>
                      </>
                    )}
                  </button>
                </>
              )}

              {/* On Lunch: End Lunch button only */}
              {employeeData.currentState === "on_lunch" && (
                <button
                  id="action-end-lunch-btn"
                  type="button"
                  disabled={isPerformingAction}
                  onClick={() => handleAction("end_lunch")}
                  className="w-full py-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold text-lg shadow-lg shadow-emerald-950/50 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-75"
                >
                  {isPerformingAction ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Saving Lunch End... Please wait</span>
                    </>
                  ) : (
                    <>
                      <Coffee className="w-5 h-5" />
                      <span>End Lunch</span>
                    </>
                  )}
                </button>
              )}

              {/* Back From Lunch: Clock Out button only */}
              {employeeData.currentState === "back_from_lunch" && (
                <button
                  id="action-clock-out-btn"
                  type="button"
                  disabled={isPerformingAction}
                  onClick={() => handleAction("clock_out")}
                  className="w-full py-4 rounded-xl bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white font-bold text-lg shadow-lg shadow-rose-950/50 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-75"
                >
                  {isPerformingAction ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Saving Clock Out... Please wait</span>
                    </>
                  ) : (
                    <>
                      <LogOut className="w-5 h-5" />
                      <span>Clock Out</span>
                    </>
                  )}
                </button>
              )}

              {/* Not You / Cancel button */}
              <button
                id="action-cancel-btn"
                type="button"
                onClick={resetToPad}
                className="w-full mt-2 py-3.5 rounded-xl border-2 border-zinc-600 bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-600 text-zinc-100 font-semibold text-base flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
                <span>Cancel</span>
              </button>
              <p className="text-xs text-zinc-500 text-center">Returns to the PIN pad. Nothing is recorded.</p>
            </div>
          </div>
        )}

        {/* STEP 3: Confirmation Message (5 seconds auto-reset) */}
        {step === "confirming" && (
          <div className="w-full max-w-md bg-zinc-900/90 border border-emerald-500/50 rounded-2xl p-6 sm:p-8 shadow-2xl flex flex-col items-center text-center animate-in zoom-in-95">
            <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-500 text-emerald-400 flex items-center justify-center mb-4">
              <CheckCircle className="w-9 h-9" />
            </div>

            <h2 id="confirmation-message" className="text-2xl font-bold text-white mb-2">
              {confirmationMessage}
            </h2>

            <p className="text-xs text-zinc-400 mb-6">
              Recorded at {currentTime.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })}
            </p>

            {/* Countdown progress bar */}
            <div className="w-full bg-zinc-800 rounded-full h-2 mb-4 overflow-hidden">
              <div
                className="bg-emerald-500 h-full transition-all duration-1000 ease-linear"
                style={{ width: `${(countdown / 5) * 100}%` }}
              />
            </div>

            <div className="flex items-center justify-between w-full text-xs text-zinc-400">
              <span>Resetting for next employee in {countdown}s...</span>
              <button
                type="button"
                onClick={resetToPad}
                className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer underline underline-offset-2"
              >
                Done Now
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="p-4 text-center text-xs text-zinc-500 border-t border-zinc-900">
        Time Clock Kiosk • Touch-friendly & Keyboard Enabled
      </footer>
    </div>
  );
};
