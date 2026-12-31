import type { Metadata } from "next";
import { SiteVisitsPageClient } from "@/features/site-visits/site-visits-page-client";

export const metadata: Metadata = {
  title: "Site visits",
};

export default function SiteVisitsPage() {
  return <SiteVisitsPageClient />;
}
