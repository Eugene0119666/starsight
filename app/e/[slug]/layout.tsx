import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Event preview",
};

export default function GuestProposalLayout({ children }: { children: React.ReactNode }) {
  return children;
}
