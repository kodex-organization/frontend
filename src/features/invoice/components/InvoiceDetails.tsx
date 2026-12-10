"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { navigateTo } from "@/lib/connectivity/offline-navigation";
import { toast } from "react-toastify";

import { useAuth } from "@/lib/auth/auth-context";
import { useOnlineStatus } from "@/lib/connectivity/online-status";
import { apiFetch } from "@/lib/api/client";
import { isNetworkFailure } from "@/lib/sync/offline-reference-cache";
import { isAppOffline } from "@/lib/connectivity/online-status";
import { applyDiscount } from "../api/invoiceApi";
import { useInvoice } from "../hooks/useInvoice";
import type { Invoice } from "../types/invoice";
import { formatCurrency } from "../utils/formatCurrency";
import InvoiceItems from "./InvoiceItems";
import InvoicePayments from "./InvoicePayments";
import RecordPaymentModal from "./RecordPaymentModal";
import StatusBadge from "./StatusBadge";
import VoidInvoiceModal from "./VoidInvoiceModal";
import QuickStartBillingPanel from "./QuickStartBillingPanel";
import ReportIssueModal from "./ReportIssueModal";
import SplitPaymentPanel from "@/features/payments/components/SplitPaymentPanel";
import { customerFormUrl } from "@/features/customers/customer-redirect";

function parseErrorMessage(err: any): string {
  if (typeof err === "string") return err;
  const message =
    err?.response?.data?.error?.message ??
    err?.response?.data?.message ??
    err?.error?.message ??
    err?.data?.error?.message ??
    err?.message ??
    (typeof err?.error === "string" ? err.error : undefined);
  return typeof message === "string" && message.trim()
    ? message
    : "An error occurred";
}

export default function InvoiceDetails({
  invoiceId,
  backHref = "/billing",
}: {
  invoiceId: string;
  backHref?: string;
}) {
  const { user } = useAuth() as any;
  const isOnline = useOnlineStatus();
  const router = useRouter();
  const pathname = usePathname() || `/billing/${invoiceId}`;
  const [showVoidModal, setShowVoidModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showDiscountModal, setShowDiscountModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [linkedCustomerId, setLinkedCustomerId] = useState<string | null>(null);

  const { invoice, loading, error, refresh, setInvoice } = useInvoice(invoiceId);

  useEffect(() => {
    const customerId = new URLSearchParams(window.location.search).get("customerId");
    if (customerId) setLinkedCustomerId(customerId);
  }, []);

  if (loading) {
    return <div className="h-64 animate-pulse rounded-2xl bg-slate-200" />;
  }

  if (error || !invoice) {
    return (
      <section className="rounded-2xl border border-red-200 bg-red-50 p-6">
        <h1 className="font-semibold text-red-900">Invoice details are unavailable</h1>
        <p className="mt-2 text-sm text-red-700">{error ?? "Invoice not found."}</p>
        <button
          type="button"
          onClick={() => void refresh()}
          className="mt-4 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
        >
          Retry
        </button>
      </section>
    );
  }

  // --- ROLE CHECKS ---
  const userRoles: string[] = (user?.roles || []).map((r: string) => String(r).toUpperCase());
  const isReadOnly =
    userRoles.includes("ACCOUNTANT") &&
    !userRoles.some((r) => ["OWNER", "MANAGER", "CASHIER"].includes(r));

  // --- DYNAMIC TAX & TOTAL CALCULATIONS ---
  const subtotal = Number(invoice.subtotal ?? 0);
  const discountAmount = Number(invoice.discountAmount ?? 0);
  const netSubtotal = Math.max(0, subtotal - discountAmount);
  const serviceCharge = Number(invoice.serviceCharge ?? 0);

  // Branch tax rates (card payments default to no tax unless configured otherwise)
  const standardTaxRatePercent = Number(invoice.branch?.standardTaxPercent ?? 16);
  const concessionTaxRatePercent = Number(invoice.branch?.concessionTaxPercent ?? 0);
  const standardTaxRate = standardTaxRatePercent / 100;
  const concessionTaxRate = concessionTaxRatePercent / 100;

  // Projected Tax Calculations
  const standardTax = Number((netSubtotal * standardTaxRate).toFixed(2));
  const cardTax = Number((netSubtotal * concessionTaxRate).toFixed(2));

  const standardTotal = Number((netSubtotal + standardTax + serviceCharge).toFixed(2));
  const cardTotal = Number((netSubtotal + cardTax + serviceCharge).toFixed(2));

  const paymentsList = invoice.payments ?? [];
  const isFullyPaidByCard =
    paymentsList.length > 0 &&
    paymentsList.every((p) => String(p.tenderType).toLowerCase() === "card");

  const currentStatus = String(invoice.status ?? "").toLowerCase();
  const isVoid = currentStatus === "void" || currentStatus === "voided";
  const isFinalized = isVoid || currentStatus === "paid";

  // Display saved DB total if finalized (paid or void), or dynamic projected total if open
  const displayTax = isFinalized
    ? Number(invoice.taxAmount ?? 0)
    : isFullyPaidByCard
    ? cardTax
    : standardTax;

  const displayTotal = isFinalized
    ? Number(invoice.total ?? 0)
    : isFullyPaidByCard
    ? cardTotal
    : standardTotal;

  const paidAmount = paymentsList.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
  const remainingAmount = isVoid ? 0 : Math.max(0, displayTotal - paidAmount);

  let taxLabel = `Tax (${standardTaxRatePercent}% Standard)`;
  if (isFinalized) {
    if (displayTax > 0) {
      taxLabel = isFullyPaidByCard
        ? `Tax (${concessionTaxRatePercent}% Card)`
        : `Tax (${standardTaxRatePercent}% Standard)`;
    } else {
      taxLabel = "Tax";
    }
  } else {
    taxLabel = isFullyPaidByCard
      ? `Tax (${concessionTaxRatePercent}% Card)`
      : `Tax (${standardTaxRatePercent}% Standard)`;
  }

  const currency = invoice.branch?.currency ?? "PKR";
  const formatAmount = (val: number) => formatCurrency(isNaN(val) ? 0 : val, currency);

  const canVoid =
    !isVoid &&
    userRoles.some((role) => ["OWNER", "MANAGER"].includes(role));

  // Only managers (not owners) report transaction issues to the owner
  const canReportIssue =
    userRoles.includes("MANAGER") && !userRoles.includes("OWNER");

  const canPay =
    userRoles.some((role) => ["OWNER", "MANAGER", "CASHIER"].includes(role)) &&
    remainingAmount > 0 &&
    ["open", "draft", "partially_paid"].includes(currentStatus);

  const canApplyDiscount =
    !isFinalized &&
    userRoles.some((role) => ["OWNER", "MANAGER", "CASHIER"].includes(role));

  return (
    <main className="mx-auto w-full max-w-6xl pb-12">
      <Link
        href={backHref}
        className="text-sm font-semibold text-slate-600 hover:text-emerald-700"
      >
        ← Back to billing
      </Link>

      <header className="mt-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">
            Billing
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
            {invoice.invoiceNumber ?? "Invoice details"}
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Created{" "}
            {new Intl.DateTimeFormat(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date(invoice.createdAt))}{" "}
            · {invoice.branch?.name ?? "Current branch"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isReadOnly && (
            <span className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">
              Read Only · Audit Mode
            </span>
          )}

          {invoice.receiptId && (
            <Link
              href={`/receipts/${invoice.receiptId}`}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              View receipt
            </Link>
          )}

          {canApplyDiscount && (
            <button
              type="button"
              onClick={() => setShowDiscountModal(true)}
              disabled={false}
              title={!isOnline ? "Discount will be saved offline and synced when the connection returns" : undefined}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Discount
            </button>
          )}

          {canPay && (
            <button
              type="button"
              onClick={() => setShowPaymentModal(true)}
              className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Record payment
            </button>
          )}

          {canReportIssue && (
            <button
              type="button"
              onClick={() => setShowReportModal(true)}
              className="rounded-xl border border-amber-300 px-4 py-2.5 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Report issue
            </button>
          )}

          {canVoid && (
            <button
              type="button"
              onClick={() => setShowVoidModal(true)}
              title={!isOnline ? "Void will be saved offline and synced when the connection returns" : undefined}
              className="rounded-xl border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50"
            >
              Void invoice
            </button>
          )}
        </div>
      </header>

      <section className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Summary label="Total" value={formatAmount(displayTotal)} />
        <Summary label="Paid" value={formatAmount(paidAmount)} />
        <Summary label="Remaining" value={formatAmount(remainingAmount)} />
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-medium text-slate-500">Status</p>
          <div className="mt-4">
            <StatusBadge status={invoice.status} />
          </div>
        </article>
      </section>

      {/* --- VOID REASON (shown for voided invoices) --- */}
      {isVoid && (
        <section className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-red-800">
            Void reason
          </h2>
          <p className="mt-2 break-words text-sm font-medium text-red-900">
            {invoice.voidReason?.trim() || "No reason was recorded for this void."}
          </p>
          {invoice.voidedAt && (
            <p className="mt-1 text-xs text-red-700">
              Voided{" "}
              {new Intl.DateTimeFormat(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(invoice.voidedAt))}
            </p>
          )}
        </section>
      )}

      {/* --- DUAL TAX COMPARISON CARD FOR OPEN INVOICES --- */}
      {!isFinalized && (
        <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-blue-900">
            💡 Settlement Tax Comparison (PRA Rules)
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-blue-200 bg-white p-3.5 shadow-sm">
              <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                100% Card Payment ({concessionTaxRatePercent}% Tax)
              </span>
              <p className="mt-2 text-xl font-bold text-slate-900">
                {formatAmount(cardTotal)}
              </p>
              <p className="text-xs text-slate-500">
                Tax: {formatAmount(cardTax)} · Save{" "}
                {formatAmount(standardTax - cardTax)}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                Cash / Udhaar / Wallet ({standardTaxRatePercent}% Tax)
              </span>
              <p className="mt-2 text-xl font-bold text-slate-900">
                {formatAmount(standardTotal)}
              </p>
              <p className="text-xs text-slate-500">
                Tax: {formatAmount(standardTax)}
              </p>
            </div>
          </div>
        </section>
      )}

      <section className="mt-5 grid gap-4 lg:grid-cols-2">
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-950">Session context</h2>
            {invoice.session?.isQuickStart && (
              <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-700">
                Quick Start
              </span>
            )}
          </div>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <Detail
              label="Table"
              value={
                invoice.session?.table?.tableNumber
                  ? `Table ${invoice.session.table.tableNumber}`
                  : "Not linked"
              }
            />
            <Detail
              label="Session"
              value={invoice.sessionId ? invoice.sessionId : "Not linked"}
            />
          </dl>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-semibold text-slate-950">Customer context</h2>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <Detail
              label="Customer"
              value={
                <span className="flex items-center gap-2">
                  <span>{invoice.customer?.fullName ?? "Walk-in customer"}</span>
                  {invoice.customer?.isBlocked && (
                    <span className="inline-flex items-center rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700">
                      Blocked
                    </span>
                  )}
                </span>
              }
            />
            <Detail
              label="Phone"
              value={invoice.customer?.phone ?? "Not recorded"}
            />
          </dl>
        </article>
      </section>

      {invoice.session?.isQuickStart &&
        !isFinalized &&
        paymentsList.length === 0 &&
        userRoles.some((role) =>
          ["OWNER", "MANAGER", "CASHIER", "ACCOUNTANT"].includes(role),
        ) && (
          <QuickStartBillingPanel
            invoice={invoice}
            currency={currency}
            isOnline={isOnline}
            onUpdated={(updated) => {
              setInvoice(updated);
            }}
          />
        )}

      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-950">Amount breakdown</h2>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-5">
          <Detail label="Subtotal" value={formatAmount(subtotal)} />
          <Detail label="Discount" value={formatAmount(discountAmount)} />
          <Detail
            label={taxLabel}
            value={formatAmount(displayTax)}
          />
          <Detail label="Service charge" value={formatAmount(serviceCharge)} />
          <Detail label="Total" value={formatAmount(displayTotal)} />
        </dl>
      </section>

      <div className="mt-5 space-y-5">
        <InvoiceItems items={invoice.items} currency={currency} />

        {/* SplitPaymentPanel guarded so only staff with payment rights can interact */}
        {remainingAmount > 0 && !isFinalized ? (
          canPay ? (
            <SplitPaymentPanel
              invoiceId={invoice.id}
              standardTotal={standardTotal}
              cardTotal={cardTotal}
              concessionTaxPercent={concessionTaxRatePercent}
              currency={currency}
              onSuccess={(updatedInvoice) => {
                if (updatedInvoice) {
                  setInvoice(updatedInvoice);
                } else {
                  void refresh();
                }
              }}
              isCustomerBlocked={Boolean(invoice.customer?.isBlocked)}
              hasCustomer={Boolean(invoice.customer?.id)}
              linkedCustomerId={linkedCustomerId}
              returnTo={pathname}
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
              Outstanding balance of {formatAmount(remainingAmount)}. Payment processing is restricted for your role.
            </div>
          )
        ) : (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
            {isVoid
              ? "This invoice has been voided and is closed."
              : "No additional tender allocation is needed because this invoice is fully covered."}
          </div>
        )}

        <InvoicePayments payments={invoice.payments} currency={currency} />
      </div>

      {showPaymentModal && (
        <RecordPaymentModal
          invoiceId={invoice.id}
          remainingAmount={remainingAmount}
          standardTotal={standardTotal}
          cardTotal={cardTotal}
          concessionTaxPercent={concessionTaxRatePercent}
          currency={currency}
          isCustomerBlocked={Boolean(invoice.customer?.isBlocked)}
          hasCustomer={Boolean(invoice.customer?.id)}
          linkedCustomerId={linkedCustomerId}
          onRequireCustomer={() => navigateTo(router, customerFormUrl(pathname))}
          onClose={() => setShowPaymentModal(false)}
          onSuccess={(result) => {
            if (result?.invoice) {
              setInvoice(result.invoice);
            }
            setShowPaymentModal(false);
            void refresh();
            toast.success("Payment recorded successfully.");
          }}
        />
      )}

      {showDiscountModal && (
        <ApplyDiscountModal
          invoiceId={invoice.id}
          currency={currency}
          onClose={() => setShowDiscountModal(false)}
          onSuccess={(updatedInvoice) => {
            setInvoice(updatedInvoice);
            setShowDiscountModal(false);
            toast.success("Invoice discount applied successfully.");
          }}
        />
      )}

      {showReportModal && (
        <ReportIssueModal
          invoiceId={invoice.id}
          invoiceNumber={invoice.invoiceNumber}
          onClose={() => setShowReportModal(false)}
          onSuccess={() => {
            setShowReportModal(false);
            toast.success(
              isOnline
                ? "Issue reported to the owner."
                : "Saved offline. It will be sent to the owner when the connection returns.",
            );
          }}
        />
      )}

      {showVoidModal && (
        <VoidInvoiceModal
          invoice={invoice}
          onClose={() => setShowVoidModal(false)}
          onSuccess={(updated, meta) => {
            setInvoice(updated);
            setShowVoidModal(false);
            toast.success(
              meta?.offline
                ? "Invoice voided offline. It will sync when the connection returns."
                : "Invoice voided and audit record created.",
            );
          }}
        />
      )}
    </main>
  );
}

// --- DISCOUNT MODAL COMPONENT ---
function ApplyDiscountModal({
  invoiceId,
  currency,
  onClose,
  onSuccess,
}: {
  invoiceId: string;
  currency: string;
  onClose: () => void;
  onSuccess: (updatedInvoice: Invoice) => void;
}) {
  const { user } = useAuth() as any;
  const isOwnerOrManager =
    user?.isOwner ||
    user?.roles?.some((role: string) =>
      ["OWNER", "MANAGER"].includes(String(role).toUpperCase())
    );

  const [discountType, setDiscountType] = useState<"fixed" | "percentage">("fixed");
  const [amount, setAmount] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [ownerPassword, setOwnerPassword] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const numericAmount = Number(amount);
    const nextAmountError = !amount.trim()
      ? "Discount amount is required."
      : !Number.isFinite(numericAmount) || numericAmount < 0
      ? "Enter a discount amount of zero or greater."
      : null;
    const nextPasswordError =
      !isOwnerOrManager && !ownerPassword.trim()
        ? "Owner password is required."
        : null;

    setAmountError(nextAmountError);
    setPasswordError(nextPasswordError);

    if (nextAmountError || nextPasswordError) {
      return;
    }

    if (!reason.trim()) {
      setError("Reason code / explanation is required.");
      return;
    }

    try {
      setIsSubmitting(true);
      const discountResult = isAppOffline()
        ? await applyDiscount(invoiceId, {
            discountType,
            amount: numericAmount,
            reason,
            ownerPassword: ownerPassword.trim() || undefined,
          })
        : await apiFetch<Invoice | { data: Invoice }>(
            `/billing/invoices/${encodeURIComponent(invoiceId)}/discount`,
            {
              method: "POST",
              body: JSON.stringify({
                discountType,
                amount: numericAmount,
                reason,
                ownerPassword: ownerPassword.trim() || undefined,
              }),
            },
          );
      const updatedInvoice =
        "data" in discountResult
          ? discountResult.data as Invoice
          : discountResult as Invoice;
      onSuccess(updatedInvoice);
    } catch (err: any) {
      setError(
        isNetworkFailure(err)
          ? parseErrorMessage(err)
          : parseErrorMessage(err),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="max-h-[90vh] overflow-y-auto w-full max-w-md rounded-2xl bg-white p-4 sm:p-6 shadow-xl">
        <h2 className="text-xl font-bold text-slate-900">Apply Invoice Discount</h2>
        <p className="mt-1 text-xs text-slate-500">
          {isOwnerOrManager
            ? "Auto-authorized under your Owner/Manager account."
            : "Requires reason code and owner password approval."}
        </p>

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Discount Type
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDiscountType("fixed")}
                className={`rounded-xl border py-2 text-xs font-semibold ${
                  discountType === "fixed"
                    ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                Fixed {currency}
              </button>
              <button
                type="button"
                onClick={() => setDiscountType("percentage")}
                className={`rounded-xl border py-2 text-xs font-semibold ${
                  discountType === "percentage"
                    ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                Percentage %
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Discount Value ({discountType === "fixed" ? currency : "%"})
            </label>
            <input
              type="number"
              step="any"
              min="0"
              placeholder={discountType === "fixed" ? "100" : "10"}
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setAmountError(null);
              }}
              aria-invalid={!!amountError}
              aria-describedby={amountError ? "discount-amount-error" : undefined}
              className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm focus:outline-none ${
                amountError
                  ? "border-red-400 focus:border-red-500"
                  : "border-slate-300 focus:border-emerald-600"
              }`}
            />
            {amountError && (
              <p
                id="discount-amount-error"
                className="mt-1 text-xs font-medium text-red-600"
                role="alert"
              >
                {amountError}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Reason Code / Note *
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
              required
            >
              <option value="">Select a reason...</option>
              <option value="Customer Loyalty">Customer Loyalty</option>
              <option value="Promotional Offer">Promotional Offer</option>
              <option value="Service Quality Issue">Service Quality Issue</option>
              <option value="Manager Approval">Manager Discretionary Special</option>
            </select>
          </div>

          {!isOwnerOrManager && (
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Owner Authorization Password *  
              </label>
              <input
                type="password"
                autoComplete="current-password"
                placeholder="Enter Owner Password"
                value={ownerPassword}
                onChange={(e) => {
                  setOwnerPassword(e.target.value);
                  setPasswordError(null);
                }}
                aria-invalid={!!passwordError}
                aria-describedby={passwordError ? "owner-password-error" : undefined}
                className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm focus:outline-none ${
                  passwordError
                    ? "border-red-400 focus:border-red-500"
                    : "border-slate-300 focus:border-emerald-600"
                }`}
              />
              {passwordError && (
                <p
                  id="owner-password-error"
                  className="mt-1 text-xs font-medium text-red-600"
                  role="alert"
                >
                  {passwordError}
                </p>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {isSubmitting ? "Applying..." : "Apply Discount"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-3 text-2xl font-bold tracking-tight text-slate-950">
        {value}
      </p>
    </article>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </dt>
      <dd className="mt-1 break-words font-medium text-slate-800">{value}</dd>
    </div>
  );
}
