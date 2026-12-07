"use client";

import { CheckCircle2, Pencil, Plus, Trash2, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "react-toastify";

import { updateQuickStartBilling } from "../api/invoiceApi";
import type { Invoice } from "../types/invoice";
import { formatCurrency } from "../utils/formatCurrency";

interface AdditionalChargeRow {
  id: string;
  label: string;
  amount: string;
}

function getInitialValues(invoice: Invoice) {
  const session = invoice.session;
  const sessionItem = (invoice.items ?? []).find(
    (item) => item.itemType === "session_time",
  );
  const existingFeeItems = (invoice.items ?? []).filter(
    (item) => item.itemType === "fee",
  );
  const mode: "hourly" | "per_game" | "manual" =
    session?.billingMode === "per_game"
      ? "per_game"
      : session?.billingMode === "manual"
        ? "manual"
        : "hourly";

  return {
    billingMode: mode,
    hourlyRate: String(session?.appliedHourlyRate ?? sessionItem?.unitPrice ?? 0),
    billableHours: String(
      session?.billableDurationHours ??
        (mode === "hourly" ? sessionItem?.quantity ?? 1 : 1),
    ),
    perGameRate: String(session?.quickStartPerGameRate ?? 0),
    gameCount: String(session?.quickStartGameCount ?? 1),
    manualAmount: String(mode === "manual" ? sessionItem?.unitPrice ?? 0 : 0),
    manualAdjustment: String(session?.quickStartManualAdjustment ?? 0),
    discountAmount: String(invoice.discountAmount ?? 0),
    discountReasonCode: invoice.discountReasonCode ?? "",
    additionalCharges: existingFeeItems.map((item) => ({
      id: item.id,
      label: item.itemName ?? "",
      amount: String(item.lineTotal ?? 0),
    })),
  };
}

export default function QuickStartBillingPanel({
  invoice,
  currency,
  isOnline,
  onUpdated,
}: {
  invoice: Invoice;
  currency: string;
  isOnline: boolean;
  onUpdated: (updated: Invoice) => void;
}) {
  const session = invoice.session;
  const hasSavedBilling = Boolean(session?.billingMode);
  const savedSnapshot = useMemo(() => getInitialValues(invoice), [invoice]);

  const canteenSubtotal = (invoice.items ?? [])
    .filter(
      (item) => item.itemType !== "session_time" && item.itemType !== "fee",
    )
    .reduce((sum, item) => sum + Number(item.lineTotal ?? 0), 0);

  const [isEditing, setIsEditing] = useState(!hasSavedBilling);
  const [billingMode, setBillingMode] = useState<"hourly" | "per_game" | "manual">(
    savedSnapshot.billingMode,
  );
  const [hourlyRate, setHourlyRate] = useState(savedSnapshot.hourlyRate);
  const [billableHours, setBillableHours] = useState(savedSnapshot.billableHours);
  const [perGameRate, setPerGameRate] = useState(savedSnapshot.perGameRate);
  const [gameCount, setGameCount] = useState(savedSnapshot.gameCount);
  const [manualAmount, setManualAmount] = useState(savedSnapshot.manualAmount);
  const [manualAdjustment, setManualAdjustment] = useState(
    savedSnapshot.manualAdjustment,
  );
  const [discountAmount, setDiscountAmount] = useState(
    savedSnapshot.discountAmount,
  );
  const [discountReasonCode, setDiscountReasonCode] = useState(
    savedSnapshot.discountReasonCode,
  );
  const [additionalCharges, setAdditionalCharges] = useState<AdditionalChargeRow[]>(
    savedSnapshot.additionalCharges,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const syncFromSnapshot = (snap: ReturnType<typeof getInitialValues>) => {
    setBillingMode(snap.billingMode);
    setHourlyRate(snap.hourlyRate);
    setBillableHours(snap.billableHours);
    setPerGameRate(snap.perGameRate);
    setGameCount(snap.gameCount);
    setManualAmount(snap.manualAmount);
    setManualAdjustment(snap.manualAdjustment);
    setDiscountAmount(snap.discountAmount);
    setDiscountReasonCode(snap.discountReasonCode);
    setAdditionalCharges(snap.additionalCharges);
  };

  const isDirty = useMemo(() => {
    if (!hasSavedBilling) return true;
    const normalizeCharges = (rows: AdditionalChargeRow[]) =>
      rows
        .map((r) => `${r.label.trim()}:${Number(r.amount || 0).toFixed(2)}`)
        .join("|");
    return (
      billingMode !== savedSnapshot.billingMode ||
      Number(hourlyRate || 0) !== Number(savedSnapshot.hourlyRate || 0) ||
      Number(billableHours || 0) !== Number(savedSnapshot.billableHours || 0) ||
      Number(perGameRate || 0) !== Number(savedSnapshot.perGameRate || 0) ||
      Number(gameCount || 1) !== Number(savedSnapshot.gameCount || 1) ||
      Number(manualAmount || 0) !== Number(savedSnapshot.manualAmount || 0) ||
      Number(manualAdjustment || 0) !== Number(savedSnapshot.manualAdjustment || 0) ||
      Number(discountAmount || 0) !== Number(savedSnapshot.discountAmount || 0) ||
      discountReasonCode.trim() !== savedSnapshot.discountReasonCode.trim() ||
      normalizeCharges(additionalCharges) !==
        normalizeCharges(savedSnapshot.additionalCharges)
    );
  }, [
    additionalCharges,
    billableHours,
    billingMode,
    discountAmount,
    discountReasonCode,
    gameCount,
    hasSavedBilling,
    hourlyRate,
    manualAdjustment,
    manualAmount,
    perGameRate,
    savedSnapshot,
  ]);

  const preview = useMemo(() => {
    let baseTable = 0;
    if (billingMode === "hourly") {
      baseTable =
        Math.max(0, Number(hourlyRate || 0)) *
        Math.max(0, Number(billableHours || 0));
    } else if (billingMode === "per_game") {
      baseTable =
        Math.max(0, Number(perGameRate || 0)) *
        Math.max(1, Math.round(Number(gameCount || 1)));
    } else {
      baseTable = Math.max(0, Number(manualAmount || 0));
    }

    const adj = Number(manualAdjustment || 0);
    const tableTotal = Math.max(
      0,
      Number((baseTable + (Number.isFinite(adj) ? adj : 0)).toFixed(2)),
    );
    const extraTotal = additionalCharges.reduce((sum, row) => {
      const val = Number(row.amount || 0);
      return sum + (row.label.trim() && Number.isFinite(val) && val > 0 ? val : 0);
    }, 0);

    const subtotal = Number((tableTotal + canteenSubtotal + extraTotal).toFixed(2));
    const discount = Math.min(subtotal, Math.max(0, Number(discountAmount || 0)));
    const netSubtotal = Math.max(0, Number((subtotal - discount).toFixed(2)));
    const taxRate = Number(invoice.branch?.standardTaxPercent ?? 16) / 100;
    const serviceRate = Number(invoice.branch?.serviceChargePercent ?? 0) / 100;
    const tax = Number((netSubtotal * taxRate).toFixed(2));
    const service = Number((netSubtotal * serviceRate).toFixed(2));
    const total = Number((netSubtotal + tax + service).toFixed(2));

    return { tableTotal, extraTotal, subtotal, discount, tax, service, total };
  }, [
    additionalCharges,
    billableHours,
    billingMode,
    canteenSubtotal,
    discountAmount,
    gameCount,
    hourlyRate,
    invoice.branch?.serviceChargePercent,
    invoice.branch?.standardTaxPercent,
    manualAdjustment,
    manualAmount,
    perGameRate,
  ]);

  const formatAmount = (val: number) =>
    formatCurrency(Number.isFinite(val) ? val : 0, currency);

  const addChargeRow = () => {
    setAdditionalCharges((current) => [
      ...current,
      { id: crypto.randomUUID(), label: "", amount: "" },
    ]);
  };

  const removeChargeRow = (id: string) => {
    setAdditionalCharges((current) => current.filter((row) => row.id !== id));
  };

  const updateChargeRow = (
    id: string,
    field: "label" | "amount",
    value: string,
  ) => {
    setAdditionalCharges((current) =>
      current.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
    );
  };

  const handleSave = async () => {
    if (!isOnline) {
      setError("Updating Quick Start billing requires an active connection.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        billingMode,
        hourlyRate: billingMode === "hourly" ? Number(hourlyRate || 0) : undefined,
        billableHours:
          billingMode === "hourly" ? Number(billableHours || 0) : undefined,
        perGameRate:
          billingMode === "per_game" ? Number(perGameRate || 0) : undefined,
        gameCount:
          billingMode === "per_game"
            ? Math.max(1, Math.round(Number(gameCount || 1)))
            : undefined,
        manualAmount:
          billingMode === "manual" ? Number(manualAmount || 0) : undefined,
        manualAdjustment: Number(manualAdjustment || 0),
        discountAmount: Number(discountAmount || 0),
        discountReasonCode: discountReasonCode.trim() || null,
        additionalCharges: additionalCharges
          .map((row) => ({
            label: row.label.trim(),
            amount: Number(row.amount || 0),
          }))
          .filter((row) => row.label.length > 0 && row.amount > 0),
      };

      const updated = (await updateQuickStartBilling(
        invoice.id,
        payload,
      )) as unknown as Invoice;
      onUpdated(updated);
      syncFromSnapshot(getInitialValues(updated));
      setIsEditing(false);
      toast.success("Quick Start billing saved.");
    } catch (err: any) {
      setError(err?.message || "Failed to update Quick Start billing.");
    } finally {
      setSaving(false);
    }
  };

  const modeLabel =
    savedSnapshot.billingMode === "per_game"
      ? `Per Game (${savedSnapshot.gameCount} ${Number(savedSnapshot.gameCount) === 1 ? "game" : "games"} @ ${formatAmount(Number(savedSnapshot.perGameRate))})`
      : savedSnapshot.billingMode === "manual"
        ? `Manual (${formatAmount(Number(savedSnapshot.manualAmount))})`
        : `Hourly (${savedSnapshot.billableHours}h @ ${formatAmount(Number(savedSnapshot.hourlyRate))}/hr)`;

  return (
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700">
            <Zap className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-semibold text-slate-950">
                Quick Start Flexible Billing
              </h2>
              <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-700">
                Quick Start
              </span>
              {hasSavedBilling && !isEditing && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  <CheckCircle2 className="h-3 w-3" />
                  Saved
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              {session?.table?.tableNumber
                ? `Table ${session.table.tableNumber}`
                : "Linked Table"}{" "}
              · {invoice.branch?.name ?? "Active branch"} —{" "}
              {isEditing
                ? "configure final charges before payment settlement."
                : "billing configured and ready for payment settlement."}
            </p>
          </div>
        </div>

        {!isEditing && (
          <button
            type="button"
            onClick={() => {
              syncFromSnapshot(savedSnapshot);
              setError(null);
              setIsEditing(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-transparent px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-slate-400 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" />
            Edit Billing
          </button>
        )}
      </div>

      {!isEditing ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600">
          <span>
            Mode: <strong className="text-slate-900">{modeLabel}</strong>
          </span>
          {Number(savedSnapshot.manualAdjustment || 0) !== 0 && (
            <span>
              Adjustment:{" "}
              <strong className="text-slate-900">
                {Number(savedSnapshot.manualAdjustment) > 0 ? "+" : ""}
                {formatAmount(Number(savedSnapshot.manualAdjustment))}
              </strong>
            </span>
          )}
          {Number(savedSnapshot.discountAmount || 0) > 0 && (
            <span>
              Discount:{" "}
              <strong className="text-slate-900">
                {formatAmount(Number(savedSnapshot.discountAmount))}
              </strong>
            </span>
          )}
          {savedSnapshot.additionalCharges.length > 0 && (
            <span>
              Extra Charges:{" "}
              <strong className="text-slate-900">
                {savedSnapshot.additionalCharges.length}
              </strong>
            </span>
          )}
          <span>
            Total:{" "}
            <strong className="text-slate-950">
              {formatAmount(Number(invoice.total ?? 0))}
            </strong>
          </span>
        </div>
      ) : (
        <>
          {/* Billing Mode Selector */}
          <div className="mt-4">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
              Billing Mode
            </label>
            <div className="mt-2 grid grid-cols-3 gap-2 sm:max-w-md">
              {(
                [
                  { value: "hourly", label: "Hourly" },
                  { value: "per_game", label: "Per Game" },
                  { value: "manual", label: "Manual" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setBillingMode(option.value)}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    billingMode === option.value
                      ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* Mode-specific inputs */}
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {billingMode === "hourly" && (
              <>
                <label className="block text-xs font-medium text-slate-700">
                  Hourly Rate ({currency})
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  Billable Hours
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={billableHours}
                    onChange={(e) => setBillableHours(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
              </>
            )}

            {billingMode === "per_game" && (
              <>
                <label className="block text-xs font-medium text-slate-700">
                  Per-Game Rate ({currency})
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={perGameRate}
                    onChange={(e) => setPerGameRate(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Games / Sets
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={gameCount}
                      onChange={(e) => setGameCount(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    {[1, 3, 5].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setGameCount(String(preset))}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${
                          Number(gameCount) === preset
                            ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        {preset} {preset === 1 ? "game" : "games"}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {billingMode === "manual" && (
              <label className="block text-xs font-medium text-slate-700">
                Table Amount ({currency})
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={manualAmount}
                  onChange={(e) => setManualAmount(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </label>
            )}

            <label className="block text-xs font-medium text-slate-700">
              Manual Adjustment ({currency}, +/-)
              <input
                type="number"
                step="0.01"
                value={manualAdjustment}
                onChange={(e) => setManualAdjustment(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </label>
          </div>

          {/* Discount */}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-slate-700">
              Discount Amount ({currency})
              <input
                type="number"
                min="0"
                step="0.01"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Discount Reason (optional)
              <input
                type="text"
                value={discountReasonCode}
                onChange={(e) => setDiscountReasonCode(e.target.value)}
                placeholder="e.g. Regular player, promo"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </label>
          </div>

          {/* Additional Charges */}
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Additional Charges
              </span>
              <button
                type="button"
                onClick={addChargeRow}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-transparent px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:border-slate-400 hover:text-indigo-800 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Charge
              </button>
            </div>

            {additionalCharges.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">
                No additional charges added.
              </p>
            ) : (
              <div className="mt-2.5 space-y-2">
                {additionalCharges.map((row) => (
                  <div key={row.id} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={row.label}
                      onChange={(e) => updateChargeRow(row.id, "label", e.target.value)}
                      placeholder="Charge description (e.g. Cue rental, Lighting)"
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={row.amount}
                      onChange={(e) => updateChargeRow(row.id, "amount", e.target.value)}
                      placeholder="Amount"
                      className="w-32 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => removeChargeRow(row.id)}
                      aria-label="Remove charge"
                      className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Live Calculated Preview */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-slate-600">
              <span>
                Table:{" "}
                <strong className="text-slate-900">
                  {formatAmount(preview.tableTotal)}
                </strong>
              </span>
              {canteenSubtotal > 0 && (
                <span>
                  Canteen:{" "}
                  <strong className="text-slate-900">
                    {formatAmount(canteenSubtotal)}
                  </strong>
                </span>
              )}
              {preview.extraTotal > 0 && (
                <span>
                  Extra:{" "}
                  <strong className="text-slate-900">
                    {formatAmount(preview.extraTotal)}
                  </strong>
                </span>
              )}
              <span>
                Subtotal:{" "}
                <strong className="text-slate-900">
                  {formatAmount(preview.subtotal)}
                </strong>
              </span>
              <span>
                Est. Total:{" "}
                <strong className="text-indigo-700">
                  {formatAmount(preview.total)}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-2">
              {hasSavedBilling && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    syncFromSnapshot(savedSnapshot);
                    setError(null);
                    setIsEditing(false);
                  }}
                  className="rounded-xl border border-slate-300 bg-transparent px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-slate-400 hover:text-slate-900 disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                disabled={saving || !isOnline || !isDirty}
                onClick={() => void handleSave()}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {saving
                  ? "Saving…"
                  : hasSavedBilling
                    ? "Save Changes"
                    : "Save Billing Details"}
              </button>
            </div>
          </div>
        </>
      )}

      {error && (
        <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
          {error}
        </p>
      )}
    </section>
  );
}
