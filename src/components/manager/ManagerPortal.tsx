import React, { useState, useEffect } from "react";
import {
  Shield,
  Clock,
  Users,
  Archive,
  ArrowLeft,
  LogOut,
  CalendarDays,
  Sun,
  Moon,
} from "lucide-react";
import { ManagerLogin } from "./ManagerLogin";
import { TimesheetsTab } from "./TimesheetsTab";
import { EmployeesTab } from "./EmployeesTab";
import { ArchiveTab } from "./ArchiveTab";
import { ErrorBoundary } from "../common/ErrorBoundary";
import { useManagerTheme } from "../../utils/theme";
import { managerFetch, clearManagerToken, logoutManager, safeJsonParse } from "../../utils/managerAuth";

interface ManagerPortalProps {
  onBackToKiosk: () => void;
}

type TabKey = "timesheets" | "employees" | "archive";

export const ManagerPortal: React.FC<ManagerPortalProps> = ({ onBackToKiosk }) => {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>("timesheets");
  const { theme, toggleTheme } = useManagerTheme();

  // Check current session
  const checkAuth = async () => {
    try {
      const res = await managerFetch("/api/manager/me");
      const data = await safeJsonParse(res);
      if (res.ok) {
        setIsAuthenticated(Boolean(data.authenticated));
      } else {
        clearManagerToken();
        setIsAuthenticated(false);
      }
    } catch (err) {
      setIsAuthenticated(false);
    }
  };

  useEffect(() => {
    checkAuth();

    const handleUnauthorized = () => {
      setIsAuthenticated(false);
    };

    window.addEventListener("manager-auth-unauthorized", handleUnauthorized);

    return () => {
      window.removeEventListener("manager-auth-unauthorized", handleUnauthorized);
    };
  }, []);

  // Handle Logout
  const handleLogout = async () => {
    await logoutManager();
    setIsAuthenticated(false);
  };

  // Exit back to Kiosk mode with full logout
  const handleBackToKiosk = async () => {
    await logoutManager();
    setIsAuthenticated(false);
    onBackToKiosk();
  };

  if (isAuthenticated === null) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center">
        <div className="text-zinc-400 text-sm">Verifying manager access...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <ManagerLogin
        onLoginSuccess={() => setIsAuthenticated(true)}
        onBackToKiosk={onBackToKiosk}
      />
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Manager Portal Header */}
      <header className="sticky top-0 z-40 bg-zinc-900/90 border-b border-zinc-800 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold shadow-xs">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-bold tracking-tight text-white">
                  Time Clock
                </h1>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-400 border border-emerald-800 font-semibold tracking-wide">
                  MANAGER
                </span>
              </div>
              <p className="text-xs text-zinc-400 hidden sm:block">
                Employee Management & Timesheet Approvals
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Light / dark toggle */}
            <button
              type="button"
              id="theme-toggle-btn"
              onClick={toggleTheme}
              aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
              title={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
              className="flex items-center justify-center w-9 h-9 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white transition-colors cursor-pointer border border-zinc-700/60"
            >
              {theme === "light" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            {/* Back to Kiosk */}
            <button
              type="button"
              id="back-to-kiosk-btn"
              onClick={handleBackToKiosk}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white text-xs font-medium transition-colors cursor-pointer border border-zinc-700/60"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Kiosk Mode</span>
            </button>

            {/* Logout */}
            <button
              type="button"
              id="manager-logout-btn"
              onClick={handleLogout}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800/60 hover:bg-rose-950/60 text-zinc-400 hover:text-rose-300 text-xs font-medium transition-colors cursor-pointer border border-zinc-700/60 hover:border-rose-900"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex gap-2 border-t border-zinc-800/80 pt-2">
          <button
            type="button"
            id="tab-timesheets"
            onClick={() => setActiveTab("timesheets")}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
              activeTab === "timesheets"
                ? "border-emerald-500 text-emerald-400"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <CalendarDays className="w-4 h-4" />
            <span>Timesheets</span>
          </button>

          <button
            type="button"
            id="tab-employees"
            onClick={() => setActiveTab("employees")}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
              activeTab === "employees"
                ? "border-emerald-500 text-emerald-400"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Employees</span>
          </button>

          <button
            type="button"
            id="tab-archive"
            onClick={() => setActiveTab("archive")}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
              activeTab === "archive"
                ? "border-emerald-500 text-emerald-400"
                : "border-transparent text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Archive className="w-4 h-4" />
            <span>Archive</span>
          </button>
        </div>
      </header>

      {/* Tab Body */}
      <main className="flex-1 max-w-7xl mx-auto w-full p-4 sm:p-6">
        <ErrorBoundary onReset={checkAuth}>
          {activeTab === "timesheets" && <TimesheetsTab />}
          {activeTab === "employees" && <EmployeesTab />}
          {activeTab === "archive" && <ArchiveTab />}
        </ErrorBoundary>
      </main>

      {/* Footer */}
      <footer className="p-4 border-t border-zinc-900 text-center text-xs text-zinc-500">
        Time Clock • Small Business Attendance System
      </footer>
    </div>
  );
};
