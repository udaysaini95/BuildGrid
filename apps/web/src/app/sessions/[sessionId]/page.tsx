import { SessionIdeWorkspace } from "@/components/ide/SessionIdeWorkspace";

export default async function SessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  return <SessionIdeWorkspace sessionId={sessionId} />;
}
