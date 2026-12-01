import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { SurveyApp } from "@/components/demo/SurveyApp";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SkipLink } from "@/components/SkipLink";
import { SURVEYS, getSurvey } from "@/lib/surveys";

export function generateStaticParams() {
  return SURVEYS.map((s) => ({ survey: s.id }));
}

export const metadata: Metadata = {
  title: "ผลการสำรวจรอยแตก",
  description: "ตำแหน่งและผลการวัดรอยแตกของแต่ละหลุมในการสำรวจ พร้อมแบบจำลอง 3D ของทุกหลุม",
};

export default function Page({ params }: PageProps<"/demo/[survey]">) {
  // The URL-dependent part sits inside Suspense, as cacheComponents with partial prefetching expects.
  return (
    <>
      <SkipLink />
      <SiteHeader />
      <main id="main">
        <Suspense fallback={null}>
          <Survey params={params} />
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}

async function Survey({ params }: Pick<PageProps<"/demo/[survey]">, "params">) {
  const { survey } = await params;
  if (!getSurvey(survey)) notFound();
  return <SurveyApp key={survey} id={survey} />;
}
