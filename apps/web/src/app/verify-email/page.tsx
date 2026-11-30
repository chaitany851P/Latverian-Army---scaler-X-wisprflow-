import { Suspense } from "react";
import { VerifyEmailView } from "../../features/auth/verify-email-view";

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F7F6F2]" />}>
      <VerifyEmailView />
    </Suspense>
  );
}
