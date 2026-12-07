import React, { useState, useEffect } from "react";
import { UserPlus, Key, UserCheck, UserX, Search, AlertCircle, CheckCircle2, X, Trash2, ArrowUpDown, ArrowUpAZ, ArrowDownAZ, Smartphone, Building2, MapPin } from "lucide-react";
import { Employee } from "../../types";
import { managerFetch, safeJsonParse } from "../../utils/managerAuth";

export const EmployeesTab: React.FC = () => {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [statusMessage, setStatusMessage] = useState<{ text: string; isError?: boolean } | null>(null);

  // Add Employee Modal
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPasscode, setNewPasscode] = useState("");
  const [newAllowRemote, setNewAllowRemote] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [isSubmittingAdd, setIsSubmittingAdd] = useState(false);

  // Change Passcode & Settings Modal
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editPasscode, setEditPasscode] = useState("");
  const [editAllowRemote, setEditAllowRemote] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);

  const fetchEmployees = async () => {
    setIsLoading(true);
    try {
      const res = await managerFetch("/api/manager/employees");
      const data = await safeJsonParse(res);
      if (res.ok) {
        setEmployees(data.employees || []);
      } else {
        showNotification(data.error || "Failed to load employees", true);
      }
    } catch (err) {
      console.error("Failed to load employees", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchEmployees();
  }, []);

  const showNotification = (text: string, isError = false) => {
    setStatusMessage({ text, isError });
    setTimeout(() => setStatusMessage(null), 4000);
  };

  // Add Employee Handler
  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setAddError("Employee name is required.");
      return;
    }
    if (!/^\d{4,6}$/.test(newPasscode)) {
      setAddError("Passcode must be 4 to 6 numeric digits.");
      return;
    }

    setIsSubmittingAdd(true);
    setAddError(null);

    try {
      const res = await managerFetch("/api/manager/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          passcode: newPasscode,
          allowRemote: newAllowRemote,
        }),
      });

      const data = await safeJsonParse(res);

      if (!res.ok) {
        setAddError(data.error || "Failed to add employee.");
      } else {
        showNotification(`Employee ${newName.trim()} added successfully.`);
        setIsAddOpen(false);
        setNewName("");
        setNewPasscode("");
        setNewAllowRemote(false);
        fetchEmployees();
      }
    } catch (err) {
      setAddError("Network error. Please try again.");
    } finally {
      setIsSubmittingAdd(false);
    }
  };

  // Change Passcode & Settings Handler
  const handleChangePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;

    // Passcode is optional on edit: leave blank to keep the current one.
    if (editPasscode && !/^\d{4,6}$/.test(editPasscode)) {
      setEditError("Passcode must be 4 to 6 numeric digits.");
      return;
    }

    setIsSubmittingEdit(true);
    setEditError(null);

    try {
      const res = await managerFetch(`/api/manager/employees/${editingEmployee.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editPasscode ? { passcode: editPasscode } : {}),
          allowRemote: editAllowRemote,
        }),
      });

      const data = await safeJsonParse(res);

      if (!res.ok) {
        setEditError(data.error || "Failed to update employee.");
      } else {
        showNotification(`Settings updated for ${editingEmployee.name}.`);
        setEditingEmployee(null);
        setEditPasscode("");
        fetchEmployees();
      }
    } catch (err) {
      setEditError("Network error. Please try again.");
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  // Toggle Active/Inactive (Soft Delete)
  const handleToggleActive = async (emp: Employee) => {
    const newActiveState = !emp.active;
    try {
      const res = await managerFetch(`/api/manager/employees/${emp.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: newActiveState }),
      });

      const data = await safeJsonParse(res);

      if (res.ok) {
        showNotification(
          `${emp.name} is now ${newActiveState ? "active" : "deactivated (soft-deleted)"}.`
        );
        setEmployees((prev) =>
          prev.map((e) => (e.id === emp.id ? { ...e, active: newActiveState } : e))
        );
        fetchEmployees();
      } else {
        showNotification(data.error || "Failed to update employee status.", true);
      }
    } catch (err) {
      showNotification("Network error updating status.", true);
    }
  };

  // Permanently delete employee
  const handleDeleteEmployee = async (emp: Employee) => {
    if (!window.confirm(`Are you sure you want to permanently delete employee "${emp.name}"? This action cannot be undone.`)) {
      return;
    }
    try {
      const res = await managerFetch(`/api/manager/employees/${emp.id}`, {
        method: "DELETE",
      });

      const data = await safeJsonParse(res);

      if (res.ok) {
        showNotification(`Employee ${emp.name} deleted successfully.`);
        setEmployees((prev) => prev.filter((e) => e.id !== emp.id));
        fetchEmployees();
      } else {
        showNotification(data.error || "Failed to delete employee.", true);
      }
    } catch (err) {
      showNotification("Network error deleting employee.", true);
    }
  };

  // Filter & sort employees
  const processedEmployees = employees
    .filter((emp) => emp.name.toLowerCase().includes(searchTerm.toLowerCase()))
    .sort((a, b) => {
      const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      return sortOrder === "asc" ? cmp : -cmp;
    });

  const toggleSortOrder = () => {
    setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
  };

  return (
    <div className="space-y-6">
      {/* Top Banner Message */}
      {statusMessage && (
        <div
          className={`p-3 rounded-xl border text-sm flex items-center gap-2 animate-in fade-in ${
            statusMessage.isError
              ? "bg-rose-950/70 border-rose-800 text-rose-300"
              : "bg-emerald-950/70 border-emerald-800 text-emerald-300"
          }`}
        >
          {statusMessage.isError ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Control Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
        {/* Search & Sort controls */}
        <div className="flex items-center gap-2 flex-1 max-w-lg">
          <div className="relative flex-1">
            <input
              type="text"
              placeholder="Search employee by name..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-zinc-900 border border-zinc-800 rounded-xl pl-9 pr-4 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-3.5" />
          </div>

          {/* Sort Button */}
          <button
            type="button"
            onClick={toggleSortOrder}
            title={sortOrder === "asc" ? "Sort: A to Z (click for Z to A)" : "Sort: Z to A (click for A to Z)"}
            className="flex items-center gap-1.5 px-3 py-2.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 rounded-xl text-xs font-medium text-zinc-200 hover:text-white transition-colors cursor-pointer shrink-0"
          >
            {sortOrder === "asc" ? (
              <>
                <ArrowUpAZ className="w-4 h-4 text-emerald-400" />
                <span className="hidden md:inline">Name (A–Z)</span>
              </>
            ) : (
              <>
                <ArrowDownAZ className="w-4 h-4 text-emerald-400" />
                <span className="hidden md:inline">Name (Z–A)</span>
              </>
            )}
          </button>
        </div>

        {/* Add Employee Button */}
        <button
          type="button"
          id="add-employee-btn"
          onClick={() => {
            setIsAddOpen(true);
            setAddError(null);
            setNewName("");
            setNewPasscode("");
          }}
          className="flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-medium text-sm rounded-xl transition-all shadow-sm shadow-emerald-950/40 cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          <span>Add Employee</span>
        </button>
      </div>

      {/* Employees Table */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-800/60 border-b border-zinc-800 text-xs font-semibold text-zinc-400 uppercase tracking-wider">
              <tr>
                <th className="px-6 py-3.5">
                  <button
                    type="button"
                    onClick={toggleSortOrder}
                    className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300 hover:text-emerald-400 uppercase tracking-wider cursor-pointer transition-colors"
                  >
                    <span>Employee Name</span>
                    {sortOrder === "asc" ? (
                      <ArrowUpAZ className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ArrowDownAZ className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                  </button>
                </th>
                <th className="px-6 py-3.5">Passcode</th>
                <th className="px-6 py-3.5">Work Mode</th>
                <th className="px-6 py-3.5">Status</th>
                <th className="px-6 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-zinc-400">
                    Loading employees...
                  </td>
                </tr>
              ) : processedEmployees.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-zinc-400">
                    {searchTerm ? (
                      "No employees found matching filter."
                    ) : (
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <div className="w-10 h-10 rounded-full bg-zinc-800/80 border border-zinc-700 flex items-center justify-center text-zinc-400 mb-1">
                          <UserPlus className="w-5 h-5" />
                        </div>
                        <p className="text-zinc-200 font-medium text-sm">No employees in database yet</p>
                        <p className="text-xs text-zinc-400 max-w-sm">
                          Click &quot;Add Employee&quot; above to create your first employee and assign them their 4–6 digit numeric passcode.
                        </p>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                processedEmployees.map((emp) => (
                  <tr
                    key={emp.id}
                    id={`employee-row-${emp.id}`}
                    className={`transition-colors ${
                      !emp.active ? "bg-zinc-950/40 opacity-75" : "hover:bg-zinc-800/40"
                    }`}
                  >
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-sm ${
                            emp.active
                              ? "bg-emerald-500/10 border border-emerald-500/30 text-emerald-400"
                              : "bg-zinc-800 border border-zinc-700 text-zinc-500"
                          }`}
                        >
                          {emp.name.charAt(0)}
                        </div>
                        <div>
                          <div className="font-semibold text-zinc-100">{emp.name}</div>
                          <div className="text-[11px] text-zinc-400">ID: {emp.id}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-mono text-xs px-2.5 py-1 rounded bg-zinc-800 border border-zinc-700/80 text-emerald-400 font-bold tracking-wider">
                        ••••
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      {emp.allowRemote ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-950/60 text-blue-300 border border-blue-800/60">
                          <Smartphone className="w-3.5 h-3.5 text-blue-400" />
                          Remote Allowed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-zinc-800/80 text-zinc-400 border border-zinc-700/80">
                          <Building2 className="w-3.5 h-3.5 text-zinc-500" />
                          Kiosk Only
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {emp.active ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-950/60 text-emerald-300 border border-emerald-800/60">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-zinc-800 text-zinc-400 border border-zinc-700">
                          <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                          Inactive (Deactivated)
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right space-x-2">
                      {/* Change Passcode & Settings */}
                      <button
                        type="button"
                        id={`edit-passcode-${emp.id}`}
                        onClick={() => {
                          setEditingEmployee(emp);
                          setEditPasscode("");
                          setEditAllowRemote(!!emp.allowRemote);
                          setEditError(null);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
                      >
                        <Key className="w-3.5 h-3.5 text-zinc-400" />
                        <span>Settings</span>
                      </button>

                      {/* Deactivate/Reactivate (Soft Delete) */}
                      <button
                        type="button"
                        id={`toggle-active-${emp.id}`}
                        onClick={() => handleToggleActive(emp)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          emp.active
                            ? "bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-900/50"
                            : "bg-emerald-950/40 hover:bg-emerald-900/60 text-emerald-300 border border-emerald-900/50"
                        }`}
                      >
                        {emp.active ? (
                          <>
                            <UserX className="w-3.5 h-3.5" />
                            <span>Deactivate</span>
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Reactivate</span>
                          </>
                        )}
                      </button>

                      {/* Delete permanently */}
                      <button
                        type="button"
                        id={`delete-emp-${emp.id}`}
                        onClick={() => handleDeleteEmployee(emp)}
                        title="Delete permanently"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-800/80 hover:bg-rose-950/60 hover:text-rose-300 hover:border-rose-800 text-zinc-400 border border-zinc-700/60 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ADD EMPLOYEE MODAL */}
      {isAddOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-zinc-800 mb-4">
              <h3 className="text-lg font-bold text-zinc-100 flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-emerald-400" />
                Add New Employee
              </h3>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="text-zinc-400 hover:text-zinc-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {addError && (
              <div className="mb-4 p-3 rounded-lg bg-rose-950/80 border border-rose-800 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{addError}</span>
              </div>
            )}

            <form onSubmit={handleAddEmployee} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Jordan Smith"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-xl px-3.5 py-2.5 text-sm text-zinc-100 focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Unique Passcode (4-6 digits)
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  placeholder="e.g. 1016"
                  value={newPasscode}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, "");
                    setNewPasscode(val);
                  }}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-xl px-3.5 py-2.5 text-sm text-zinc-100 font-mono tracking-wider focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  Must be unique and consist only of numeric digits.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-zinc-800/60 border border-zinc-700/80">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    id="add-allow-remote-checkbox"
                    checked={newAllowRemote}
                    onChange={(e) => setNewAllowRemote(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500"
                  />
                  <div>
                    <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-blue-400" />
                      Allow Remote Punching (GPS Tracked)
                    </span>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Enables off-site employees to clock in remotely with real-time GPS reverse-geocoded street address logging.
                    </p>
                  </div>
                </label>
              </div>

              <div className="pt-3 border-t border-zinc-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-zinc-300 bg-zinc-800 hover:bg-zinc-700 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAdd}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingAdd ? "Saving..." : "Create Employee"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CHANGE PASSCODE MODAL */}
      {editingEmployee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-zinc-800 mb-4">
              <h3 className="text-lg font-bold text-zinc-100 flex items-center gap-2">
                <Key className="w-5 h-5 text-emerald-400" />
                Change Passcode for {editingEmployee.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingEmployee(null)}
                className="text-zinc-400 hover:text-zinc-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className="mb-4 p-3 rounded-lg bg-rose-950/80 border border-rose-800 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleChangePasscode} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  New Passcode (4-6 digits, leave blank to keep current)
                </label>
                <input
                  type="text"
                  placeholder="••••"
                  maxLength={6}
                  value={editPasscode}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, "");
                    setEditPasscode(val);
                  }}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-xl px-3.5 py-2.5 text-sm text-zinc-100 font-mono tracking-wider focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="p-3.5 rounded-xl bg-zinc-800/60 border border-zinc-700/80">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    id="edit-allow-remote-checkbox"
                    checked={editAllowRemote}
                    onChange={(e) => setEditAllowRemote(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500"
                  />
                  <div>
                    <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-blue-400" />
                      Allow Remote Punching (GPS Tracked)
                    </span>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Enables off-site employees to clock in remotely with real-time GPS reverse-geocoded street address logging.
                    </p>
                  </div>
                </label>
              </div>

              <div className="pt-3 border-t border-zinc-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingEmployee(null)}
                  className="px-4 py-2 text-xs font-medium text-zinc-300 bg-zinc-800 hover:bg-zinc-700 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEdit}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingEdit ? "Updating..." : "Save New Passcode"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
