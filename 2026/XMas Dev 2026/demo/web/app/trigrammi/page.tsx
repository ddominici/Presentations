import type { Metadata } from "next";
import Trigrammi from "@/components/Trigrammi";

export const metadata: Metadata = { title: "GrinchShop · Il Grinch sbaglia a scrivere (trigrammi)" };

export default function Page() {
  return <Trigrammi />;
}
