import type { Metadata } from "next";
import { requireAdmin } from "@/server/dashboard/access";
import { listPartnersForAdmin } from "@/server/dashboard/partners";
import { PageHeader } from "@/components/dashboard/page-header";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusPill } from "@/components/dashboard/status-pill";
import { KycReviewForm } from "@/components/console/kyc-review-form";
import { WaiveFeeForm } from "@/components/console/waive-fee-form";
import { PARTNER_KYC_STATUS_META, REGISTRATION_FEE_STATUS_META } from "@/lib/dashboard/statuses";
import { adminRoleHasPermission } from "@/lib/dashboard/permissions";
import { isRegistrationFeeEnabled } from "@/server/payments/registration-fee";
import { readableDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Partners", robots: { index: false, follow: false } };

type PartnerRow = Awaited<ReturnType<typeof listPartnersForAdmin>>[number];

export default async function ConsolePartnersPage() {
  const actor = await requireAdmin("partners.review_kyc");
  const partners = await listPartnersForAdmin();
  const canWaiveFee = adminRoleHasPermission(actor.adminRole, "partners.waive_fee");
  // Hidden while the fee has never been switched on, so the console looks exactly as before until then.
  const showFee = isRegistrationFeeEnabled() || partners.some((p) => (p.partnerProfile?.registrationFeeStatus ?? "NOT_REQUIRED") !== "NOT_REQUIRED");

  const feeColumn: Column<PartnerRow> = {
    key: "fee",
    header: "Registration fee",
    render: (p) => {
      const status = p.partnerProfile?.registrationFeeStatus ?? "NOT_REQUIRED";
      const meta = REGISTRATION_FEE_STATUS_META[status];
      return (
        <div className="flex flex-col gap-0.5">
          <StatusPill label={meta.label} tone={meta.tone} />
          {status === "PAID" && p.partnerProfile?.registrationFeePaidAt ? (
            <span className="text-mute text-xs">{readableDate(p.partnerProfile.registrationFeePaidAt)}</span>
          ) : null}
        </div>
      );
    },
  };

  const columns: Column<PartnerRow>[] = [
    { key: "name", header: "Partner", render: (p) => p.name },
    { key: "email", header: "Email", render: (p) => p.email },
    { key: "firm", header: "Firm", render: (p) => p.partnerProfile?.firmName || "-" },
    { key: "leads", header: "Leads", render: (p) => p._count.applicationsAsPartner },
    {
      key: "kyc",
      header: "KYC status",
      render: (p) => {
        const status = p.partnerProfile?.kycStatus ?? "NOT_SUBMITTED";
        const meta = PARTNER_KYC_STATUS_META[status];
        return <StatusPill label={meta.label} tone={meta.tone} />;
      },
    },
    ...(showFee ? [feeColumn] : []),
    { key: "joined", header: "Joined", render: (p) => readableDate(p.createdAt) },
    {
      key: "actions",
      header: "",
      className: "text-right",
      render: (p) => {
        if (p.partnerProfile?.kycStatus === "PENDING_REVIEW") return <KycReviewForm partnerId={p.id} />;
        if (canWaiveFee && p.partnerProfile?.registrationFeeStatus === "PENDING") return <WaiveFeeForm partnerId={p.id} />;
        return null;
      },
    },
  ];

  return (
    <div>
      <PageHeader title="Partners" subtitle="Review KYC submissions and see each partner's lead volume." />
      <DataTable columns={columns} rows={partners} emptyTitle="No partners yet" />
    </div>
  );
}
