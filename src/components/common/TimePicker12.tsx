import React from "react";
import { Parsed12HourTime } from "../../types";
import { isoTo12HourComponents, twelveHourToIso } from "../../utils/time";
import { X, Clock } from "lucide-react";

interface TimePicker12Props {
  id?: string;
  value: string | null; // ISO string or null
  onChange: (isoValue: string | null) => void;
  allowClear?: boolean;
  label?: string;
  className?: string;
}

export const TimePicker12: React.FC<TimePicker12Props> = ({
  id,
  value,
  onChange,
  allowClear = false,
  label,
  className = "",
}) => {
  const isSet = Boolean(value);
  const parsed = isoTo12HourComponents(value);

  const update = (changes: Partial<Parsed12HourTime>) => {
    const updated: Parsed12HourTime = {
      ...parsed,
      ...changes,
    };
    onChange(twelveHourToIso(updated));
  };

  const handleSetToNow = () => {
    onChange(new Date().toISOString());
  };

  const handleClear = () => {
    onChange(null);
  };

  const hours = Array.from({ length: 12 }, (_, i) => i + 1);
  const minutes = Array.from({ length: 60 }, (_, i) => i);

  return (
    <div id={id} className={`flex flex-col gap-1 ${className}`}>
      {label && (
        <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
          <span>{label}</span>
        </div>
      )}

      {isSet ? (
        <div className="flex flex-wrap items-center gap-1.5 bg-zinc-900 border border-zinc-700 rounded-lg p-1.5 shadow-sm">
          {/* Date Picker */}
          <input
            type="date"
            value={parsed.date}
            onChange={(e) => update({ date: e.target.value })}
            className="bg-zinc-800 text-zinc-200 border border-zinc-700 rounded px-2 py-1 text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none"
          />

          {/* Hour Select */}
          <select
            value={parsed.hour}
            onChange={(e) => update({ hour: parseInt(e.target.value, 10) })}
            className="bg-zinc-800 text-zinc-200 border border-zinc-700 rounded px-2 py-1 text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none font-mono"
          >
            {hours.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>

          <span className="text-zinc-400 text-xs font-bold">:</span>

          {/* Minute Select */}
          <select
            value={parsed.minute}
            onChange={(e) => update({ minute: parseInt(e.target.value, 10) })}
            className="bg-zinc-800 text-zinc-200 border border-zinc-700 rounded px-2 py-1 text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none font-mono"
          >
            {minutes.map((m) => (
              <option key={m} value={m}>
                {String(m).padStart(2, "0")}
              </option>
            ))}
          </select>

          {/* AM / PM Select */}
          <select
            value={parsed.ampm}
            onChange={(e) => update({ ampm: e.target.value as "AM" | "PM" })}
            className="bg-zinc-800 text-emerald-400 font-semibold border border-zinc-700 rounded px-2 py-1 text-xs focus:ring-1 focus:ring-emerald-500 focus:outline-none"
          >
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>

          {allowClear && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear time"
              className="text-zinc-400 hover:text-rose-400 p-1 rounded transition-colors ml-auto"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between bg-zinc-900/50 border border-dashed border-zinc-700/80 rounded-lg px-3 py-2 text-xs text-zinc-400">
          <span>Not set (open)</span>
          <button
            type="button"
            onClick={handleSetToNow}
            className="px-2 py-1 bg-zinc-800 hover:bg-zinc-700 text-emerald-400 font-medium rounded text-xs transition-colors flex items-center gap-1 cursor-pointer"
          >
            <Clock className="w-3 h-3" /> Set Time
          </button>
        </div>
      )}
    </div>
  );
};
