import type { Metadata } from "next";
import { Dashboard } from "@/components/demo/Dashboard";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SkipLink } from "@/components/SkipLink";

export const metadata: Metadata = {
  title: "แดชบอร์ดสำรวจรอยแตก",
  description:
    "ผลรวมของการสำรวจรอยแตกผิวถนน เลือกการสำรวจเพื่อดูตำแหน่งและผลการวัดของแต่ละหลุม แล้วเปิดแบบจำลอง 3D Gaussian Splatting ในเบราว์เซอร์",
};

export default function Page() {
  return (
    <>
      <SkipLink />
      <SiteHeader />
      <main id="main">
        <Dashboard />
      </main>
      <SiteFooter />
    </>
  );
}
