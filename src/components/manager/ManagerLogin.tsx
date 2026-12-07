import React, { useState } from "react";
import { Shield, ArrowLeft, KeyRound, AlertCircle } from "lucide-react";
import { setManagerToken, managerFetch, safeJsonParse } from "../../utils/managerAuth";

interface ManagerLoginProps {
  onLoginSuccess: () => void;
  onBackToKiosk: () => void;
}

export const ManagerLogin: React.FC<ManagerLoginProps> = ({ onLoginSuccess, onBackToKiosk }) => {
  const [passcode, setPasscode] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode) {
      setError("Please enter the manager passcode.");
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const res = await managerFetch("/api/manager/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });

      const data = await safeJsonParse(res);

      if (!res.ok) {
        setError(data.error || "Incorrect manager passcode.");
      } else {
        if (data.token) {
          setManagerToken(data.token);
        }
        onLoginSuccess();
      }
    } catch (err) {
      setError("Failed to connect to server. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl p-6 sm:p-8 shadow-2xl">
        <button
          type="button"
          onClick={onBackToKiosk}
          className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition-colors mb-6 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Employee Kiosk</span>
        </button>

        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-3 shadow-xs">
            <Shield className="w-7 h-7" />
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-white">Manager Portal Login</h2>
          <p className="text-xs text-zinc-400 mt-1">
            Enter the authorized manager passcode to access timesheets and admin tools.
          </p>
        </div>

        {error && (
          <div
            id="manager-login-error"
            className="mb-4 p-3 rounded-lg bg-rose-950/80 border border-rose-800 text-rose-300 text-xs flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="manager-passcode" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Manager Passcode
            </label>
            <div className="relative">
              <input
                id="manager-passcode"
                type="password"
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  setError(null);
                }}
                placeholder="Enter passcode"
                autoFocus
                className="w-full bg-zinc-800 border border-zinc-700 rounded-xl px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <KeyRound className="w-4 h-4 text-zinc-500 absolute right-3.5 top-3.5" />
            </div>
          </div>

          <button
            type="submit"
            id="manager-login-submit"
            disabled={isLoading}
            className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-semibold rounded-xl transition-all shadow-md shadow-emerald-950/50 cursor-pointer disabled:opacity-50"
          >
            {isLoading ? "Verifying..." : "Access Manager Portal"}
          </button>
        </form>
      </div>
    </div>
  );
};
