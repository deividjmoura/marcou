import { LoginForm } from "../forms";
import { safeLoginErrorMessage } from "@/lib/identity";
import { isSupabaseConfigured } from "@/lib/env";
import { SupabaseConfigWarning } from "@/components/supabase-config-warning";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    error?: string;
    passwordUpdated?: string;
    conta?: string;
  }>;
}) {
  const params = await searchParams;

  if (!isSupabaseConfigured()) {
    return (
      <div className="auth-card">
        <h1>Entrar no Marcou</h1>
        <SupabaseConfigWarning />
      </div>
    );
  }

  const successMessage =
    params.passwordUpdated === "1"
      ? "Senha atualizada com sucesso. Entre com sua nova senha."
      : params.conta === "encerrada"
        ? "Sua conta e seus dados pessoais foram excluídos conforme solicitado."
        : undefined;

  return (
    <LoginForm
      next={params.next}
      errorMessage={safeLoginErrorMessage(params.error)}
      successMessage={successMessage}
    />
  );
}
