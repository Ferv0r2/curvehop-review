import { EditorialLanding } from "@/components/about-editorial";
import { AnalyticsPage } from "@/components/analytics";
import { aboutMockup } from "@/lib/about-mockup";
import { ABOUT_DESCRIPTION } from "@/lib/product-intro";
import { shareMetadata } from "@/lib/share-metadata";
import { connection } from "next/server";
import "./about.css";
import "./editorial.css";

export const metadata = { title: "제품 소개", description: ABOUT_DESCRIPTION, ...shareMetadata("제품 소개", ABOUT_DESCRIPTION, "/about") };

export default async function AboutPage() {
  await connection();
  const mockup = aboutMockup(new Date());
  return (
    <div className="about-landing about-editorial">
      <AnalyticsPage page={{ page_type: "about" }} />
      <EditorialLanding mockup={mockup} />
    </div>
  );
}
