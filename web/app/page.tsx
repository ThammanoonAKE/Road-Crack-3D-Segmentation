import { DetectTeaser } from "@/components/DetectTeaser";
import { DetectorWarmup } from "@/components/DetectorWarmup";
import { EdgeAI } from "@/components/EdgeAI";
import { Hero } from "@/components/Hero";
import { Method } from "@/components/Method";
import { ModelSection } from "@/components/ModelSection";
import { ScrollReveal } from "@/components/ScrollReveal";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SkipLink } from "@/components/SkipLink";

export default function Home() {
  return (
    <>
      <SkipLink />
      <SiteHeader />
      <main id="main">
        <Hero />
        <Method />
        <EdgeAI />
        <ModelSection />
        <DetectTeaser />
      </main>
      <SiteFooter />
      <ScrollReveal />
      <DetectorWarmup />
    </>
  );
}
