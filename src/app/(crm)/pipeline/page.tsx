import type { Metadata } from "next";
import { PipelinePageClient } from "@/features/pipeline/pipeline-page-client";

export const metadata: Metadata = {
  title: "Pipeline",
};

export default function PipelinePage() {
  return <PipelinePageClient />;
}
