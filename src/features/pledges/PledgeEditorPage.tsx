import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Calculator,
  Calendar,
  Check,
  Eye,
  FileDown,
  Gavel,
  Gem,
  IdCard,
  IndianRupee,
  MapPin,
  Megaphone,
  MinusCircle,
  Percent,
  Phone,
  Plus,
  RotateCcw,
  Save,
  Scale,
  ShoppingBag,
  Trash2,
  User,
  Users,
} from "lucide-react";
import {
  maxRepaymentDueDate,
  monthlyPledgeInterestAmount,
  netPaidAmount,
} from "@shared/billing/pledgeMath";
import { payableAfterOneYear, replayPledge } from "@shared/billing/pledgeLedger";
import {
  isAboveLtv,
  itemValue,
  ratePerGram,
} from "@shared/billing/pledgeValuation";
import { localTodayIso } from "@shared/localDate";
import type {
  Customer,
  MetalRates,
  Pledge,
  PledgeAuctionInput,
  PledgeCollectionMode,
  PledgeItemInput,
  PledgePaymentMode,
  PledgePayoff,
  PledgePhoto,
} from "@shared/types";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DateInput } from "../../components/DateInput";
import { LoadingState } from "../../components/LoadingState";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/toastContext";
import { useAuth } from "../auth/authContext";
import { api } from "../../lib/api";
import { formatCurrency, formatDisplayDate, formatWeight } from "../../lib/format";
import {
  numericFieldToNumber,
  parseNumericField,
  type NumericField,
} from "../../lib/numericField";
import { CustomerSearch } from "../customers/CustomerSearch";
import { PledgePreviewModal } from "./PledgePreviewModal";
import { ReleaseItemModal } from "./ReleaseItemModal";
import { printPreviewPaths } from "../print/printPreviewPaths";
import { PrintPreviewModal } from "../print/PrintPreviewModal";
import { downloadPrintPdf } from "../print/downloadPrintPdf";
import { PLEDGE_COLLECTION_MODES } from "../dues/pledgePaymentModes";
import { RenewModal } from "../dues/RenewModal";
import { AuctionModal } from "../dues/AuctionModal";
import { MoneyAccountField } from "../dayBook/MoneyAccountField";
import { useAccountChoice } from "../dayBook/moneyAccountChoice";
import { PledgePhotosStrip } from "./PledgePhotosStrip";
import { roundMoney } from "@shared/billing/pricing";

type EditorItem = PledgeItemInput & { key: string };

const DEFAULT_PLEDGE_TYPE = "GOLD JEWELLERY";
const DEFAULT_INTEREST_PCT = 2;
const GOLD_PURITIES = ["24K", "22K", "18K", "14K"] as const;
const SILVER_PURITIES = ["999", "925", "900"] as const;

function todayIso(): string {
  return localTodayIso();
}

function roundWeight(value: number): number {
  return Math.round(Math.max(0, value) * 1000) / 1000;
}

function weightInputValue(weight: number | NumericField): number | "" {
  return weight === 0 ? "" : weight;
}

function newItem(): EditorItem {
  return {
    key: crypto.randomUUID(),
    description: "",
    identification: "",
    metal: "Gold",
    purity: "22K",
    grossWeight: 0,
    stoneWeight: 0,
    netWeight: 0,
    pieces: 1,
  };
}

function defaultPurityForMetal(metal: string): string {
  return metal === "Silver" ? "999" : "22K";
}

export function PledgeEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = !id;
  const [searchParams] = useSearchParams();
  const presetCustomerId = Number(searchParams.get("customer") ?? 0);
  const { showToast } = useToast();
  const { isAdmin } = useAuth();

  const [pledge, setPledge] = useState<Pledge | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState(0);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [pledgeDate, setPledgeDate] = useState(todayIso());
  const [pledgeType, setPledgeType] = useState(DEFAULT_PLEDGE_TYPE);
  const [guardianName, setGuardianName] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [aadhaar, setAadhaar] = useState("");
  const [pan, setPan] = useState("");
  const [requireKyc, setRequireKyc] = useState(false);
  const [photos, setPhotos] = useState<PledgePhoto[]>([]);
  const [assessedValue, setAssessedValue] = useState<NumericField>(0);
  const [assessedOverridden, setAssessedOverridden] = useState(false);
  const [metalRates, setMetalRates] = useState<MetalRates | null>(null);
  const [ltvPct, setLtvPct] = useState(75);
  const [allowAboveLtv, setAllowAboveLtv] = useState(false);
  const [loanAmount, setLoanAmount] = useState<NumericField>(0);
  const [charges, setCharges] = useState<NumericField>(0);
  const [interestPct, setInterestPct] =
    useState<NumericField>(DEFAULT_INTEREST_PCT);
  const [items, setItems] = useState<EditorItem[]>([newItem()]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [renewLoanOpen, setRenewLoanOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [auctionOpen, setAuctionOpen] = useState(false);
  const [auctionMode, setAuctionMode] = useState<"notice" | "auction">("notice");
  const [sanctionOpen, setSanctionOpen] = useState(false);
  const [afterSanction, setAfterSanction] = useState<"preview" | "pdf" | null>(
    null,
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewTargetId, setPreviewTargetId] = useState(0);
  const [renewedReceiptNo, setRenewedReceiptNo] = useState("");
  const [savingPdf, setSavingPdf] = useState(false);
  const [redeemDate, setRedeemDate] = useState(todayIso());
  const [amountCollected, setAmountCollected] = useState<NumericField>(0);
  const [redeemDiscount, setRedeemDiscount] = useState<NumericField>(0);
  // Mirrors the discount input so the payoff fetch can price the close without
  // re-running whenever the discount changes.
  const redeemDiscountRef = useRef<NumericField>(0);
  const [redeemMode, setRedeemMode] = useState<PledgePaymentMode>("cash");
  const redeemAccount = useAccountChoice(redeemMode);
  // How the loan money is handed over when the loan is sanctioned.
  const [payoutMode, setPayoutMode] = useState<PledgeCollectionMode>("cash");
  const payoutAccount = useAccountChoice(payoutMode);
  const [payoff, setPayoff] = useState<PledgePayoff | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [auctioning, setAuctioning] = useState(false);
  const [previewReceiptNo, setPreviewReceiptNo] = useState("");
  const [releaseItemId, setReleaseItemId] = useState<number | null>(null);
  const [releaseSlip, setReleaseSlip] = useState<{
    pledgeId: number;
    itemId: number;
  } | null>(null);
  const [loadedPledgeId, setLoadedPledgeId] = useState<string | null>(null);
  const pledgeLoading = !isNew && Boolean(id) && loadedPledgeId !== String(id);

  const isDraft = !pledge || pledge.status === "draft";
  const isActiveLoan = pledge?.status === "active";
  const canEdit = isDraft;
  const busy = saving || redeeming || auctioning || savingPdf || deleting;
  const jewelleryItems = useMemo(
    () => (items.length > 0 ? items : [newItem()]),
    [items],
  );
  const selectedCustomer = customers.find((c) => c.id === customerId);
  const totalGrossWeight = jewelleryItems.reduce(
    (sum, item) => sum + Number(item.grossWeight || 0),
    0,
  );
  const totalStoneWeight = jewelleryItems.reduce(
    (sum, item) => sum + Number(item.stoneWeight || 0),
    0,
  );
  const totalNetWeight = jewelleryItems.reduce(
    (sum, item) => sum + Number(item.netWeight || 0),
    0,
  );
  const repaymentDueDate = useMemo(
    () => maxRepaymentDueDate(pledgeDate || todayIso()),
    [pledgeDate],
  );
  const displayInterestPct = numericFieldToNumber(interestPct);
  const displayBillNo = pledge?.receiptNo || previewReceiptNo || "…";
  const heldItemCount = (pledge?.items ?? []).filter((row) => !row.releasedAt).length;
  const releaseTarget =
    pledge?.items.find((row) => row.id === releaseItemId) ?? null;

  useEffect(() => {
    if (!isNew || pledge?.receiptNo) return;
    let active = true;
    void (async () => {
      try {
        const next = await api.getNextPledgeReceiptNo();
        if (active) setPreviewReceiptNo(next.receiptNo);
      } catch {
        if (active) setPreviewReceiptNo("");
      }
    })();
    return () => {
      active = false;
    };
  }, [isNew, pledge?.receiptNo]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [list, shop] = await Promise.all([
          api.listCustomers(),
          api.getShopSettings(),
        ]);
        if (!active) return;
        setCustomers(list);
        if (isNew) {
          setInterestPct(shop.adaguInterestPct);
          // Opened from a customer's page ("New Adagu"): start with that borrower.
          const preset = list.find((c) => c.id === presetCustomerId);
          if (preset) applyCustomerBorrower(preset);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load customers",
          );
        }
      }
    })();
    return () => {
      active = false;
    };
    // Runs once per editor; the preset only seeds a new receipt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew]);

  useEffect(() => {
    if (isNew || !id) return;
    let active = true;
    void (async () => {
      try {
        const data = await api.getPledge(Number(id));
        if (!active) return;
        setPledge(data);
        setCustomerId(data.customerId);
        setCustomerName(data.customerName ?? "");
        setCustomerPhone(data.customerPhone ?? "");
        setPledgeDate(data.pledgeDate);
        setPledgeType(data.pledgeType || DEFAULT_PLEDGE_TYPE);
        setGuardianName(data.guardianName ?? "");
        setCustomerAddress(data.customerAddress ?? "");
        setPhotos(data.photos ?? []);
        setAssessedValue(data.assessedValue);
        // A draft keeps tracking its items; a sanctioned loan keeps its stored value.
        setAssessedOverridden(data.status !== "draft");
        setLoanAmount(data.loanAmount);
        setCharges(data.charges ?? 0);
        setInterestPct(data.interestPct);
        setAmountCollected(data.amountCollected || data.loanAmount);
        setItems(
          data.items.length > 0
            ? data.items.map((item) => ({
                key: String(item.id),
                description: item.description,
                identification: item.identification ?? "",
                metal: item.metal || "Gold",
                purity: item.purity,
                grossWeight: item.grossWeight,
                stoneWeight: item.stoneWeight ?? 0,
                netWeight: item.netWeight,
                pieces: item.pieces,
              }))
            : [newItem()],
        );
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load pledge",
          );
        }
      } finally {
        if (active) setLoadedPledgeId(String(id));
      }
    })();
    return () => {
      active = false;
    };
  }, [isNew, id]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [rates, shop] = await Promise.all([
          api.getLatestMetalRates(),
          api.getShopSettings(),
        ]);
        if (!active) return;
        setMetalRates(rates);
        setLtvPct(shop.pledgeLtvPct);
        setRequireKyc(shop.adaguRequireKyc);
      } catch {
        // Rates are optional; the loan can still be saved manually.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const netPaid = useMemo(
    () =>
      netPaidAmount(
        numericFieldToNumber(loanAmount),
        numericFieldToNumber(charges),
      ),
    [loanAmount, charges],
  );

  // KYC lives on the customer; keep the borrower card in step with the
  // selection. Synced during render when the selected customer changes (not on
  // every change to the customer list, which would wipe a typed Aadhaar/PAN).
  const [kycSyncedFrom, setKycSyncedFrom] = useState<Customer | null>(null);
  if (selectedCustomer && selectedCustomer !== kycSyncedFrom) {
    setKycSyncedFrom(selectedCustomer);
    setAadhaar(selectedCustomer.aadhaar ?? "");
    setPan(selectedCustomer.pan ?? "");
  }

  useEffect(() => {
    if (!redeemOpen || isNew || !id) return;
    let active = true;
    void (async () => {
      try {
        const data = await api.getPledgePayoff(Number(id), redeemDate || todayIso());
        if (!active) return;
        setPayoff(data);
        // Keep the amount in step with the payoff for the chosen date, so a
        // back-dated or forward-dated close is not rejected by the server.
        setAmountCollected(
          roundMoney(Math.max(0, data.payoff - numericFieldToNumber(redeemDiscountRef.current))),
        );
      } catch {
        if (active) setPayoff(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [redeemOpen, isNew, id, redeemDate]);

  // Mirrors the server's period engine so the redeem window and the running
  // totals never disagree with the payoff endpoint.
  const duePreview = useMemo(() => {
    const principal = numericFieldToNumber(loanAmount);
    const rate = numericFieldToNumber(interestPct);
    const asOf = redeemDate || todayIso();
    const topups = (pledge?.topups ?? []).map((topup) => ({
      amount: topup.amount,
      rate: topup.interestPct,
      date: topup.topupDate,
    }));
    const payments = (pledge?.payments ?? []).map((payment) => ({
      date: payment.paymentDate,
      amount: payment.amount,
      discount: payment.discount,
    }));
    const result = replayPledge({
      base: { amount: principal, rate, date: pledgeDate },
      topups,
      payments,
      asOfDate: asOf,
    });
    return {
      interest: result.interestDue,
      totalDue: result.grossDue,
      remaining: result.payoff,
      principal: result.principalOutstanding,
      monthlyInterest: result.monthlyInterest,
    };
  }, [
    loanAmount,
    interestPct,
    pledgeDate,
    redeemDate,
    pledge?.topups,
    pledge?.payments,
  ]);

  const itemValuations = useMemo(
    () =>
      jewelleryItems.map((item) => ({
        rate: ratePerGram(metalRates, item.metal, item.purity),
        value: itemValue(
          metalRates,
          item.metal,
          item.purity,
          Number(item.netWeight || 0),
        ),
      })),
    [jewelleryItems, metalRates],
  );

  const computedAssessedValue = useMemo(
    () =>
      Math.round(
        itemValuations.reduce((sum, row) => sum + row.value, 0) * 100,
      ) / 100,
    [itemValuations],
  );

  const effectiveAssessedValue = assessedOverridden
    ? numericFieldToNumber(assessedValue)
    : computedAssessedValue;

  const aboveLtv = isAboveLtv(
    numericFieldToNumber(loanAmount),
    effectiveAssessedValue,
    ltvPct,
  );

  const loanSummaryPreview = useMemo(() => {
    const principal = numericFieldToNumber(loanAmount);
    const rate = numericFieldToNumber(interestPct);
    const billDate = pledgeDate || todayIso();
    const monthlyInterest = monthlyPledgeInterestAmount(principal, rate);
    const totalPayable = payableAfterOneYear(principal, rate, billDate);
    return { monthlyInterest, totalPayable };
  }, [loanAmount, interestPct, pledgeDate]);

  function applyCustomerBorrower(customer: Customer) {
    setCustomerId(customer.id);
    setCustomerName(customer.name ?? "");
    setCustomerPhone(customer.phone ?? "");
    setGuardianName(customer.guardianName ?? "");
    setCustomerAddress(customer.address ?? "");
    setAadhaar(customer.aadhaar ?? "");
    setPan(customer.pan ?? "");
  }

  function clearBorrower() {
    setCustomerId(0);
    setCustomerName("");
    setCustomerPhone("");
    setGuardianName("");
    setCustomerAddress("");
    setAadhaar("");
    setPan("");
  }

  function setPaidAmount(value: number) {
    const loan = numericFieldToNumber(loanAmount);
    setCharges(
      Math.max(0, Math.round((loan - Math.max(0, value)) * 100) / 100),
    );
  }

  function updateItem(itemKey: string, patch: Partial<EditorItem>) {
    setItems((current) => {
      const list = current.length > 0 ? current : [newItem()];
      return list.map((item) => {
        if (item.key !== itemKey) return item;
        const next = { ...item, ...patch };
        if ("grossWeight" in patch || "stoneWeight" in patch) {
          if (!("netWeight" in patch)) {
            next.netWeight = roundWeight(
              Number(next.grossWeight) - Number(next.stoneWeight || 0),
            );
          }
        }
        return next;
      });
    });
  }

  function selectMetal(item: EditorItem, nextMetal: "Gold" | "Silver") {
    const nextPurity =
      nextMetal === "Silver"
        ? SILVER_PURITIES.includes(
            item.purity as (typeof SILVER_PURITIES)[number],
          )
          ? item.purity
          : defaultPurityForMetal("Silver")
        : GOLD_PURITIES.includes(item.purity as (typeof GOLD_PURITIES)[number])
          ? item.purity
          : defaultPurityForMetal("Gold");
    updateItem(item.key, { metal: nextMetal, purity: nextPurity });
  }

  function addItem() {
    setItems((current) => [...(current.length > 0 ? current : [newItem()]), newItem()]);
  }

  function removeItem(itemKey: string) {
    setItems((current) => {
      const next = current.filter((item) => item.key !== itemKey);
      return next.length > 0 ? next : [newItem()];
    });
  }

  async function ensureCustomerId(): Promise<number> {
    const name = customerName.trim();
    if (!name) throw new Error("Enter customer name");

    // The customer list loads separately and can still be on its way (or have
    // failed) when an existing draft is saved. Fetch the linked customer
    // instead of treating the borrower as new and creating a duplicate.
    let existing = selectedCustomer;
    if (!existing && customerId > 0) {
      existing = await api.getCustomer(customerId);
    }
    // Typing a different name and a different mobile over a picked customer
    // means a different person. Updating the picked record would rewrite
    // someone else's details, so the new borrower gets their own record.
    if (existing) {
      const typedPhone = customerPhone.replace(/\D/g, "").slice(0, 10);
      const sameName =
        existing.name.trim().toLowerCase() === name.toLowerCase();
      const samePhone = (existing.phone ?? "") === typedPhone;
      if (!sameName && !samePhone) existing = undefined;
    }
    if (existing) {
      const nextPhone = customerPhone.replace(/\D/g, "").slice(0, 10);
      const nextAddress = customerAddress.trim();
      const nextGuardian = guardianName.trim();
      const nextAadhaar = aadhaar.replace(/\D/g, "").slice(0, 12);
      const nextPan = pan.trim().toUpperCase();
      const borrowerChanged =
        existing.name !== name ||
        (existing.phone ?? "") !== nextPhone ||
        (existing.address ?? "") !== nextAddress ||
        (existing.guardianName ?? "") !== nextGuardian ||
        (existing.aadhaar ?? "") !== nextAadhaar ||
        (existing.pan ?? "") !== nextPan;
      // The pledge editor only touches borrower fields. Skip the write when
      // nothing changed so customer notes and other profile data stay put.
      if (!borrowerChanged) {
        setCustomerId(existing.id);
        return existing.id;
      }
      const updated = await api.updateCustomer(existing.id, {
        name,
        phone: nextPhone,
        address: nextAddress,
        guardianName: nextGuardian,
        // Preserve the customer's own notes; the editor never edits them.
        notes: existing.notes ?? "",
        gstin: existing.gstin ?? "",
        aadhaar: nextAadhaar,
        pan: nextPan,
        // Preserve whatever ID proof type the customer already has on file.
        idProofType: existing.idProofType ?? "",
      });
      setCustomers((current) =>
        current.map((row) => (row.id === updated.id ? updated : row)),
      );
      setCustomerId(updated.id);
      return updated.id;
    }

    const created = await api.createCustomer({
      name,
      phone: customerPhone.replace(/\D/g, "").slice(0, 10),
      address: customerAddress.trim(),
      guardianName: guardianName.trim(),
      notes: "",
      gstin: "",
      aadhaar: aadhaar.replace(/\D/g, "").slice(0, 12),
      pan: pan.trim().toUpperCase(),
      idProofType: "",
    });
    setCustomers((current) => [created, ...current]);
    setCustomerId(created.id);
    return created.id;
  }

  function buildPayload(resolvedCustomerId: number) {
    const list = items.length > 0 ? items : [newItem()];
    return {
      customerId: resolvedCustomerId,
      pledgeDate,
      pledgeType: pledgeType.trim() || DEFAULT_PLEDGE_TYPE,
      guardianName: guardianName.trim(),
      customerAddress: customerAddress.trim(),
      assessedValue: effectiveAssessedValue,
      loanAmount: numericFieldToNumber(loanAmount),
      charges: numericFieldToNumber(charges),
      interestPct: numericFieldToNumber(interestPct),
      repaymentDueDate,
      notes: "",
      allowAboveLtv: aboveLtv ? allowAboveLtv : false,
      items: list.map((item) => ({
        description: item.description,
        identification: item.identification ?? "",
        metal: item.metal || "Gold",
        purity: item.purity,
        grossWeight: Number(item.grossWeight) || 0,
        stoneWeight: Number(item.stoneWeight) || 0,
        netWeight: Number(item.netWeight) || 0,
        pieces: Number(item.pieces) || 1,
        ratePerGram: ratePerGram(metalRates, item.metal, item.purity),
        itemValue: itemValue(
          metalRates,
          item.metal,
          item.purity,
          Number(item.netWeight) || 0,
        ),
      })),
    };
  }

  function validatePayload(payload: ReturnType<typeof buildPayload>) {
    if (!payload.customerId) throw new Error("Enter customer name");
    if (payload.items.some((item) => !item.description.trim())) {
      throw new Error("Enter a description for each jewel");
    }
    if (payload.loanAmount <= 0) throw new Error("Enter loan amount");
    return payload;
  }

  /** Saves the draft and throws on failure, so callers can report it where it happened. */
  async function persistDraftCore(): Promise<Pledge> {
    setSaving(true);
    setError(null);
    try {
      const resolvedCustomerId = await ensureCustomerId();
      const payload = validatePayload(buildPayload(resolvedCustomerId));
      if (isNew && !pledge?.id) {
        const created = await api.createPledge(payload);
        setPledge(created);
        navigate(`/adagu/${created.id}`, { replace: true });
        return created;
      }
      const targetId = pledge?.id ?? Number(id);
      const updated = await api.updatePledge({ id: targetId, ...payload });
      setPledge(updated);
      return updated;
    } finally {
      setSaving(false);
    }
  }

  async function persistDraft(): Promise<Pledge | null> {
    try {
      return await persistDraftCore();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save pledge");
      return null;
    }
  }

  /** Photos hang off the loan row, so an unsaved draft is created on demand. */
  async function ensurePledgeIdForPhotos(): Promise<number> {
    if (pledge?.id) return pledge.id;
    return (await persistDraftCore()).id;
  }

  async function saveDraft() {
    const saved = await persistDraft();
    if (saved) showToast("Draft saved", "success");
  }

  function handleItemReleased(saved: Pledge) {
    const itemId = releaseItemId;
    setPledge(saved);
    setAssessedValue(saved.assessedValue);
    setReleaseItemId(null);
    if (itemId) setReleaseSlip({ pledgeId: saved.id, itemId });
    showToast("Jewel released", "success");
  }

  async function sanctionLoan() {
    setSanctionOpen(false);
    const pending = afterSanction;
    setAfterSanction(null);
    if (requireKyc && !aadhaar.trim() && !pan.trim()) {
      setError(
        "KYC is required: enter the borrower Aadhaar or PAN before sanctioning",
      );
      return;
    }
    const saved = await persistDraft();
    if (!saved) return;
    let result = saved;
    if (saved.status === "draft") {
      try {
        setSaving(true);
        setError(null);
        result = await api.sanctionPledge(saved.id, {
          allowAboveLtv: aboveLtv ? allowAboveLtv : false,
          payoutMode,
          payoutAccountId: payoutAccount.accountId,
        });
        setPledge(result);
        showToast("Loan sanctioned", "success");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to sanction loan");
        return;
      } finally {
        setSaving(false);
      }
    } else {
      showToast("Adagu bill updated", "success");
    }
    if (pending === "preview") {
      setPreviewTargetId(result.id);
      setPreviewOpen(true);
    }
    if (pending === "pdf") {
      try {
        setSavingPdf(true);
        const saved = await downloadPrintPdf(
          printPreviewPaths.pledge(result.id),
          `${result.receiptNo}.pdf`,
        );
        if (!saved.canceled) showToast("PDF saved", "success");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to download PDF");
      } finally {
        setSavingPdf(false);
      }
      return;
    }
  }

  async function openPreview() {
    try {
      setError(null);
      // A sanctioned loan is locked server-side, so only a draft is saved first.
      const saved = isDraft ? await persistDraft() : pledge;
      if (!saved) return;
      setPreviewTargetId(saved.id);
      setPreviewOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open preview");
    }
  }

  async function downloadPdf() {
    try {
      setError(null);
      setSavingPdf(true);
      // A sanctioned loan is locked server-side, so only a draft is saved first.
      const saved = isDraft ? await persistDraft() : pledge;
      if (!saved) return;
      const exported = await downloadPrintPdf(
        printPreviewPaths.pledge(saved.id),
        `${saved.receiptNo}.pdf`,
      );
      if (!exported.canceled) showToast("PDF saved", "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download PDF");
    } finally {
      setSavingPdf(false);
    }
  }

  async function redeemFull() {
    try {
      setRedeeming(true);
      setError(null);
      const targetId = pledge?.id ?? Number(id);
      if (!targetId) throw new Error("Sanction the loan before releasing the gold");
      const updated = await api.redeemPledge({
        id: targetId,
        redeemedDate: redeemDate,
        amountCollected: numericFieldToNumber(amountCollected),
        discount: numericFieldToNumber(redeemDiscount),
        mode: redeemMode,
        accountId: redeemAccount.accountId,
      });
      setPledge(updated);
      setRedeemOpen(false);
      showToast("Loan closed and gold released", "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to release the gold");
    } finally {
      setRedeeming(false);
    }
  }

  async function collectPartial() {
    try {
      setRedeeming(true);
      setError(null);
      const targetId = pledge?.id ?? Number(id);
      if (!targetId) throw new Error("Sanction the loan before collecting");
      const updated = await api.collectPledge({
        id: targetId,
        collectedDate: redeemDate,
        amount: numericFieldToNumber(amountCollected),
        mode: redeemMode,
        accountId: redeemAccount.accountId,
      });
      setPledge(updated);
      setRedeemOpen(false);
      showToast(
        updated.status === "redeemed"
          ? "Loan closed and gold released"
          : "Partial collection recorded",
        "success",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to collect payment",
      );
    } finally {
      setRedeeming(false);
    }
  }

  async function sendAuctionNotice(input: { noticeDate: string }) {
    try {
      setAuctioning(true);
      setError(null);
      const targetId = pledge?.id ?? Number(id);
      if (!targetId) throw new Error("Sanction the loan before sending a notice");
      await api.sendPledgeAuctionNotice({
        id: targetId,
        noticeDate: input.noticeDate,
      });
      setAuctionOpen(false);
      showToast("Auction notice saved", "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save auction notice");
    } finally {
      setAuctioning(false);
    }
  }

  async function recordAuction(input: Omit<PledgeAuctionInput, "id">) {
    try {
      setAuctioning(true);
      setError(null);
      const targetId = pledge?.id ?? Number(id);
      if (!targetId) throw new Error("Sanction the loan before recording an auction");
      const updated = await api.recordPledgeAuction({ id: targetId, ...input });
      setPledge(updated);
      setAuctionOpen(false);
      showToast("Auction recorded", "success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record auction");
    } finally {
      setAuctioning(false);
    }
  }

  async function renewLoan(input: {
    renewDate: string;
    mode: PledgePaymentMode;
    accountId?: number;
    payoutMode: PledgeCollectionMode;
    payoutAccountId?: number;
    newLoanAmount: number;
    note: string;
    allowAboveLtv: boolean;
  }) {
    try {
      setRedeeming(true);
      setError(null);
      const targetId = pledge?.id ?? Number(id);
      if (!targetId) throw new Error("Sanction the loan before renewing");
      const created = await api.renewPledge({
        id: targetId,
        renewDate: input.renewDate,
        mode: input.mode,
        accountId: input.accountId,
        payoutMode: input.payoutMode,
        payoutAccountId: input.payoutAccountId,
        newLoanAmount: input.newLoanAmount,
        note: input.note,
        allowAboveLtv: input.allowAboveLtv,
      });
      setRenewLoanOpen(false);
      showToast(`Loan renewed as ${created.receiptNo}`, "success");
      // The old ticket is now "renewed"; reload it so the page stops offering
      // collect/renew actions on a closed loan.
      try {
        setPledge(await api.getPledge(targetId));
      } catch {
        // The renewal itself succeeded; the page catches up on the next load.
      }
      setRenewedReceiptNo(created.receiptNo);
      setPreviewTargetId(created.id);
      setPreviewOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to renew loan");
    } finally {
      setRedeeming(false);
    }
  }

  async function deleteDraft() {
    try {
      setDeleting(true);
      setError(null);
      const targetId = pledge?.id ?? Number(id);
      if (!targetId) throw new Error("Nothing to delete");
      await api.deletePledge(targetId);
      setDeleteOpen(false);
      showToast("Draft deleted", "success");
      navigate("/adagu");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete draft");
    } finally {
      setDeleting(false);
    }
  }

  const statusLabel =
    pledge?.status === "redeemed"
      ? "Released"
      : pledge?.status === "forfeited"
        ? "Forfeited"
        : pledge?.status === "renewed"
          ? "Renewed"
          : pledge?.status === "active"
            ? "Active"
            : "Draft";

  if (pledgeLoading) {
    return (
      <div className="adagu-editor-container sale-bill-editor">
        <div className="adagu-page-header sale-bill-toolbar">
          <div className="adagu-header-titles">
            <h1>Loading pledge…</h1>
          </div>
        </div>
        <LoadingState rows={6} />
      </div>
    );
  }

  return (
    <div className="adagu-editor-container sale-bill-editor" data-entry="">
      <header className="adagu-page-header sale-bill-toolbar">
        <div className="adagu-header-left">
          <div className="adagu-header-icon">
            <Gem size={18} strokeWidth={1.75} />
          </div>
          <div className="adagu-header-titles">
            <h1>Adagu Bill</h1>
            {pledge?.renewedFromId ? (
              <Link
                className="adagu-header-renew-link"
                to={`/adagu/${pledge.renewedFromId}`}
              >
                Renewed from {pledge.renewedFromReceiptNo || `ADG #${pledge.renewedFromId}`}
              </Link>
            ) : null}
            {pledge?.renewedToId ? (
              <Link
                className="adagu-header-renew-link"
                to={`/adagu/${pledge.renewedToId}`}
              >
                Renewed to {pledge.renewedToReceiptNo || `ADG #${pledge.renewedToId}`}
              </Link>
            ) : null}
          </div>
          <div className="sale-bill-meta">
            <label className="sale-bill-meta-field">
              <span>Bill Date</span>
              <DateInput
                disabled={!canEdit || busy}
                value={pledgeDate}
                ariaLabel="Bill Date"
                onChange={(value) => {
                  setPledgeDate(value || todayIso());
                }}
              />
            </label>
            <div className="sale-bill-meta-field">
              <span>Bill No.</span>
              <input type="text" value={displayBillNo} disabled />
            </div>
            <div className="sale-bill-meta-field">
              <span>Status</span>
              <span
                className={`adagu-status-dot${isActiveLoan ? " active" : ""}`}
                aria-hidden
              />
              <strong className="sale-bill-meta-status">{statusLabel}</strong>
            </div>
          </div>
        </div>
        <div className="adagu-header-actions">
          <span className="sale-bill-mobile-total">
            <span>Loan</span>
            <strong>{formatCurrency(numericFieldToNumber(loanAmount))}</strong>
          </span>
          <Link to="/adagu" className="btn ghost">
            <ArrowLeft size={16} strokeWidth={1.75} aria-hidden /> Back
          </Link>
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => window.location.reload()}
          >
            <RotateCcw size={16} /> Reset
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void openPreview()}
          >
            <Eye size={16} strokeWidth={1.75} aria-hidden /> Preview
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => void downloadPdf()}
          >
            <FileDown size={16} strokeWidth={1.75} aria-hidden /> {savingPdf ? "Saving…" : "PDF"}
          </button>
          {isDraft ? (
            <>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                data-entry-save=""
                title="Ctrl+S"
                onClick={() => void saveDraft()}
              >
                <Save size={16} strokeWidth={1.75} aria-hidden />
                {saving ? "Saving…" : "Save draft"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setAfterSanction("pdf");
                  setSanctionOpen(true);
                }}
              >
                <FileDown size={16} strokeWidth={1.75} aria-hidden />
                {saving ? "Generating…" : "Generate"}
              </button>
              {!isNew ? (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
                </button>
              ) : null}
            </>
          ) : null}
          {isActiveLoan ? (
            <>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => setRenewLoanOpen(true)}
              >
                <RotateCcw size={16} strokeWidth={1.75} aria-hidden />
                Renew
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => {
                  setAuctionMode("notice");
                  setAuctionOpen(true);
                }}
              >
                <Megaphone size={16} strokeWidth={1.75} aria-hidden />
                Auction notice
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => {
                  setAuctionMode("auction");
                  setAuctionOpen(true);
                }}
              >
                <Gavel size={16} strokeWidth={1.75} aria-hidden />
                Record auction
              </button>
              <button
                type="button"
                className="btn btn-accent"
                disabled={busy}
                onClick={() => {
                  setAmountCollected(
                    duePreview.remaining || numericFieldToNumber(loanAmount),
                  );
                  setRedeemDiscount(0);
                  redeemDiscountRef.current = 0;
                  setRedeemMode("cash");
                  setRedeemDate(todayIso());
                  setRedeemOpen(true);
                }}
              >
                <Check size={16} strokeWidth={2} aria-hidden /> Collect / Release
              </button>
            </>
          ) : null}
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <div className="sale-bill-grid">
        <div className="adagu-grid-col sale-bill-main">
          <div className="adagu-design-card adagu-design-card--has-search">
            <div className="adagu-card-header sale-bill-customer-header">
              <div className="adagu-card-title-group">
                <div className="adagu-card-icon">
                  <User size={16} strokeWidth={1.75} />
                </div>
                <div className="adagu-card-titles">
                  <h2>Borrower Details</h2>
                </div>
              </div>
              <div className="sale-bill-customer-search-wrap">
                <CustomerSearch
                  customers={customers}
                  customerId={customerId}
                  disabled={!canEdit || busy}
                  hideLabel
                  hideSelectedMeta
                  keepSearchEmpty
                  addButtonLabel="New"
                  onSelect={(customer) => applyCustomerBorrower(customer)}
                  onClear={clearBorrower}
                  onCustomerCreated={(customer) => {
                    setCustomers((current) => [customer, ...current]);
                    applyCustomerBorrower(customer);
                  }}
                  onError={setError}
                />
              </div>
            </div>

            <div className="adagu-form-fields two-col">
              <div className="adagu-field">
                <label>
                  Customer Name <span className="req">*</span>
                </label>
                <div className="adagu-input-with-icon">
                  <User size={16} className="input-icon" />
                  <input
                    aria-label="Customer Name"
                    disabled={!canEdit || busy}
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                    placeholder="sarath"
                  />
                  {customerName && (
                    <button
                      type="button"
                      className="btn ghost"
                      style={{
                        padding: 0,
                        width: "auto",
                        height: "auto",
                        minHeight: 0,
                      }}
                      onClick={() => clearBorrower()}
                      aria-label="Clear borrower"
                      title="Clear borrower"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
              <div className="adagu-field">
                <label>
                  Mobile Number <span className="req">*</span>
                </label>
                <div className="adagu-input-with-icon">
                  <Phone size={16} className="input-icon" />
                  <input
                    aria-label="Mobile Number"
                    disabled={!canEdit || busy}
                    value={customerPhone}
                    onChange={(event) => setCustomerPhone(event.target.value)}
                    placeholder="Mobile number"
                  />
                </div>
              </div>
              <div className="adagu-field" style={{ gridColumn: "1 / -1" }}>
                <label>Father / Mother / Husband Name</label>
                <div className="adagu-input-with-icon">
                  <Users size={16} className="input-icon" />
                  <input
                    aria-label="Father / Mother / Husband Name"
                    disabled={!canEdit || busy}
                    value={guardianName}
                    onChange={(event) => setGuardianName(event.target.value)}
                    placeholder="Father / Mother / Husband"
                  />
                </div>
              </div>
              <div className="adagu-field" style={{ gridColumn: "1 / -1" }}>
                <label>Address</label>
                <div className="adagu-input-with-icon">
                  <MapPin size={16} className="input-icon" />
                  <textarea
                    aria-label="Address"
                    rows={1}
                    disabled={!canEdit || busy}
                    value={customerAddress}
                    onChange={(event) => setCustomerAddress(event.target.value)}
                    placeholder="Address"
                  />
                </div>
              </div>
              <div className="adagu-field">
                <label>Aadhaar</label>
                <div className="adagu-input-with-icon">
                  <IdCard size={16} className="input-icon" />
                  <input
                    aria-label="Aadhaar"
                    disabled={!canEdit || busy}
                    inputMode="numeric"
                    maxLength={12}
                    value={aadhaar}
                    onChange={(event) =>
                      setAadhaar(event.target.value.replace(/\D/g, "").slice(0, 12))
                    }
                    placeholder="12 digits"
                  />
                </div>
              </div>
              <div className="adagu-field">
                <label>PAN</label>
                <div className="adagu-input-with-icon">
                  <IdCard size={16} className="input-icon" />
                  <input
                    aria-label="PAN"
                    disabled={!canEdit || busy}
                    maxLength={10}
                    value={pan}
                    onChange={(event) =>
                      setPan(
                        event.target.value
                          .replace(/[^a-zA-Z0-9]/g, "")
                          .toUpperCase()
                          .slice(0, 10),
                      )
                    }
                    placeholder="AAAAA9999A"
                  />
                </div>
              </div>
            </div>

            {requireKyc && !aadhaar.trim() && !pan.trim() ? (
              <div className="adagu-banner adagu-banner--warning">
                KYC is required by settings. Enter the borrower Aadhaar or PAN before sanctioning.
              </div>
            ) : null}

          </div>

          <div className="adagu-design-card adagu-design-card--items-panel">
            <div className="adagu-card-header sale-bill-items-header">
              <div className="adagu-card-title-group">
                <div className="adagu-card-icon">
                  <Gem size={16} strokeWidth={1.75} />
                </div>
                <div className="adagu-card-titles">
                  <h2>Jewellery Details</h2>
                </div>
              </div>
              <button
                type="button"
                className="adagu-btn-add-item"
                disabled={!canEdit || busy}
                onClick={addItem}
              >
                <Plus size={14} /> Add Item
              </button>
            </div>

            <div className="adagu-jewellery-table-wrap sale-bill-items-wrap pledge-items-wrap">
            <table className="adagu-jewellery-table adagu-jewellery-table--pledge">
              <thead>
                <tr>
                  <th className="adagu-col-index">#</th>
                  <th className="adagu-col-item-name">Item name</th>
                  <th className="adagu-col-metal">Metal</th>
                  <th className="adagu-col-purity">Purity</th>
                  <th className="adagu-col-weight">Gross Wt. (gms)</th>
                  <th className="adagu-col-weight">Deductions (gms)</th>
                  <th className="adagu-col-weight">Net Wt. (gms)</th>
                  <th className="adagu-col-weight">Rate / gm</th>
                  <th className="adagu-col-weight">Value</th>
                  <th className="adagu-col-action">
                    <span className="adagu-sr-only">Remove item</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {jewelleryItems.map((item, index) => {
                  const rowMetal = item.metal === "Silver" ? "Silver" : "Gold";
                  const rowPurityOptions =
                    rowMetal === "Silver" ? SILVER_PURITIES : GOLD_PURITIES;
                  const storedItem = pledge?.items.find(
                    (row) => String(row.id) === item.key,
                  );
                  return (
                      <tr key={item.key} data-item={index + 1}>
                        <td className="adagu-col-index">{index + 1}</td>
                        <td className="adagu-col-item-name" data-label="Item name">
                          <div className="adagu-input-with-icon">
                            <input
                              type="text"
                              maxLength={200}
                              disabled={!canEdit || busy}
                              aria-label={`Jewel ${index + 1} item name`}
                              value={item.description}
                              onChange={(event) =>
                                updateItem(item.key, {
                                  description: event.target.value,
                                })
                              }
                              placeholder="e.g. Gold chain"
                            />
                          </div>
                        </td>
                        <td className="adagu-col-metal" data-label="Metal">
                          <div className="adagu-metal-switch">
                            <button
                              type="button"
                              className={`adagu-metal-btn${rowMetal === "Gold" ? " active gold" : ""}`}
                              disabled={!canEdit || busy}
                              onClick={() => selectMetal(item, "Gold")}
                            >
                              Gold
                            </button>
                            <button
                              type="button"
                              className={`adagu-metal-btn${rowMetal === "Silver" ? " active silver" : ""}`}
                              disabled={!canEdit || busy}
                              onClick={() => selectMetal(item, "Silver")}
                            >
                              Silver
                            </button>
                          </div>
                        </td>
                        <td className="adagu-col-purity" data-label="Purity">
                          <div className="adagu-input-with-icon adagu-purity-wrap">
                            <select
                              aria-label={`Jewel ${index + 1} purity`}
                              className="adagu-purity-select"
                              disabled={!canEdit || busy}
                              value={item.purity}
                              onChange={(e) =>
                                updateItem(item.key, { purity: e.target.value })
                              }
                            >
                              {rowPurityOptions.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td className="adagu-col-weight" data-label="Gross Wt. (gms)">
                          <div className="adagu-input-with-icon">
                            <input
                              type="number"
                              step="0.001"
                              disabled={!canEdit || busy}
                              aria-label={`Jewel ${index + 1} gross weight in grams`}
                              value={weightInputValue(item.grossWeight)}
                              onChange={(event) =>
                                updateItem(item.key, {
                                  grossWeight: Number(event.target.value) || 0,
                                })
                              }
                            />
                          </div>
                        </td>
                        <td className="adagu-col-weight" data-label="Deductions (gms)">
                          <div className="adagu-input-with-icon">
                            <input
                              type="number"
                              step="0.001"
                              disabled={!canEdit || busy}
                              aria-label={`Jewel ${index + 1} deductions in grams`}
                              value={weightInputValue(item.stoneWeight ?? 0)}
                              onChange={(event) =>
                                updateItem(item.key, {
                                  stoneWeight: Number(event.target.value) || 0,
                                })
                              }
                            />
                          </div>
                        </td>
                        <td className="adagu-col-weight" data-label="Net Wt. (gms)">
                          <div className="adagu-input-with-icon adagu-net-weight-input">
                            <input
                              type="number"
                              step="0.001"
                              disabled={!canEdit || busy}
                              aria-label={`Jewel ${index + 1} net weight in grams`}
                              value={weightInputValue(item.netWeight)}
                              onChange={(event) =>
                                updateItem(item.key, {
                                  netWeight: Number(event.target.value) || 0,
                                })
                              }
                            />
                          </div>
                        </td>
                        <td className="adagu-col-value" data-label="Rate / gm">
                          <span className="adagu-item-rate">
                            {formatCurrency(itemValuations[index]?.rate ?? 0)}
                          </span>
                        </td>
                        <td className="adagu-col-value" data-label="Value">
                          <span className="adagu-item-value">
                            {formatCurrency(itemValuations[index]?.value ?? 0)}
                          </span>
                        </td>
                        <td className="adagu-col-action">
                          {isActiveLoan && storedItem?.releasedAt ? (
                            <span className="muted">Released</span>
                          ) : null}
                          {isActiveLoan && storedItem && !storedItem.releasedAt && heldItemCount > 1 ? (
                            <button
                              type="button"
                              className="adagu-release-btn"
                              disabled={busy}
                              onClick={() => setReleaseItemId(storedItem.id)}
                            >
                              Release
                            </button>
                          ) : null}
                          {!isActiveLoan ? (
                            <button
                              type="button"
                              className="adagu-action-btn-red"
                              disabled={!canEdit || busy || jewelleryItems.length <= 1}
                              onClick={() => removeItem(item.key)}
                              aria-label={`Remove jewel ${index + 1}`}
                              title="Remove jewel"
                            >
                              <Trash2 size={14} />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                  );
                })}
              </tbody>
            </table>
            </div>

            <PledgePhotosStrip
              pledgeId={pledge?.id ?? 0}
              photos={photos}
              kind="item"
              label="Item photos"
              // Photos can still be added to a sanctioned (active) loan; the
              // server allows draft and active loans.
              editable={canEdit || isActiveLoan}
              busy={busy}
              onChanged={setPhotos}
              ensurePledgeId={ensurePledgeIdForPhotos}
            />
          </div>
        </div>

        <div className="adagu-grid-col sale-bill-rail">
          <div className="adagu-design-card">
            <div className="adagu-card-header">
              <div className="adagu-card-title-group">
                <div
                  className="adagu-card-icon"
                  style={{
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                  }}
                >
                  <Scale size={14} strokeWidth={1.75} />
                </div>
                <div className="adagu-card-titles">
                  <h2>Weight Summary</h2>
                </div>
              </div>
            </div>

            <div className="sale-bill-summary-stats sale-bill-summary-stats--weights">
              <div className="sale-bill-summary-stat">
                <div className="sale-bill-summary-stat-icon" aria-hidden>
                  <Scale size={16} strokeWidth={1.75} />
                </div>
                <div>
                  <span>Gross Weight</span>
                  <strong>{formatWeight(totalGrossWeight, 3)}</strong>
                </div>
              </div>
              <div className="sale-bill-summary-stat">
                <div className="sale-bill-summary-stat-icon" aria-hidden>
                  <MinusCircle size={16} strokeWidth={1.75} />
                </div>
                <div>
                  <span>Deductions</span>
                  <strong>{formatWeight(totalStoneWeight, 3)}</strong>
                </div>
              </div>
              <div className="sale-bill-summary-stat">
                <div className="sale-bill-summary-stat-icon" aria-hidden>
                  <ShoppingBag size={16} strokeWidth={1.75} />
                </div>
                <div>
                  <span>Net Weight</span>
                  <strong>{formatWeight(totalNetWeight, 3)}</strong>
                </div>
              </div>
            </div>
          </div>

          <div className="adagu-design-card">
            <div className="adagu-card-header">
              <div className="adagu-card-title-group">
                <div
                  className="adagu-card-icon"
                  style={{
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                  }}
                >
                  <IndianRupee size={14} strokeWidth={1.75} />
                </div>
                <div className="adagu-card-titles">
                  <h2>Loan Details</h2>
                </div>
              </div>
            </div>

            <div className="adagu-form-fields two-col">
              <div className="adagu-field">
                <label>
                  Loan Amount <span className="req">*</span>
                </label>
                <div className="adagu-input-with-icon">
                  <IndianRupee size={14} className="input-icon" />
                  <input
                    aria-label="Loan Amount"
                    type="number"
                    step="0.01"
                    disabled={!canEdit || busy}
                    value={weightInputValue(loanAmount)}
                    onChange={(event) =>
                      setLoanAmount(parseNumericField(event.target.value))
                    }
                  />
                </div>
              </div>
              <div className="adagu-field">
                <label>Paid Amount</label>
                <div className="adagu-input-with-icon">
                  <IndianRupee size={14} className="input-icon" />
                  <input
                    aria-label="Paid Amount"
                    type="number"
                    step="0.01"
                    disabled={!canEdit || busy}
                    value={weightInputValue(netPaid)}
                    onChange={(event) =>
                      setPaidAmount(Number(event.target.value) || 0)
                    }
                  />
                </div>
              </div>
              <div className="adagu-field">
                <label>
                  Interest Rate (%) <span className="req">*</span>
                </label>
                <div className="adagu-input-with-icon">
                  <Percent size={14} className="input-icon" />
                  <input
                    aria-label="Interest Rate (%)"
                    type="number"
                    step="0.01"
                    disabled
                    readOnly
                    value={weightInputValue(interestPct)}
                  />
                </div>
                <span className="adagu-field-hint">
                  Set in Settings → Billing POS
                </span>
              </div>
              <div className="adagu-field">
                <label>Deduction</label>
                <div className="adagu-input-with-icon">
                  <IndianRupee size={14} className="input-icon" />
                  <input
                    aria-label="Deduction"
                    type="number"
                    step="0.01"
                    disabled={!canEdit || busy}
                    value={weightInputValue(charges)}
                    onChange={(event) =>
                      setCharges(parseNumericField(event.target.value))
                    }
                  />
                </div>
              </div>
              {aboveLtv ? (
                <div className="adagu-field" style={{ gridColumn: "1 / -1" }}>
                  <div className="adagu-banner adagu-banner--warning">
                    Loan is above the {ltvPct}% LTV limit.
                    <label className="adagu-banner-check">
                      <input
                        type="checkbox"
                        checked={allowAboveLtv}
                        disabled={!canEdit || busy}
                        onChange={(event) =>
                          setAllowAboveLtv(event.target.checked)
                        }
                      />
                      Admin override (allow above LTV)
                    </label>
                  </div>
                </div>
              ) : null}
              <div className="adagu-field" style={{ gridColumn: "1 / -1" }}>
                <label>
                  Due Date <span className="req">*</span>
                </label>
                <span className="adagu-due-range">
                  <Calendar size={14} aria-hidden />
                  {formatDisplayDate(pledgeDate || todayIso())} –{" "}
                  {formatDisplayDate(repaymentDueDate)}
                </span>
              </div>
            </div>
          </div>

          <div className="adagu-design-card">
            <div className="adagu-card-header">
              <div className="adagu-card-title-group">
                <div
                  className="adagu-card-icon"
                  style={{
                    background: "var(--surface-muted)",
                    color: "var(--text)",
                  }}
                >
                  <Calculator size={16} strokeWidth={1.75} />
                </div>
                <div className="adagu-card-titles">
                  <h2>Calculated Summary</h2>
                </div>
              </div>
            </div>

            <div className="adagu-calculated-summary">
              <div className="adagu-calculated-list">
                <div className="adagu-calculated-row">
                  <span className="label">
                    <ShoppingBag size={14} /> Net Weight
                  </span>
                  <span className="value">
                    {formatWeight(totalNetWeight, 3)}
                  </span>
                </div>
                <div className="adagu-calculated-row">
                  <span className="label">
                    <Percent size={14} /> Interest Rate
                  </span>
                  <span className="value">{displayInterestPct}% per month</span>
                </div>
                <div className="adagu-calculated-row">
                  <span className="label">
                    <Percent size={14} /> Monthly Interest
                  </span>
                  <span className="value">
                    {formatCurrency(loanSummaryPreview.monthlyInterest)}
                  </span>
                </div>
                <div className="adagu-calculated-row">
                  <span className="label">
                    <IndianRupee size={14} /> Loan Amount
                  </span>
                  <span className="value">
                    {formatCurrency(numericFieldToNumber(loanAmount))}
                  </span>
                </div>
                <div className="adagu-calculated-row">
                  <span className="label">
                    <IndianRupee size={14} /> Total Payable (with interest)
                  </span>
                  <span className="value">
                    {formatCurrency(loanSummaryPreview.totalPayable)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {redeemOpen ? (
        <Modal
          title="Collect / Release"
          entry
          onClose={() => setRedeemOpen(false)}
          footer={
            <div className="modal-actions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => setRedeemOpen(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy || redeemAccount.missing}
                onClick={() => void collectPartial()}
              >
                Record collection
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || redeemAccount.missing}
                onClick={() => void redeemFull()}
              >
                Full release
              </button>
            </div>
          }
        >
          <dl className="dues-detail-totals">
            <div>
              <dt>Principal outstanding</dt>
              <dd className="num">
                {formatCurrency(payoff?.principalOutstanding ?? numericFieldToNumber(loanAmount))}
              </dd>
            </div>
            <div>
              <dt>Interest due</dt>
              <dd className="num">
                {formatCurrency(payoff?.interestDue ?? duePreview.interest)}
              </dd>
            </div>
            <div>
              <dt>Interest paid up to</dt>
              <dd>
                {payoff?.interestPaidUpto
                  ? formatDisplayDate(payoff.interestPaidUpto)
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Payoff</dt>
              <dd className="num">
                <strong>
                  {formatCurrency(payoff?.payoff ?? duePreview.remaining)}
                </strong>
              </dd>
            </div>
          </dl>
          <div className="form-grid">
            <label>
              Date
              <DateInput
                className="input"
                value={redeemDate}
                onChange={(value) => setRedeemDate(value || todayIso())}
              />
            </label>
            <label>
              Amount collected
              <input
                className="input"
                type="number"
                step="0.01"
                value={amountCollected}
                onChange={(event) =>
                  setAmountCollected(parseNumericField(event.target.value))
                }
              />
            </label>
            <label>
              Discount
              <input
                className="input"
                type="number"
                step="0.01"
                value={redeemDiscount}
                disabled={!isAdmin}
                title={isAdmin ? undefined : "Only an admin can give a discount"}
                onChange={(event) => {
                  const discount = numericFieldToNumber(
                    parseNumericField(event.target.value),
                  );
                  const field = parseNumericField(event.target.value);
                  setRedeemDiscount(field);
                  redeemDiscountRef.current = field;
                  const total = payoff?.payoff ?? duePreview.remaining;
                  setAmountCollected(roundMoney(Math.max(0, total - discount)));
                }}
              />
            </label>
            <label>
              Mode
              <select
                className="input"
                value={redeemMode}
                onChange={(event) =>
                  setRedeemMode(event.target.value as PledgePaymentMode)
                }
              >
                {PLEDGE_COLLECTION_MODES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <MoneyAccountField choice={redeemAccount} label="Paid into" />
          </div>
          <p className="muted">
            Collect {formatCurrency(numericFieldToNumber(amountCollected))} and write
            off {formatCurrency(numericFieldToNumber(redeemDiscount))} to close.
            Discount applies to full release only.
          </p>
          <button
            type="button"
            className="btn ghost"
            style={{ marginTop: "0.5rem" }}
            onClick={() => {
              setRedeemDiscount(0);
              redeemDiscountRef.current = 0;
              setAmountCollected(payoff?.payoff ?? duePreview.remaining);
            }}
          >
            Fill payoff
          </button>
        </Modal>
      ) : null}

      {renewLoanOpen ? (
        <RenewModal
          summary={{
            pledgeId: pledge?.id,
            receiptNo: displayBillNo,
            interestDue: payoff?.interestDue ?? duePreview.interest,
            // Top-ups, part payments and jewel releases all move the principal;
            // the base loan amount alone would renew the wrong balance.
            principalOutstanding: payoff?.principalOutstanding ?? duePreview.principal,
            interestPaidUpto: payoff?.interestPaidUpto ?? pledgeDate,
            remaining: payoff?.payoff ?? duePreview.remaining,
            interestPct: numericFieldToNumber(interestPct),
            assessedValue: effectiveAssessedValue,
          }}
          isAdmin={isAdmin}
          busy={busy}
          onClose={() => setRenewLoanOpen(false)}
          onSubmit={(input) => void renewLoan(input)}
        />
      ) : null}

      {deleteOpen ? (
        <ConfirmDialog
          title="Delete draft"
          message={`Delete draft ${displayBillNo}? This cannot be undone.`}
          confirmLabel="Delete"
          danger
          onCancel={() => setDeleteOpen(false)}
          onConfirm={() => void deleteDraft()}
        />
      ) : null}

      {sanctionOpen ? (
        <Modal
          title={isActiveLoan ? "Update loan" : "Sanction loan"}
          onClose={() => {
            setSanctionOpen(false);
            setAfterSanction(null);
          }}
          footer={
            <div className="modal-actions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => {
                  setSanctionOpen(false);
                  setAfterSanction(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                autoFocus
                disabled={!isActiveLoan && payoutAccount.missing}
                onClick={() => void sanctionLoan()}
              >
                {isActiveLoan ? "Update" : "Sanction loan"}
              </button>
            </div>
          }
        >
          <p className="confirm-dialog-copy">
            {`Sanction loan ${displayBillNo} for ${formatCurrency(netPaid)} net paid?`}
          </p>
          {!isActiveLoan ? (
            <div className="form-grid">
              <label>
                Paid by
                <select
                  className="input"
                  value={payoutMode}
                  onChange={(event) =>
                    setPayoutMode(event.target.value as PledgeCollectionMode)
                  }
                >
                  {PLEDGE_COLLECTION_MODES.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <MoneyAccountField choice={payoutAccount} label="Paid from" />
            </div>
          ) : null}
        </Modal>
      ) : null}

      {auctionOpen && pledge ? (
        <AuctionModal
          summary={{
            pledgeId: pledge.id,
            receiptNo: pledge.receiptNo,
            customerName: pledge.customerName,
            remaining: payoff?.payoff ?? duePreview.remaining,
          }}
          mode={auctionMode}
          busy={busy}
          onClose={() => setAuctionOpen(false)}
          onNotice={(input) => void sendAuctionNotice(input)}
          onAuction={(input) => void recordAuction(input)}
        />
      ) : null}

      {previewOpen && previewTargetId > 0 ? (
        <PledgePreviewModal
          pledgeId={previewTargetId}
          pdfFilename={(() => {
            // After a renewal the preview shows the new ticket, not this one.
            const receiptNo =
              previewTargetId === pledge?.id ? pledge?.receiptNo : renewedReceiptNo;
            return receiptNo ? `${receiptNo}.pdf` : "pledge.pdf";
          })()}
          onClose={() => {
            setPreviewOpen(false);
            setPreviewTargetId(0);
          }}
        />
      ) : null}

      {releaseTarget && pledge ? (
        <ReleaseItemModal
          pledgeId={pledge.id}
          item={releaseTarget}
          assessedValue={pledge.assessedValue}
          items={pledge.items}
          onClose={() => setReleaseItemId(null)}
          onReleased={handleItemReleased}
        />
      ) : null}

      {releaseSlip ? (
        <PrintPreviewModal
          title="Item release"
          path={printPreviewPaths.pledgeItemRelease(releaseSlip.pledgeId, releaseSlip.itemId)}
          pdfFilename={`${pledge?.receiptNo ?? "release"}-item.pdf`}
          onClose={() => setReleaseSlip(null)}
        />
      ) : null}
    </div>
  );
}
