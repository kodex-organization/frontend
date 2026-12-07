"use client";

import { Plus, Zap } from "lucide-react";
import { useEffect, useState } from "react";

import { useAuth } from "@/lib/auth/auth-context";
import { useOnlineStatus } from "@/lib/connectivity/online-status";
import { toast } from "@/lib/toast";

import { sessionApi } from "./session-api";
import type { ActiveSession, TableOption } from "./types";

interface QuickStartModalProps {
  open: boolean;
  onClose: () => void;
  onStarted: (session: ActiveSession) => void | Promise<void>;
  onTableCreated?: () => void | Promise<void>;
}

function getTableDisplayName(table: TableOption) {
  const identifier = table.tableNumber || (table as any).name || "";
  if (!identifier) return "Table";
  return identifier.toLowerCase().startsWith("table")
    ? identifier
    : `Table ${identifier}`;
}

function formatOptionalRate(table: TableOption) {
  const raw = (table as any).hourlyRate ?? table.defaultHourlyRate;
  if (raw == null || raw === "") return "Flexible billing";
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0) return "Flexible billing";
  if (!table.currency) return `${amount.toFixed(2)}/hr`;
  try {
    return `${new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: table.currency,
      maximumFractionDigits: 2,
    }).format(amount)}/hr`;
  } catch {
    return `${table.currency} ${amount.toFixed(2)}/hr`;
  }
}

export function QuickStartModal({
  open,
  onClose,
  onStarted,
  onTableCreated,
}: QuickStartModalProps) {
  const isOnline = useOnlineStatus();
  const { user } = useAuth();
  const selectedBranchId = user?.branchId ?? "";

  const [tables, setTables] = useState<TableOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [startingTableId, setStartingTableId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTableNumber, setNewTableNumber] = useState("");
  const [creatingTable, setCreatingTable] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !selectedBranchId) return;

    let cancelled = false;
    setLoading(true);
    setError("");
    setShowAddForm(false);
    setNewTableNumber("");

    void sessionApi
      .tables(selectedBranchId)
      .then((available) => {
        if (!cancelled) {
          setTables(available);
          if (available.length === 0) {
            setShowAddForm(true);
          }
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load available tables",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, selectedBranchId]);

  if (!open) return null;

  async function handleQuickStart(table: TableOption) {
    if (!isOnline) {
      setError("Quick Start requires an active connection to start immediately.");
      return;
    }
    setStartingTableId(table.id);
    setError("");
    try {
      const started = await sessionApi.quickStart({
        branchId: selectedBranchId || undefined,
        tableId: table.id,
      });
      await onStarted(started);
      toast.success(`Quick Start active on ${getTableDisplayName(table)}`);
      onClose();
    } catch (startError: unknown) {
      setError(
        startError instanceof Error
          ? startError.message
          : "Could not start Quick Start session",
      );
    } finally {
      setStartingTableId(null);
    }
  }

  async function handleAddTable(andStart: boolean) {
    const trimmed = newTableNumber.trim();
    if (!trimmed) {
      setError("Please enter a table number.");
      return;
    }
    if (!isOnline) {
      setError("Adding a permanent table requires an active connection.");
      return;
    }

    setCreatingTable(true);
    setError("");
    try {
      const created = await sessionApi.quickStartCreateTable({
        tableNumber: trimmed,
        branchId: selectedBranchId || undefined,
      });

      setTables((current) => [...current, created]);
      setNewTableNumber("");
      await onTableCreated?.();

      if (andStart) {
        const started = await sessionApi.quickStart({
          branchId: selectedBranchId || undefined,
          tableId: created.id,
        });
        await onStarted(started);
        toast.success(
          `${getTableDisplayName(created)} added and Quick Start session started`,
        );
        onClose();
      } else {
        setShowAddForm(false);
        toast.success(`${getTableDisplayName(created)} added permanently`);
      }
    } catch (createError: unknown) {
      setError(
        createError instanceof Error
          ? createError.message
          : "Could not add table",
      );
    } finally {
      setCreatingTable(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-start-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-700 border border-brand-200">
              <Zap className="h-4 w-4" />
            </span>
            <div>
              <h2
                id="quick-start-title"
                className="text-lg font-semibold text-slate-950"
              >
                Quick Start
              </h2>
              <p className="text-xs text-slate-500">
                Tap an available table to start immediately. Pricing can be set at billing.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick start dialog"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            ×
          </button>
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Available Tables ({tables.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setError("");
                setShowAddForm((prev) => !prev);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-transparent px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:border-slate-400 hover:text-brand-800 transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {showAddForm ? "Hide new table form" : "Add Table"}
            </button>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 gap-2.5">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-16 animate-pulse rounded-xl bg-slate-100 border border-slate-200"
                />
              ))}
            </div>
          ) : tables.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center">
              <p className="text-sm font-medium text-slate-700">
                No available tables right now
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Add a permanent table below using just its table number to start playing immediately.
              </p>
            </div>
          ) : (
            <div className="grid max-h-60 grid-cols-2 gap-2.5 overflow-y-auto pr-1">
              {tables.map((table) => {
                const isStarting = startingTableId === table.id;
                return (
                  <button
                    key={table.id}
                    type="button"
                    disabled={Boolean(startingTableId) || creatingTable}
                    onClick={() => void handleQuickStart(table)}
                    className="group flex flex-col items-start justify-between rounded-xl border border-slate-200 bg-white p-3 text-left transition-all hover:border-brand-500 hover:bg-brand-50/40 hover:shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-slate-900 group-hover:text-brand-700">
                        {getTableDisplayName(table)}
                      </span>
                      <Zap className="h-3.5 w-3.5 text-brand-600 opacity-70 group-hover:opacity-100" />
                    </div>
                    <span className="mt-1 text-[11px] font-medium text-slate-500">
                      {isStarting ? "Starting…" : formatOptionalRate(table)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {showAddForm && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              Add Permanent Table
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              Saved permanently to Catalog &amp; Floor View in the active branch. Pricing is optional.
            </p>
            <label className="mt-3 block text-xs font-medium text-slate-700">
              Table Number
              <input
                type="text"
                value={newTableNumber}
                onChange={(e) => setNewTableNumber(e.target.value)}
                placeholder="e.g. 5, VIP-2, A1"
                disabled={creatingTable || Boolean(startingTableId)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
            </label>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={creatingTable || !newTableNumber.trim()}
                onClick={() => void handleAddTable(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                {creatingTable ? "Saving…" : "Add Table Only"}
              </button>
              <button
                type="button"
                disabled={creatingTable || !newTableNumber.trim()}
                onClick={() => void handleAddTable(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50 cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5" />
                {creatingTable ? "Starting…" : "Add & Quick Start"}
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
