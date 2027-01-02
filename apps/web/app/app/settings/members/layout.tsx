import { PushedScreen } from "@/components/pushed-screen";

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <PushedScreen>{children}</PushedScreen>;
}
